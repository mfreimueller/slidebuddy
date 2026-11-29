# Phase P — Presentations

Spec: `.scratch/plans/presentation-spec.md` (read it fully before starting any task).
Workflow: one task = one branch `p<N>-<slug>` from `main`, atomic commits
(`feat:`/`fix:`/`test:`/`chore:`), each commit ends with
`Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Don't merge; the conductor reviews.

Common verify (backend): `cd backend && npm run lint && npm test` (MariaDB from
`docker compose up -d` must be running; in a git worktree, first copy `backend/.env` from the
main checkout at /Users/mf/git/Personal/_work/slidebuddy/backend/.env and run `npm install`).

Dependency order: P1 ∥ P2 → P3 → P4 → P5 → P6 (backend). P7–P10 (frontend) after the Figma designs.

## P1 — Deck parser, renderer and visibility (pure, no DB)
- Add `@marp-team/marp-core` to backend.
- `src/lib/decks/parse.ts`: Marp markdown + slug + theme CSS list → `RenderedDeck { slug, title,
  version, css, slides: Slide[] }`, with `Slide = { index (1-based), kind: 'slide'|'exercise'|'dashboard',
  html, exercises: Exercise[] }`. Fenced ```` ```exercise ```` blocks are validated with the existing
  `exerciseSchema` (lib/exercises.ts) and rendered as `<div data-exercise="k"></div>`. A slide with ≥1 such block
  is `kind:'exercise'`. A `dashboard` slide (empty html) is inserted after each exercise slide.
  Exercise ids are deterministic: first 12 hex chars of sha256(`${slug}:${slideOrdinal}:${k}:${canonical JSON}`).
  Invalid JSON or schema errors → `DeckError` naming the slide number and the reason (deck rejected).
- Themes: register every CSS file passed in (content starting with `/* @theme name */`) via marp's themeSet.
- Relative image src/url() in slide html → `${assetBase}/<path>` (assetBase is a parameter). Absolute/http URLs untouched.
- `src/lib/visibility.ts`: `visibleSlides(deck kinds, {mode:'live', maxReached, runningSlide|null})` and
  `{mode:'review', maxSlide}` → sorted index list, exactly per the spec table (dashboard never visible).
- Pilot fixture: `backend/fixtures/decks/` with `themes/spengergasse.css` (copy of
  `/Users/mf/git/SPG/_teaching/slides/resources/marp-theme.css`) and `decks/06-tdd-first/deck.md` + `meme.jpg`.
  Source: `git -C /Users/mf/git/SPG/_teaching/slides show 7f58a80^:POS/3xHIF/06_TDD_FIRST/06-tdd-first.md`;
  bring over the content of the current `06-tdd-first.adoc` where they differ (the adoc is newer). Add two exercise slides:
  after "The TDD Cycle: Refactor" (one mc on the order of the cycle + one parsons putting a red→green→refactor
  FizzBuzz step in order) and after "Isolated Tests" (one mc on FIRST + one text answer "Which FIRST letter
  is violated when a test needs a running database?" accepted: Fast, F).
- Tests (`tests/decks_parse.test.ts`, `tests/visibility.test.ts`): slide split, title from front matter/first heading,
  exercise extraction and ids are stable across re-parse, dashboard insertion, invalid exercise rejected with slide number,
  image rewrite, theme applied, pilot fixture parses. Visibility: table-driven cases incl. slide 1 rule, maxReached after
  going back, running exercise slide, skipped slides, review range, dashboards never visible.
- Acceptance: all of the above tests pass, lint clean, no DB usage in these modules.
- Files: backend/package.json, src/lib/decks/*, src/lib/visibility.ts, fixtures/**, tests/decks_parse.test.ts, tests/visibility.test.ts

## P2 — Migration 0005 and presentation data layer
- New migration `0005_presentations.ts` (don't edit 0001–0004): drop `answers`, `exercise_runs`, `participants`,
  `sessions`, `exercise_sets` (order respecting FKs), create per spec: `presentations`, `participants`, `exercise_runs`,
  `answers`, `review_codes`. `presentations.live_code` unique; `review_codes.code` unique; temporary tables cascade from
  `presentations`. Answers keyed (run_id, participant_id, exercise_id) unique.
- `src/lib/presentations.ts`: create (generates live code via lib/access_code.ts), findByLiveCode, findForTeacher,
  goto(slide) → updates current_slide, max_reached = GREATEST, bumps rev; touch(last_activity_at); end (delete row);
  expireStale(now, 12h).
- Rework `src/lib/participants.ts`, `src/lib/answers.ts` onto presentations (keep behaviour: name cleaning, hashed token,
  heartbeat, kick). Runs: open/close/reveal per (presentation, slide); `rev` bumps on every state change visible to students.
- `src/lib/review_codes.ts`: create(teacher, slug, maxSlide, label), findActive(code), list(teacher), revoke.
- Delete sets/sessions code: `lib/sets.ts`, `lib/sessions.ts`, `routes/sets.ts`, `routes/sessions.ts`, the student routes
  that depend on sessions (stub `routes/student.ts` down to nothing mounted if needed; P4 rebuilds it), and their tests.
  Keep `lib/exercises.ts`, `lib/grading.ts`, `lib/shuffle.ts` and their tests. `exerciseSeed` takes a presentation id.
- Tests: migration applies on a fresh DB and on a DB at version 4 with data; data-layer tests for every function above
  (max_reached never decreases, rev bumps, end cascades, expiry, review code revoke).
- Files: src/db/migrations/*, src/lib/{presentations,participants,answers,review_codes}.ts, removed files, app.ts, tests/*

## P3 — Deck repository service and teacher deck routes   (after P1+P2)
- Config: `DECKS_DIR` (required), `DECKS_GIT_SSH_COMMAND` (optional). `.env.example` points at `fixtures/decks`.
- `src/lib/decks/repo.ts`: scan `decks/*/deck.md`, version = `git log -1 --format=%H -- decks/<slug>` (fallback: content
  sha256 when not a git checkout), cache RenderedDeck per (slug, version), keep last good version if a re-parse fails,
  report errors per deck. `sync()` = `git pull --ff-only` (no-op outside git), then rescan.
- Routes: `GET /api/teacher/decks` → [{slug, title, slideCount, version, error?}], `POST /api/teacher/decks/sync`;
  public `GET /api/decks/:slug/assets/*` serving files under `decks/<slug>/` only (reject `..`, absolute, symlinks
  escaping, and `deck.md` itself), with cache headers.
- Tests incl. path traversal attempts and a temp git repo for version/sync.

## P4 — Live presentation API   (after P3)
Teacher: create/get/goto/exercise start|close|reveal/kick/end exactly as in the spec "API" section; `GET` returns every
slide html + presence (name + initials, seen ≤10 s) + aggregates for runs (lib/grading.ts `aggregate`). Student: join (live code
or review code), state with ETag/304 (heartbeat), deck-css, slide/:i (403 `SLIDE_LOCKED` unless visible), answers
(all exercises of the running slide in one request, only while open). Public exercise views only (`publicView`). Tests cover
success criteria 2–6 from the spec.

## P5 — End presentation, review codes, expiry   (after P4)
`POST …/end` with review range, teacher review-code list/revoke, `GET /api/review/:code`, an expiry sweep on an interval
in index.ts (not in tests). Tests for spec success criterion 6.

## P6 — create-exercise-json skill update   (after P1)
Update `.claude/skills/create-exercise-json` to output `exercise` fenced blocks for Marp decks (example + validator).

## P7–P10 — Frontend (after the Figma designs are approved; detailed later)
P7 teacher: deck list + sync + start. P8 teacher: presentation view (stage, initials, controls, dashboard slide,
end dialog), management view, review codes. P9 student: join + live viewer + exercise slide + read-only past exercise.
P10 student: review viewer + PDF print route; teacher PDF.

## Notes from reviews

- P1 (merged): `parseDeck({slug, markdown, themes, assetBase, version}) → RenderedDeck`, `DeckError(message, slide?)`.
  `Slide.exercises` still contain solutions → always map through `publicView` before sending to students.
  `data-exercise="k"` is the 0-based index into `slide.exercises`. Exercise ids hash the *source* slide ordinal
  (before dashboards), so they are stable across dashboard insertion. Exercise JSON uses the real schema
  (`correctIndex`, `accepted`, `solution`, `redHerrings`). Marp runs with `html: true` (teacher repo is trusted).
  Marp CSS is scoped to `div.marpit > section` — viewers must wrap slide html in `<div class="marpit">`.
  `visibleSlides(kinds, ctx)` / `isSlideVisible(kinds, ctx, i)` in `src/lib/visibility.ts`.
- P2 (merged): libs `presentations.ts` (create/find/requireForTeacher/goto/bumpRev/touch/endPresentation/expireStale),
  `participants.ts` (joinPresentation, findParticipantByToken, heartbeat, listParticipants → {name, initials, online},
  kickParticipant), `answers.ts` (runs: startRun/closeRun/revealRun/findOpenRun/runsForPresentation; answers:
  upsertAnswer/ownAnswers/answersForExercise/answerCounts), `review_codes.ts`. Live and review codes share one
  namespace (`codeTaken`). One open run at a time (409 RUN_ACTIVE), a slide can't be restarted (409 RUN_EXISTS).
  `goto` doesn't know the slide count → the route must bound it by the deck. Answers don't bump `rev` → the student
  state ETag must combine `rev` with the participant's own answer state (e.g. `${rev}-${ownAnswerCount}`),
  otherwise "answer received" never shows. Student heartbeats don't touch `last_activity_at`; teacher polls should.
  `upsertAnswer` trusts the caller: the route checks run open + participant belongs to presentation + exercise id
  belongs to the running slide.

## Frontend tasks (designs approved 2026-11-29)

Figma file key `IIYNY7PYqcsWEPXcY57CAP`, page "Screens – Presentations". Look at frames with the Figma MCP
`get_screenshot` tool (fileKey + nodeId, enableBase64Response:true) — read-only, never modify the Figma file.
Tokens and text styles: `.scratch/plans/design-tokens.md`. Component specs: Figma page "Components"
(Button 40:36, Badge 40:55, Text field 41:18, MC option 41:49, Parsons line 41:110, Result row 42:67,
Participant row 42:78, Exercise row 42:121, Avatar initials 50:66, Deck slide 50:65).

Frames:
- Teacher: P1 Decks 51:521 · P2 Control panel 51:566 · P3 End dialog 54:110 · P4 Review code created 54:218 · P5 Review codes 51:701
- Presenter (projector window, opened from the control panel): 01 Title + join 55:277 · 02 Content 55:332 ·
  03 Exercise ready 55:389 · 04 Exercise running 55:534 · 05 Results closed 55:678 · 06 Results revealed 56:567
- Student: P1 Name + remember 57:606 · P2 Viewer up to date 57:640 · P3 Browsing back 57:702 · P4 Exercise answering 57:753 ·
  P5 Exercise results 57:849 · P6 Review mode 57:954 · P7 Desktop viewer 58:794 · P8 Ended 58:856

Design notes the frames don't show: option labels in result rows wrap, never truncate. Exercise and results slides are
rendered by our Svelte components inside the 16:9 slide box (white, the deck theme's h2 look), not by Marp.
Marp slides render as `<div class="marpit">{html}</div>` with the deck CSS injected once; scale the 1280×720 section
with CSS `transform: scale()` to the container width (ResizeObserver), keeping 16:9.

## P7 — Design foundation (teacher + student)
Tokens as CSS custom properties in both `app.css` (identical block, comment "keep in sync"), fonts via @fontsource
(Atkinson Hyperlegible Next + Mono; check the exact package names on npm), remove Inter/JetBrains. Restyle/introduce
shared components to match Figma: Button (Primary/Secondary/Danger/Ghost × M/L, optional icon), Badge (tones),
TextField, Avatar (initials), Checkbox. Teacher shell: sidebar nav "Decks" (/decks) and "Review codes" (/review-codes),
`/` redirects to /decks; delete the sets and sessions pages and their API client code (backend no longer has them).
Student: delete the old session page; keep the code-entry page restyled. `npm run check` and `npm run build` pass in both apps.

## P8 — Teacher: decks, control panel, presenter view, end, review codes   (after P4 + P7)
## P9 — Student: join, live viewer (mobile + desktop), exercise slides, ended   (after P4 + P7)
## P10 — Review mode + PDF print routes (student + teacher)   (after P8 + P9)
- P4+P5 (merged): response types in `backend/src/lib/api_types.ts` — mirror them in the frontends' `types.ts`.
  Teacher: `/api/teacher/presentations` (POST /, GET /:id/deck [ETag], GET /:id [poll], POST /:id/goto,
  /:id/exercise/{start,close,reveal}, /:id/participants/:pid/kick, /:id/end), `/api/teacher/review-codes`.
  Student: `/api/student/lookup`, `/join`, `/p/:code/{state [ETag, heartbeat], deck-css, slides/:i, answers}`.
  Public: `/api/review/:code`. Unknown token / ended → 410 PRESENTATION_ENDED, kicked → 403 KICKED,
  locked slide → 403 SLIDE_LOCKED. A started exercise slide stays visible while the teacher is on it (close/reveal).
  Distributions only for closed/revealed; `correct` flags only when revealed.

## P11 — Fixes from the conductor's end-to-end run (2026-11-29, Chrome, pilot deck)
Verified working: join via ?code=, remember-me, gating (teacher on 7 → student 1–6, server 403 on 7/8), forced jump,
answer, close (neutral bars), reveal (projector + own verdict), end with review code, data deleted, no console errors.
- F1 Presenter view drops key presses while a goto request is in flight (6× → only 1 step). Keep a local target
  index, update the stage optimistically, coalesce: send goto for the latest target, ignore stale responses.
- F2 Student "Look up — slide N is on the projector" is wrong when the teacher is on a slide the student can see
  (slide 1, a running/closed exercise slide, or after going back). Add `projectorSlide` (= currentSlide) to
  StudentState (backend + types + test); show the locked item/note only when projectorSlide isn't visible, with its number.
- F3 Results slide: an exercise nobody answered shows "0 of 1 fully correct · 0%". Per-exercise answered counts must
  be used; with 0 answers show "No answers".
- F4 Projector exercise slide: the "2 exercises"/"Answer now" badge overlaps the deck theme's logo (top right). Move it
  out of the logo area (e.g. under the heading, left-aligned).
- F5 Teacher sidebar: "Decks" should stay active on /presentations/*.

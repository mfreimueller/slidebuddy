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

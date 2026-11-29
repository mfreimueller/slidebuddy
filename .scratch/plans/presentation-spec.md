# Spec: SlideBuddy Presentations

Status: draft for review · 2026-11-29

## Objective

Turn SlideBuddy into a presentation tool. The teacher presents a Marp deck from the
teacher app. Students join with a QR code or short code and follow the deck on their
own devices, but **the teacher's progress gates what they can see**. Exercises become
part of the deck: an exercise slide holds one or more exercises, the teacher starts it,
and students are pulled onto it. Results are only kept while the presentation runs.
After the lesson, the teacher hands out a revocable review code (e.g. via Moodle) that
unlocks a chosen range of the deck, with exercise and dashboard slides hidden.

### Users and stories

- **Teacher** writes decks locally in VS Code (Marp extension) inside a private GitHub
  repo, pushes, and presses "Sync" in the teacher app.
- **Teacher** starts a presentation of a deck, shows the QR code/code on the title
  slide, and moves through the slides with the keyboard. Initials of the connected
  students appear in the top-right corner (Mitarbeit). Full names are only shown in
  the management view.
- **Teacher** reaches an exercise slide and presses "Start". Students are pulled onto
  it. Next comes an automatic dashboard slide with anonymous aggregates (no names, ever).
- **Teacher** presses "End presentation". They optionally get a review code for
  "whole deck" or "up to the current slide" to paste into Moodle.
- **Student** enters a code and a self-chosen name (optionally remembered in the
  browser) and browses all unlocked slides freely.
- **Student** with a review code browses and exports to PDF the unlocked, non-exercise
  slides, without a name.

### Visibility rules (the core invariant)

Slides are numbered 1..N **including** the auto-inserted dashboard slides.
`maxReached` = the highest slide the teacher has been on in this presentation (it never
decreases).

| Mode | Student may see slide *i* if |
|---|---|
| Live | (`i == 1` **or** `i < maxReached` **or** *i* is the exercise slide that is currently running) **and** *i* is not a dashboard slide |
| Review | `i <= code.maxSlide` **and** *i* is neither an exercise slide nor a dashboard slide |

Dashboard slides are never visible to students, in any mode. They're projector only.

- The current slide is never visible to students, except slide 1 and a running exercise slide.
- Jumping ahead (3 → 15) unlocks 1–14, including skipped exercise slides. Their content
  becomes visible, but they can't be answered unless they were started.
- When an exercise starts, every student view switches to it. There's no follow mode
  otherwise.
- The server enforces the rule. A non-visible slide returns 403 and is never sent.
- Images and other deck assets are public. Only slide HTML is gated.

## Architecture

```
private GH repo (decks) ──git pull──▶ Uberspace: backend (Hono + MySQL)
                                        │  renders Marp → per-slide HTML (cached by commit)
                                        │  serves teacher app (static)
                                        ▼
                      GH Pages: student app (static shell, polls the API)
```

### Deck repository

Cloned once on the server (read-only deploy key) to `DECKS_DIR`. Expected layout:

```
themes/
  spengergasse.css     # /* @theme spengergasse */, registered with Marp
decks/
  <slug>/              # slug = stable deck id, [a-z0-9-]+
    deck.md            # Marp markdown, front matter: marp: true, title, theme …
    images/…           # any assets, referenced relatively: ![](images/x.png)
```

- **Sync**: `POST /teacher/decks/sync` runs `git pull --ff-only`, then re-parses all
  decks. A deck that fails to parse is listed with its error and can't be started.
  Running presentations keep their last good version.
- **Deck version** = the commit SHA of the last change under `decks/<slug>/`. Rendered
  output is cached in memory per (slug, version).
- **Editing during a lesson** is allowed. Students see the new version on their next
  poll (`deckVersion` changes). The slide index stays the reference, so inserting slides
  shifts what's unlocked. That's acceptable for v1 typo fixes.
- v1: one repo per server (env `DECKS_REPO`), visible to every teacher account.

### Deck format

Standard Marp. One extension, a fenced `exercise` block holding today's exercise JSON
(the same schemas as `lib/grading.ts`):

````md
---
## Quick check

```exercise
{ "type": "mc", "title": "Loops", "question": "…", "options": [ … ], "correct": [1] }
```

```exercise
{ "type": "parsons", … }
```
````

- A slide with ≥1 `exercise` block is an **exercise slide**. Students answer all its
  exercises at once and submit them together.
- After every exercise slide, the parser inserts a **dashboard slide** (virtual, no markdown).
- Rendering: `@marp-team/marp-core` with a markdown-it rule that replaces each
  `exercise` fence with `<div data-exercise="k"></div>`. The viewer mounts the Svelte task
  components there. Solutions (`correct`, …) are stripped before anything goes to students.
- Relative image URLs are rewritten to `/api/decks/<slug>/assets/<path>`, served from the
  clone with path-traversal protection.
- Math: Marp's built-in MathJax (SVG output, no font hosting). Code: built-in highlight.js.

## Data model (MySQL)

Everything except `teachers` and `review_codes` is temporary and deleted when a
presentation ends or expires (12 h without activity).

| Table | Columns (main) |
|---|---|
| `teachers` | unchanged |
| `presentations` | id, teacher_id, deck_slug, live_code, current_slide, max_reached, rev, status (`live`), started_at, last_activity_at |
| `participants` | id, presentation_id, name, token_hash, last_seen_at, kicked |
| `exercise_runs` | id, presentation_id, slide, phase (`open`/`closed`/`revealed`), opened_at |
| `answers` | run_id, participant_id, exercise_key, payload, score, correct |
| `review_codes` | id, teacher_id, deck_slug, code, max_slide, label, created_at, revoked_at |

Ending a presentation deletes its row; the other temporary tables cascade. Decks themselves
aren't in the database. They come from the repo.

## API (sketch)

Student (live), token from join:
- `POST /student/join` `{code, name}` → `{token, kind:'live'}`, or `{kind:'review'}` for a review code
- `GET /student/p/:code/state` (ETag = `rev`; 304 if unchanged; also the presence heartbeat) →
  `{rev, deckVersion, slideCount, visible:number[], kinds:('slide'|'exercise'|'dashboard')[], running: {slide, phase, exercises, myAnswers} | null, status}`
- `GET /student/p/:code/deck-css?v=` (cacheable)
- `GET /student/p/:code/slides/:i?v=` → `{html}` or 403
- `POST /student/p/:code/answers` `{slide, answers:[{key, payload}]}`

Student (review), no token:
- `GET /review/:code` → `{title, css, slides:[{index, html}]}`, only the visible ones (also feeds the PDF print)

Teacher:
- `GET /teacher/decks`, `POST /teacher/decks/sync`
- `POST /teacher/presentations` `{deck}` → `{id, liveCode}`
- `GET /teacher/presentations/:id` → all slides, presence (initials and names), aggregates for the dashboard slide
- `POST /teacher/presentations/:id/goto` `{slide}` (bumps `rev`, updates `max_reached`)
- `POST /teacher/presentations/:id/exercise/{start|close|reveal}`: the existing open → close → delayed-verdict flow
- `POST /teacher/presentations/:id/end` `{review: 'none'|'all'|'current', label?}` → `{reviewCode?}`
- `GET /teacher/review-codes`, `DELETE /teacher/review-codes/:id` (revoke)

Polling: students every 2 s and teacher every 2 s, with the ETag. Presence is
"seen within the last 10 s".

## Frontends

- **Teacher app**: deck list + sync, presentation view (fullscreen, ←/→ keys,
  initials top right, QR code/code overlay on slide 1, Start/Close/Reveal on exercise slides,
  dashboard slide with aggregates, End dialog with review range select and copy button),
  management view (full names, kick), review-code list (revoke), "Export PDF" (whole deck).
- **Student app**: join (code + name, "remember me"), deck viewer (unlocked slides,
  locked placeholder for the rest, forced switch to a running exercise), review viewer,
  "Export PDF" in review mode.
- **PDF**: a print route that renders the allowed slides at 1280×720 with
  `@page { size: 1280px 720px; margin: 0 }` and calls `window.print()`. No server-side Chrome.

## What gets removed

Exercise sets (`lib/sets.ts`, `routes/sets.ts`, set pages, JSON import) and sessions
(they become presentations). There's no real data, so old tables can be dropped.
`.claude/skills/create-exercise-json` gets updated to produce `exercise` blocks or whole decks.

## Tech stack

Existing: Hono, zod, mysql2, SvelteKit (adapter-static) ×2, vitest.
New: `@marp-team/marp-core` (backend), `git` CLI on the server (present on Uberspace).

## Commands

```
docker compose up -d
cd backend && npm run dev | npm test | npm run lint
cd teacher && npm run dev | npm run check | npm test
cd student && npm run dev | npm run check | npm test
```

Local dev: `DECKS_DIR` points at a local folder with `decks/…`. Sync becomes a no-op
when the folder isn't a git checkout.

## Code style

As in the current code: Hono routers per area, zod schemas at the edge, `AppError(status,
CODE, message)`, small `lib/` modules taking `db` as a parameter, comments that explain *why*.

## Testing strategy

- **Unit (vitest)**: visibility function (table-driven, all rules above), deck parser
  (slide split, exercise extraction, dashboard insertion, solution stripping, invalid JSON),
  asset path guard.
- **Integration (vitest + MariaDB, existing helpers)**: gated slide endpoint (403 for
  current/ahead), ETag/304, start → forced exercise → answers → aggregates, end deletes
  temporary data, review code range + revocation.
- **Frontend**: `npm run check` and a manual run through a sample deck in `backend/fixtures/decks/`.

## Boundaries

- Always: enforce visibility on the server; never send solutions to students; keep names
  out of every projector-facing view (initials only); run tests and lint before commits.
- Ask first: new dependencies beyond Marp; changes to auth/mail; anything that stores
  student data beyond the end of a presentation.
- Never: commit the deploy key or `.env`; store answers or attendance after "End"; serve
  repo files outside `decks/<slug>/` via the asset route.

## Delivery workflow

Implementation is done by Sonnet agents. The conductor (Opus) writes the tasks, dispatches
them, and reviews every result before it's merged. That means:

- Each task in `.scratch/tasks/` stands on its own: the spec sections it implements, the
  files it touches, acceptance criteria, and the exact verify commands. Agents start cold.
- One task = one branch = one agent. Tasks that touch the same files never run in parallel.
- Review gate per task: read the diff against the spec, run tests, lint and check myself,
  check the visibility and no-names invariants explicitly, then merge or send it back
  with concrete findings.
- Load-bearing parts (visibility function, deck parser, solution stripping) come first,
  with tests, so later agents build on reviewed foundations.

## Success criteria

1. A deck pushed to the repo appears in the teacher app after "Sync"; a broken deck shows its error.
2. While the teacher is on slide 7, a student can fetch slides 1–6 and gets 403 for 7+;
   on slide 1 the student sees slide 1.
3. Going back to slide 3 keeps 1–6 visible.
4. Starting an exercise moves every connected student to it within one poll (≤ 3 s).
   Submitting answers updates the dashboard slide, which never shows names.
5. The top right of the presentation shows initials of the students seen in the last 10 s.
6. "End presentation" deletes participants, runs and answers, and optionally returns a review code.
   The review code shows exactly slides ≤ N without exercise and dashboard slides, and stops
   working after it's revoked.
7. "Export PDF" produces one page per allowed slide, with highlighted code and rendered math.

## Resolved decisions (2026-11-29)

1. Dashboard slides are **projector only**. They're never visible on student devices, in
   any mode.
2. A passed exercise slide shows the student's own answers and verdict read-only until the
   presentation ends.
3. PDF export (teacher and student) contains **neither** exercise nor dashboard slides.
4. The old migrations have been applied on a server, so add a new migration `0005` that
   drops the old set/session tables and creates the new ones. Existing migrations stay
   untouched.
5. Screens are designed in Figma first (file "SlideBuddy UI", "Back-row legible"
   direction), then implemented. The conductor approves the designs.

## Pilot deck and themes

- The pilot deck is POS/3xHIF/06_TDD_FIRST from `/Users/mf/git/SPG/_teaching/slides`. Its
  Marp source still exists in that repo's history (`git show 7f58a80^:POS/3xHIF/06_TDD_FIRST/06-tdd-first.md`).
  Later edits to the `.adoc` are merged back into it by hand, and a few `exercise` blocks are
  added. It lives in `backend/fixtures/decks/decks/06-tdd-first/` for development and tests.
- The deck repo gets a top-level `themes/` folder. Every `*.css` file there that starts with
  `/* @theme <name> */` is registered with Marp, starting with the Spengergasse theme from
  `resources/marp-theme.css`.
- Migrating the other decks (AsciiDoc → Marp) is the teacher's job after the pilot. The
  slides repo's `scripts/marp_to_adoc.py` documents the mapping to reverse.

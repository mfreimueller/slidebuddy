# Phase 4 — The core loop: open → answer → close

Plan: `.scratch/plans/slidebuddy-plan.md`. Teacher opens exercises one at a
time; students answer (re-submit until close, latest counts); server grades;
students see "answer received" only — verdict + distribution appear when the
teacher closes. Dashboard aggregate-only by default, per-student behind a
toggle (Mitarbeit).

## Design decisions

- `exercise_runs` table: one run per (session, exercise), opened_at/closed_at.
  Each exercise opens **once**; opening requires running session and no other
  active run. `sessions.current_exercise_id` points at the last opened run
  (stays after close for the review moment).
- `answers`: UNIQUE(session, exercise, participant) → upsert, latest counts.
  Stores raw payload + server-computed `score` (0..1; mc/text are 0|1,
  parsons = share of exact-position slots, ParsonXam semantics).
- Grading registry `lib/grading.ts`: per type — answer payload schema,
  `grade`, `aggregate`, `publicView` (never leaks correctIndex/accepted/
  solution order). Parsons lines shuffled with a seeded Fisher-Yates
  (seed = hash(sessionId:exerciseId)); public line ids are shuffled positions.
- Distribution is served only for a **closed** current exercise; while active
  the dashboard shows answered counts only (no bandwagon effect).
- Student state: `exercise` (public view + phase) and `answer`
  ({submittedAt}; score/correct only once closed).

## Tasks

- [x] **T4.1 Migration + grading registry**
  - `0004_answers_and_runs`, `lib/shuffle.ts` (ParsonXam copy + string seed),
    `lib/grading.ts` (payload schemas, grade, aggregate, publicView),
    `lib/answers.ts` (upsert, list per exercise, own answer), run helpers.
  - Tests: grading per type incl. parsons partial credit + herrings, text
    normalization, publicView leaks nothing, shuffle stability, aggregates.

- [x] **T4.2 Teacher open/close + dashboard API**
  - POST /:id/open, POST /:id/close; GET /:id extended with exercise states,
    answered counts, closed distribution, per-student answers.
  - Tests: open/close transitions (double open 409, open while active 409,
    close without active 409), snapshot exercise ids, counts, distribution
    only when closed.

- [x] **T4.3 Student answer API + state**
  - POST /student/sessions/:code/answer (current + active only, type match,
    zod payload, re-submit upsert); state returns public exercise + own
    answer, verdict only when closed.
  - Tests: answer while active, re-submit latest counts, wrong exercise /
    closed / lobby rejected, no verdict before close, no solution leak.

- [x] **T4.4 Student task UI**
  - `svelte-dnd-action`; McTask, TextTask, ParsonsTask components; /session
    renders active task, "answer received" + change-until-closed, closed →
    own verdict screen; polling continues.
  - Accept: check + build clean (incl. BASE_PATH).

- [x] **T4.5 Teacher dashboard UI**
  - Session page: exercise list with state badges + Open/Close, live
    answered count while active, aggregate panel when closed (mc bars,
    text groups, parsons average), per-student toggle (default hidden).
  - Accept: check + build clean.

- [x] **T4.6 Phase verification**
  - All tests green, builds clean, live smoke: open → two students answer →
    re-submit → close → verdicts + distribution → open next. Checklist.
  - Verified live (session ZEBW94): mc active → answered=2 with distribution
    null and no student verdict; re-submission replaced (no duplicate);
    close → distribution with correct option marked + student verdict;
    text " post " normalized → correct; parsons perfect public order → 1.0;
    all three exercises closed in sequence. 97 backend tests green; both
    SPAs check + build (incl. BASE_PATH).
  - Gotcha: ParsonsTask copies `lines` once via untrack — polling must never
    reset the order the student is dragging.

# Spec: exercises for self-study in review, current slide in live view

Status: draft 2026-12-08 (requested by the teacher that day). Source of truth for these two features.

## 1. Exercises for self-study in review

### 1.1 What it does

After a session, students review the unlocked slides of a deck (course deck or review code). Today review hides
every exercise slide. From now on, review shows the unlocked exercise slides too, as **self-study**: the student
answers, taps **Check**, and sees right/wrong and the correct answer. Nothing is sent to or stored on the server;
there is no tracking.

Live presentations do not change: there, exercises are graded on the backend and solutions are only sent once the
teacher reveals (`routes/student.ts`, unchanged).

### 1.2 Scope

- Applies to both review sources: course decks (`GET /student/courses/:id/decks/:slug`) and review codes
  (`GET /review/:code`).
- Public decks (`/d/:publicId`) stay as they are (exercises read-only, no solutions).
- **PDFs never contain exercises.** One deck and "All as PDF" print only plain slides, exactly as today
  (`docs/spec-student-pdf.md`). `openSlides` / `totalOpenSlides` and the PDF button rules keep counting plain slides only.
- Dashboard slides stay hidden in every mode.

### 1.3 Visibility

`visibleSlides` in review mode: `kind === 'slide' || kind === 'exercise'`, `i <= maxSlide`, never dashboards.
The per-slide endpoint `GET /student/courses/:id/decks/:slug/slides/:i` follows the same rule.

Known and accepted: solutions are sent to the client. Anything unlocked can be read with dev tools. Unlocking is
the teacher's decision; a teacher who manually unlocks past what was presented also hands out those solutions.
The teacher's unlock UI gets a short hint: "Unlocked exercises are shown to students with their solutions."

### 1.4 API

`ReviewResponse.slides` items become:

```ts
| { index: number; kind: 'slide'; html: string }
| { index: number; kind: 'exercise'; html: string; exercises: PublicExercise[]; solutions: Record<string, ExerciseSolution> }
```

- `exercises` use `publicView` as in live; `solutions` use the same shape as live (`ExerciseSolution`, keyed by the
  public exercise id). `open` exercises have no entry in `solutions`.
- `solutionOf` moves from `routes/student.ts` to `lib/grading.ts` (shared, unchanged behaviour).
- Ids and Parsons seeds are derived with `publicExerciseId` / `exerciseSeed` from a review key: for course decks
  `review:course:<courseId>:<slug>`, for review codes `review:code:<reviewCodeId>`. Stable per source, so the
  shuffle does not change between visits. (No secrecy needed: the solution is in the same response.)
- Older clients ignore `kind`; the student app must treat a missing `kind` as `'slide'`.

### 1.5 Checking in the app (student)

The comparison lives in a small pure module in the student app (`lib/selfcheck.ts`), unit-tested, mirroring
`backend/src/lib/grading.ts`:

- **mc**: correct iff the chosen index equals `correctIndex`. After Check, the correct option is marked, a wrong
  choice is marked wrong.
- **text**: normalise like `normaliseTextAnswer` (trim, collapse spaces, case-fold unless `caseSensitive`) and
  compare against `accepted`. The review solution therefore carries `caseSensitive` too:
  `{ type: 'text'; accepted: string[]; caseSensitive?: boolean }` (optional field; live keeps sending it or not,
  the live client ignores it). After Check, show the first accepted answer ("Correct answer: …").
- **parsons**: same semantics as `grade`: slot k is right when the placed line's `code` and `indent` equal those of
  the line `solution.order[k]` (look both up in `lines`), so identical lines are interchangeable and herrings fail
  their slot. Correct iff every slot is right; lines after the last slot are not graded (the board holds
  all lines, unused herrings end up there), exactly as live grading. After Check, use the existing Parsons
  reveal display.
- **open**: no Check. A "Done" button only, no verdict, no sample answer.
- **Show solution** without answering: available, one tap, same display as after a wrong Check.
- **Try again** resets the exercise. State lives in component state only; leaving the slide may reset it
  (no localStorage, no server).

UI reuses `ExerciseSlide` / `McTask` / `TextTask` / `ParsonsTask` / `Verdict` with a new self-check mode (next to
the existing `readOnly`). The review slide list shows exercise slides with their type as eyebrow, like live.
The print pages filter `kind === 'exercise'` out.

### 1.6 Acceptance

1. Course deck unlocked to slide 8 with an exercise on slide 5: review lists slide 5, the student can answer,
   Check shows the verdict and the solution; no request is sent on Check.
2. Same for a review code.
3. One-deck PDF and "All as PDF" contain no exercise slide; PDF button visibility unchanged.
4. Live exercise responses unchanged: no `solutions` before reveal (existing tests keep passing).
5. `visibility.test.ts`: review mode includes exercises ≤ maxSlide, never dashboards.
6. `selfcheck.ts` table tests for all four types, including text normalisation and Parsons with indent.

## 2. Current slide in the live view (per course)

### 2.1 What it does

A per-course switch **"Students see the current slide"** (default off). Off: today's rule, students see up to
slide n−1 while the teacher is on slide n. On: students also see slide n, live.

Live only. Review and the unlock after the session (`raiseUnlockedTo(maxReached)`) do not change.

### 2.2 Rule

`VisibilityContext` live gets `showCurrent: boolean`. With it on, a plain slide is visible when
`i <= maxReached` (instead of `<`). Exercise slides keep their rule: visible at `maxReached` only while their run is
open (`runningSlide`), so a question never shows before the teacher starts it. Dashboards stay hidden.
`maxReached` (not `current_slide`) stays the reference: going back does not hide anything.

Presentations without a course: `showCurrent = false`.

### 2.3 Storage and API

- Migration: `course_codes.live_show_current TINYINT(1) NOT NULL DEFAULT 0` (same place as `name_signin_approval`).
- Course detail carries `liveShowCurrent: boolean`; `PUT /courses/:id/live/show-current { enabled: boolean }` → 204
  (course teachers; archived course 409), same pattern as `name-signin/approval`.
- Read at request time: every place that builds a live context passes the course's value
  (`routes/student.ts` state and slide, `routes/presentations.ts` `studentVisible`). Changing it during a running
  presentation applies on the students' next poll.

### 2.4 Teacher UI

A toggle in the course settings next to the name sign-in approval toggle, with one line of help:
"Off: students see a slide once you move on. On: students see the slide you are on."
Both languages (de/en).

### 2.5 Acceptance

1. `visibility.test.ts`: with `showCurrent` the slide at `maxReached` is visible; an exercise at `maxReached`
   is visible only when running; dashboards never; without the flag behaviour is unchanged.
2. Course with the switch on: the student fetches slide n while the teacher is on n (200); with it off, 403.
3. Teacher presenter view's `studentVisible` matches what students get.
4. Toggle persists, 409 on archived courses, forbidden for non-course teachers.

## 3. Docs to update

`docs/api-contract.md` (review response, new endpoint, course detail field), `docs/spec-courses.md` (setting),
`docs/spec-student-pdf.md` (note: review now has exercises, PDF still does not).

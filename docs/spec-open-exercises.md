# Spec: open (ungraded) exercises

Status: approved by the teacher on 2026-11-29. Source of truth for the `open` exercise type.

## 1. Goal

Teachers sometimes want students to research something, discuss with their buddy, or write a
free-form answer that has no right or wrong. SlideBuddy gets a fourth exercise type, `open`,
that is never graded, shows the teacher every answer **with the student's name**, and shows the
plenary an **anonymous answer wall** on the projector.

## 2. Deck format

````md
```exercise
{
  "type": "open",
  "title": "Research: records vs. Lombok",
  "prompt": "Find out with your buddy when you would still use Lombok instead of a record.",
  "input": "text"
}
```
````

| Field | Rules |
|---|---|
| `type` | `"open"` |
| `title` | Same rule as the other types (required, max 120). |
| `prompt` | The task text. Required, 1 to 2000 characters (trimmed). |
| `input` | `"text"` (default): students write a free-form answer. `"none"`: discussion only, students tap **Done**. |
| `placeholder` | Optional, max 120 characters, hint inside the text area (`input: "text"` only; rejected with `"none"`). |

An `open` exercise can share an exercise slide with graded exercises (students submit all
exercises of a slide together, as today).

## 3. Answers

- Payload: `{ type: 'open', text: string }` for `input: "text"` (trimmed, 1 to 2000 characters,
  line breaks kept, CRLF normalised to LF); `{ type: 'open', done: true }` for `input: "none"`.
  A payload that does not match the exercise's `input` is a 400 `VALIDATION`.
- Stored in the existing `answers` table like every other answer (no migration). `score = 1`,
  `correct = 1` so it counts as "answered", but **no UI anywhere** shows right/wrong, a score or a
  percentage for an `open` exercise, and correctness summaries (counts of correct answers, average
  scores) never include `open` exercises.
- Resubmitting while the run is open replaces the answer, as for the other types.
- Participation (course tab, CSV) counts an `open` answer like any other answered run.

## 4. Student app

- Exercise slide: the prompt (whitespace `pre-line`), then
  - `input: "text"`: a multi-line `<textarea>` (placeholder from the deck), character counter near
    the limit (from 1800 on). Empty text = unanswered.
  - `input: "none"`: a **Done** toggle button ("Done" / "Done ✓"); the student can untoggle until
    they submit; submitting with it untoggled leaves the exercise unanswered.
- Type label: "Open question" (`text`) / "Discussion" (`none`).
- After close/reveal and in review: the student sees **only their own** answer (their text, or
  "Marked as done"), never other students' answers, never a correct/wrong badge.
- `GET` student endpoints must never return other participants' `open` answers.

## 5. Projector (dashboard slide after the exercise slide)

- `input: "text"`: an **anonymous answer wall**: one card per answer (text with `pre-line`,
  no names, no timestamps), in submission order, scaled to fit the slide like the existing
  text/chip results (`fitFactor`), with "+ N more" when they do not fit at minimum size. Header
  line: "N answers".
- `input: "none"`: "N of M done" (M = participants present), no list.
- The distribution object sent for `open` (`kind: 'open'`) contains **only texts and counts,
  never names or participant ids** — the projector renders it on a shared screen.
- Reveal: there is nothing to reveal for `open`. If every exercise on the slide is `open`, the
  control panel offers no "Reveal answers to students" action for it; on mixed slides reveal only
  affects the graded exercises.

## 6. Teacher control panel (presentation page)

- While the run is open and after it is closed, the teacher sees each `open` exercise of the
  current/last exercise slide as a list: **student name, answer text** (or "done"), newest first,
  updating with the existing polling. Students without an answer are listed under
  "No answer yet (k)" as names (collapsed by default).
- New teacher-only endpoint, e.g. `GET /api/presentations/:id/open-answers?slide=<n>` (or as part
  of the existing run state, teacher route only), returning
  `{ exercises: [{ exerciseId, title, prompt, input, answers: [{ name, text?, done?, submittedAt }], missing: [name] }] }`.
  Only the presenting teacher (same authorisation as the existing presentation routes) may call it.

## 7. After the lesson

- Course → Participation tab: each lesson column that has `open` answers gets an "Open answers"
  link that opens a dialog listing, per `open` exercise (deck order): title, prompt, then
  name + answer for every student who answered; with a **Download CSV** button
  (`name;exercise;answer;submittedAt`, same CSV conventions as `participationCsv`: UTF-8 BOM, CRLF,
  quoting).
- Backend: `GET /api/presentations/:id/open-answers` without `slide` returns all `open` exercises of
  the presentation; `GET /api/presentations/:id/open-answers.csv` the CSV. Teacher-only, a teacher
  of the presentation's course (or the presenter for ad-hoc presentations).
- Ad-hoc presentations (no course) use the names students typed when joining.

## 8. Tooling and docs

- `backend/src/lib/exercises.ts`: `openExercise` schema in the discriminated union.
- `backend/src/lib/grading.ts`: answer schema, `publicView`, `grade` (always 1 after validation),
  `aggregate` → `{ kind: 'open'; input: 'text' | 'none'; count: number; texts: string[] }`
  (`texts` empty for `none`); `toTeacherDistribution` passes it through.
- `.claude/skills/create-deck-exercises/validate.mjs` and `SKILL.md` (+ `example.md`): the new type,
  its rules and when to use it ("research, discuss with your buddy, opinions: no right answer").
- `docs/api-contract.md`: new payload, distribution kind and endpoints.

## 9. Acceptance criteria

1. A deck with an `open` exercise (both inputs, alone and mixed with mc) syncs; invalid fields
   (missing prompt, unknown input, placeholder with `none`, prompt > 2000) reject the deck with
   the usual `Slide n, exercise m: ...` message, and `validate.mjs` reports the same.
2. A student can submit, resubmit and see their own `open` answer; never others'; no correctness
   UI for `open` in live, closed, revealed or review state.
3. The projector shows the anonymous wall / "N of M done"; the distribution payload contains no
   names (test asserts it).
4. The control panel lists names + answers for the current slide's `open` exercises and the
   students without an answer.
5. The participation tab offers "Open answers" per lesson with a CSV download; another teacher
   (not of that course) gets 403/404.
6. Existing mc/text/parsons behaviour and tests are unchanged; `npm test`, lint and type checks pass
   in `backend`, `student` and `teacher`.

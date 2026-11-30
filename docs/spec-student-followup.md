# Spec: new-slide notice, one exercise per slide, less scrolling

Status: implemented 2026-11-30 (requested and decided by the teacher that day). Source of truth for these features.
Designs: Figma "SlideBuddy UI" (`IIYNY7PYqcsWEPXcY57CAP`), page "Screens – Presentations", frame
"Student – follow-up" (`81:847`): F1 notice desktop 81:848, F2 notice phone 81:900, F3 notice in
fullscreen 81:943, F4 exercise phone 81:960, F5 Parsons reveal phone 81:1035, F6 exercise desktop
81:1110, F7 Parsons reveal desktop 81:1200. Components: "New slide toast" 80:1384, "Parsons result
line" 80:1395.

## 1. Follow the presenter (student live view)

Students see up to the slide before the one on the projector, so `newest = max(visible)`.
On every state update after the first, when `newest` **rises** (`newest > prevNewest`):

1. An exercise run starting pulls the student onto it (existing behaviour, takes precedence).
2. Student was on `prevNewest` and that slide is not an exercise whose run is still open: move to
   `newest` automatically, no notice. (`state.running?.slide` is the open run.)
3. Otherwise, if `current !== newest`: show the notice.

- `newest` unchanged or lower (presenter goes back, a dashboard follows): no new notice.
- The notice stays until the student reaches `newest`, presses the button (goes to `newest`) or
  dismisses it (x). It updates in place when `newest` rises; a dismissed notice comes back at the
  next rise. It never steals focus and never times out. `role="status"`.
- Text (de / en): title "Folie 13 ist da" / "Slide 13 is here", body "Du bist auf Folie 3." /
  "You are on slide 3.", button "Zu Folie 13" / "Go to slide 13" (phone: "Ansehen" / "View"),
  dismiss label "Hinweis schließen" / "Dismiss notice". Numbers as in the slide list.
- Desktop (>= 900px): card 340px wide, fixed bottom right, 24px inset.
- Phone: one row across the full width, fixed to the bottom, 16px inset plus safe-area inset; the
  page gets matching bottom padding and the sticky submit bar (§3) sits above it, so it never
  covers content or controls. A phone in landscape gets a compact row at the bottom right (max 358px).
- Fullscreen and focus view: rendered **inside** the stage element (native fullscreen shows only
  its descendants), above the bottom controls, and it does not fade out with them.
- The logic is a pure, unit-tested function in `student/src/lib/`.

## 2. One exercise per slide

- An exercise slide holds exactly one exercise. Saving (`PUT source`), rendering the editor preview
  and importing treat a second one as an error on that slide:
  `Slide n: only one exercise per slide (found k).`
- **Reading stays lenient.** Snapshots and stored versions with several exercises still render
  (old presentations, archived years); student and teacher views must keep handling k > 1.
- `splitExerciseSlides(markdown)` (backend, pure): every authoring slide with k > 1 top-level
  exercise fences becomes k consecutive slides, in order. Each repeats the slide's first heading and
  its slide-local directives (`<!-- _class: ... -->`); other content before a fence stays with that
  fence (speaker notes with the first), content after the last fence with the last. Everything else,
  front matter and line endings included, stays byte-identical; idempotent.
- **Migration (one-time, code):** for every deck, split `markdown` and `good_markdown`; only if the
  result verifies (renders, at most one exercise per slide, the same exercises in the same order,
  ignoring ids). A deck that does not verify is left as is and logged.
  For a changed deck: `revision`/`good_revision`, slide counts updated; `updated_at`/`updated_by`
  kept; `imported_hash` recomputed if it matched the old content (else left).
  - Old rendered slide numbers map to new ones (an exercise or dashboard slide maps to the **last**
    of its successors). Apply to `course_decks.unlocked_to` and `review_codes.max_slide` wherever
    these are served from the current deck (not from a pinned snapshot).
  - Presentations without `deck_snapshot_id` on a changed deck are pinned to a snapshot of the old
    content first. Snapshots themselves are never changed.
  - Safe to re-run after a crash.
- **Import:** splits before comparing and storing, so re-importing the git decks reports
  "unchanged" after the migration. Pins from git are not split. The report says how many slides were split.
- **Editor:** no "add exercise" on an exercise slide; a slide with several (pasted Markdown) shows
  an error and a button "Auf einzelne Folien aufteilen" / "Split into single slides" (undoable).
- `create-deck-exercises` skill, example and `validate.mjs`: exactly one per slide. Deck docs updated.

## 3. Less scrolling (student exercise slides)

- With one exercise, no "1 of 1" counter: eyebrow is just the type; the slide heading is a small line
  above, the verdict badge sits on the eyebrow row. With several (legacy) the counter stays.
- Submit bar (hint, status, button) is sticky at the bottom while the run is open, on page background.
  On desktop the same bar, in flow.
- MC options: two columns on desktop if every option is at most 60 characters and has no line break.
  Minimum option height 52px, gap 8px. Touch targets stay >= 44px.
- Text is the student's own language; all new strings in both dictionaries.

## 4. Parsons reveal (student)

- Compact lines (min-height 36px, gap 6px, indent kept). Own lines are green with a check if the
  same position of the solution has the same code and indent, else orange with an x (icon has a text
  alternative). Red herrings left after the solution's length are neutral ("nicht gebraucht"). Own lines
  are the submitted answer, never a later draft. Solution lines are neutral.
- Desktop (>= 900px): "Deine Lösung" and "Richtige Lösung" side by side, equal columns.
- Narrower: a two-segment toggle (accessible tablist or radiogroup) showing one at a time, own first.
- "x von y Zeilen am richtigen Platz" stays above. No own answer: only the solution, no toggle.

## 5. Acceptance

1. Rules of §1 covered by unit tests (including open run, presenter back, several slides at once,
   dismissed then risen). 2. Split + migration + slide-number mapping covered by tests, including a
   broken latest revision, pinned snapshots, CRLF, and re-run. 3. Importing the same folder twice
   reports unchanged. 4. All tests, type checks and builds pass in backend, student, teacher.

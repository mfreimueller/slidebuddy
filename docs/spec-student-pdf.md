# Spec: PDF from the course page (student app)

Status: implemented 2026-12-01 (requested by the teacher that day). Source of truth for this feature. Student app only, no backend change.

## 1. What it does

On the course page (`/course?id=…`) a student gets

- per deck: a **PDF** button, without opening the deck first;
- once per course: **"Alle als PDF" / "All as PDF"**, one document with all available decks in course order.

Both use the existing way to a PDF: a print page that opens the browser's print dialog ("Save as PDF"). There is no
server-side PDF and no direct file download.

"Available" is what review serves, minus exercises: unlocked, plain slides only (no exercises, no dashboards), the pinned
version in an archived course. Note: review itself now also lists unlocked exercise slides for self-study
(`docs/spec-self-study-and-live-current.md` section 1); the PDFs, the print pages and `openSlides` / `totalOpenSlides` still
count and print plain slides only. All access checks stay in the existing endpoints.

## 2. Course page

- A deck has something to print when `openSlides !== 0` (undefined, from an older backend, counts as yes). Otherwise
  it has no PDF button.
- The deck card stays one big link to review. The PDF button is a sibling next to it inside the same bordered card,
  never nested in the link (no interactive element inside another). At least 44x44px. Visible text "PDF"; accessible name
  "<title> als PDF" / "<title> as PDF" (contains the visible text). Both have a visible keyboard focus.
- "All as PDF" sits in the row of the review heading, below it when there is no room (phone). Shown when at least
  two decks have something to print (with one, its own button does the same).
- Works at 320px width without horizontal scrolling; long deck titles wrap.

## 3. Print pages

- One deck: `/review/print?course=…&deck=…&from=course`. With `from=course` (and a course source) "Back" goes to
  `/course?id=…`; otherwise to review, as today.
- Whole course: new route `/course/print?id=…`. Loads `GET /student/courses/:id`, then the decks with something to
  print through `fetchReview`, at most 4 requests at a time, keeping the order of the course response. No new title or separator pages:
  the decks follow each other directly. Title `<course name>`, "Back" goes to the course page.
  - While loading: the "preparing" text with progress, `aria-busy`.
  - A deck that answers 404 (removed or locked in the meantime) is left out; so is one without slides. Any other error stops with the
    error text: never a silently incomplete PDF because of a network problem. 429 and 5xx included.
  - Nothing to print: a message and a link back to the course.
  - Signed out, revoked and not found are handled like on the course page (`handleSignedOut`, `isRevoked`, 404).
- The dialog opens once, after fonts and images of **all** decks are ready. `?noprint=1` keeps working.

## 4. Deck CSS of several decks in one document

Decks can have different themes, and each deck's CSS styles `div.marpit > svg > foreignObject > section …`. Printed
together they would restyle each other. So:

- every deck gets its own `<style>` element (an `@import` must stay first in its sheet) and its own class
  `deck-<n>` on its `div.marpit` containers;
- in that deck's CSS every `div.marpit` selector prefix becomes `div.marpit:where(.deck-<n>)` (pure, unit-tested
  function in `deckStyle.ts`; must not touch `div.marpit-foo` or `div.marpitx`). `:where` is required: the scoping must not add
  specificity, or Marp's print rule (`svg` 100vw x 100vh) beats the fixed 1280x720 of `PrintSheet`. Firefox resolves
  those units against A4, so slides shrink into the bottom left corner; Chrome does not show it. Check both browsers;
- CSS still goes through `deckStyleElement` escaping, HTML and CSS through `withApiOrigin` / `withApiOriginCss`;
- the app's own `@page` rule comes last. One deck is the same code path with n = 0.

## 5. Acceptance

1. Two decks with different themes print with their own theme each, one slide per page, in course order.
2. No exercise or dashboard slide in either PDF, nothing beyond `unlockedTo`.
3. `npm run check`, `npm test` and `npm run build` pass in `student/`.
4. de and en texts; the i18n test passes.

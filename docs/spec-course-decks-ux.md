# Course decks: picker filters, row menu, "unlock all"

Status: accepted 2026-12-08. Teacher UI only; no backend or API change.

Scope: `teacher/src/lib/components/course/CourseDecks.svelte` (the "Foliensätze" tab of a course),
plus a component extracted from `teacher/src/routes/(app)/decks/+page.svelte`.

## 1. Filters in the "Foliensatz hinzufügen" dialog

The add-deck picker gets the same filters as the deck list (`/decks`, see `spec-folder-filter-actions.md`):

- **Access chips** (Alle / Eigene / Bearbeitbar / Kurs / Öffentlich, as `DECK_FILTERS`), with counts
  from `accessCounts`.
- **Cascading folder chips** (one chip row per folder level, same visibility rules as `folderRows`
  on the deck list).
- The existing text search stays and is combined with both (`groupDecks(visible, query)`).

Rules:

- 1.1 Filters apply to the *available* decks (decks not yet in the course and not broken), and the
  counts on the access chips are computed over the same set.
- 1.2 The filter logic is not duplicated: extract the chip UI and the `folderRows` computation from
  the deck list page into one component (e.g. `teacher/src/lib/components/decks/DeckFilters.svelte`,
  props: `decks`, bindable `access`, bindable `folderPath`) and use it in both places. Pure logic
  that is not already in `#lib/decks.js` / `#lib/deckAccess.js` goes there, with unit tests.
- 1.3 The deck list page behaves exactly as before (same markup, labels, aria, folder actions button
  shown next to the filters when a folder is active — the folder actions stay on the deck list only).
- 1.4 Opening the dialog resets search, access filter (`all`) and folder (`[]`), like the search today.
- 1.5 Selection survives filtering: a deck checked and then filtered out stays selected and is added.
  The add button's count reflects all selected decks.
- 1.6 The picker list keeps its scroll area; the filters sit above it and do not scroll with it.

## 2. Course deck row: "…" menu and "Alles freischalten"

Today each row shows: unlock input, "Kopieren nach…", "Präsentieren", "Entfernen".

New row controls (left to right): badges, unlock input, "Präsentieren", **"…"** menu.

- 2.1 **"Alles freischalten"** is a menu item (not a visible button) that sets `unlockedTo` to
  `totalSlides` via the existing `PATCH /courses/:id/decks/:slug { unlockedTo }` (same path as
  `saveUnlocked`, same error text `unlockedFailed`). No confirmation.
  - Listed only when the course is not archived, the deck is not missing, and
    `unlockedTo < totalSlides` (omitted when everything is already unlocked).
  - After success, the input shows the new value and the "Versteckt" badge disappears.
- 2.2 **"…" menu** uses the existing `Menu` component (same trigger style and positioning as
  `DeckRow.svelte`), aria-label `Weitere Aktionen für <title>` (existing `decks.menuFor` text, or an
  equivalent `courseDecks` key). Items, in this order:
  - "Alles freischalten" — per 2.1.
  - "Kopieren nach…" — when the deck is not missing (also in archived courses, as today).
  - "Entfernen" (danger) — when the course is not archived.
  - The "…" button is not rendered when the menu would be empty.
- 2.3 Behaviour of copy and remove is unchanged (same dialogs).
- 2.4 New i18n keys in both `de.ts` and `en.ts` (`courseDecks.unlockAll`: "Alles freischalten" /
  "Unlock all"; the menu's aria-label already names the deck).

## 3. Acceptance

- `cd teacher && npm run check` — 0 errors, 0 new warnings.
- `cd teacher && npm test` — all pass, new tests for any logic moved into `lib/`.
- Deck list page: filters and folder actions unchanged.

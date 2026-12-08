# Spec: folder filter and folder actions on the deck list

Status: draft 2026-12-08. Builds on `spec-ownership-public-auth.md` (§3.2 access, §3.5 list filters, §4 public decks)
and `spec-deck-editor.md` (folders).

## 1. Problem

Decks live in folders such as `DBI/3xHIF/Data_Modeling` (shown as "DBI › 3xHIF › Data_Modeling"). On the
"Foliensätze" page (`teacher/src/routes/(app)/decks/+page.svelte`):

- the folder chips only filter by the **first** segment (`topFolder` / `topFolders` in `teacher/src/lib/decks.ts`), so
  a teacher cannot narrow down to `DBI › 3xHIF` or `DBI › 3xHIF › Data_Modeling`;
- public on/off, delete and "change folder" work on one deck at a time only.

Terminology: "folder" here is the deck's `folder` path. It is **not** a course (`spec-courses.md`).

## 2. Cascading folder filter (teacher UI only)

### 2.1 Behaviour

- The page state `folder: string | null` becomes `folderPath: string[]` (`[]` = all folders).
- Row 1 (as today): "Alle Ordner" + the distinct first segments, plus "Oberste Ebene" (`''`) for root decks.
  It is shown only when there is more than one first segment (unchanged rule).
- After a segment at level *i* is chosen, row *i+1* shows the distinct child segments of `folderPath[0..i]`, with
  an "Alle" chip in front that selects the parent itself (truncates `folderPath` to length *i+1*). The row
  is shown only when the selected folder has at least one subfolder.
- Picking a chip at level *i* sets `folderPath = [...folderPath.slice(0, i), segment]` (deeper levels are dropped).
- Choosing "Oberste Ebene" (`''`) shows only root decks; no deeper rows follow.
- A selected folder `P` shows every deck whose folder is `P` **or lies below it** (`folder === P || folder.startsWith(P + '/')`).
  Prefix matching is by whole segments: `DBI/3xHIF` does not match `DBI/3xHIFX`.
- A group heading ("DBI › 3xHIF › Data_Modeling") is a button: clicking it sets `folderPath` to that group's folder.
- Text search, the access chips and the folder filter combine (AND), as today.
- "Neuer Foliensatz" pre-fills the selected folder (`folderPath.join('/')`), as it does today with the top folder.
- The selection is page state only (not in the URL).

### 2.2 Helpers (`teacher/src/lib/decks.ts`, pure, unit-tested)

- `folderSegments(folder: string): string[]`: split on `/`, empty parts dropped.
- `inFolder(deck, path: string[]): boolean`: `[]` → true; `['']` → root decks only; else segment-prefix match.
- `childFolders(decks, path: string[]): string[]`: distinct segment at index `path.length` of the decks inside
  `path`, sorted like `topFolders` (numeric, case-insensitive); for `path = []` this equals `topFolders` (incl. `''`).
- `topFolder` / `topFolders` may stay as wrappers or be replaced; existing tests must keep passing or be ported.

## 3. Folder actions

### 3.1 Actions

Available for the **selected folder** (`folderPath` non-empty and not `['']`), always including its subfolders:

| Action              | Needs on each deck | Effect per deck                                  |
|---------------------|--------------------|--------------------------------------------------|
| Öffentlich machen   | owner              | same as `PUT /:slug/public {public:true}`        |
| Privat machen       | owner              | same as `PUT /:slug/public {public:false}`       |
| Löschen             | owner              | same as `DELETE /:slug` (same rules and refusals)|
| Umbenennen/Verschieben | edit (owner or editor) | prefix of `folder` replaced (§3.3)          |

Decks the teacher lacks the right for are **skipped**, never an error for the whole request. Decks with only
`use` access, or another teacher's public deck, are skipped the same way.

### 3.2 API

`POST /api/teacher/decks/folder-actions` (teacher session; **not** allowed for agent tokens — add it to the deny
side of `deckAuth`, like members and public).

Request:

```json
{ "folder": "DBI/3xHIF", "action": "public" | "private" | "delete" | "move", "to": "DBI/4xHIF" }
```

- `folder`: validated like `folderSchema` in `routes/decks.ts`, must be non-empty after trimming (400 otherwise).
- `to`: required for `move` only, validated with `folderSchema`; may be `''` (move to top level).
- Scope: every non-deleted deck the teacher can see (owner, editor, use) whose folder is `folder` or below it.

Response 200:

```json
{ "changed": ["slug-a", "slug-b"], "skipped": [{ "slug": "slug-c", "reason": "DECK_FORBIDDEN" }] }
```

- `reason` is the error code the single-deck route would have answered (e.g. `DECK_FORBIDDEN`, or the code
  `DELETE /:slug` uses when a deck cannot be deleted).
- An empty scope answers 200 with both lists empty.
- Each deck is processed on its own (best effort); a failure on one deck does not roll back the others.
- Register the route so `folder-actions` is never read as a `:slug`.
- Types go into `backend/src/lib/api_types.ts` (and the teacher `types.ts` mirror), documented in `docs/api-contract.md`.

### 3.3 Move

`newFolder = to + folder.slice(prefix.length)` per deck, normalised (no leading/trailing or double `/`),
e.g. `DBI/3xHIF/Data_Modeling` with `folder=DBI/3xHIF`, `to=DBI/4xHIF` → `DBI/4xHIF/Data_Modeling`.
The resulting folder must pass `folderSchema` (length ≤ 255); a deck where it does not is skipped with
`VALIDATION_ERROR`. Same store method as `PATCH /:slug {folder}` so history/metadata behave identically.

### 3.4 UI

- When a folder is selected, a "Ordneraktionen" menu button (existing `Menu.svelte`) appears in the filter bar.
- Each item opens a dialog that names the folder and the numbers, computed client-side from the listing:
  "12 Foliensätze in DBI › 3xHIF (inkl. Unterordner). 10 werden geändert, 2 übersprungen (keine Berechtigung)."
  - Public/private count only decks whose state would change (already-public decks are not counted for
    "Öffentlich machen").
  - Delete uses `ConfirmDialog` with `danger`.
  - Move uses a dialog with a text field pre-filled with the current folder path (`DBI/3xHIF`).
  - If nothing would change, the confirm button is disabled and the dialog says so.
- After the request: reload the listing, show a notice "10 geändert, 2 übersprungen". After move/delete,
  `folderPath` follows the moved folder (move) or is cleared (delete).
- All new strings in `teacher/src/lib/i18n/de.ts` and `en.ts` (`spec-i18n.md`).

## 4. Out of scope

Download of a folder as zip, members/editors for a whole folder, folder actions for agents/CLI, undo.

## 5. Acceptance

- Filter: choosing DBI → 3xHIF → Data_Modeling shows exactly the decks of that folder; DBI → 3xHIF shows those
  of `DBI/3xHIF` and all its subfolders; helper unit tests cover root, nested, prefix-not-segment cases.
- API tests: each action changes only owned (or, for move, editable) decks in scope; out-of-scope and other
  teachers' decks are untouched; skipped decks are reported; agent token gets refused; `folder` empty → 400;
  move rewrites nested paths correctly.
- `backend: npm run lint && npm test`, `teacher: npm run check && npm test` pass.

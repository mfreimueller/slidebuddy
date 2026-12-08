# Spec: decks in the database and the deck editor

Status: approved direction 2026-11-29 (designs approved, see §9). Source of truth for storing decks in
the database, the one-time import and the in-app editor.

## 1. Goal and decisions

- Teachers who don't write Markdown can create and edit decks in SlideBuddy: a **structured editor**
  (one form per slide type) with a **Markdown mode that is always available** (per slide and for
  the whole deck). Decks stay plain Marp Markdown underneath, so nothing is lost and technical
  teachers keep full control.
- Decks move from the git checkout into the **database**. A one-time (re-runnable) **import tool**
  bulk-loads a local folder (the existing GitHub repo checkout) into the database. After the import
  the database is the source of truth; git sync is removed from the teacher UI.
- Edits **save automatically**. A **running presentation keeps the version it started with**;
  changes reach students the next time the deck is presented (and in review once the presentation
  has ended).
- All teachers may edit all decks (one school team, as today where everyone sees the whole repo).
  The list shows who edited last. Concurrent edits are detected (§4.3), not merged.
- Load time: the deck list reads summary columns only (no parsing, no Markdown transfer). Rendering
  is cached per (deck, revision).

## 2. Data model (new migration)

```sql
CREATE TABLE decks (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  slug          VARCHAR(80)  NOT NULL UNIQUE,      -- stable identity, same rules as today (SLUG_PATTERN)
  folder        VARCHAR(255) NOT NULL DEFAULT '',  -- display grouping, e.g. 'POS/3xHIF'
  title         VARCHAR(200) NOT NULL,             -- from front matter / first heading, kept in sync on save
  markdown      MEDIUMTEXT   NOT NULL,             -- the deck source (deck.md)
  revision      INT          NOT NULL DEFAULT 1,   -- +1 per save; optimistic concurrency
  slide_count   INT NOT NULL DEFAULT 0,            -- authoring slides (without dashboards)
  exercise_slide_count INT NOT NULL DEFAULT 0,
  parse_error   TEXT NULL,                         -- last save did not render (deck still served at last good snapshot? see §4.2)
  created_at    DATETIME NOT NULL, created_by INT NULL REFERENCES teachers(id),
  updated_at    DATETIME NOT NULL, updated_by INT NULL REFERENCES teachers(id),
  source        ENUM('import','app') NOT NULL,     -- how it was created
  imported_hash CHAR(64) NULL,                     -- sha256 of markdown+assets at the last import (§6)
  deleted_at    DATETIME NULL                      -- soft delete (keeps history for participation)
);

-- Content-addressed binary store, shared by all decks and snapshots (images, PDFs are not allowed).
CREATE TABLE deck_blobs (
  sha256       CHAR(64) PRIMARY KEY,
  content_type VARCHAR(50) NOT NULL,
  bytes        MEDIUMBLOB NOT NULL,              -- max 15 MB per file
  created_at   DATETIME NOT NULL
);

-- Current asset paths of a deck (relative paths as used in the markdown, e.g. 'meme.jpg', 'puml/person.png').
CREATE TABLE deck_assets (
  deck_id INT NOT NULL REFERENCES decks(id),
  path    VARCHAR(255) NOT NULL,
  sha256  CHAR(64) NOT NULL REFERENCES deck_blobs(sha256),
  PRIMARY KEY (deck_id, path)
);

-- Immutable versions that something points at (a presentation, an archived year). Deduplicated by hash.
CREATE TABLE deck_snapshots (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  deck_id    INT NOT NULL REFERENCES decks(id),
  revision   INT NOT NULL,
  hash       CHAR(64) NOT NULL,                  -- sha256 over markdown + asset map + theme css
  markdown   MEDIUMTEXT NOT NULL,
  assets     JSON NOT NULL,                      -- { "meme.jpg": "<sha256>", ... }
  created_at DATETIME NOT NULL,
  UNIQUE KEY (deck_id, hash)
);

-- Global Marp themes (today: the repo's themes folder). Edited only via import, not in the app.
CREATE TABLE deck_themes (
  name       VARCHAR(80) PRIMARY KEY,            -- the `@theme` name
  css        MEDIUMTEXT NOT NULL,
  updated_at DATETIME NOT NULL
);
```

Changes to existing tables:
- `presentations`: add `deck_snapshot_id INT NULL` — set when a presentation starts (§4.4).
- `course_decks.pinned_commit` → replaced by `pinned_snapshot_id INT NULL` (archived years, §8 of
  spec-courses). The import tool converts existing commit pins (§6).
- Everything that references a deck keeps using the **slug** (course_decks, presentations.deck_slug).

## 3. Deck store (backend)

- New `DeckStore` (DB-backed) replacing `DeckRepo` behind the same call sites: `list()` (summaries
  from the `decks` columns only), `getDeck(slug)` (current revision, rendered, cached by
  `(slug, revision)`), `getSnapshot(id)` (rendered, cached forever — immutable), `readAsset(slug, path)`,
  `readSnapshotAsset(snapshotId, path)`, `snapshot(slug)` (create-or-reuse for the current revision).
  Rendering still goes through the pure `parseDeck` (unchanged), themes from `deck_themes`.
  Asset URLs: `/api/decks/<slug>/assets/<path>` (current) and
  `/api/decks/<slug>/s/<snapshotId>/assets/<path>` (snapshot), cacheable (snapshot assets immutable).
- `DeckSummary` keeps its shape (`path` now holds `folder`), plus `updatedAt`, `updatedBy`
  (teacher display name) and `source`.
- `DeckRepo` (git) and `POST /api/decks/sync` are removed once the import exists; config
  `DECKS_DIR` is only read by the import tool. Tests move to a DB fixture loader that imports the
  existing fixture folders through the import code.

## 4. Editing API (teacher-only)

### 4.1 Read
- `GET /api/decks` → summaries (as today, plus `updatedAt`, `updatedBy`, `source`, `folder`).
- `GET /api/decks/:slug/source` → `{ slug, folder, title, markdown, revision, assets: [{path, contentType, size}], updatedAt, updatedBy }`.

### 4.2 Save
- `PUT /api/decks/:slug/source` with `{ markdown, revision }` (the revision the client edited).
  - Revision mismatch → `409 REVISION_CONFLICT` with the current `{ revision, updatedBy, updatedAt }`.
  - The markdown is rendered with `parseDeck`. On a `DeckError` the save is **still stored**
    (autosave must never lose typing), `parse_error` is set and returned
    (`{ revision, error: { message, slide } }`); presenting/reviewing uses the last snapshot that
    rendered (or refuses to start a presentation with `409 DECK_INVALID` if there is none).
  - Saving is **strict about exercises** (docs/spec-student-followup.md §2): a slide with more than one
    exercise fence is an error on that slide, `Slide n: only one exercise per slide (found k).`
    (stored anyway like any other error). Reading stays lenient: snapshots and stored versions with several
    exercises on a slide still render. Renaming, moving or duplicating a deck does not change its state: an
    untouched legacy deck stays valid, a rejected one stays rejected (its last good version is served).
  - Response `{ revision, title, slideCount, exerciseSlideCount, error? }`.
  - Max markdown size 1 MB.
- `POST /api/decks` `{ title, folder }` → creates a deck from a template (title slide + one bullet
  slide), slug derived from folder + title (unique, SLUG_PATTERN), `source='app'`.
- `PATCH /api/decks/:slug` `{ title?, folder? }` (slug never changes), `DELETE /api/decks/:slug`
  (soft delete; refused with `409 DECK_IN_USE` while assigned to a non-archived course).
- `POST /api/decks/:slug/duplicate` → copy as new deck ("Kopie von …").

### 4.3 Concurrency
Optimistic: the editor sends the revision it based its edit on. On `REVISION_CONFLICT` the editor
shows "<Name> hat diesen Foliensatz gerade geändert" with **Neu laden** (discard own unsaved
change, shown in a dialog for copying) — no merge.

### 4.4 Presentations and review
- Starting a presentation calls `snapshot(slug)` and stores `deck_snapshot_id`; all live routes
  (teacher state, student slides, assets, exercises, grading, open answers) render the snapshot, so
  edits never shift a running presentation (exercise ids depend on slide position).
- Review for non-archived courses serves the current revision (last one that rendered); archived
  courses serve `pinned_snapshot_id`.

### 4.5 Preview and validation
- `POST /api/decks/:slug/render` with `{ markdown, slide }` → `{ html, css, kind, exercises, errors: [{ slide, message }] }`
  for one authoring slide, rendered by the same `parseDeck` in the strict mode of §4.2 (a slide with several
  exercises is blanked and listed in `errors`; the editor debounces ~300 ms). This
  guarantees the preview equals the projector and reuses the server's exercise validation.
- Exercises in the preview: the teacher app shows the student phone view using the existing student
  components' look (re-implemented in the teacher app, as today's ExercisePreview).

### 4.6 Assets
- `POST /api/decks/:slug/assets` (multipart `file`, optional `path`) → stores the blob (content-type
  sniffed, allowed: png jpg jpeg gif svg webp; max 15 MB; SVG sanitised or served with
  `Content-Security-Policy: sandbox`) and maps `path` (default `images/<sanitised name>`, suffixed
  on collision). `DELETE /api/decks/:slug/assets/*path` (refused if still referenced in the markdown).

## 5. Editor (teacher app)

Designs: Figma "Screens – Deck editor" E1–E6 (§9). German UI via the i18n dictionaries.

### 5.1 Slide model (pure TypeScript, `teacher/src/lib/editor/`)
- `splitDeck(markdown)` → front matter + authoring slides (Marp rules: `---` outside code fences,
  front matter not a separator); `joinDeck(...)` reverses it **byte-identically**.
- `classify(slideMarkdown)` → one of the form types below or `markdown` (fallback), and
  `toForm` / `fromForm` for each type. **Round-trip rule:** a slide is offered as a form only if
  `fromForm(toForm(md)) === md` (normalised: trailing whitespace only). Otherwise it is a Markdown
  slide. Editing a form re-serialises in the canonical style.
- Form types (v1):
  | Type | Recognised shape |
  |---|---|
  | `title` | `<!-- _class: lead -->`, `# Title`, optional `## Subtitle` |
  | `bullets` | `## Heading`, optional highlight box (`<div class="highlight-box[ warning\|danger]"><p>…</p></div>`), list (`-` or `1.`, one nesting level), optional trailing paragraph |
  | `code` | `## Heading`, optional highlight box, optional intro paragraph, one fenced code block (language), optional trailing paragraph |
  | `image` | `## Heading`, one image `![alt](path)` (optional `w:`/`h:` size), optional caption paragraph |
  | `twoColumns` | `## Heading`, `<div class="columns">` with two lists (theme class to add) |
  | `background` | only `![bg …](path)` |
  | `exercise` | `## Heading` + exactly one ```` ```exercise ```` fence (mc/text/parsons/open) |
  | `markdown` | everything else |
- Speaker notes (`<!-- … -->` that are not Marp directives) are kept on every type (notes field).
- Inline formatting inside form fields: bold, italic, inline code, link — stored as Markdown inside
  the field (the field shows Markdown with a small toolbar; no rich-text engine in v1).
- Corpus test: every `deck.md` of the import fixtures **and** the real decks (POS/DBI, given as a
  local path via env in an opt-in test) must split/join byte-identically, and every slide must either
  round-trip through its form or be classified `markdown`. Report the share of form slides.

### 5.2 Screens
- **E1 Foliensätze** (`/decks`): search, folder filter chips, rows with thumbnail (first slide),
  title, folder, counts, "bearbeitet vor … von …" / "importiert …", course badge, **Bearbeiten**,
  **Präsentieren**, **Neuer Foliensatz** (dialog: title, folder), row menu: Duplizieren, Umbenennen,
  Ordner ändern, Löschen.
- **E2 Editor** (`/decks/:slug/edit`): top bar (back, title, folder, save state
  Gespeichert/Speichert…/Nicht gespeichert/Fehler, **Formular | Markdown** toggle, Präsentieren),
  slide rail (number, mini thumbnail, type label, drag to reorder, context menu:
  duplizieren, löschen, Folie davor/danach einfügen), form panel, preview panel (slide at
  projector aspect, ← → navigation).
  - Autosave: 1 s after the last change and on blur/navigation; `beforeunload` warning while unsaved.
  - Undo/redo across the deck (Ctrl/Cmd+Z), at least 50 steps.
  - "Folientyp ändern" converts between compatible forms (heading + text carry over).
- **E3 Neue Folie**: template dialog (8 templates), inserted after the current slide.
- **E4/E6 Übungen**: per exercise slide its one exercise (a slide with several, e.g. pasted Markdown, shows an error and a split button), type chips,
  forms for mc (correct answer radio, 2–8 options), text (accepted answers list, case sensitivity),
  parsons (lines in order, indent ← →, paste multi-line code into lines, red herrings 0–3, hint when a
  line is > 40 characters), open (prompt, input text/none, placeholder); validation messages
  inline from the same rules as the server (via `render`). Preview: student phone / projector toggle.
- **E5 Markdown-Folie**: code editor (CodeMirror 6, Markdown mode, line numbers) for one slide, with
  the reason it is not a form and a hint how to make it one. The **whole-deck Markdown mode**
  (top-bar toggle) shows the full deck in the same editor, rail still navigates to slides.
- Image upload: in image/background forms (drag & drop or file picker → assets API), and an
  "Bild einfügen" action in Markdown mode inserting `![](images/x.png)`.

## 6. Import tool (one-time bulk load, re-runnable)

`npm run decks:import -- <dir> [--themes <dir>] [--dry-run] [--force] [--pins-from-git] [--owner <email>]`
in `backend/` (TypeScript script using the same discovery rules as today's `discover.ts`):

- Imports every folder with a `deck.md` (slug from front matter or derived as today, folder =
  relative parent path), its servable assets (same allow-list as today), and the theme CSS files.
- New slug → insert (`source='import'`, `imported_hash`). Existing slug:
  - unchanged since the last import (`decks.markdown`/assets hash == `imported_hash`) and file
    content changed → update (new revision, `updated_by = NULL`, shows "importiert");
  - **edited in the app since the last import** → skipped with a warning, unless `--force`.
- **One exercise per slide:** every deck is split with `splitExerciseSlides` (`backend/src/lib/decks/split_exercises.ts`)
  before it is compared and stored, so a git source that still has several exercises on a slide imports as
  one slide each, and re-importing the same folder reports `unchanged`. The report says how many slides were
  split. Pins from git are stored as they were in git (not split).
- Never deletes decks. Prints a summary table (new / updated / unchanged / skipped / errors) and
  exits non-zero on errors; `--dry-run` writes nothing.
- `--pins-from-git`: for every `course_decks.pinned_commit`, reads the deck at that commit via
  `git show` from `<dir>` and stores it as a snapshot, then sets `pinned_snapshot_id`.
- Migration `0010` (a code step, `backend/src/lib/decks/split_migration.ts`) applies the same split once to
  every deck already in the database (`markdown` and `good_markdown`, each only if the result verifies:
  renders, at most one exercise per slide, the same exercises in the same order) and moves the slide numbers
  that are read against the current deck (`course_decks.unlocked_to` of rows without `pinned_snapshot_id`,
  `review_codes.max_slide`); presentations without a snapshot are pinned to one of the old content first.
  Each deck is one transaction, so a crash is repaired by the next start. Details: docs/spec-student-followup.md §2.
- Documented in `docs/deployment.md` (first-time migration and "re-import after editing in git").

## 7. Out of scope (v1)

Decided 2026-11-29: a **table form** comes right after v1 (74 of the 144 Markdown-only slides in the
real decks are tables). Snapshots are rendered with the **current themes** (content is fixed, the
look follows theme changes) — accepted.

Real-time co-editing, per-deck permissions, version history UI / restore (snapshots exist, a UI can
come later), editing themes in the app, PowerPoint import, exporting back to git (a "Download .md /
.zip" button on E1 is in scope as a cheap safety net).

## 8. Tasks

Status (2026-11-29): T1–T7 done.

| # | Task | Depends |
|---|---|---|
| T1 | Migration + `DeckStore` (DB, blobs, snapshots, themes, render cache), switch all call sites from `DeckRepo`, presentations pin a snapshot at start, archived pins via snapshot; DB fixture loader for tests | – |
| T2 | Import CLI incl. `--pins-from-git`, deployment docs; remove git sync route/UI | T1 |
| T3 | Editing API (§4.1–4.6) + tests | T1 |
| T4 | Slide model `teacher/src/lib/editor/` (split/join, classify, forms, round-trip) + corpus tests | – |
| T5 | E1 list + E2/E3/E5 editor shell, rail, forms for title/bullets/code/image/twoColumns/background, Markdown modes, autosave, conflicts, undo | T3, T4 |
| T6 | Exercise builders E4/E6 (mc, text, parsons, open) + phone preview | T5 |
| T7 | Download .md/.zip, i18n review, update `create-deck-exercises` skill docs and AGENTS.md notes | T5 |

## 9. Designs

Figma file "SlideBuddy UI", page "Screens – Deck editor" (node 69:2): E1 Foliensätze 69:4,
E2 Editor – Aufzählung 70:38, E3 Neue Folie 71:95, E4 Übung (Multiple Choice) 72:156,
E5 Markdown-Folie 73:204, E6 Parsons-Puzzle 74:225.

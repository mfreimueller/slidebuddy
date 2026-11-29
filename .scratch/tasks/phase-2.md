# Phase 2 — Exercise sets (templates)

Plan: `.scratch/plans/slidebuddy-plan.md`. Reusable exercise sets with
JSON import; sessions come in phase 3.

## Design decisions

- Exercises live as a **JSON array column** on `exercise_sets` (not normalized
  tables like ParsonXam): the zod schema is the single source of truth, and
  sessions will snapshot the array at start (phase 3).
- Each stored exercise gets a random 12-char `id` (base64url, ParsonXam's
  `newPublicId` pattern) assigned on import; answers will reference it.
- Exercise types v1: `mc` (single correct option), `text` (accepted-answer
  set, normalization helper), `parsons` (line kind, ParsonXam line rules).
- Import is all-or-nothing, `mode: replace | append` (default replace),
  max 50 exercises per set.
- Outsiders get 404 on foreign sets (no id probing).

## Tasks

- [x] **T2.1 Exercise schemas + migration**
  - `lib/exercises.ts`: zod discriminated union (`mc`, `text`, `parsons`),
    import schema, `withIds`, `normaliseTextAnswer` (trim, collapse whitespace,
    case-fold unless caseSensitive).
  - Migration `0002_exercise_sets` (teacher FK, title, name_mode
    enum named|anonymous, exercises JSON, timestamps).
  - Tests: schema accept/reject per type, limits, normalization.
  - Accept: tests green, lint clean.

- [x] **T2.2 Sets API**
  - `lib/sets.ts` (list/get/requireSetAccess/create/updateMeta/writeExercises),
    `parseId` in `lib/http.ts`, `routes/sets.ts`:
    GET /, POST /, GET /:id, PATCH /:id, DELETE /:id,
    POST /:id/import, PUT /:id/order, DELETE /:id/exercises/:exerciseId.
  - Tests: CRUD, ownership 404, import replace/append + all-or-nothing,
    reorder permutation check, exercise delete, 50-cap.
  - Accept: tests green, lint clean.

- [x] **T2.3 Teacher UI: sets list**
  - Components copied/adapted: Dialog, TextArea, Badge, PageHeader, Section.
  - `lib/types.ts` (API shapes), `/sets` page: list with name-mode badge +
    exercise count, new-set dialog (title + name mode), delete confirmation.
  - Accept: check + build clean; create/delete works against local API.

- [x] **T2.4 Teacher UI: set detail**
  - `/sets/[id]`: settings dialog (rename, name mode), exercise list
    (position, type badge, title, meta, up/down, delete), import dialog
    (paste JSON or pick file, replace/append, server validation errors shown).
  - Accept: check + build clean; import example file works end-to-end.

- [x] **T2.5 Authoring skill + verification**
  - `.claude/skills/create-exercise-json/`: SKILL.md (format, rules, guidance),
    example.json (one of each type), validate.mjs (standalone port of the
    server rules). README pointer.
  - Verify: validator passes example.json; example imports via API; all tests
    green; both SPAs check + build. Update checklist.
  - Verified live: validator OK on example.json and rejects a broken file;
    sign-in → create set → import example.json returned 3 exercises with
    generated ids ("Demo set" remains in the local dev DB for trying the UI).
    50 backend tests green; teacher check + build clean.
  - Note: mysql2 returns MariaDB JSON columns already parsed — `toSet`
    handles both string and array forms.

## Notes

- Grading/aggregation registry arrives in phase 4; `normaliseTextAnswer` is
  its text-type building block and is tested now.
- mc: single correct answer (`correctIndex`); multi-select is a later type
  extension, not a flag on mc.
- parsons template kind is a fast follow after phase 4 (component exists in
  ParsonXam).

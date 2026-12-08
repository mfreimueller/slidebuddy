# Adding students to a course in the web UI

Status: accepted 2026-12-08. Builds on `spec-courses.md` (roster, students tab) and mirrors the co-teacher invites of
`spec-ownership-public-auth.md` §3.3 (`backend/src/lib/course_teachers.ts`).

## 1. Goal and decisions

Teachers can add students to a course from the course's **Students** tab, not only through the roster JSON.

- The roster stays pure master data and knows nothing about web-added students (`lib/roster/` is not changed).
  Web-added students live in a DB table on top of it, like `course_teachers`.
- A web-added student is a full course student: same fields as a roster entry (`email` + display `name` required,
  `lastName` optional), signs in by email (magic link) and by name, shows up in participation, revoke, etc.
- Adding: a single form (name, email, optional last name) **and** a "paste list" box (one student per line) with a
  preview that shows errors before anything is saved.
- Removing: only web-added students can be removed. Access ends immediately (like deleting a JSON entry); answers,
  sessions history and participation stay until the school year is deleted. Roster students can only be revoked.

- Editing: the name and last name of a web-added student can be edited (§7). Roster names come from the JSON.

Non-goals: invite e-mails (dropped 2026-12-08), changing a student's email (remove and re-add), moving students
between courses, student self-registration, changing the roster files.

## 2. Data

Migration `0019_course_students.ts`:

```
course_students (
  course_id   VARCHAR(36)  NOT NULL,   -- roster course UUID
  email       VARCHAR(254) NOT NULL,   -- normalized (trim + lowercase)
  name        VARCHAR(200) NOT NULL,   -- display name, trimmed, not empty
  last_name   VARCHAR(200) NULL,
  added_by    INT          NOT NULL,   -- teachers.id
  added_at    DATETIME     NOT NULL,
  PRIMARY KEY (course_id, email)
)
```

Match the column types/charset/FK conventions of `course_teachers` in `0017_ownership.ts`.
Deleting a school year deletes that year's `course_students` rows (same place that deletes `course_teachers`).

## 3. Backend

### 3.1 Merging (`backend/src/lib/course_students.ts`)

Every place outside `lib/roster/` that reads `course.students` or `roster.coursesOfStudent(...)` must see roster **and**
web-added students. Provide:

- `withAddedStudents(db, course): Promise<Course>` — returns a copy of the course whose `students` are the roster
  students plus the web-added ones not already in the roster (roster entry wins on duplicate email), sorted with the
  same rule as the roster (`lastName` fallback `name`, then `name`; reuse the roster's comparator, export it if needed).
- `addedStudentCounts(db, courseIds)` (or similar batch) for the course list's `studentCount` — no N+1 queries.
- `coursesOfStudentWithAdded(db, email): Promise<Course[]>` — roster courses of the student plus courses they were
  added to, in roster order, each already merged.
- `studentSource(course, email): 'roster' | 'added'`.

Call sites known today (find and convert **all** of them; grep `\.students` and `coursesOfStudent` under `src/`):
`lib/participation.ts`, `lib/name_signin.ts` (lists, lookup by id, approval), `lib/student_auth.ts` (checkAccess,
magic-link request, session), `lib/school_years.ts` (the "still enrolled / orphaned" computation when deleting a year
**must** count web-added students of other years), `routes/student_courses.ts`, `routes/courses.ts` (list
`studentCount`, detail `students`, revoke/restore lookup). Prefer merging once where the course is resolved (e.g. in
`checkAccess` / `requireTeacherCourse` callers) over sprinkling queries.

### 3.2 Routes (teacher session, any teacher of the course)

- `GET /api/courses/:id` detail: each `CourseStudentState` gets `source: 'roster' | 'added'`.
- `POST /api/courses/:id/students` body `{ students: [{ email, name, lastName? }] }` (1–200 entries)
  - Validation (whole request rejected with `400 VALIDATION` and the failing index, nothing saved): email valid
    (same rule as the roster schema), name non-empty after trim, ≤ 200 chars, duplicate email inside the request.
  - Emails already students of the course (roster or added) are **skipped**, not an error.
  - Response `201 { added: CourseStudentState[], skipped: string[] }` (skipped = normalized emails).
  - All inserts in one transaction.
- `DELETE /api/courses/:id/students/:email` → 204. `409 ROSTER_STUDENT` for roster students, 404 if not a student.
  Removing does **not** delete answers, participation, blocked state or sessions; access ends because every course
  request checks membership (now via the merged course), exactly like removing a JSON entry (`docs/roster.md`).
- POST/DELETE are `409 ARCHIVED` for archived years, like other course changes.
- Update `api_types.ts` and `docs/api-contract.md`.

### 3.3 Tests (vitest, `backend/tests/`)

At least: add single + batch (skips existing, rejects invalid batch atomically), added student can request a magic
link and sign in by name, appears in participation and detail with `source`, remove → access denied but answers kept,
roster student → 409 ROSTER_STUDENT, archived → 409, delete year removes rows and orphan computation counts added
students, duplicate of a roster email is shown once as `roster`.

## 4. Teacher UI (`teacher/src/lib/components/course/CourseStudents.svelte`)

- Toolbar of the Students tab (not in archived courses): **"Schüler:innen hinzufügen"** opens a dialog with two
  tabs/sections:
  - **Einzeln**: name, email, last name (optional); submit adds one.
  - **Liste einfügen**: textarea, one student per line. Parsing (pure function in `teacher/src/lib/`, unit-tested):
    - separators: tab (Excel/Sheets copy), `;`, or `,`; blank lines ignored;
    - the field containing `@` is the email; the remaining non-empty fields, in order, joined by a space, are the name;
      no last name from the list;
    - per-line errors: no email, more than one email, no name, invalid email, duplicate email in the list.
    - Live preview table: name, email, status (new / already in course / error with reason). The add button
      ("N hinzufügen") is enabled only when there are no errors and at least one new student.
  - After adding: close, reload the list, show a notice "N hinzugefügt, M übersprungen (schon im Kurs)".
- Student list: web-added students get a small badge "Im Web hinzugefügt" (roster ones none). Their row action
  menu (or button, match the current row actions) gets **"Aus Kurs entfernen"** with a confirm dialog
  ("… verliert sofort den Zugang. Antworten und Teilnahme bleiben bis zum Löschen des Schuljahres erhalten.").
  Roster students have no remove action.
- i18n keys in `de.ts` and `en.ts`.

## 5. Docs

`docs/roster.md` "Removing a student" / "Adding a student": mention that students can also be added and removed on
the Students tab, and that roster files remain the source for roster students.

## 6. Tasks

| # | Task | Verify |
|---|---|---|
| T1 | Backend: migration, `course_students.ts`, merge into all call sites, routes, api types/contract, tests | `cd backend && npm run lint && npm test` |
| T2 | Teacher UI: parser + tests, add dialog, badges, remove, i18n | `cd teacher && npm run check` + `npm test` |
| T3 | Docs (`roster.md`, `spec-courses.md` cross-reference) | review |

T2 codes against the API in §3.2 and can run in parallel with T1.

## 7. Addendum (2026-12-08): editing names

### 7.1 Editing a web-added student's name

- `PATCH /api/courses/:id/students/:email` body `{ name, lastName? }` (`lastName: null` clears it) → 200 with the
  updated `CourseStudentState`. Same validation as POST. `409 ROSTER_STUDENT` for roster students, 404 if not a
  student, `409 ARCHIVED` for archived years.
- The new name is what everything shows from then on (name sign-in list, participation, student UI greeting).
- UI: web-added rows get **"Namen bearbeiten"** (dialog with name + last name). Not for roster students.
- `CourseStudentState` includes `lastName: string | null` so the edit dialog can prefill it.

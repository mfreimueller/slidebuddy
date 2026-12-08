# Roster files (courses, classes, students)

Until PensumSuite provides classes, courses and students, SlideBuddy reads them from JSON files, one file per
**course** (subject × class × school year). SlideBuddy has no UI to create or edit them: you edit the files
and upload them (see [deployment](deployment.md)). This is a façade: the backend only talks to a `RosterSource`
interface (see [spec §3](spec-courses.md)), so the files can later be replaced by PensumSuite without changing
anything else.

The files contain personal data. Keep them outside the deck repo, outside any web root and out of git; on the
server make them readable only by your user.

## Folder layout

`ROSTER_DIR` (an env variable, see `backend/.env.example`) points at a folder that is scanned recursively for
`*.json` files. Folder and file names do not matter; the convention is one folder per school year:

```
roster/
  2026-27/
    pos-3ehif.json
    pos-3ahif.json
  2027-28/
    ...
```

Locally, `backend/fixtures/roster/` is used.

## Example

```json
{
  "id": "0b6f2c1e-6d0a-4c43-9b5e-3f1a2d8e7c10",
  "schoolYear": {
    "id": "2026/27",
    "startsOn": "2026-09-07",
    "endsOn": "2027-07-02"
  },
  "class": "3EHIF",
  "subject": "POS 3xHIF",
  "name": "POS 3EHIF",
  "teachers": [
    "teacher@example.org",
    "demo@example.org"
  ],
  "students": [
    { "email": "max.muster@example.org", "name": "Max Muster", "lastName": "Muster" },
    { "email": "anna.berger@example.org", "name": "Anna Berger", "lastName": "Berger" },
    { "email": "lena.huber@example.org", "name": "Lena Huber", "lastName": "Huber" }
  ]
}
```

## Fields

| Field | Rule |
|---|---|
| `id` | UUID of the course. Unique across all files. **Never change it once the course is in use**: codes, deck assignments and participation are stored under this id. |
| `schoolYear.id` | `YYYY/YY`, e.g. `2026/27`. |
| `schoolYear.startsOn`, `endsOn` | `YYYY-MM-DD`, `startsOn` before `endsOn`. All files of one school year must use the same dates. After `endsOn` the year is archived (courses become read-only, see below). |
| `class` | Class name, e.g. `3EHIF`. Not empty. |
| `subject` | Subject, may span parallel classes, e.g. `POS 3xHIF`. Not empty. |
| `name` | Display name of the course, e.g. `POS 3EHIF`. Not empty. |
| `teachers` | At least one email. A teacher sees and manages the course only if listed here **and** having a SlideBuddy account (`npm run teacher:add`). |
| `students` | Every student of this course: `email` + `name` (display name), optional `lastName`. May be empty. Students are listed sorted by `lastName` (without it: by `name`), then `name`. |

Emails are trimmed and lowercased (`Max.Muster@School.at` and `max.muster@school.at` are the same person);
the same email twice in one course is an error. A student's email is their identity across all courses.

### Generating the UUID

```bash
uuidgen | tr 'A-Z' 'a-z'
python3 -c 'import uuid; print(uuid.uuid4())'
```

Generate it once when you create the file, then copy the file for next year **with a new UUID** (a new course
in a new school year is a new course).

### Split groups and mixed classes

A course lists its students explicitly. For a split group, create one file per group (different `id`, different
`name`, e.g. `POS 3EHIF Gr. 1`) and list **only the students of that group** in each.

## When something is wrong

A file that fails validation is not loaded; if an earlier good version was loaded, that version stays active.
The Courses page shows an error banner with the file name (relative to `ROSTER_DIR`) and the problem:

| Message (examples) | Cause |
|---|---|
| `Invalid JSON: Unexpected token …` | syntax error: missing comma, trailing comma, unquoted key |
| `id: Invalid uuid` | `id` is not a UUID |
| `Course id … is already used by <file>` | you copied a file and forgot to change `id`; the first file by path wins |
| `schoolYear.id: expected YYYY/YY, e.g. 2026/27` | wrong year format (`2026-27`, `2026/2027`) |
| `schoolYear.startsOn: expected YYYY-MM-DD` / `not a valid date` | wrong date format or a date that does not exist |
| `School year 2026/27 is … here but … in <file>` | files of the same year disagree on the dates |
| `students.3.email: Invalid email` | typo in an email (the number is the position in the list, starting at 0) |
| `students.5.email: duplicate student email …` | the same student listed twice |
| `teachers: Array must contain at least 1 element(s)` | no teacher |
| `Roster folder does not exist` | `ROSTER_DIR` points to a missing folder |

After fixing the file, upload it and click **Reload roster** (or just open the Courses page again).

## Removing a student, ending a year

- **Removing a student from a file**: after the next reload the student can no longer sign in to the course and
  loses access to it immediately (existing sessions stay valid, but every course request checks the roster). Their
  participation data and answers stay until the school year is deleted. To block a student without editing the
  file, use **Revoke** on the course's Students tab. Students added on the Students tab (see below) are removed there
  with **Remove from course**; access ends the same way and the data stays.
- **Adding a student**: add the entry and reload; the student can sign in with the course code right away. Students
  can also be added (single form or pasted list), renamed and removed on the course's **Students** tab. They are
  stored in SlideBuddy's database (`course_students`) on top of the roster and behave like roster students; the roster
  files stay the source for roster students, which can only be revoked. If an email is in both, the roster entry wins.
- **After the school year ends**: the course is archived (read-only for the teacher, review still works for
  students, decks pinned to the version of that day). Once you no longer need the data, use **Delete year…**
  on the Courses page. SlideBuddy then ignores that year's files even if they are still there; delete the
  folder yourself.

# Spec: Courses, classes and students

Status: implemented (feat/courses) · 2026-11-29

## 1. Goal

Replace "a new code every lesson" with access per **course**. A teacher assigns decks to a course; the
students of that course get one code (posted in the Moodle course), sign in once with their school email
and from then on see the decks of their courses — live when the teacher presents, as review afterwards.
Each student has their own access, which the teacher can revoke.

Classes, courses and students are master data that will later come from PensumSuite. Until then they come
from hand-placed JSON files behind a façade (`RosterSource`), and SlideBuddy has **no** UI to create or
edit them.

### Non-goals

- CRUD UI for years, classes, courses or students.
- LDAP / campus login (comes with PensumSuite).
- Pushing scores to PensumSuite / Moodle. We store what is needed to do it later (§9).
- Showing exercises in review mode.

## 2. Terms

| Term | Meaning | Example |
|---|---|---|
| School year | id `YYYY/YY`, start and end date | `2026/27` |
| Class | a group of students in one school year | `3EHIF` |
| Subject | what is taught, may span parallel classes | `POS 3xHIF` |
| Course | subject × class × year; the unit decks are assigned to | `POS 3EHIF` |
| Student | identified by lowercase school email | `max.muster@school.at` |
| Course code | 6-char code, one per course, long-lived | `K7Q-2MF` |
| Ad-hoc presentation | today's anonymous live code, no course | unchanged |

Identifiers follow PensumSuite: student id = lowercase email, school year id = `2026/27`, course id = UUID
assigned by the master data (JSON now, PensumSuite admin later). **Never change a course id once used**;
everything in the database refers to it.

> Open with PensumSuite: its grading schema names a course after the class (`course.name = '4AHIF'`).
> SlideBuddy's course is subject × class. To be aligned with the colleague before the merge.

## 3. Roster source (façade)

### 3.1 Interface

```ts
interface RosterSource {
  /** Re-reads the source; keeps the last good version of a course whose file is broken. */
  reload(): Promise<RosterListing>;
  listing(): RosterListing;                       // cached
  course(id: string): Course | null;
  coursesOfTeacher(email: string): Course[];
  coursesOfStudent(email: string): Course[];
}

interface RosterListing { years: SchoolYear[]; courses: Course[]; errors: { file: string; message: string }[]; loadedAt: string }
interface SchoolYear { id: string; startsOn: string; endsOn: string }
interface Course {
  id: string; name: string; subject: string; className: string; schoolYearId: string;
  teachers: string[];                             // lowercase emails
  students: { email: string; name: string }[];    // lowercase emails, sorted by name
}
```

`JsonRosterSource` implements it now; a `PensumRosterSource` replaces it later. Nothing outside
`lib/roster/` reads the JSON.

### 3.2 Files

`ROSTER_DIR/<any folder>/<any name>.json`, one file per course, scanned recursively. Convention:
`ROSTER_DIR/2026-27/pos-3ehif.json`.

```json
{
  "id": "0b6f2c1e-6d0a-4c43-9b5e-3f1a2d8e7c10",
  "schoolYear": { "id": "2026/27", "startsOn": "2026-09-07", "endsOn": "2027-07-02" },
  "class": "3EHIF",
  "subject": "POS 3xHIF",
  "name": "POS 3EHIF",
  "teachers": ["teacher@school.at"],
  "students": [
    { "email": "Max.Muster@school.at", "name": "Max Muster" }
  ]
}
```

Rules (validated with zod, errors listed per file):

- `id` is a UUID; unique across all files.
- `schoolYear.id` matches `^\d{4}/\d{2}$`; `startsOn < endsOn`; all files of one year must agree on the
  dates (otherwise error on every disagreeing file).
- Emails are trimmed and lowercased; duplicates within a course are an error.
- A course lists its students explicitly (covers split groups and mixed classes).
- A file that fails validation keeps its last good version (like decks) and shows an error in the teacher UI.
- Courses of a **deleted** year (§8) are ignored even if their file is still there.

Reload: on backend start, on `GET /api/courses` (cheap: compare mtimes), and via a "Reload roster" button.

Rosters are personal data: `ROSTER_DIR` must not be inside the deck repo, a web root or this repo.

## 4. Data model (migration 0006)

All new tables use the existing `TABLE` options. Course ids are `CHAR(36)`, emails `VARCHAR(255)`.

```sql
-- One long-lived code per course; rotated on demand. Codes are unique across live, review and course codes.
CREATE TABLE course_codes (
  course_id  CHAR(36) PRIMARY KEY,
  code       CHAR(6) NOT NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY uq_course_codes_code (code)
);

-- Decks assigned to a course. unlocked_to = last slide students may review (0 = assigned, not visible yet).
-- Presenting raises it to the presentation's max_reached; the teacher may set it to any value.
-- pinned_commit is set when the year is archived (§8).
CREATE TABLE course_decks (
  course_id     CHAR(36) NOT NULL,
  deck_slug     VARCHAR(100) NOT NULL,
  position      INT UNSIGNED NOT NULL,
  unlocked_to   INT UNSIGNED NOT NULL DEFAULT 0,
  pinned_commit CHAR(40) NULL,
  added_at      DATETIME NOT NULL,
  PRIMARY KEY (course_id, deck_slug),
  KEY idx_course_decks_order (course_id, position)
);

-- Revoked students. A row blocks the student in that course; deleting it restores access.
CREATE TABLE course_blocks (
  course_id  CHAR(36) NOT NULL,
  email      VARCHAR(255) NOT NULL,
  blocked_at DATETIME NOT NULL,
  blocked_by INT UNSIGNED NOT NULL,             -- teachers.id
  PRIMARY KEY (course_id, email)
);

-- Sign-in requests: link token + short PIN for "mail opened on another device".
CREATE TABLE student_login_requests (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id  CHAR(32) NOT NULL,                -- random, returned to the requesting browser
  email       VARCHAR(255) NOT NULL,
  course_id   CHAR(36) NOT NULL,                -- course whose code was used; the landing page
  token_hash  CHAR(64) NOT NULL,                -- link token
  pin_hash    CHAR(64) NOT NULL,                -- 6-digit PIN, hashed with request_id
  pin_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expires_at  DATETIME NOT NULL,
  used_at     DATETIME NULL,
  created_at  DATETIME NOT NULL,
  UNIQUE KEY uq_slr_token (token_hash),
  UNIQUE KEY uq_slr_request (request_id),
  KEY idx_slr_email (email, created_at)
);

-- A signed-in device. Per email, not per course: course access is checked on every request.
CREATE TABLE student_sessions (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email        VARCHAR(255) NOT NULL,
  token_hash   CHAR(64) NOT NULL,
  created_at   DATETIME NOT NULL,
  last_seen_at DATETIME NOT NULL,
  expires_at   DATETIME NOT NULL,
  UNIQUE KEY uq_student_sessions_hash (token_hash),
  KEY idx_student_sessions_email (email)
);

-- Year state that the roster cannot hold.
CREATE TABLE school_years (
  id          CHAR(7) PRIMARY KEY,              -- '2026/27'
  archived_at DATETIME NULL,
  deleted_at  DATETIME NULL,
  deleted_by  INT UNSIGNED NULL
);
```

Changes to existing tables:

```sql
ALTER TABLE presentations
  ADD COLUMN course_id CHAR(36) NULL AFTER deck_slug,           -- NULL = ad-hoc
  ADD COLUMN ended_at DATETIME NULL,
  MODIFY live_code CHAR(6) NULL,                                -- released (NULL) when a course presentation ends
  MODIFY status ENUM('live', 'ended') NOT NULL DEFAULT 'live',
  ADD KEY idx_presentations_course (course_id);

ALTER TABLE participants
  ADD COLUMN student_email VARCHAR(255) NULL,                   -- NULL = anonymous ad-hoc participant
  ADD COLUMN joined_at DATETIME NULL,
  ADD UNIQUE KEY uq_participants_student (presentation_id, student_email);
```

Lifetimes:

| What | Ad-hoc presentation | Course presentation |
|---|---|---|
| End / 12 h idle | row deleted, everything cascades (unchanged) | `status='ended'`, `ended_at` set, `live_code=NULL`; participants, runs, answers **kept** |
| Deleted when | — | the teacher deletes the school year |

`findByLiveCode` must only find `status='live'`. `codeTaken` checks all three code tables.

## 5. Student sign-in

1. Student opens the student app, enters the code. `POST /api/student/lookup` now also answers
   `{ kind: 'course', title, courseId }` for a course code (archived courses too).
2. App asks for the school email. `POST /api/student/login { code, email }`:
   - unknown code → 404 via the existing guess limiter (`assertNotGuessing`).
   - otherwise always `202 { requestId }`. A mail is sent only if the email is a student of that course,
     not blocked, and the year not deleted. The response does not reveal which.
   - rate limit: max 3 requests per email per 15 min, max 20 per IP per 15 min (existing `rate_limit`).
3. Mail contains a link `PUBLIC_STUDENT_URL/#/signin?t=<token>` (token in the fragment, so it never hits
   server logs) and a 6-digit PIN. Both expire after 60 min (school mail is sometimes greylisted and
   arrives late), single use.
4. Either the link is opened (`POST /api/student/login/verify { token }`) or the PIN is typed on the
   requesting device (`POST /api/student/login/verify { requestId, pin }`, 5 attempts, then the request is
   dead). Success → `{ sessionToken, email, name, courseId }`, the session is valid 180 days and sliding
   (`last_seen_at`, extended on use).
5. The app stores the session token in `localStorage` and opens the course home.

### Fallback: sign-in by name

If the mail does not arrive (greylisting), the teacher may open a short window (default 15 min, max 60;
`POST /api/courses/:id/name-signin { minutes? }`, closed early with `DELETE`; stored as
`course_codes.name_signin_until`). While it is open, `lookup` answers `nameSignin: true` and students may pick
their name from the course list instead of using the mail. Per course, the teacher decides whether each name
sign-in needs approval: `PUT /api/courses/:id/name-signin/approval { required: boolean }` → 204 (course teachers
only, archived courses 409), stored as `course_codes.name_signin_approval`, **off by default**; the course detail
carries `nameSigninApproval`.

- `POST /api/student/name-signin/list { code }` → `{ courseName, until, students: [{ id, name }] }`, or 403
  `NAME_SIGNIN_CLOSED`. Listed are all roster students who are not revoked, also those who signed in before
  (a pending request does not hide a name). `id` is opaque (first 16 hex of `sha256(courseId:email)`), never the email.
- `POST /api/student/name-signin { code, studentId }`, window open and student on the roster and not revoked (else
  403 `NAME_SIGNIN_CLOSED` / 404):
  - Approval **off**: signs in at once, `200 { name, session }` (`session` like `login/verify`, `method = 'name'`).
    No request row is created.
  - Approval **on**: asks for the name, `202 { requestToken, confirmCode, name }` (`name_signin_requests`; 409
    `ALREADY_TAKEN` only for a name whose approval waits to be redeemed, 429 at 5 pending per name / 100 per
    course). Several devices may ask for one name; `confirmCode` (two digits) tells them apart. Nothing is signed
    in yet.
- `POST /api/student/name-signin/status { requestToken }` → `{ status: 'pending' | 'declined' | 'expired' }` or, once,
  `{ status: 'approved', session }` (like `login/verify`; the session has `method = 'name'` and is created together
  with `consumed_at`). A pending request expires when the window closes, ends or is reopened; an approved one is
  redeemable for 10 minutes after the decision, even if the window was closed meanwhile.
- Teacher (course teachers only, archived courses 409 as for the window): `GET /api/courses/:id/name-signin/requests`
  → `{ until, requests: [{ id, name, email, confirmCode, createdAt }] }` (pending, oldest first);
  `POST …/requests/:rid/approve` and `…/decline` → 204. Approving declines the other pending requests of that
  name; 409 `ALREADY_DECIDED` if the request is decided, its window is over, another approval of the name waits;
  404 for a student who left the roster or is revoked.
  `POST /api/courses/:id/students/:email/sign-out` → 204 signs the student out everywhere (see §7).
- A successful mail sign-in deletes the student's `method = 'name'` sessions and declines their open requests.

Name sessions last the normal 180 days. A name sign-in (immediate or by redemption) **replaces the student's
earlier sessions**: all their `student_sessions` rows (any method) are deleted in the same transaction that creates
the new one, so a student who lost the device or the browser storage can take the name back, and doing so signs the
other device out.

Tradeoff: with approval off (the default) the course code alone is enough, so anyone who has it can take any listed
name while the window is open, and the real student then has to take it back. The teacher can switch approval on per
course; then each sign-in needs the teacher's approval and the two-digit number tells devices apart. The window is
short and closed by the teacher. The guess limiter and a per-address rate limit apply as for `lookup`.

Mail sign-in on a second device creates a second session (it only removes name sessions). `POST /api/student/logout`
deletes the current session.

Access check for every course-scoped student request (`studentCourseAuth` middleware):
session valid **and** email in `roster.course(id).students` **and** no `course_blocks` row **and** year not
deleted. Failures: 401 (no/expired session → sign in again), 403 `REVOKED`, 404 (course unknown or not
the student's — indistinguishable).

### Live: students see the current slide (per course)

`PUT /api/courses/:id/live/show-current { enabled: boolean }` → 204 (course teachers only, archived courses 409,
non-boolean 400), stored as `course_codes.live_show_current`, **off by default**; the course detail carries
`liveShowCurrent`. Off: students see slide n only once the teacher moves on. On: in the live view they also see
the slide the teacher is on (plain slides; an exercise still only while its run is open, dashboards never). Read
at request time, so a change applies on the students' next poll. Review and the unlock after the session are
unchanged. Spec: `docs/spec-self-study-and-live-current.md` §2.

## 6. What students see

`GET /api/student/me` → `{ email, name, courses: [{ id, name, schoolYearId, archived, live: boolean }] }`
(courses where the student is on the roster and not blocked; current year first).

Course home `GET /api/student/courses/:id` →

```ts
{ id, name, archived,
  live: { slug, title } | null,              // a course presentation is running
  decks: [{ slug, title, unlockedTo, slideCount, openSlides, totalOpenSlides }] }   // only decks with unlockedTo >= 1, in position order
```

`unlockedTo` and `slideCount` count rendered slides (exercises and dashboards included). `openSlides` is the
number of slides the student can open now and `totalOpenSlides` the number with everything unlocked, both
from `visibleSlides` in review mode on the deck review serves (the pinned snapshot for an archived course).
The student app shows "Alle 18 Folien" / "12 von 18 Folien" from them and falls back to `unlockedTo` and
`slideCount` when a backend does not send them. The review response lists the visible slides, so the review
page counts those, not `maxSlide`.

- **Join live**: `POST /api/student/courses/:id/live/join` → `{ code, token, name, initials }`, then the
  app uses the existing `/api/student/p/:code/*` live API unchanged. The participant row carries
  `student_email`; rejoining (other device, reload) reuses that row and rotates its token, so answers stay
  with the student. Name = roster name (no name prompt).
- **Review**: `GET /api/student/courses/:id/decks/:slug` (+ `/slides/:i`, `/deck-css`) — same shape and
  visibility as today's review route with `{ mode: 'review', maxSlide: unlockedTo }`. Exercises stay hidden.
  For an archived course the deck is served at `pinned_commit` (§8).

Kick (existing, per presentation) stays. Revoke (§7) is per course and wins over everything.

## 7. Teacher UI

New sidebar entry **Courses** (replaces **Review codes**).

- **Courses list** (`/courses`): grouped by school year (current first, then archived), only courses where
  the teacher is listed. Shows roster errors from `RosterListing.errors` with file names, and a
  "Reload roster" button.
- **Course page** (`/courses/[id]`):
  - **Code**: shows the course code (created on first view), "Copy for Moodle" (reuse `moodleLine`),
    "New code" (rotate; old code stops working immediately, sessions stay valid).
  - **Decks**: assigned decks in order (drag or up/down), per deck: unlocked-to slider/number,
    "Present" (starts a course presentation), "Remove", "Copy to…" (pick any other non-archived course
    of the teacher (any year; the source may be archived, to carry last year's decks over); copies the assignment with `unlocked_to = 0`). "Add deck" picks from the
    deck repo. "Copy all decks to…" copies the whole list.
  - **Students**: roster with sign-in state (has a session / never signed in), last seen, participation
    count, and **Revoke** / **Restore** / **Sign out everywhere**. Revoke blocks the student and signs them out
    (all sessions, open name requests); participant tokens stay, and every live and course request checks
    `course_blocks`, so a revoked student drops out of a running live view within one poll. Sessions are
    course-independent: revoking in one course signs the student out of their other courses too, where they can
    sign in again. Restore does not bring sessions back; the student signs in again. Sign out everywhere
    (`POST /api/courses/:id/students/:email/sign-out`) also rotates the participant tokens of live
    presentations, without blocking.
  - **Participation**: table students × course presentations (date, deck): present / absent, and per
    presentation how many exercise runs the student answered of how many were opened. CSV export.
  - Archived course: everything read-only except Participation, Revoke/Restore and the code.
- **Years** (on the courses list): an archived year shows **Delete year…** — dialog that requires typing
  the year id. After deletion the UI says which roster folder can now be removed.
- **Present** for a course works like today's presentation view; the projector's join panel shows
  "Students: open SlideBuddy → POS 3EHIF" instead of a live code. The presentation's end raises
  `course_decks.unlocked_to` to `max(unlocked_to, max_reached)` (also on idle expiry).
- **Ad-hoc**: the existing "Present" on the Decks page still creates an anonymous live-code presentation.

### Designs

Figma file `IIYNY7PYqcsWEPXcY57CAP` ("SlideBuddy UI"), page **Screens – Courses** (`61:852`). Same tokens,
text styles and components as the rest of the redesign (page "Components").

| Screen | Node |
|---|---|
| C1 Courses list (roster error banner, current + archived year) | `62:10` |
| C2 Course – decks tab (order, unlocked-to, copy, present, code card) | `63:29` |
| C3 Course – students tab (access state, revoke/restore) | `64:95` |
| C4 Course – participation tab (lessons × students, CSV) | `64:331` |
| C5 Copy deck to courses dialog | `65:188` |
| C6 Delete school year dialog | `65:332` |
| S1 Course code → school email | `66:290` |
| S2 Check your mail + PIN | `66:319` |
| S3 Your courses | `66:355` |
| S4 Course home (live banner, review decks) | `66:403` |
| S5 Access revoked | `66:452` |

Authorisation: a teacher may manage a course only if their email is in `course.teachers` **or** they were invited to it
(table `course_teachers`, below); otherwise 404. The teacher still has to exist in `teachers` (`npm run teacher:add`).

**Co-teachers** (docs/spec-ownership-public-auth.md §3.3). Invited teachers have the rights of roster teachers; the
roster itself knows nothing about them. Routes (teacher session only, any course teacher may use them):
`GET /api/courses/:id/teachers` → `[{ email, name: string | null, source: 'roster' | 'invited' }]`;
`POST /api/courses/:id/teachers { email }` → 201 with the entry (`404 TEACHER_NOT_FOUND` if no such teacher,
`409 ALREADY_TEACHER` if roster or already invited); `DELETE /api/courses/:id/teachers/:email` → 204 (only invited:
`409 ROSTER_TEACHER` for roster teachers, 404 for unknown ones; a teacher may remove themselves). POST and DELETE are
`409 ARCHIVED` for archived years like the other course changes; GET always works. The detail's `teachers` lists roster
and invited emails. Deleting a school year also deletes its invites.

**Students added in the web UI** (docs/spec-course-students-web.md). The Students tab can add students (single or pasted list), rename and remove them; they live in `course_students` on top of the roster, which is unchanged. Routes: `POST /api/courses/:id/students`, `PATCH|DELETE /api/courses/:id/students/:email`; every `CourseStudentState` carries `source: 'roster' | 'added'` and `lastName`. Deleting a school year also deletes its `course_students` rows.

## 8. Archiving and deletion

- A year is **archived** once today > `endsOn` (checked on roster reload and daily). On first detection the
  backend sets `school_years.archived_at` and pins every `course_decks` row of the year to the deck's
  current commit (`git log -1 --format=%H -- decks/<slug>`). Not a git checkout → no pin, a warning is logged by the backend (decks may change under archived courses).
- Archived courses: no new presentations, no deck changes; review, participation and revoke still work.
- Serving a pinned deck: `DeckRepo.getDeckAt(slug, commit)` renders from `git show <commit>:decks/<slug>/…`
  (deck file, theme, assets), cached per (slug, commit).
- **Delete year** (`POST /api/courses/years/delete`, teacher action, archived years only, any teacher of a course of that year — to be
  revisited when there are several teachers): in one transaction delete `course_codes`, `course_decks`,
  `course_blocks`, course presentations (participants/runs/answers cascade) and login requests of the
  year's courses; set `school_years.deleted_at`. Then delete student sessions whose email is no longer in
  any non-deleted course. The JSON files of that year are ignored from now on.

## 9. Participation and PensumSuite

What we keep per course presentation: who joined (`participants.student_email`, `joined_at`), which runs
were opened, and each student's answers with score. Participation = joined, and answered k of n runs.

Later hand-over to PensumSuite's grading module as assessments, one per course presentation:
kind `PARTICIPATION` (not in PensumSuite's kind list yet — additive change to agree on) or
`CHECK_QUESTION`, `source = 'slidebuddy'`, student id = email, points = runs answered (or correct, if
wanted). Out of scope now; the data model supports it.

## 10. Configuration

| Env | Meaning |
|---|---|
| `ROSTER_DIR` | folder with the course JSON files; empty = courses disabled (ad-hoc only) |
| `PUBLIC_STUDENT_URL` | base URL of the student app, for sign-in links |

Mail: student sign-in mails go to school addresses; check early that mails from the configured sender are
not filtered as spam by the school's mail system.

## 11. Retiring review codes

Creating review codes is removed from the UI when the Courses UI ships; existing codes keep working.
A later migration drops `review_codes` and the `/api/review` routes once no code is in use.

## 12. Acceptance criteria

1. With two course JSON files, a teacher listed in both sees both courses; a teacher listed in neither sees none and gets 404 on their URLs.
2. A broken JSON file shows an error naming the file; its last good version keeps working.
3. A student on the roster can sign in with course code + email via link or PIN; a non-roster email gets the same 202 and no mail.
4. A signed-in student sees only decks with `unlocked_to >= 1` and only slides up to it; exercise and dashboard slides stay hidden in review.
5. A course presentation is joinable from the course home without a code; answers survive ending the presentation and a rejoin from another device.
6. Revoke blocks the student within one poll interval in live view and on every course request and ends their sessions; Restore re-enables, the student signs in again.
7. Ending a course presentation raises `unlocked_to` to `max_reached`.
8. Copying a deck to another course creates the assignment with `unlocked_to = 0` and no other state.
9. After `endsOn` the course is read-only for the teacher (except participation, revoke, code), review still works for students and serves the pinned commit.
10. Deleting an archived year removes all its course data and sessions only used by it; its JSON files are ignored afterwards.
11. Ad-hoc live presentations behave exactly as before.

## 13. Tasks

Each task is done by a Sonnet subagent and reviewed before commit (see `AGENTS.md`). Verify for every
backend task: `cd backend && npm run lint && npm test`; for frontend tasks additionally
`npm run check && npm test` in the touched app.

| # | Task | Depends on |
|---|---|---|
| T1 | `lib/roster/`: types, zod schema, `JsonRosterSource` (scan, validate, last-good, mtime reload), `ROSTER_DIR` config; unit tests with fixture folders | — |
| T2 | Migration 0006 (§4); `codeTaken` across all code tables; `findByLiveCode` only live; migrate test | — |
| T3 | Course codes + teacher course routes: list, detail (roster + code), rotate code, reload roster, authorisation (§7) | T1, T2 |
| T4 | Course decks: assign, order, unlock, remove, copy (single and all) — routes + lib + tests | T3 |
| T5 | Student sign-in (§5): login request, mail with link + PIN, verify, sessions, logout, rate limits, `studentCourseAuth` | T1, T2 |
| T6 | Student course API (§6): me, course home, review deck/slides/css with `unlocked_to` | T4, T5 |
| T7 | Course presentations: start for a course, join via session (participant reuse + token rotation), end = keep data + raise `unlocked_to`, idle expiry = end; ad-hoc unchanged | T4, T5 |
| T8 | Revoke/restore + participation query + CSV | T7 |
| T9 | Teacher UI: Courses list, course page (code, decks, students, participation), present from course, projector join panel text; hide Review codes | T3, T4, T7, T8 |
| T10 | Student UI: code → email → check mail / PIN, signin route, my courses, course home, review of course decks, join live | T5, T6, T7 |
| T11 | Archiving: detection, commit pinning, `getDeckAt`, read-only enforcement | T4, T6 |
| T12 | Year deletion (§8) + UI dialog | T11, T9 |
| T13 | Docs: deployment (ROSTER_DIR, PUBLIC_STUDENT_URL, mail check), README, example roster file | T9, T10 |

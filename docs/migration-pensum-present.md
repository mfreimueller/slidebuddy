# Migration: SlideBuddy → Pensum::Present

Status: draft 2026-12-04, nothing implemented; decisions D1-D6 taken 2026-12-04 (§13). Target: PensumSuite
(`~/git/SPG/_projects/PensumSuite`, `briefing/briefing.md`, `briefing/events.md`). This document is the source of
truth for moving SlideBuddy into the suite; it can be copied to `PensumSuite/briefing/present.md` once the remaining
open points (§13.2) are settled. Companion document: ParsonXam → Pensum::Revision and the shared Parsons library,
`~/git/Personal/_work/parsonxam/docs/migration-pensum-revision.md`.

## 1. Goal

SlideBuddy becomes **Pensum::Present**, one more system of the Pensum Suite, built like the others:

- Java 27, Spring Boot 4.1, Spring Modulith, Maven reactor, PostgreSQL (one schema per module), RabbitMQ streams,
  RustFS for binary content, campus LDAP for sign-in, Docker Compose.
- No SlideBuddy-only master data: school years, courses, teachers and students come from the admin module.
- Course presentation results feed the grading module like any other assessment.
- Teachers and students see no change in behaviour (same features, same deck format, same exercise rules), except
  that they sign in with their campus account, courses are the suite's courses (D1), and **ad-hoc presentations are
  dropped** (D3): every presentation belongs to a course.

### Non-goals

- Ad-hoc (anonymous, live-code) presentations and review codes. Both end with the cutover.
- New features. The migration is behaviour-preserving; new work (e.g. the Teams publish spec) waits until after the
  cutover, or is built straight into Pensum::Present.
- Rewriting the Marp renderer in Java (§4).
- A redesign. Both frontends are ported to Vue (D6, §10) with the current screens and flows; the suite's common look
  is a separate design task.

## 2. What SlideBuddy is today (inventory)

| Part | Technology | Notes |
|---|---|---|
| `backend/` | Node ≥ 20, Hono, mysql2, zod, nodemailer | ~4,900 lines in `routes/` + `lib/`; 15 migrations as TS files (`src/db/migrations/`) |
| Rendering | `@marp-team/marp-core`, shiki, MathJax, custom HTML allowlist | `lib/decks/parse.ts`, `html_policy.ts`, `split_exercises.ts`; Node-only libraries |
| `teacher/` | SvelteKit SPA | decks, deck editor, courses, presenter, projector |
| `student/` | SvelteKit SPA, mirrored to a public repo, GitHub Pages | cross-origin to the API; contract in `docs/api-contract.md` |
| `cli/` | Node, no dependencies | agents pull/push decks with `sbp_…` tokens |
| Database | MariaDB | decks and images (as blobs) live in the database |

### 2.1 API surface (by area)

| Area | Routes (prefix `/api`) | Auth today |
|---|---|---|
| Teacher auth | `teacher/auth/request-link`, `verify`, `logout` | magic link mail |
| Deck editing | `teacher/decks/*` (list, source, save with revision, create, patch, delete, duplicate, render, assets, versions, restore) | teacher session or agent token `sbp_…` |
| Deck serving | `decks/:slug/assets/*`, `decks/:slug/s/:snapshotId/assets/*` | public by path |
| Courses (teacher) | `courses/*` (list, reload roster, years/delete, code, name-signin window/approval/requests, revoke/restore/sign-out, decks assign/order/unlock/copy, start presentation, participation + CSV) | teacher session, teacher ∈ `course.teachers` |
| Presentations (teacher) | `teacher/presentations/*` (create ad-hoc (dropped, D3), state, goto, join-lock, exercise start/close/reveal, participants, kick, end, open-answers + CSV) | teacher session |
| Student sign-in | `student/lookup`, `login`, `login/verify`, `name-signin/*`, `logout`, `me` | course code + mail PIN/link, or name pick |
| Student courses | `student/courses/:id`, `…/live/join`, `…/decks/:slug` | student session |
| Live (student) | `student/join`, `student/p/:code/state` (ETag polling), `deck-css`, `slides/:i`, `answers` | participant token |
| Review codes | `review/:code` | review code (being retired, spec-courses §11) |
| Health | `health` (`apiVersion`) | none |

### 2.2 Data (MariaDB)

| Group | Tables |
|---|---|
| Identity | `teachers`, `login_tokens`, `teacher_sessions`, `agent_tokens` |
| Decks | `decks`, `deck_blobs` (content-addressed images), `deck_assets`, `deck_snapshots` (immutable), `deck_versions`, `deck_themes` |
| Live | `presentations`, `participants`, `exercise_runs`, `answers` |
| Courses | `course_codes`, `course_decks`, `course_blocks`, `school_years` |
| Student sign-in | `student_login_requests`, `student_sessions`, `name_signin_claims`, `name_signin_requests` |
| Legacy | `review_codes` |

Master data (years, classes, courses, students) comes from JSON files behind `RosterSource`
(`backend/src/lib/roster/`), designed to be swapped for a `PensumRosterSource` (spec-courses §3).

## 3. Target architecture

Pensum::Present follows the pattern the suite already uses for Pensum::Revision: **a teacher module inside the
Pensum::Teacher modulith and a thin student application, connected only by a RabbitMQ stream.** Students never
access Pensum::Teacher (briefing: Architecture).

```
                 ┌──────────────────────────── pensum-teacher (modulith) ───────────────────────────┐
 teacher SPA ──▶ │ present ──in-process──▶ admin (courses, students, school years, teachers)         │
 (/present)      │    │    ──in-process──▶ grading (AssessmentCreated / ScoreRecorded equivalents)  │
                 │    │ HTTP (internal)                                                              │
                 └────┼──────────────────────────────────────────────────────────────────────────────┘
                      ▼                         │ outbox                          ▲
            pensum-present-renderer             ▼                                 │
            (Node, stateless, internal)   stream pensum.present ◀──────────────────┘
                                                │ ▲
                                                ▼ │
                 student SPA ──▶ pensum-present-student (Spring Boot, schema present_student)
                                                │
       RustFS bucket "present": deck images, rendered snapshots (read by teacher module and student app)
```

| Unit | Kind | Owns | Replaces |
|---|---|---|---|
| `pensum-teacher` module `present` | Spring Modulith module | decks, versions, themes, course deck assignments, presentations, runs, answers (graded), participation, agent tokens; schema `present` | SlideBuddy backend: teacher routes, grading, deck store |
| `pensum-present-student` | Spring Boot app, port 8085 | live view state, student-visible slides, a student's own answers, review; schema `present_student` | SlideBuddy backend: student routes |
| `pensum-present-renderer` | Node service (internal only, no public port) | nothing (stateless) | `lib/decks/parse.ts` & co. |
| `pensum-events`, package `events.present` | Java records | the stream contract (§7) | — |

Why the split and not one Spring app with student endpoints: the briefing forbids students talking to
Pensum::Teacher, and the split keeps exercise solutions inside the teacher module until a reveal, exactly as the
revision contract does for Parsons puzzles. Cost: every live action (goto, start, answer) crosses the stream once.
RabbitMQ streams deliver in milliseconds; SlideBuddy's own student poll interval is the larger delay.

### 3.1 Module boundaries inside Pensum::Teacher

`present` depends on `admin` (read courses, rosters, school years, teachers) and on `grading` (hand over
assessments and scores). Nothing depends on `present`. `ModularityTests` must stay green. The `present` module
publishes no mail (only `admin` sends mails); with LDAP sign-in it has no mail to send anyway.

## 4. Rendering: keep Marp in Node

The deck format is Marp Markdown with SlideBuddy's exercise fences. Rendering needs marp-core (markdown-it plugins,
directives, themes), shiki and MathJax. None of these exist on the JVM, and a Java re-implementation (flexmark etc.)
would render decks differently from Marp CLI/VS Code, which is the reason the format was chosen.

**Decision (proposed): extract the renderer into a small stateless Node service, `pensum-present-renderer`.**

- One endpoint family, internal network only (not exposed by the reverse proxy; called only by `pensum-teacher`):
  - `POST /render/deck` `{ markdown, themes: {name: css}, assetBase }` →
    `{ title, slideCount, exerciseSlideCount, css, slides: [{ index, kind, html, exercises? }], errors: [{slide, message}] }`
  - `POST /render/slide` `{ markdown, themes, slide, assetBase }` → the editor preview (today's `POST …/render`)
  - `GET /health` → `{ status, rendererVersion }`
- It contains, unchanged: `parse.ts`, `html_policy.ts` (HTML allowlist), `split_exercises.ts`, `separators.ts`,
  `check_html.ts`, the exercise validator. These stay the **single implementation** of the deck format; Java never
  parses Markdown or exercise fences.
- Exercise objects come back complete (solutions included) and are stored by the teacher module. Grading answers
  (`lib/grading.ts`, `answers.ts`) **is** ported to Java, because it runs on every submission and must be
  transactional with the answer row (§6.3).
- Docker image built from the existing `backend/` sources; versioned with `rendererVersion`, which is stored with
  every rendered snapshot (§5.3) so a renderer upgrade can re-render lazily.

Alternatives considered: GraalJS inside the JVM (runs marp-core but not shiki's WASM/Oniguruma reliably, large
memory, hard to debug) and a Java rewrite (format drift). Both rejected.

**This extraction can be done inside SlideBuddy first** (phase 1, §12): the Hono backend calls the renderer over
HTTP, all existing tests keep passing, and the later Java module reuses the same service unchanged.

## 5. Data migration (MariaDB → PostgreSQL)

### 5.1 Schemas and roles

Add to `docker/postgres/init/01-schemas.sql`:

```sql
CREATE ROLE pensum_present_student LOGIN PASSWORD 'pensum_present_student';
CREATE SCHEMA present         AUTHORIZATION pensum_teacher;          -- module "present" of pensum-teacher
CREATE SCHEMA present_student AUTHORIZATION pensum_present_student;
```

Schema changes from then on are **Flyway** migrations per schema (`db/migration/present/V1__init.sql`, …), replacing
`backend/src/db/migrate.ts`. Teacher-module migrations live in `pensum-teacher`, student-side ones in
`pensum-present-student`.

### 5.2 Type mapping

| MariaDB | PostgreSQL | Note |
|---|---|---|
| `INT UNSIGNED AUTO_INCREMENT` PK | `bigint GENERATED ALWAYS AS IDENTITY` | internal ids only; ids that leave the module become UUIDs (§5.4) |
| `DATETIME` | `timestamptz` | SlideBuddy writes UTC; **verify** the connection time zone before the import (§12, P7) |
| `ENUM(...)` | `text` + `CHECK` | easier to extend than Postgres enums |
| `JSON` | `jsonb` | `answers.payload`, `deck_snapshots.assets` |
| `MEDIUMTEXT` | `text` | |
| `MEDIUMBLOB` (`deck_blobs.bytes`) | object in RustFS | key `blobs/<sha256>`; table keeps `sha256, content_type, size` |
| `TINYINT(1)` | `boolean` | |
| `utf8mb4_unicode_ci` comparisons | `text` (+ `citext` or `lower()` where compared case-insensitively) | emails are already stored lowercase |

### 5.3 Table by table

| SlideBuddy table | Pensum::Present | Change |
|---|---|---|
| `teachers` | — (LDAP, admin module) | every `teacher_id` / `created_by` / `updated_by` becomes the teacher's **email** (suite convention) |
| `login_tokens`, `teacher_sessions` | — | Spring Security + LDAP sessions |
| `agent_tokens` | `present.agent_token` | owner = teacher email; still hash-only. Candidate for a suite-wide "personal access token" later |
| `decks` | `present.deck` | `created_by`/`updated_by` → email; `source`, `parse_error`, `revision` unchanged |
| `deck_blobs` | `present.blob` + RustFS `blobs/<sha256>` | bytes move to RustFS |
| `deck_assets`, `deck_versions`, `deck_themes` | `present.deck_asset`, `present.deck_version`, `present.theme` | as is |
| `deck_snapshots` | `present.deck_snapshot` | + `rendered_key` (RustFS prefix `rendered/<snapshotId>/<rendererVersion>/`), + `renderer_version` |
| `presentations` | `present.presentation` | + `public_id uuid` (§5.4); `teacher_id` → `teacher_email`; `course_id uuid` |
| `participants` | `present.participant` | `student_email` stays the key for course presentations |
| `exercise_runs`, `answers` | `present.exercise_run`, `present.answer` | as is (internal exercise ids, server-side scores) |
| `course_decks` | `present.course_deck` | `course_id` refers to the admin module's course; drop the legacy `pinned_commit` |
| `course_blocks` | `present.course_block` | `blocked_by` → email. Keep: revoking access to slides is a Present concern, not an admin one |
| `school_years` | — (admin module) | archive/delete come from admin (§6.4) |
| `course_codes` | — | course codes only existed to find the course before sign-in; with LDAP the student sees their courses directly, and ad-hoc presentations (the other code users) are dropped (D3) |
| `student_login_requests`, `student_sessions`, `name_signin_*` | — | replaced by LDAP sign-in. Name sign-in was a workaround for greylisted mail |
| `review_codes` | — | dropped (spec-courses §11 already retires them) |

Student-side schema `present_student` is new (it has no SlideBuddy counterpart, because the monolith read the
teacher tables): `presentation_view` (public id, course, current/max slide, rev, run states, participant allow-list),
`participant` (student email or anonymous name, token hash, kicked), `own_answer` (payload as the student sent it,
plus feedback from `AnswerEvaluated`), `course_deck_view` (course, slug, title, unlockedTo, rendered key),
`course_member` (§6.5), `consumer_offset`, `processed_event`.

### 5.4 Identifiers

- Students and teachers: lowercase school email (unchanged, already the suite convention).
- Courses: UUID from the admin module, in the **suite's course model** (D1). SlideBuddy's course (subject × class ×
  year, from the roster files) is not necessarily the same unit, so the ETL needs a `course_map.json`
  (SlideBuddy course id → suite course id) that the teachers confirm before the import. The ETL refuses to run while
  a SlideBuddy course with data is unmapped. If several SlideBuddy courses map to one suite course (e.g. "POS 3EHIF"
  and "DBI 3EHIF" both → "3EHIF"), their deck lists are concatenated (in the order of the map file, then by
  position; a slug assigned twice keeps the higher `unlockedTo`), blocks are merged (blocked in any → blocked), and
  their presentations keep their history under the shared course.
- Presentations: new `public_id uuid`; the internal bigint never leaves the module. No live codes: with ad-hoc gone,
  students join a running presentation from their course page only.
- Exercise ids on the stream: the **per-presentation public ids** from `lib/public_ids.ts` (HMAC with the
  presentation secret) are computed by the teacher module before publishing. The student app only ever sees public
  ids, exactly like today's student API; the secret never leaves `present`.
- Deck slugs: unchanged (course assignments, CLI and download zips depend on them).

### 5.5 What is migrated

| Data | Migrated? |
|---|---|
| Decks, themes, assets, versions, snapshots | yes, all (including soft-deleted decks, because their slugs stay reserved) |
| Course deck assignments, unlock state, pinned snapshots, blocks | yes |
| Ended course presentations with participants, runs, answers | yes (participation history of the school year) |
| Running presentations | no: cutover happens with nothing live (§12, P7) |
| Ad-hoc presentations | no: the feature is dropped (D3); they are deleted on end anyway |
| Sessions, sign-in requests, name sign-ins, course codes, review codes, teachers | no |
| Agent tokens | yes (hashes; owners mapped to emails); tokens keep working |

ETL: a one-off Spring `CommandLineRunner` in `pensum-teacher` under profile `import-slidebuddy`, reading MariaDB over
JDBC and writing schema `present` + RustFS in one run per table group. Idempotent (upserts keyed by slug / sha256 /
original id kept in an `import_source_id` column), with a `--dry-run` that prints counts. Verification: row counts
per table, sha256 of every blob after upload, every deck re-rendered by the renderer with no new errors, and a
participation CSV of 3 sample courses compared byte-for-byte with SlideBuddy's export.

## 6. Behaviour mapping

### 6.1 Identity and access

| Today | Pensum::Present |
|---|---|
| Teacher magic link (`teacher/auth/*`), `teachers` table | campus LDAP via Spring Security (suite-wide); role `TEACHER` |
| Teacher may manage a course iff email ∈ `course.teachers` | same rule, asked from the admin module |
| Student: course code → email → mail PIN/link, or name pick | campus LDAP login in `pensum-present-student`; role `STUDENT` |
| Student course access = session ∧ on roster ∧ not blocked ∧ year not deleted | LDAP identity ∧ `course_member` ∧ not blocked (both from the stream, §6.5) ∧ year not deleted |
| Agent tokens `sbp_…` for `/teacher/decks` only, default deny | unchanged semantics, a separate `SecurityFilterChain` for `/api/present/teacher/decks/**`; CLI only changes its base URL |
| Ad-hoc presentation: anonymous, name + live code | dropped (D3). Every participant is a signed-in course member; the anonymous paths (`student/lookup`, `student/join`, live codes, join lock, guess limiter) are not ported |

### 6.2 Decks and editor

Unchanged rules (spec-deck-editor, api-contract "Deck editing"): revisions with `409 REVISION_CONFLICT`, markdown
stored even when it does not render, strict agent saves (`422 DECK_INVALID`), version history rules (50 + newest
teacher version), soft delete with `409 DECK_IN_USE`, slug rules, asset sniffing from bytes, `ASSET_IN_USE`.

Changes: `render` and save-time validation call the renderer service; asset bytes go to RustFS; asset responses keep
`X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox` for SVG. Import (`decks:import`) and
"Download all (.zip)" are kept: the import becomes a teacher-module endpoint/command that reads the same zip layout,
so the export of the old system is also a fallback migration path.

### 6.3 Live presentations

The teacher module is the command side and owns all state; the student app holds a read model built from the
stream.

| Step | Today (one process) | Pensum::Present |
|---|---|---|
| Start | create presentation, snapshot deck | teacher: snapshot + render (or reuse rendered snapshot), write rendered slides to RustFS, publish `PresentationStarted` |
| Goto | bump `rev`, raise `max_reached` | publish `PresentationProgressed {currentSlide, maxReached, rev}` |
| Student polls state | `GET /student/p/:code/state` with ETag | same endpoint on the student app, answered from `presentation_view`; ETag = `rev` |
| Student loads a slide | gated by `visibleSlides` | student app applies the same gating to the rendered slides in RustFS; solutions are not in those files |
| Exercise start/close | run phase | publish `ExerciseRunChanged {slide, phase}` |
| Answer | validate, grade, store | student app validates shape + run open + rate limit, stores `own_answer`, publishes `AnswerSubmitted`; teacher grades (ported `grading.ts`), stores `answer`, publishes `AnswerEvaluated` |
| Reveal | solutions in slide response | `ExerciseRunChanged {phase: revealed, solutions}`; only now do solutions reach the student app |
| Join / kick / revoke | rows in participants / course_blocks | `ParticipantJoined` (student → teacher), `ParticipantKicked`, `CourseAccessChanged` (teacher → student) |
| End / 12 h idle | ad-hoc deleted, course kept, `unlocked_to` raised | course presentation kept, `unlocked_to` raised (the only kind left); publish `PresentationEnded`, `CourseDeckChanged` with the new `unlockedTo` |

The student app only lets course members who are not blocked join (`POST /student/courses/:id/live/join`); the
teacher module is told about each join and can kick. Parsons answers are graded with the shared `pensum-parsons`
library (D5), the same code the revision module uses.

Live updates stay **polling with ETag** in the first version: it is proven with full classes and needs no new
infrastructure. The briefing's WebSocket option (module-owned STOMP endpoint) is a later, separate change.

### 6.4 Courses, school years, archiving

- `RosterSource` is replaced by an in-process port in the teacher module: `present` calls the admin module's API
  (`CourseDirectory`-style: course by id, courses of a teacher, students of a course). The JSON roster files and
  "Reload roster" disappear.
- Archiving: the admin module owns school years. `present` listens to admin application events
  `SchoolYearArchived` (pin every course deck of the year to a snapshot, make it read-only) and `SchoolYearDeleted`
  (delete course presentations, blocks and deck assignments of the year). Today's "Delete year…" dialog moves to the
  admin UI. These two events do not exist yet: additive change for the admin module.
- Courses are the suite's courses as the admin module defines them (D1). Present adapts: deck lists, unlock state,
  blocks and participation hang off the suite's course id. Teachers who taught two subjects in one class under two
  SlideBuddy courses may find both subjects' decks in one course list after the merge (§5.4); deck folders keep them
  apart visually. If admin later introduces subject-level courses or groups, Present follows without a schema change
  (it only stores the course id).

### 6.5 What the student app needs to know about courses

`pensum-present-student` must know which student may see which course, without calling Pensum::Teacher. The same
need exists for Pensum::Learning ("unlockable per course"). **Agreed (D2):** the admin module publishes course
membership on a new stream `pensum.courses` (`CourseChanged {courseId, name, schoolYear, teachers, students}`, full
state per event, like `GradeChanged`; `CourseDeleted {courseId}`). `pensum-present-student` consumes it into
`course_member`. It is a prerequisite of P5; Present does not publish its own membership events.

### 6.6 Grading hand-over

Replaces spec-courses §9's "later" with a concrete rule. When a course presentation ends, the `present` module hands
over in-process to the grading module, using the `AssessmentCreated` / `ScoreRecorded` records:

- one assessment per ended course presentation with at least one exercise run: `kind` = **`PARTICIPATION`** (D4;
  new enum value in `AssessmentCreated` and in the grading rules' kind list, an additive change to the scores
  contract), `title` = "<deck title> (<date>)", `heldOn` = presentation date, `maxPoints` = number of graded runs
  (open exercises never count), `createdBy` = presenting teacher;
- per course student: `GRADED` with points for joined students, `ABSENT` for students who did not join. `ABSENT`
  never lowers the grade (grading rules). Points rule and default: §13.2 O1.
- the teacher can switch the hand-over off per course, because many lessons are practice.

### 6.7 Mail

SlideBuddy only sends sign-in mails; they go away with LDAP. Nothing in Pensum::Present sends mail. Future mails
(e.g. "slides published") go through the admin module like every other mail in the suite.

## 7. Event contract: stream `pensum.present` (draft)

Package `at.spengergasse.pensum.events.present` in `pensum-events`. Conventions exactly as in `events.md`
(common fields `eventId, type, version, occurredAt, source`; routing key and filter value = type; at-least-once;
idempotent consumers; additive changes only). Retention `x-max-age: 7D`: the teacher module's tables are the source
of truth, the student app can be rebuilt from a full re-publish (`PresentationResync`, below).

| Event | Direction | Key fields |
|---|---|---|
| `PresentationStarted` | teacher → student | `presentationId`, `courseId`, `title`, `deckSlug`, `renderedKey`, `slideCount`, `exercises: [{slide, publicIds, kinds}]` (no solutions); who may join comes from `pensum.courses` and the blocks |
| `PresentationProgressed` | teacher → student | `presentationId`, `rev`, `currentSlide`, `maxReached` |
| `ExerciseRunChanged` | teacher → student | `presentationId`, `rev`, `slide`, `phase` (`open`/`closed`/`revealed`), `solutions?` (only for `revealed`, by public id), `distribution?` (only what the projector shows students, if anything) |
| `PresentationEnded` | teacher → student | `presentationId` |
| `ParticipantJoined` | student → teacher | `presentationId`, `participantId`, `studentId` (email from the login, never from the request) |
| `ParticipantKicked` | teacher → student | `presentationId`, `participantId` |
| `AnswerSubmitted` | student → teacher | `presentationId`, `participantId`, `slide`, `exerciseId` (public), `payload` (as in api-contract) |
| `AnswerEvaluated` | teacher → student | `presentationId`, `participantId`, `exerciseId`, `score`, `correct` (never sent for `open` exercises) |
| `CourseDeckChanged` | teacher → student | `courseId`, `deckSlug`, `title`, `position`, `unlockedTo`, `renderedKey`, `slideCount`, `archived` |
| `CourseDeckRemoved` | teacher → student | `courseId`, `deckSlug` |
| `CourseAccessChanged` | teacher → student | `courseId`, `studentId`, `blocked`, `signOut` (rotate participant tokens) |
| `PresentationResync` | teacher → student | full state of one presentation or course; sent on teacher start-up for everything live and on request |

Rendered content is **not** put on the stream (slides with images can be megabytes). Events carry `renderedKey`; the
student app reads the files from RustFS (`rendered/<snapshotId>/<rendererVersion>/slide-<n>.html`, `deck.css`,
`exercises.public.json`) with read-only credentials and serves them under the same gating as today. Assets are
served by the student app from `blobs/<sha256>` through the snapshot's asset map.

## 8. REST API in the suite

- Teacher API: `pensum-teacher` under `/api/present/**` (same resource shapes as today's `/api/courses`,
  `/api/teacher/decks`, `/api/teacher/presentations`, so the teacher SPA changes only its base path).
- Student API: `pensum-present-student` under `/api/**` with the paths of `docs/api-contract.md` minus the sign-in
  group (`lookup`, `login`, `login/verify`, `name-signin/*`, `logout`), the ad-hoc `join` and `review/:code`; `me`
  comes from the LDAP identity. The live API (`/student/p/:code/*`) is keyed by the presentation's public id instead
  of a live code.
- Error bodies: today `{ error: <CODE>, message }`. Use Spring's `ProblemDetail` (RFC 9457) with two extension
  properties, `error` (the same code) and `message` (same text as `detail`), so every existing client keeps working;
  `message` can be dropped once the frontends read `detail`. The codes themselves (`REVISION_CONFLICT`,
  `DECK_IN_USE`, `RATE_LIMITED`, …) are kept verbatim.
- `API_VERSION` / `GET /health` → Actuator `info` exposes `apiVersion`; the student app's version banner keeps working.
- OpenAPI (springdoc) is generated for both apps; `student/src/lib/types.ts` is generated from it instead of the
  hand-kept copy of `api_types.ts` (removes the "Type sync" rule).

## 9. Non-functional requirements to keep

Each line is a test in the new code (ported from the existing vitest suite where one exists).

- Request body limits: 64 KB default, 2 MB deck source/render, 16 MB asset upload (`413 PAYLOAD_TOO_LARGE`), also
  for chunked bodies.
- Rate limits and their codes (api-contract "Limits and lock-out") for everything that survives LDAP and the end of
  ad-hoc: answers (30 per participant and minute), course live join (20 per student and minute). Implementation: Bucket4j with in-memory buckets (single instance
  per app, like today). Client address from the right-most untrusted `X-Forwarded-For` entry (`TRUSTED_PROXIES` →
  `server.forward-headers-strategy` + a trusted-proxy list), IPv6 by /64.
- Solutions never reach a student before reveal; internal exercise ids never reach a student (`400` for an internal
  id as `exerciseId`).
- HTML allowlist applied at render time (stays in the renderer), `deck-css` without `</`, SVG with CSP sandbox, every
  response with `nosniff` and `Referrer-Policy: no-referrer`.
- Open answers: never names on the projector, CSV escaping rules (`= + - @` prefixed with `'`, BOM, CRLF, `;`).
- A running presentation keeps its snapshot; autosave never loses typing.

## 10. Frontends

**Decided (D6): both apps are ported to Vue + TypeScript during the migration**, the suite standard (briefing:
"Frontends with VueJS, TypeScript", built with the frontend-maven-plugin). No Svelte code is shipped by Pensum.

| App | Today (lines of `.svelte`/`.ts`, tests excluded) | In the suite |
|---|---|---|
| Teacher | SvelteKit SPA, ~15,900 lines, Uberspace | Vue SPA in `pensum-teacher` (`src/main/frontend/present/`), served under `/present/`: decks, deck editor, courses, presenter, projector |
| Student | SvelteKit SPA, ~6,200 lines, GitHub Pages, cross-origin | Vue SPA in `pensum-present-student`, same origin as its API (the `/api` prefixing in `student/src/lib/assets.ts` is not needed) |

Scope of the port:

- **Same screens and flows** as today (Figma file "SlideBuddy UI" stays the reference), minus what the migration
  removes: all student sign-in screens (code, mail PIN, name pick), the ad-hoc join and live-code screens, review
  codes, the roster reload and the "Delete year…" dialog (moves to admin).
- **Carried over unchanged** where code is framework-free TypeScript: API client and types (generated from OpenAPI,
  §8), i18n dictionaries, the editor's slide-form ↔ Markdown conversion and exercise builders' validation
  (`teacher/src/lib/editor/*`), results/CSV helpers, the student exercise logic (`student/src/lib/exercise.ts`).
  These move first, with their unit tests, so the port is mostly components and routing.
- **Rewritten as Vue components:** every `.svelte` file. The Parsons drag-and-drop task is not ported separately: the
  student app uses the suite's shared Vue Parsons component (companion document §6, D5), which must support
  SlideBuddy's line puzzles exactly (touch, keyboard, Tab indentation).
- Slide content stays renderer HTML (§4); the Vue apps only embed it, as the Svelte apps do (same scaling, same
  CSS isolation, same asset URLs).
- Pinia for state, Vue Router (hash or history mode as the suite decides), Vitest + Vue Test Utils for unit tests,
  Playwright for end to end (§12, P2/P5).

Risk control: the Playwright suite (P2) is written **against today's Svelte apps** first and must pass unchanged
(apart from sign-in and selectors agreed via `data-testid`) against the Vue apps. That makes the port a
behaviour-preserving rewrite with a check, not a free redesign.

## 11. Deployment

- Compose: add `pensum-present-student` (8085) and `pensum-present-renderer` (internal, no published port, healthcheck
  `GET /health`) to `compose.yaml`; RustFS bucket `present` with two access keys (teacher: read/write, student app:
  read-only).
- RabbitMQ: stream `pensum.present` declared by both sides with the same arguments (`x-queue-type: stream`,
  `x-max-age: 7D`) and a topic exchange of the same name bound with `#`.
- Uberspace, the deploy scripts, the GitHub Pages mirror and the public student repo are retired after cutover.

## 12. Phases

Each phase ends in a working system. Phases 1-2 happen in this repository; SlideBuddy keeps running in production
until phase 7.

| Phase | Where | What | Done when |
|---|---|---|---|
| P0 Decide | both | settle §13.2; add the present contract and the `PARTICIPATION` kind to `events.md`; specify `pensum.courses` and `SchoolYearArchived/Deleted` with the admin module; announce the end of ad-hoc presentations to teachers | decisions recorded in this file and in the briefing |
| P0b Shared library | PensumSuite | `pensum-parsons` (see the ParsonXam companion document) | golden vectors from SlideBuddy's `grading.ts` pass |
| P1 Extract renderer | slidebuddy | `renderer/` package (HTTP service, §4) from `lib/decks/*`; backend calls it; Dockerfile | all backend tests green with the renderer as a separate process |
| P2 Parity fixtures | slidebuddy | record request/response fixtures from the vitest suite (deck editing, live flow, grading of every exercise type, CSV exports); export grading test vectors from `grading.ts` as JSON; Playwright end-to-end suite against today's Svelte apps (deck editing incl. every slide form and exercise builder, presenting with projector and presenter view, course page tabs, student live view with every exercise type, review + PDF), selectors via `data-testid` | fixtures committed and usable from Java tests; Playwright suite green on SlideBuddy |
| P3 Decks in Pensum | PensumSuite | `present` module: Flyway V1 (decks, blobs, versions, themes, snapshots, agent tokens), RustFS store, editor API, import/download zip, agent token filter chain | deck parity fixtures pass; CLI works against it |
| P4 Presentations | PensumSuite | presentations, runs, answers, grading port, public ids, `pensum.present` producer/consumer, outbox | live-flow fixtures pass at the teacher API; grading vectors pass |
| P5 Student app | PensumSuite | `pensum-present-student`: read model, `pensum.courses` consumer, gating, answers, rate limits, LDAP login, course view and review | end-to-end Playwright: teacher presents, 30 simulated students follow, answer, reveal, end, review |
| P5b Student app in Vue | PensumSuite | port the student app to Vue (§10): framework-free TS first, then components; shared Parsons component | Playwright student flows from P2 green against Pensum |
| P6 Courses & grading | PensumSuite | admin port, archiving/deletion listeners, revoke, participation + CSV, grading hand-over (§6.6) | spec-courses acceptance criteria 4-10 pass on Pensum (1-3 are replaced by LDAP, 11 by D3) |
| P6b Teacher app in Vue | PensumSuite | port the teacher app to Vue (§10): editor libs first, then decks list, deck editor, courses, presenter, projector | Playwright teacher flows from P2 green against Pensum; teachers try the editor on a staging copy |
| P7 Cutover | both | teachers confirm `course_map.json` (§5.4), freeze SlideBuddy edits (read-only flag), run the ETL (§5.5), verify, switch DNS / announce new URL, keep SlideBuddy read-only for 2 weeks, then archive | verification report (§5.5) is clean; one real lesson held on Pensum::Present |
| P8 Retire | slidebuddy | archive the repos, delete the Uberspace service and GitHub Pages, keep the final "Download all" zip and a database dump | — |

Cutover timing: during a school break (no live lessons, so no running presentations to move), not in the last weeks
of a semester (participation data is being used then).

Rollback until the end of P7: SlideBuddy is only read-only, not removed; switching back is a DNS change plus
re-enabling writes. Decks edited in Pensum after cutover can be brought back via "Download all" + `decks:import`.

## 13. Decisions

### 13.1 Taken (2026-12-04)

| # | Decision | Consequence in this document |
|---|---|---|
| D1 | **Course model: the suite's.** Present uses the admin module's courses as they are; SlideBuddy's subject × class courses are not carried over as a concept. | ETL course map and merge rules (§5.4), §6.4 |
| D2 | **Admin additions agreed:** stream `pensum.courses` (`CourseChanged`, `CourseDeleted`) and application events `SchoolYearArchived`, `SchoolYearDeleted`. | §6.4, §6.5; no Present-owned membership event |
| D3 | **Ad-hoc presentations are dropped.** Every presentation belongs to a course; no anonymous access anywhere in Present. | §1, §5.3-5.5, §6.1, §6.3, §7, §8, §9 |
| D4 | **New assessment kind `PARTICIPATION`** in the scores contract and grading rules. | §6.6 |
| D5 | **Shared Parsons library** `pensum-parsons` for Present, Revision (and later Learning): puzzle model, template parser, scoring, seeded shuffle, public view. Specified in the ParsonXam companion document. | §6.3; P0b in §12 |
| D6 | **Both frontends are ported to Vue + TypeScript during the migration** (suite standard), with today's screens and flows. | §10; P2 gets an end-to-end suite against the Svelte apps, new phases P5b/P6b |

### 13.2 Still open

| # | Question | Recommendation |
|---|---|---|
| O1 | `PARTICIPATION` points: correct graded answers or answered runs? Hand-over on or off by default per course? | Points = correct graded answers (Parsons partial scores summed, so a half-right puzzle gives 0.5); off by default. |
| O2 | Student-side placement: own app (`pensum-present-student`) vs. a second module of `pensum-revision-student`. | Own app, like the other student systems; merge later if they turn out to share most code (both are "student follows the teacher's session"). |
| O3 | Agent tokens: keep Present-specific or suite-wide personal access tokens? | Present-specific for the migration (no behaviour change for the CLI); suite-wide later. |
| O4 | MS Teams publishing (`spec-teams-publish.md`, draft): build in SlideBuddy now or only in Pensum? | Build only in Pensum (`present` module, after P6); it needs the renderer anyway (PDF from rendered slides). |

## 14. Acceptance criteria

1. A deck exported from SlideBuddy ("Download all") and the ETL-migrated deck render identically (same slide count,
   same exercises, no new render errors) on Pensum::Present.
2. All parity fixtures from P2 pass against the Java implementation (status codes, error codes, response shapes).
3. Every grading test vector from `grading.ts` gives the same score and `correct` in Java.
4. A student never receives a solution before reveal, nor an internal exercise id, in any HTTP response or stream
   event they could read (checked by a test that scans all student-facing responses and `pensum.present` events
   before reveal).
5. With the student app stopped during a lesson, the teacher can keep presenting; after a restart the student app
   rebuilds its state from its stored offset or a `PresentationResync`, and students continue without rejoining.
6. Students sign in with their campus account and see exactly the courses they are members of; a revoked student
   loses access within one poll interval.
7. Ending a course presentation raises `unlockedTo` for students and (when enabled) creates one assessment with one
   score per course student in the grading module.
8. `ModularityTests` passes with the `present` module; `present` depends only on `admin` and `grading`.
9. After cutover, participation CSVs of migrated courses equal SlideBuddy's exports.
10. The `slidebuddy` CLI works against Pensum::Present with only a new URL and the existing token.
11. No endpoint of Pensum::Present answers a request without a campus sign-in (agent tokens excepted, deck editing
    only); there is no live code and no anonymous participant.
12. Parsons answers in Present and Revision are scored by the same `pensum-parsons` code; SlideBuddy's Parsons test
    vectors pass through it unchanged.
13. Pensum::Present ships no Svelte code; the P2 Playwright suite passes against the Vue apps.

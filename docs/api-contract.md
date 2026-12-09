# Student API contract

The student app (`student/`, deployed on its own to GitHub Pages) talks to the backend only through the
endpoints below. Base URL = `VITE_API_URL` (e.g. `https://<domain>/api`). Auth:

- **none**: public (the code or token in the body is the credential)
- **participant token**: `Authorization: Bearer <token>` from `POST /student/join` (per presentation)
- **student session**: `Authorization: Bearer <sessionToken>` from `POST /student/login/verify`

Response types are in `student/src/lib/types.ts` unless noted (`student.ts` = `student/src/lib/student.ts`).

| Method | Path | Auth | Response type |
|---|---|---|---|
| GET | `/health` | none | `{ status, db, apiVersion, timestamp }` (only `apiVersion` is read) |
| POST | `/student/lookup` | none | `LookupResponse` |
| POST | `/student/join` | none | `JoinResponse` |
| POST | `/student/login` | none | `{ requestId: string }` |
| POST | `/student/login/email` | none | `{ requestId: string }`; body `{ email }`. Sign-in mail without a course code, only sent if the email completed an email sign-in before for a course it may still use; **202** with the same answer otherwise (docs/spec-email-signin.md) |
| POST | `/student/login/verify` | none | `StudentSessionResponse` (`student.ts`); `courseId` is `null` when the request came from `/student/login/email` |
| POST | `/student/name-signin/list` | none (course code) | `NameSigninList` (`student.ts`); 403 `NAME_SIGNIN_CLOSED` when the teacher's window is closed |
| POST | `/student/name-signin` | none (course code) | `NameSigninRequestResponse` (`api_types.ts`); body `{ code, studentId }`. Course approval off (default): **200** `{ name, session: StudentSessionResponse }`, signed in at once, earlier sessions of the student are deleted. Approval on: **202** `{ requestToken, confirmCode, name }`. 403 `NAME_SIGNIN_CLOSED`, 404, 409 `ALREADY_TAKEN` (approval on, an approval for the name waits to be redeemed), 429 `RATE_LIMITED` (5 pending per name, 100 per course) |
| POST | `/student/name-signin/status` | none (256-bit `requestToken`) | `NameSigninStatusResponse`: `{ status: 'pending' \| 'declined' \| 'expired' }` or, once, `{ status: 'approved', session: StudentSessionResponse }` (earlier sessions of the student are deleted); 400 for a malformed token; no per-address limit |
| POST | `/student/logout` | student session | empty |
| GET | `/student/me` | student session | `StudentMe` (`student.ts`) |
| GET | `/student/courses/:courseId` | student session | `StudentCourse` (`student.ts`) |
| POST | `/student/courses/:courseId/live/join` | student session | `JoinResponse & { code: string }` |
| GET | `/student/courses/:courseId/decks/:slug` | student session | `ReviewResponse`: `{ title, maxSlide, css, slides }`. `slides` items are `{ index, kind: 'slide', html }` or, for unlocked exercise slides (self-study), `{ index, kind: 'exercise', html, exercises: PublicExercise[], solutions: Record<publicExerciseId, ExerciseSolution> }`; `open` exercises have no entry in `solutions`, a text solution carries `caseSensitive` when the exercise sets it. Dashboards never appear. Public ids and Parsons seeds are keyed with `review:course:<courseId>:<slug>`. Solutions are sent to the client (accepted, see `docs/spec-self-study-and-live-current.md`); the student app checks answers itself and sends nothing |
| GET | `/student/courses/:courseId/decks/:slug/slides/:i` | student session | `StudentSlideResponse`: one unlocked slide; for an exercise slide also `exercises` and `solutions` as above. Locked slide or dashboard: 403 `SLIDE_LOCKED` |
| GET | `/review/:code` | none (review code) | `ReviewResponse` as above; ids and seeds are keyed with `review:code:<reviewCodeId>` |
| GET | `/public/decks/:publicId` | none (the unguessable link) | `PublicDeckResponse`: `{ title, css, slides: [{ index, kind: 'slide'\|'exercise', html, exercises?: PublicExercise[] }] }`. The deck's last good version (so edits show up), every content slide, dashboards never (their indices leave gaps). Exercise slides are read-only: `exercises` as students see them in live mode, without solutions, correct flags or internal ids (ids and the Parsons shuffle are keyed with a per-deck secret, `decks.public_secret`; there is no way to answer). Unknown, malformed, private or deleted id, or a deck that never rendered: `404 NOT_FOUND` (counted as a wrong guess, 429 `RATE_LIMITED` after 300 in ten minutes, shared with the review codes). `Cache-Control: no-cache`, `ETag` (304 on `If-None-Match`), `X-Robots-Tag: noindex` |
| GET | `/student/p/:code/state` | participant token | `StudentState` (ETag / `If-None-Match`, 304 when unchanged) |
| GET | `/student/p/:code/deck-css?v=<deckVersion>` | participant token | CSS text |
| GET | `/student/p/:code/slides/:index?v=<deckVersion>` | participant token | `StudentSlideResponse` |
| POST | `/student/p/:code/answers` | participant token | `SubmitAnswersResponse` |

Exercise ids, Parsons line order and the deck version are per presentation for students: `PublicExercise.id`, the keys of `mine` and `solutions`, the `exerciseId` of submitted answers and `StudentState.deckVersion` (also in the state ETag and `?v=`) are keyed with the presentation's secret (`lib/public_ids.ts`). An internal exercise id is refused with 400 as `exerciseId`. The teacher API, the `answers` table and open answers keep the internal ids and `deck.version`; the secret is never part of a response.

The live code of a course presentation is no anonymous way in: `POST /student/join` answers `400 USE_COURSE` and `POST /student/lookup` answers `404 CODE_NOT_FOUND` (counted as a wrong guess). Signed-in students join through `POST /student/courses/:id/live/join`.

Request bodies are limited to 64 KB on every `/api/*` route (`413 PAYLOAD_TOO_LARGE`, also for chunked bodies); deck source/render accept 2 MB and asset upload 16 MB, only for signed-in teachers or agents. Rate limits key on the right-most `X-Forwarded-For` entry that is not a trusted proxy (`TRUSTED_PROXIES`, see deployment.md); IPv6 by its /64.

## Limits and lock-out (spec-security-hardening §7)

Status 429 always carries one of these codes; the app shows a text per code and keeps what the student typed.

- `POST /student/login` and `POST /student/login/email` share these limits (together at most 3 mails per email in 15 min): 60 requests per address in 15 min (`RATE_LIMITED`, checked first), then 3 per email in 15 min
  (`MAIL_LIMIT`). `MAIL_LIMIT` says a mail was already sent if the address is registered and that the links in earlier
  mails still work (each mail is valid for 60 minutes on its own); unknown addresses get the same answer. The teacher
  `POST /teacher/auth/request-link` behaves the same (20 per address, 5 per email, `MAIL_LIMIT`).
- `POST /student/login/verify` with `{ requestId, pin }`: only wrong PINs count, 20 per email in 24 h and 60 per address in
  10 min (a successful sign-in gives its places back, so a class behind one address is not limited). At the email cap even
  the right PIN answers `400 LINK_INVALID`; the mailed link (`{ token }`) still works. An unknown or expired `requestId` counts
  for the address only; at the address cap the answer is `429 RATE_LIMITED`.
- `POST /student/join` (ad-hoc): `403 JOIN_LOCKED` while the teacher has closed joining (`POST /student/lookup` still answers
  `live`); `429 PRESENTATION_FULL` from 300 participants (kicked ones included); `429 RATE_LIMITED` above 120 joins per address
  and minute. Participants already in are not affected by the lock.
- `POST /student/courses/:id/live/join`: 20 per student and minute (`429 RATE_LIMITED`); every call rotates the token.
- `POST /student/p/:code/answers`: 30 submissions per participant and minute (`429 RATE_LIMITED`).
- Teacher: `POST /teacher/presentations/:id/join-lock` with `{ locked: boolean }` answers the fresh `TeacherPresentationState`,
  which has `joinLocked: boolean` (always `false` for a course presentation); `409 NOT_AD_HOC` for a course presentation.

`POST /student/lookup` for a course code also returns `nameSignin: boolean` (the teacher has opened sign-in by name). The course detail carries `nameSigninApproval: boolean` (default false); `PUT /courses/:id/name-signin/approval { required }` → 204 sets it (course teachers, archived 409). The course detail also carries `liveShowCurrent: boolean` (default false); `PUT /courses/:id/live/show-current { enabled }` → 204 sets it (course teachers, archived 409, non-boolean 400): with it on, live students also see the slide the teacher is on (plain slides). Course co-teachers: `GET|POST /courses/:id/teachers`, `DELETE /courses/:id/teachers/:email` (see spec-courses.md §7; roster or invited teachers). The name list also contains students who signed in before. The student ids in the name list are opaque (never the email) and only valid for the current window.

Course students added in the web UI (teacher session, any teacher of the course; spec-course-students-web.md). `CourseStudentState` (course detail `students`) has `lastName: string | null` and `source: 'roster' | 'added'`.
- `POST /courses/:id/students` body `{ students: [{ email, name, lastName? }] }` (1 to 200) → `201 { added: CourseStudentState[], skipped: string[] }` (`skipped` = normalised emails already in the course, roster or added). Emails are trimmed and lowercased, names trimmed (max 200). An invalid entry rejects the whole request: `400 VALIDATION` with `students.<index>.<field>` in the message; nothing is saved. `409 ARCHIVED` for archived years.
- `PATCH /courses/:id/students/:email` body `{ name, lastName?: string | null }` (`null` or empty clears the last name) → `200 CourseStudentState`. `409 ROSTER_STUDENT` for roster students, 404 if not a student, `409 ARCHIVED`.
- `DELETE /courses/:id/students/:email` → 204; `409 ROSTER_STUDENT`, 404, `409 ARCHIVED`. Answers, participation, blocks and sessions stay; access ends because every course request checks membership.

Errors are JSON `{ error: <CODE>, message }`; the app reads `error` and `message`.

Slide HTML and deck CSS contain root-relative `/api/…` asset URLs (e.g. `/api/decks/<slug>/assets/<file>`, snapshot: `/api/decks/<slug>/s/<snapshotId>/assets/<file>`); clients served from another origin than the API must prefix them with their API base (the student app does this in `student/src/lib/assets.ts`).

## Open exercises (`type: "open"`)

Never graded; spec: `docs/spec-open-exercises.md`. Student-facing parts of the contract:

- `PublicExercise`: `{ id, type: 'open', title, prompt, input: 'text' | 'none', placeholder? }`.
- Answer payload (`POST /student/p/:code/answers`): `{ type: 'open', text: string }` for `input: "text"` (trimmed,
  1 to 2000 characters, CRLF normalised to LF, line breaks kept) or `{ type: 'open', done: true }` for
  `input: "none"`. A payload that does not match the exercise's `input` (or has both/neither field) is a 400
  `VALIDATION`. Stored with score 1 / correct 1 (counts as answered); resubmitting while the run is open replaces it.
- `StudentSlideResponse.mine[exerciseId]` holds the student's **own** payload only, and never `score`/`correct` for
  an `open` exercise (not even when revealed). No student endpoint returns other participants' open answers.
- `StudentSlideResponse.solutions` has no entry for `open` exercises.
- Reveal: there is nothing to reveal for `open`. `POST /teacher/presentations/:id/exercise/reveal` on an exercise
  slide whose exercises are **all** `open` is rejected with 409 `NOTHING_TO_REVEAL` (the run stays `closed`). On a
  mixed slide reveal works as before and only affects the graded exercises.

Teacher side (`backend/src/lib/api_types.ts`):

- `TeacherDistribution` (closed/revealed runs) gets `{ kind: 'open'; input: 'text' | 'none'; count: number; texts: string[] }`:
  texts in submission order, empty for `none`, **never names or participant ids** (the projector renders it).
- `GET /teacher/presentations/:id/open-answers[?slide=<n>]` returns `OpenAnswersResponse`:
  `{ exercises: [{ slide, exerciseId, title, prompt, input, answers: [{ name, text?, done?, submittedAt }], missing: [name] }] }`.
  Exercises in deck order; `answers` newest first (`text` for `input: "text"`, `done: true` for `none`); `missing` =
  names of the participants (not kicked) without an answer. Only slides whose run was started are included; without
  `slide` all of them, with `slide=n` only that slide (an invalid `slide` is 400 `VALIDATION`).
- `GET /teacher/presentations/:id/open-answers.csv`: the same data for the whole presentation as a download
  (`name;exercise;answer;submittedAt`, `;` separated, UTF-8 BOM, CRLF, cells with `"`, `;` or line breaks quoted,
  one row per answer, exercises in deck order and oldest answer first; `done` for `input: "none"`; cells starting with
  `= + - @` get a leading `'` so Excel does not evaluate them).
- Authorisation of both: the presenting teacher of a running presentation, or any teacher of the presentation's
  course (also after the lesson: ended course presentations are kept). Everybody else gets 404 `NOT_FOUND`
  (ids are not probeable). Ad-hoc presentations are deleted when they end, so their open answers are only
  available while they run.

## Deck editing (teacher)

Teacher-only (`Authorization: Bearer <teacher session>`; 401 without), mounted at `/api/teacher/decks`
(spec: `docs/spec-deck-editor.md` §4). Types: `backend/src/lib/api_types.ts` (section "Deck editing"). Which decks a teacher
sees and what they may do is set by deck access (below; spec `docs/spec-ownership-public-auth.md` §3). Errors use the usual `{ error, message }` body.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/` | | `{ decks: DeckSummary[], syncedAt }`; each deck has `slug, path, folder, title, slideCount, exerciseSlideCount, version, revision, error?, updatedAt, updatedBy (name or null), updatedVia ('teacher'\|'agent'), source ('import'\|'app'), courses (number of courses of non-archived school years that have the deck assigned), owner (display name of the owner or null), access ('owner'\|'edit'\|'use': what the caller may do), public (boolean), publicUrl (the link while public, else null)`; only decks the caller has access to |
| GET | `/:slug/source` | | `DeckSourceResponse`: `{ slug, folder, title, markdown, revision, assets: [{path, contentType, size}], updatedAt, updatedBy, updatedVia, access ('owner'\|'edit'\|'use': what the caller may do), public, publicUrl, error?: {message, slide} }` (`error` = the stored markdown does not render) |
| PUT | `/:slug/source` | `{ markdown, revision }` | `{ revision, title, slideCount, exerciseSlideCount, error?: { message, slide } }` |
| POST | `/` | `{ title, folder? }` | 201 `DeckSummary` |
| PATCH | `/:slug` | `{ title?, folder? }` | `DeckSummary` |
| DELETE | `/:slug` | | 204 |
| POST | `/:slug/duplicate` | | 201 `DeckSummary` |
| POST | `/:slug/render` | `{ markdown, slide }` | `{ html, css, kind, exercises, errors: [{ slide, message }] }` |
| POST | `/:slug/assets` | multipart `file`, optional `path` | 201 `{ path, contentType, size }` |
| DELETE | `/:slug/assets/<path>` | | 204 |
| GET | `/:slug/versions` | | `[{ id, revision, title, slideCount, savedAt, savedBy (name or null), savedVia ('teacher'\|'agent') }]`, newest first |
| GET | `/:slug/versions/:id` | | the same plus `markdown` |
| POST | `/:slug/versions/:id/restore` | `{ revision }` | same as a save |
| GET | `/:slug/members` | | `[{ teacherId, email, name, role: 'owner'\|'editor' }]`, the owner first |
| POST | `/:slug/members` | `{ email, role: 'editor' }` | 201 the new member; `404 TEACHER_NOT_FOUND`, `409 ALREADY_MEMBER` |
| DELETE | `/:slug/members/:teacherId` | | 204; `409 OWNER_CANNOT_LEAVE`, `404 MEMBER_NOT_FOUND` |
| POST | `/:slug/members/transfer` | `{ teacherId }` | the new member list; `404 TEACHER_NOT_FOUND`, `409 ALREADY_OWNER` |
| PUT | `/:slug/public` | `{ public: boolean }` | `{ public, url }`; owner only. On keeps an existing public id (the same link comes back after off and on), off only stops serving it. `url` = `${PUBLIC_STUDENT_URL}/d/<publicId>` (128-bit random, 22 base64url characters), null while private |
| POST | `/:slug/public/rotate` | | `{ public, url }`; owner only, also while private. A new link and secret; the old link answers 404 at once. Does not change whether the deck is public |
| POST | `/folder-actions` | `FolderActionRequest`: `{ folder, action: 'public'\|'private'\|'delete'\|'move', to? }` | `FolderActionResponse`: `{ changed: slug[], skipped: [{ slug, reason }] }`. Acts on every non-deleted deck the teacher can see whose folder is `folder` or below it (whole segments: `DBI/3xHIF` does not match `DBI/3xHIFX`). `public`/`private`/`delete` need owner and behave like `PUT /:slug/public` and `DELETE /:slug` (so `DECK_IN_USE` for a deck of a live course); `move` needs edit and replaces the `folder` prefix by `to` (`DBI/3xHIF/Data` with `to=DBI/4xHIF` becomes `DBI/4xHIF/Data`; a result that is not a valid folder is skipped with `VALIDATION`; a deck whose folder would not change is left out of both lists). `reason` is the error code of the single route (`DECK_FORBIDDEN`, `DECK_IN_USE`, ...). Best effort per deck, no rollback; empty scope answers 200 with empty lists. `folder` empty/missing, `to` missing for `move`: 400 `VALIDATION`. Teacher session only, agent tokens get 403 `AGENT_FORBIDDEN` |

**Deck access (spec `docs/spec-ownership-public-auth.md` §3.2).** A deck has one owner and any number of editors
(`deck_members`). The level of a teacher is `owner`, `edit` (owner or editor) or `use`: `use` also comes from teaching
(roster or invited) a course of a non-archived school year that has the deck assigned, and from the deck being public (every signed-in teacher; a public deck may also be assigned to a course by any teacher of that course). The best level wins; a deck without an owner row (only possible through the low-level import without an owner) gives
nobody `edit` or `owner`, only the course based `use`.

| Needs | Routes |
|---|---|
| `use` | `GET /` (lists only such decks), `GET source`, `versions`, `versions/:id`, `download.md`, `download.zip`, `print`, `members`, `POST render`, `POST duplicate` (the copy is owned by the caller); starting a presentation on the deck (`POST /api/teacher/presentations`, `POST /api/courses/:id/presentations`) |
| `edit` | `PUT source`, `POST restore`, `PATCH /:slug`, `POST assets`, `DELETE assets/<path>`; assigning the deck to a course (`POST /api/courses/:id/decks`, and copying decks into other courses) additionally needs being a teacher of the course |
| `owner` | `DELETE /:slug`, `PUT public`, `POST public/rotate`, `POST members`, `DELETE members/:teacherId` of another member, `POST members/transfer` |

- No access at all gives `404 DECK_NOT_FOUND`, the same as for an unknown slug, never 403 (slugs do not leak). Some access but not enough gives
  `403 DECK_FORBIDDEN`. An editor may also remove themselves (`DELETE members/<own id>`); the owner can only leave by transferring.
- `download-all.zip` contains only the decks the caller may `edit`.
- Unassigning a deck from a course (`DELETE /api/courses/:id/decks/:slug`) needs only teaching the course, so a teacher who has `use`
  through that course can drop it. The course's own deck list keeps showing every assigned deck.
- A running presentation and existing review codes use snapshots and keep working when access changes; ending a presentation with a
  review code is not checked again.
- Agent tokens act as their teacher: the same filtering and checks apply. Members and public routes are not on the agent whitelist (`403 AGENT_FORBIDDEN`).

**Save (`PUT source`).** `revision` is the revision the editor based its edit on. A slide with more than one exercise fence is
an error on that slide (`error: { slide, message: "Slide n: only one exercise per slide (found k)." }`; stored anyway, like every other
render error; the last good version keeps being served). Content that was never rejected
(snapshots, older stored versions) still renders with several exercises on a slide, and student and teacher clients must keep handling that.
- A different current revision gives `409 REVISION_CONFLICT` with `{ revision, updatedBy, updatedAt, updatedVia }` of the current
  state; nothing is written.
- Markdown is stored **even if it does not render** (autosave never loses typing). The response then carries
  `error: { message, slide }` (`slide` = 1-based authoring slide, `null` for a deck-level problem); title and counts stay
  those of the last good version, the list shows `error`, and the deck keeps being served at its last good version.
- Identical markdown does not bump the revision. A successful save sets `updated_by` to the teacher.
- Over 1 MB (UTF-8 bytes): `413 PAYLOAD_TOO_LARGE`. Unknown/deleted deck or no access: 404 `DECK_NOT_FOUND`; only `use`: 403 `DECK_FORBIDDEN`.
- **Agent saves** (token `sbp_…`, below) are strict: markdown that does not render gives
  `422 DECK_INVALID` with `{ error, message, problem: { message, slide } }` and nothing is stored (also for identical
  markdown). Order of checks: 404, 409, 422.

**Agent tokens (spec `docs/spec-agent-access.md` §2).** `Authorization: Bearer sbp_…`, created on the server with
`npm run agent-token` (only the hash is stored). Accepted by `/api/teacher/decks` only; everywhere else they get `401`.
Default deny (and only for decks of its teacher, see deck access): an agent may call `GET /`, `GET /:slug/source`, `POST /`, `POST /:slug/render`, `POST /:slug/assets` and
`PUT /:slug/source`, nothing else (`403 AGENT_FORBIDDEN`, also for HEAD, trailing slashes and encoded paths). An unknown,
expired or revoked token is `401 UNAUTHORIZED`. Writes by an agent set `updatedVia: 'agent'`.

**History (`versions`, spec `docs/spec-agent-access.md` §3).** Every write sets `updatedVia` (`'teacher'` for the app and imports).
Before a write replaces the markdown, the old state (markdown, title, counts, error, asset map, who and when) is stored as a
version when the new write is by an agent, the old content was written by an agent, or the write is a restore; teacher saves over
teacher content store nothing. This holds for saves, renames (title change), imports that update a deck, and restores. The newest 50
versions per deck are kept, plus the newest teacher-written one if it is older (at most 51). A folder-only move changes no markdown and leaves `updatedVia` as it is.
- `GET versions[/:id]`: 404 `DECK_NOT_FOUND` for an unknown or deleted deck, 404 `VERSION_NOT_FOUND` for an unknown id or one of another deck.
- `POST restore` writes a **new** revision (so a restore can be undone) attributed to the restoring teacher with `updatedVia: 'teacher'`.
  A stale `revision` gives `409 REVISION_CONFLICT` (data as for a save). Image paths of the version that the deck no longer has
  are mapped again (blobs are never deleted); existing paths are untouched. The markdown is rendered as strictly as a save only if the
  version had a `parse_error`. A version whose markdown equals the current one creates no revision (the response has the current one).

**Create / patch / delete / duplicate.**
- `POST /` builds the deck from a template (front matter with `theme: spengergasse`, a `lead` title slide and one bullet slide
  with "Erster Punkt"), `source: 'app'`. The slug is derived from `folder` + `title` (lower case, umlauts transliterated,
  `a-z0-9-`, at most 74 characters; `deck` if nothing is left) and made unique with `-2`, `-3`, ... (slugs of deleted decks stay
  reserved). `title`: 1 to 200 characters, one line; `folder`: at most 255 characters, no `..`, surrounding `/` are removed.
  A `"` in the title is stored as `”` (it is written into the front matter).
- `PATCH` never changes the slug. A new `title` is written into the front matter `title:` (so it creates a new revision);
  a folder-only change does not touch the revision.
- `DELETE` is a soft delete. `409 DECK_IN_USE` while the deck is assigned to a course of a non-archived school year
  (courses the roster does not know do not block).
- `POST /:slug/duplicate`: title "Kopie von ...", same folder, same markdown (title adjusted) and asset mapping, slug `<slug>-kopie[-n]`.

**Render (`POST render`).** Renders the full `markdown` with the same `parseDeck` the projector uses (front matter, directives and
exercise validation apply) and returns authoring slide `slide` (1-based; dashboard slides are not counted). `html` has root-relative
asset URLs (`/api/decks/<slug>/assets/...`); `exercises` are complete, **solutions included**; `kind` is `slide` or `exercise`.
Strict like a save: a slide with more than one exercise is a failing slide. A slide that fails validation is blanked and the rest still renders: `errors` lists every failing slide
(`slide` 1-based authoring number, `null` = deck-level problem such as a bad theme); if the requested slide is one of them its `html` is
`''`. `slide` beyond the deck is `400 VALIDATION`. No database writes, so it is cheap enough to call while typing.

**Assets.** `file`: png, jpg, gif, webp or svg, at most 15 MB (`413 ASSET_TOO_LARGE`). The type is **sniffed from the bytes**
(not the filename or the client's content type); anything else is `415 UNSUPPORTED_ASSET`. Without `path` the file is stored as
`images/<sanitised name>` with the extension of the sniffed type; an explicit `path` must have an extension matching the sniffed
type (`400 ASSET_TYPE_MISMATCH`) and no dot-files or `..`. A taken path never gets overwritten: the response `path` has a
`-2`, `-3`, ... suffix. Use the returned `path` in the markdown (`![](images/x.png)`).
`DELETE .../assets/<path>` is `409 ASSET_IN_USE` while the markdown still mentions the path; 404 for an unknown deck or asset.
Assets are served at `/api/decks/<slug>/assets/<path>` (and the course route) with `X-Content-Type-Options: nosniff`; SVG additionally with
`Content-Security-Policy: sandbox` (scripts in an SVG cannot run, also when opened directly).

## HTML in slides and response headers

Raw HTML in a deck is filtered by an allowlist when the deck is rendered (so before any slide leaves the API, for teachers,
presentations, reviews and snapshots alike; saving is unchanged and never fails because of HTML). Allowed: text, table,
layout and media elements and plain inline SVG shapes; `class`, `id`, `style` (plain declarations only), `title`, `lang`, `dir`,
`role`, a few `aria-*`; `href` with http(s), `mailto`, relative or `#` (no `target`/`rel`); `src`/`poster`/`srcset` with http(s),
relative and (images only) `data:image/png|jpeg|gif|webp|avif|bmp;base64`. Everything else is shown as text (elements) or left
out (attributes, comments). `deck-css` has no `</` and only Google Fonts `@import`s. `npm run decks:check-html` lists what a
deck loses.

Every API response carries `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.

## Versioning

`API_VERSION` (`backend/src/lib/api_version.ts`, integer) is returned by `GET /health` as `apiVersion`. The
student app has `SUPPORTED_API_VERSION` (`student/src/lib/api_version.ts`) and shows a dismissable banner when
the two differ (it never blocks the app).

- **Additive changes** (new endpoint, new optional field, new enum value the app can ignore) do **not** bump.
  (The `open` exercise type is a new `PublicExercise`/`AnswerPayload` variant an old student app cannot render;
  deploy the backend first and the student app right after, or bump if old apps must keep working during a lesson.)
- **Breaking changes** (removing or renaming a field or endpoint, changing a type or meaning) bump `API_VERSION`
  and the student constant together.
  - If the backend can serve both old and new app versions during the transition, deploy the **backend first**,
    then publish the new student app.
  - Otherwise deploy backend and student app **together** (students on a cached old page see the "Please reload"
    banner until they reload).

## Type sync

`student/src/lib/types.ts` must stay in sync with `backend/src/lib/api_types.ts` (types only). Change both in the
same commit.

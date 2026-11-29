# Student API contract

The student app (`student/`, published as a separate public repo) talks to the backend only through the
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
| POST | `/student/login/verify` | none | `StudentSessionResponse` (`student.ts`) |
| POST | `/student/name-signin/list` | none (course code) | `NameSigninList` (`student.ts`); 403 `NAME_SIGNIN_CLOSED` when the teacher's window is closed |
| POST | `/student/name-signin` | none (course code) | `StudentSessionResponse` (`student.ts`); body `{ code, studentId }`; 403 `NAME_SIGNIN_CLOSED`, 409 `ALREADY_TAKEN` |
| POST | `/student/logout` | student session | empty |
| GET | `/student/me` | student session | `StudentMe` (`student.ts`) |
| GET | `/student/courses/:courseId` | student session | `StudentCourse` (`student.ts`) |
| POST | `/student/courses/:courseId/live/join` | student session | `JoinResponse & { code: string }` |
| GET | `/student/courses/:courseId/decks/:slug` | student session | `ReviewResponse` |
| GET | `/review/:code` | none (review code) | `ReviewResponse` |
| GET | `/student/p/:code/state` | participant token | `StudentState` (ETag / `If-None-Match`, 304 when unchanged) |
| GET | `/student/p/:code/deck-css?v=<deckVersion>` | participant token | CSS text |
| GET | `/student/p/:code/slides/:index?v=<deckVersion>` | participant token | `StudentSlideResponse` |
| POST | `/student/p/:code/answers` | participant token | `SubmitAnswersResponse` |

`POST /student/lookup` for a course code also returns `nameSignin: boolean` (the teacher has opened sign-in by name). The student ids in the name list are opaque (never the email) and only valid for the current window.

Errors are JSON `{ error: <CODE>, message }`; the app reads `error` and `message`.

Slide HTML and deck CSS contain root-relative `/api/…` asset URLs (e.g. `/api/decks/<slug>/assets/<file>`, pinned: `/api/decks/<slug>/at/<commit>/assets/<file>`); clients served from another origin than the API must prefix them with their API base (the student app does this in `student/src/lib/assets.ts`).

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
same commit; the student repo is a mirror and has no access to the backend sources.

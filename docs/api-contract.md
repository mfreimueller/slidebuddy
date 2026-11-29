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

## Versioning

`API_VERSION` (`backend/src/lib/api_version.ts`, integer) is returned by `GET /health` as `apiVersion`. The
student app has `SUPPORTED_API_VERSION` (`student/src/lib/api_version.ts`) and shows a dismissable banner when
the two differ (it never blocks the app).

- **Additive changes** (new endpoint, new optional field, new enum value the app can ignore) do **not** bump.
- **Breaking changes** (removing or renaming a field or endpoint, changing a type or meaning) bump `API_VERSION`
  and the student constant together.
  - If the backend can serve both old and new app versions during the transition, deploy the **backend first**,
    then publish the new student app.
  - Otherwise deploy backend and student app **together** (students on a cached old page see the "Please reload"
    banner until they reload).

## Type sync

`student/src/lib/types.ts` must stay in sync with `backend/src/lib/api_types.ts` (types only). Change both in the
same commit; the student repo is a mirror and has no access to the backend sources.

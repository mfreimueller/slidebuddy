# Spec: deck and course ownership, public decks, sign-in providers

Status: implemented 2026-12-08 (A: 46408d5, 747d486; B: d4d3071, 8091921, b2baa28; C: ea28dda + public deck UI). §7 assumptions confirmed by the teacher. Builds on spec-courses.md, spec-deck-editor.md, spec-agent-access.md.
No Figma designs yet.

Three parts that can ship separately, in this order: **A** sign-in providers (no behaviour change),
**B** ownership and co-teachers, **C** public decks (needs B: only owners make a deck public).

## 1. Decisions (teacher, 2026-12-08)

- Courses stay owned by the roster (JSON now, PensumSuite later). Course teachers can **invite** more teachers in
  SlideBuddy; invited teachers get full course access. Roster teachers cannot be removed in SlideBuddy.
- Decks belong to teachers: one owner plus invited editors. Today every teacher sees every deck; that ends.
- Existing decks: owner = `created_by`; where that is NULL (imported decks), an admin teacher named at migration.
  A teacher of a course that has a deck assigned may read and present that deck.
- A public deck is reachable by link without any code: every content slide, exercises read-only (no answers, no
  grading), dashboards hidden. Not listed in any catalog. A public deck can still be assigned to courses.
- Sign-in becomes a provider façade like parsonxam (`docs/auth-providers.md` there). Only the email link ships.
  **Teachers only**; student sign-in is unchanged.

Non-goals: teacher-created courses, a public catalog, anonymous exercise answering, student SSO, invite e-mails,
ownership of presentations/review codes (they already have `teacher_id`).

## 2. Part A: sign-in providers

Mirrors parsonxam so a future OIDC (Entra / Uni Wien) or SAML / LDAP provider is one file plus configuration.

```
provider (proves identity)  ->  resolveTeacher (who? may they in?)  ->  createSession (bearer token, as today)
backend/src/auth/providers/*.ts   backend/src/auth/identity.ts          backend/src/lib/teacher_auth.ts
```

### 2.1 Types (`backend/src/auth/types.ts`)

```ts
interface VerifiedIdentity { provider: string; subject: string; email: string | null; emailVerified: boolean; displayName: string | null }

interface ProviderBase { id: string; label: string; kind: 'email-link' | 'redirect' | 'password' }

/** Mails a one-time link; verify() turns the token into an identity. */
interface EmailLinkProvider extends ProviderBase { kind: 'email-link';
  request(email: string): Promise<void>;           // must not reveal whether the address is known
  verify(token: string): Promise<VerifiedIdentity>; }

/** Browser goes to an external IdP and comes back (OIDC, SAML). */
interface RedirectProvider extends ProviderBase { kind: 'redirect';
  start(ctx: { state: string; redirectUri: string }): Promise<{ url: string; stash?: string }>;
  callback(c: Context, ctx: { redirectUri: string; stash?: string }): Promise<VerifiedIdentity>; }

/** Username + password checked server-side (LDAP bind). */
interface PasswordProvider extends ProviderBase { kind: 'password';
  verify(username: string, password: string): Promise<VerifiedIdentity>; }
```

`PasswordProvider` is new compared with parsonxam: LDAP is a named target. Only the type and the route ship; no
implementation.

### 2.2 Registry, identity, data

- `backend/src/auth/registry.ts`: `FACTORIES` maps id → factory; `AUTH_PROVIDERS` (default `email`) enables them.
  An unknown id or bad policy stops the server at startup.
- `backend/src/auth/providers/email.ts`: today's `requestLoginLink` / `verifyLoginLink` moved behind the interface
  (mail text, 15-minute one-time link, atomic claim, `LINK_EXPIRED` / `LINK_INVALID`, rate limits unchanged).
  Subject = the teacher's normalised email, `emailVerified: true`.
- Migration 0016: `teacher_identities (provider VARCHAR(32), subject VARCHAR(255), teacher_id, created_at,
  PRIMARY KEY (provider, subject), FK teachers ON DELETE CASCADE)`. Backfill one `email` identity per teacher.
- `resolveTeacher(identity)`: (1) identity found → that teacher; (2) else `emailVerified` and a teacher with that
  email → link and sign in; (3) else policy `AUTH_<ID>_POLICY`: `existing-only` (default) → 403 `NOT_REGISTERED`,
  `auto-create` → create the teacher if the email domain is in `AUTH_<ID>_ALLOWED_EMAIL_DOMAINS` (required).
  The email provider never auto-creates (its `request` already ignores unknown addresses).

### 2.3 Routes (`/api/teacher/auth`)

| Method | Path | Notes |
|---|---|---|
| GET | `/providers` | `[{ id, label, kind }]` of enabled providers; the login page renders from it |
| POST | `/:provider/request`, `/:provider/verify` | email-link providers |
| POST | `/:provider/login` | password providers, `{ username, password }`; rate limited like verify; 401 `INVALID_CREDENTIALS` |
| GET | `/:provider/start`, `/:provider/callback` | redirect providers |
| POST | `/request-link`, `/verify` | kept as aliases for `email` (CLI and old mails) |

All successful paths end in `createSession` and answer `{ token, expiresAt, teacher }` as today.

Redirect flow with bearer tokens: `start` stores `state` (+ `stash`) in a 10-minute httpOnly `SameSite=Lax` cookie on
the API origin and redirects to the IdP. `callback` checks `state` against the cookie, calls the provider, resolves
the teacher, then issues a normal one-time **login token** (existing `login_tokens` table) and redirects to
`PUBLIC_TEACHER_URL/auth/verify?token=…`. The teacher app's existing verify page finishes the sign-in, so the session
token never appears in a URL. Redirect URI is fixed: `<API origin>/api/teacher/auth/<id>/callback`.

Teacher UI: the login page shows one button per redirect provider, the email form if `email` is enabled, and a
username/password form per password provider. With only `email` enabled it looks exactly like today.

Docs: `docs/auth-providers.md` (adapted from parsonxam, including its security checklist), `.env.example`,
`docs/deployment.md`.

## 3. Part B: ownership and co-teachers

### 3.1 Data (migration 0017)

- `deck_members (deck_id, teacher_id, role ENUM('owner','editor'), added_by NULL, added_at,
  PRIMARY KEY (deck_id, teacher_id))`, exactly one owner per deck (enforced in code, tested).
- Backfill: owner = `created_by`; if NULL, the teacher in env `OWNERSHIP_ADMIN_EMAIL` (migration fails with a clear
  message if decks need it and it is unset or unknown). `updated_by` teachers that differ from the owner become
  editors, so nobody loses a deck they worked on.
- `course_teachers (course_id CHAR(36), teacher_email VARCHAR(255), added_by, added_at, PRIMARY KEY (course_id, teacher_email))`.
  Keyed by email because the roster is.
- `npm run decks:import` gets `--owner <email>` (default `OWNERSHIP_ADMIN_EMAIL`) for new decks; re-imports keep members.

### 3.2 Access rules (`backend/src/lib/deck_access.ts`, pure function + one query)

| Access | Who |
|---|---|
| `owner` | the owner |
| `edit` | owner, editors |
| `use` (read source, preview, print, present, duplicate) | `edit`, plus teachers of a non-archived course (roster or invited) that has the deck assigned, plus every teacher if the deck is public (Part C) |

| Action | Needs |
|---|---|
| list (`GET /decks`) | `use`; each entry carries `access: 'owner'\|'edit'\|'use'` and `owner` (name) |
| source, render, print, downloads, versions, present, duplicate | `use` |
| save, restore, assets, PATCH title/folder | `edit` |
| delete, members, public switch | `owner` |
| assign to a course / unassign | `edit` on the deck (or deck is public) **and** teacher of the course |

No access → 404 `DECK_NOT_FOUND`, never 403, so slugs do not leak. Duplicating makes the caller owner of the copy.
`download-all.zip` contains only decks with `edit`. Agent tokens act as their teacher, so the same rules apply.
Slugs stay globally unique (unchanged).

A course teacher who only has `use` sees the deck in the course and can present it; the deck list shows it under
"Shared via course".

### 3.3 Course co-teachers

- `requireTeacherCourse` and `coursesOfTeacher` include `course_teachers`. The roster's list stays untouched;
  `lib/roster/` does not learn about invites (the façade stays a pure master-data source).
- Routes under `/api/courses/:courseId/teachers`: `GET` → `[{ email, name|null, source: 'roster'|'invited' }]`;
  `POST { email }` (must be an existing teacher → else 404 `TEACHER_NOT_FOUND`; already a teacher → 409);
  `DELETE /:email` (only `invited`; a teacher may remove themselves). Any course teacher may invite or remove invited ones.
- Invited teachers have the same rights as roster teachers (decks, presentations, sign-in requests, participation).

### 3.4 Deck members

`/api/teacher/decks/:slug/members`: `GET` (`use`), `POST { email, role: 'editor' }`, `DELETE /:teacherId`,
`POST /transfer { teacherId }` (owner becomes editor). Owner only, not for agent tokens.

### 3.5 Teacher UI

- Deck list: filter chips "Mine", "Shared with me", "Via courses" (+ "Public" in C). Badge with role.
  Read-only open for `use` (editor shows a "read-only, duplicate to edit" bar).
- Deck settings dialog: members (add by email, remove, transfer ownership).
- Course page: "Teachers" section, roster teachers fixed, invite field, remove button for invited ones.

## 4. Part C: public decks

### 4.1 Data (migration 0018)

`decks.public_id CHAR(22) NULL UNIQUE` (random, base64url, 128 bit), `decks.public_since DATETIME NULL`.
Making public sets both (keeps an existing `public_id`, so unpublish → publish gives the same link);
making private clears `public_since` only. `POST /:slug/public/rotate` gives a new id (old link dies).

### 4.2 API

- Teacher: `PUT /api/teacher/decks/:slug/public { public: boolean }` (owner) → `{ public, url|null }`.
  `DeckSummary` gets `public: boolean` and `publicUrl`.
- Anonymous: `GET /api/public/decks/:publicId` → `ReviewResponse` built like a review code with `maxSlide` = last
  slide: content slides only, from the deck's **last good version** (not a snapshot, so edits show up),
  exercises listed as read-only (statement and options, **no solutions**, no ids that could be an oracle;
  use a per-deck HMAC secret like `public_ids.ts`), dashboards never. Unknown or private → 404.
  Rate limited per IP (like `/review/:code`). `Cache-Control: no-cache` + ETag on the deck's revision.
- Assets already are public by slug (`/api/decks/:slug/assets/*`); unchanged.
- Public decks are additionally readable (`use`) by every signed-in teacher and appear under the "Public" chip.

### 4.3 Student app

Route `/d/:publicId` reuses the review view (no sign-in, no course chrome). Exercise slides show the question
read-only with a note "Exercises can be answered only in class". `noindex` meta. Teacher deck dialog shows a toggle,
the link, copy button and "new link".

## 5. Acceptance criteria

1. With `AUTH_PROVIDERS=email` (default) the teacher login, CLI login, and all existing auth tests pass unchanged.
2. A fake redirect provider in tests covers: state mismatch → 400, unverified email not linked, unregistered →
   `NOT_REGISTERED`, auto-create only within allowed domains, successful flow ends at `/auth/verify?token=`.
3. A fake password provider signs a known teacher in; wrong password 401; rate limit applies.
4. After migration 0017 each deck has exactly one owner; no deck is lost; imported decks belong to the admin.
5. Teacher X cannot see, read, render, assign or download teacher Y's private deck (404), unless a course they
   teach (roster or invited) has it assigned (then read + present only).
6. Agent tokens see only their teacher's decks.
7. An invited course teacher can do everything a roster teacher can; roster teachers cannot be removed.
8. A public deck's link shows all content slides without sign-in; no response under `/api/public` contains a
   solution, internal exercise id or dashboard; private/unknown id → 404; rotate kills the old link.
9. Making a deck public does not change its course assignments or presentations.
10. `npm test`, lint and type check pass in backend, teacher, student and cli.

## 6. Tasks

| # | Task | Depends | Verify |
|---|---|---|---|
| A1 | Auth types, registry, email provider moved behind it, `teacher_identities` + backfill, `resolveTeacher`, new routes + aliases | — | backend tests, existing auth tests unchanged |
| A2 | Redirect flow (state cookie, callback → login token → teacher verify page), password route; fake-provider tests | A1 | criteria 2, 3 |
| A3 | Teacher login page renders from `/providers`; docs `auth-providers.md`, `.env.example`, `deployment.md` | A2 | teacher check + tests, manual login |
| B1 | Migration 0017 (`deck_members`, `course_teachers`, backfill, `OWNERSHIP_ADMIN_EMAIL`), import `--owner` | — | migrate tests, criterion 4 |
| B2 | `deck_access.ts` + enforce in every deck route, list filtering, assign checks, duplicate ownership | B1 | criteria 5, 6 |
| B3 | Course co-teachers: lib + routes, `requireTeacherCourse`/`coursesOfTeacher` include invites | B1 | criterion 7 |
| B4 | Deck members routes | B2 | tests |
| B5 | Teacher UI: list filters/badges, read-only mode, members dialog, course teachers section, i18n de/en | B2–B4 | teacher check + tests |
| C1 | Migration 0018, public switch/rotate routes, `GET /api/public/decks/:id`, solution-free exercises | B2 | criterion 8, 9 |
| C2 | Student `/d/:publicId` page; teacher public toggle in deck dialog; i18n | C1 | student/teacher check + tests |
| D | Update `api-contract.md` and `spec-courses.md` cross-references | all | review |

## 7. Open points

- Should invites (deck or course) send an e-mail? Assumed no for now.
- Should a teacher with only `use` (via course) be able to unassign the deck from that course? Assumed yes, since
  they teach the course; assigning still needs `edit` or a public deck.
- Name of the admin env var and whether the admin also gets a UI role. Assumed: env var only, no admin role.

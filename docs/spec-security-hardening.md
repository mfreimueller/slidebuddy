# Security hardening

Result of the security review of 2026-11-30. Threat: students of the class (and people they share codes with)
who know the code base's algorithms. Goal: secrecy of the source is never the protection.

Order of work: §1 → §2 → §3 → §5 → §4 (backend, then UIs) → §6 → §7.
Every task: failing test first, `npm test` and `npm run lint` (backend) or `npm test`, `npm run check`,
`npm run build` (teacher, student) green, docs (`docs/api-contract.md`, `docs/deployment.md`) updated.
UI texts exist in German and English (`i18n/de.ts`, `i18n/en.ts`).

## 1. Course presentations: no anonymous join

- `POST /api/student/join` with the live code of a presentation that has a `courseId` answers
  `400 USE_COURSE` ("This is a course code…" wording adapted) and creates no participant. This is what makes
  kick and revoke effective: the live code reaches every signed-in student via `live/join`.
- `POST /api/student/lookup` with such a code must not answer `kind: 'live'`; it behaves like an unknown code
  (and counts as a guess). Joining through `POST /courses/:id/live/join` and `/p/:code/*` are unchanged.
- Ad-hoc presentations are unchanged, see §7 for their limits.

## 2. Client address

`clientIp(c)` takes the **right-most** `X-Forwarded-For` entry that is not a trusted proxy. Trusted are
loopback, private, link-local and unique-local addresses (IPv4, IPv6, IPv4-mapped IPv6) and the exact addresses in
`TRUSTED_PROXIES` (comma-separated, default empty). Entries that are not IP addresses end the search. No usable
entry: `'unknown'`. Values left of the chosen entry are client-controlled and never used.
IPv6 addresses are keyed by their /64. `deployment.md` gets a step to verify the address on the server.

## 3. Request size

Hono `bodyLimit` on `/api/*`, before any handler: 64 KB by default, `413 PAYLOAD_TOO_LARGE` in the usual error
shape (with CORS headers). Larger: deck source/render 2 MB, asset upload 16 MB. Larger limits apply only after
`deckAuth` succeeded. Works without `Content-Length` (chunked). The existing `limitBody` helper goes away if it
becomes redundant.

## 4. Sign-in by name needs the teacher's approval

Mail sign-in is blocked by the school's mail system for now, so sign-in by name is the everyday way in. The window
(§5 of spec-courses.md) stays; picking a name no longer signs in, it asks.

### 4.1 Backend

- New table `name_signin_requests`: `id` INT PK, `course_id`, `email`, `window_until`, `token_hash` CHAR(64) unique,
  `confirm_code` CHAR(2), `status ENUM('pending','approved','declined')`, `created_at`, `decided_at` NULL,
  `decided_by` NULL (FK teachers, SET NULL), `consumed_at` NULL. `name_signin_claims` is no longer written; drop it.
- `POST /api/student/name-signin { code, studentId }` → `202 { requestToken, confirmCode, name }`. Same checks as today
  (window open, on roster, not blocked, no valid session). Several devices may ask for the same name: nobody can
  squat it. `confirmCode` is two random digits, distinct among the pending requests of that name.
  Caps: 5 pending per name, 100 pending per course (`429 RATE_LIMITED`). No `409 ALREADY_TAKEN` any more for
  pending names; it stays for names that have a session.
- `POST /api/student/name-signin/status { requestToken }` → `{ status: 'pending' | 'declined' | 'expired' }` or, once,
  `{ status: 'approved', session: StudentSessionResponse }`. The session is created on this call, atomically with
  `consumed_at` (a second call: `expired`). Re-checks access (roster, block, deleted year). A pending request expires
  when the window closes or ends or is reopened; an approved one 10 minutes after the decision.
- Teacher (course teachers only, 404 otherwise; archived courses as for the window):
  - `GET /api/courses/:id/name-signin/requests` → `{ until, requests: [{ id, name, email, confirmCode, createdAt }] }`
    pending only, oldest first.
  - `POST …/requests/:rid/approve` → 204; declines the other pending requests of that name in the same
    transaction (row locks: two teachers cannot approve two devices). `409 ALREADY_DECIDED` otherwise.
  - `POST …/requests/:rid/decline` → 204.
  - `POST /api/courses/:id/students/:email/sign-out` → 204: deletes all sessions of that student, closes their
    open/approved name requests, and rotates the token of their participant rows in live presentations to
    an unusable value, so a hijacked device also leaves the running lesson. Not blocked; they may sign in again.
- A successful mail sign-in deletes the student's sessions with `method = 'name'`.
- `revoke` also does what sign-out does. Restore does not bring sessions back (change to spec-courses.md §7).
- Approved name sessions keep the normal 180 days: the teacher has vouched for them, and asking every lesson
  would not be practicable while mail is blocked.

### 4.2 Student app

After confirming the name: waiting screen with the name, the two-digit number in large type ("Tell your teacher
this number if asked") and a cancel button. Polls status every 3 s (pauses while hidden, keeps going after a
network error). Declined / expired: message and back to the list. A reload keeps waiting (`sessionStorage`).

### 4.3 Teacher app

While the window is open, `NameSigninToggle` (or a component next to it, reused on the presentation control page)
polls every 3 s and lists the requests: name, confirm number, age, **Approve** and **Decline**. Two or more requests
for one name are grouped with a warning ("2 devices asked for this name; check the number"). Such a group also has **Decline all**
(junk requests could otherwise fill the cap of 5 and keep the real student out). `aria-live="polite"`
for the count. The students tab gets **Sign out everywhere** per signed-in student, with a confirm dialog.

## 5. Exercise ids and shuffles

- New column `presentations.secret CHAR(64) NOT NULL`, 32 random bytes hex on creation; existing rows are
  back-filled with a random value. It is never part of any response or log.
- Students see `publicExerciseId = HMAC-SHA256(secret, 'id:' + internalId)` (first 16 hex) instead of the internal id,
  everywhere: exercises, `mine`, `solutions`, and the ids they submit. Internal ids, the `answers` table and the
  teacher API stay as they are, so old answers remain readable.
- `exerciseSeed` = first 32 bits of `HMAC-SHA256(secret, 'seed:' + internalId)`.
- `deckVersion`, the state ETag and the `deck-css` `?v` use `HMAC(secret, 'version:' + deck.version)`: the snapshot
  version is derived from the content, so it would be an oracle.
- Test: the proof of concept (rebuild the MC id from visible data, undo the Parsons shuffle over ids 1..500) fails.

## 6. HTML in slides, CSP

- `createMarp` uses an allowlist instead of `html: true`: the usual text, table, layout, media and inline SVG elements;
  global `class`, `id`, `style`, `title`, `lang`, `dir`, `role`, `aria-*`, `data-*`; no `on*`, `script`, `iframe`,
  `object`, `embed`, `form`, `base`, `meta`, `link`. `href`/`src` accept http(s), mailto, relative and (src only) `data:image/*`
  without SVG. `<style>` handling by Marpit stays.
  As built (`backend/src/lib/decks/html_policy.ts`): Marp's allowlist cannot express `data-*`, so those are dropped (which also
  stops a deck forging the `data-exercise` mount point); `target` and `rel` are dropped; `style` keeps plain declarations only
  (no `url()` except http(s), relative or `data:image` non-SVG, no escapes, comments, `expression`, `image-set`, `position:
  fixed|sticky`), also for the `style` attributes Marp writes from directives. The deck CSS (`css` of a rendered deck) has no `</`
  and only Google Fonts `@import`s; Marpit scopes it below the slide, so it cannot restyle the app. What stays possible: colours,
  layout and animation inside the slide, `position:absolute` within it, https images (also from CSS) and google font imports.
- `npm run decks:check-html`: read-only, lists every deck, slide and element/attribute the allowlist would drop.
  To run on the server **before** deploying.
- Both apps set a CSP via SvelteKit's `kit.csp` (hash mode, meta tag): `script-src 'self'`, `object-src 'none'`,
  `base-uri 'none'`, `form-action 'self'`, `connect-src` own origin + API origin, `img-src` own + API + `data:` + https:,
  `style-src 'self' 'unsafe-inline'` + fonts as used today. `frame-ancestors` cannot be set by meta: document the
  header for the teacher app in deployment.md. The API sends `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: no-referrer`. The course asset route gets `safeHeaders` too.

## 7. Guessing, flooding, lock-out

- PIN: at most 20 wrong PINs per email in 24 h (then PINs of that address are refused; the link still works), and
  60 wrong PINs per client address in 10 min. PIN stays six digits.
- Sign-in mail limit reached: earlier mails stay valid; the message says to use the link in the mail already sent,
  identically for unknown addresses.
- Join (ad-hoc): 300 participants per presentation, 120 joins per address and minute. Teachers can lock joining
  (`POST /api/teacher/presentations/:id/join-lock { locked }`; `403 JOIN_LOCKED`; toggle on the control page).
- Answers: 30 submissions per participant and minute.
- `rate_limit.ts`: both maps are bounded (10 000 keys, expired first, then oldest); a mere check stores nothing; expiry uses
  each key's own window (24 h above), not a fixed hour.

## Not in scope

Public deck images (deliberate), session storage in `localStorage`, shorter teacher sessions, CI pinning.

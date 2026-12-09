# Spec: sign in with email only (returning students)

Status: draft 2026-12-09 (requested by the teacher that day). Source of truth for this feature.

## 1. What it does

Today a student always starts with a course code: code → email → mail with link + 6-digit PIN → course.
A returning student (new device, cleared browser, session expired) has to find a course code again.

New: the start page offers **"Already signed in before? Sign in with your email"**. The student enters only
their school email and receives the **same mail as today** (link + PIN). After sign-in they land on their
course list (`/courses`).

Only email sign-in qualifies. Sign-in by name needs a course code and stays exactly as it is.

## 2. Eligibility

A mail goes out only if the email has **completed an email sign-in before** for at least one course it may
still use:

- there is a row in `student_login_requests` with this email, `course_id IS NOT NULL` and `used_at IS NOT NULL`
  (a used link or PIN; rows of deleted school years are already removed by `school_years.ts`), and
- `checkAccess(db, email, courseId)` is `ok` for at least one of those course ids (on roster or web-added,
  year not deleted, not revoked).

Students who only ever signed in by name, or never signed in, get no mail. The answer is the same in every
case (202 with a `requestId`), so the endpoint does not reveal who is registered. The server logs why no mail
was sent, like `requestStudentLogin` does (`console.info`, reason `no prior email sign-in` / `no usable course`).

Call `refreshRoster(db)` before the check, as the code flow does.

## 3. Data

Migration `0021_email_only_signin`: `student_login_requests.course_id` becomes `NULL`able.
`NULL` means "email-only request, no specific course". Existing rows are unchanged.

`school_years.ts` deletes requests by `course_id`; email-only rows (NULL) are not affected by that and simply
expire (they are short-lived; no cleanup job needed).

## 4. Backend

### 4.1 `POST /student/login/email`

- Body: `{ email: string }` (trimmed, valid email, max 255) — zod schema like `loginSchema` without `code`.
- No course code, so no `assertNotGuessing` (that guards code guessing).
- Rate limits: **share** the existing ones in `requestStudentLogin` (`student-login-ip:<ip>` 60 / 15 min →
  `RATE_LIMITED`, then `student-login-email:<email>` 3 / 15 min → `MAIL_LIMIT`), so the two flows together
  cannot send more mails per address than today.
- Response: `202 { requestId }` (`StudentLoginResponse`), always, as in §2.

Implement as `requestStudentLoginByEmail(db, rawEmail, ip)` in `lib/student_auth.ts`, sharing the limit checks,
request-row insert and mail with `requestStudentLogin` (extract a helper; do not duplicate the mail text).
The row is inserted with `course_id = NULL`.

Mail: same text and PIN as today, but without the course name in subject and body
(subject `Anmeldung bei SlideBuddy`; "mit diesem Link meldest du dich bei SlideBuddy an:"). Greeting name: the
student's name from the first usable course in §2.

### 4.2 `POST /student/login/verify` (changed)

Unchanged for course requests. For a row with `course_id = NULL`:

- after claiming the link/PIN (unchanged code, same PIN limits), re-check eligibility §2 (the roster may have
  changed since the mail); if none is left → `LINK_INVALID`;
- name = name in the first usable course;
- same session handling as today (decline open name requests, delete name sessions, create `email` session);
- response `courseId: null`.

`StudentSessionResponse.courseId` becomes `string | null` (`lib/api_types.ts`, student `lib/student.ts`,
`docs/api-contract.md`). Note: a request created by email-only sign-in also counts as "completed an email
sign-in" only via its course-bound predecessors, since its own `course_id` is NULL — that is intended.

### 4.3 Tests (`backend/tests/student_auth.test.ts` or a new `student_email_signin.test.ts`)

- eligible student (earlier used course request) → mail sent, link verify → session, `courseId: null`;
- PIN verify works the same way;
- no earlier sign-in / only name sign-in / only an unused earlier request → 202, no mail, no row;
- earlier sign-in only in a revoked course or deleted year → no mail;
- revoked between request and verify → `LINK_INVALID`;
- rate limits are shared with `POST /student/login` (3 mails per email in 15 min across both endpoints);
- existing code-flow tests stay green.

## 5. Student app

`student/src/routes/+page.svelte`:

- Step `code` gets a ghost button below **Join**: **"Signed in before? Use your email"**
  (de: „Schon einmal angemeldet? Mit E-Mail anmelden“). It opens a new step `emailonly`.
- Step `emailonly`: heading "Sign in with your email" / „Mit E-Mail anmelden“, lead "We'll send you a sign-in
  link if you've signed in with this address before." / „Wir schicken dir einen Anmelde-Link, wenn du dich mit
  dieser Adresse schon einmal angemeldet hast.“; email field (prefilled from the stored session as today),
  **Send link** button, ghost **Enter a course code** back to step `code`. No "pick your name" button.
- Submitting calls `POST /student/login/email`, then shows the existing `pin` step. In that step the course
  chip/title is left out, the lead text says the mail went out "if you've signed in with this address before";
  **Resend** calls the email-only endpoint again; **Pick your name instead** is not shown.
- `finishSignin`: `courseId === null` → `goto('/courses')`, otherwise to the course as today. The mailed link
  (`/#/signin?t=…`) is the same; `verifyLink` handles `courseId: null` the same way.
- New i18n strings in `lib/i18n/en.ts` and `de.ts` (the i18n test checks both have the same keys).
- `friendly()`: `VALIDATION` on step `emailonly` → `t.start.enterEmail`; `LINK_INVALID` on `pin` unchanged.

## 6. Out of scope

- Mailing course codes.
- Email-only sign-in for students who never completed an email sign-in.
- Any change to sign-in by name, live codes or review codes.
- Teacher UI.

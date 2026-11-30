import { randomInt } from 'node:crypto';
import { beginRetrying, type SQLInstance, type TransactionSQL } from '../db/sql.js';
import { AppError } from '../errors.js';
import { config } from '../config.js';
import { generateToken } from './token.js';
import { hashToken } from './hash.js';
import { sendMail } from './mailer.js';
import { hit, releaseHit } from './rate_limit.js';
import { ensureArchived } from './school_years.js';
import { getRoster, normalizeEmail, type Course } from './roster/index.js';

/** How long a mailed sign-in link and PIN stay valid (school mail is sometimes greylisted and arrives late). */
export const STUDENT_LOGIN_MS = 60 * 60 * 1000;
/** Window of the per-address / per-email request limits; independent of how long a link is valid. */
const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1000;
export const STUDENT_SESSION_MS = 180 * 24 * 60 * 60 * 1000;
const SLIDE_AFTER_MS = 60 * 60 * 1000;
const MAX_PIN_ATTEMPTS = 5;
/** Wrong PINs: 20 per email in 24 h, 60 per client address in 10 min (a class shares one address). */
const PIN_EMAIL_MAX = 20;
const PIN_EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;
const PIN_IP_MAX = 60;
const PIN_IP_WINDOW_MS = 10 * 60 * 1000;

export const MAIL_LIMIT_MESSAGE =
  'A sign-in mail was already sent to this address, if it is registered. The links in earlier mails still work: use one of them.';

const INVALID = () => new AppError(400, 'LINK_INVALID', 'This sign-in link or code is invalid or has expired.');

// Same query as findCourseByCode in course_codes.ts; may be deduplicated later.
/** Course id behind a normalised course code, or null. */
export async function courseIdByCode(db: SQLInstance, code: string): Promise<string | null> {
  const rows = await db<{ courseId: string }[]>`SELECT course_id AS courseId FROM course_codes WHERE code = ${code}`;
  return rows[0]?.courseId ?? null;
}

export const REVOKED_MESSAGE = 'Your teacher removed your access to this course.';

export type Access =
  | { ok: true; course: Course }
  | { ok: false; reason: 'unknown' | 'blocked'; why: 'course unknown' | 'not on roster' | 'year deleted' | 'revoked' };

/**
 * Picks up roster files added or changed since the last load (it only stats files, and reparses
 * the changed ones), so a student a teacher just added can sign in without a teacher opening the
 * courses page first. Never throws: sign-in then simply works with the roster as cached.
 */
export async function refreshRoster(db: SQLInstance): Promise<void> {
  const roster = getRoster();
  if (!roster) return;
  try {
    const before = roster.listing().loadedAt;
    const after = (await roster.reloadIfChanged()).loadedAt;
    if (after !== before) await ensureArchived(db);
  } catch (err) {
    console.error('roster refresh failed', err);
  }
}

export async function checkAccess(db: SQLInstance, email: string, courseId: string): Promise<Access> {
  const course = getRoster()?.course(courseId) ?? null;
  if (!course) return { ok: false, reason: 'unknown', why: 'course unknown' };
  if (!course.students.some((s) => s.email === email)) return { ok: false, reason: 'unknown', why: 'not on roster' };
  const deleted = await db<{ id: string }[]>`
    SELECT id FROM school_years WHERE id = ${course.schoolYearId} AND deleted_at IS NOT NULL
  `;
  if (deleted.length > 0) return { ok: false, reason: 'unknown', why: 'year deleted' };
  const blocked = await db<{ email: string }[]>`
    SELECT email FROM course_blocks WHERE course_id = ${courseId} AND email = ${email}
  `;
  if (blocked.length > 0) return { ok: false, reason: 'blocked', why: 'revoked' };
  return { ok: true, course };
}

/** The course if the student may use it; 404 if unknown or not theirs, 403 REVOKED if blocked. */
export async function requireCourseAccess(db: SQLInstance, email: string, courseId: string): Promise<Course> {
  const access = await checkAccess(db, normalizeEmail(email), courseId);
  if (access.ok) return access.course;
  if (access.reason === 'blocked') {
    throw new AppError(403, 'REVOKED', REVOKED_MESSAGE);
  }
  throw new AppError(404, 'NOT_FOUND', 'Not found.');
}

const pinHash = (requestId: string, pin: string) => hashToken(`${requestId}:${pin}`);

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/**
 * Always answers with a request id. A mail goes out only for a student who may use the course;
 * the caller answers 202 either way and the mail is sent in the background, so neither the
 * response nor its timing reveals the roster.
 */
export async function requestStudentLogin(
  db: SQLInstance,
  courseId: string,
  rawEmail: string,
  ip: string
): Promise<{ requestId: string }> {
  const email = normalizeEmail(rawEmail);
  // The address is checked (and consumed) first. A class asks for its mails from one school address, hence 60.
  if (!hit(`student-login-ip:${ip}`, 60, LOGIN_RATE_WINDOW_MS)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many sign-in requests. Please wait a few minutes.');
  }
  // Same answer whether or not the address is on the roster.
  if (!hit(`student-login-email:${email}`, 3, LOGIN_RATE_WINDOW_MS)) {
    throw new AppError(429, 'MAIL_LIMIT', MAIL_LIMIT_MESSAGE);
  }
  const requestId = generateToken().slice(0, 32);

  const access = await checkAccess(db, email, courseId);
  if (!access.ok) {
    console.info(`student sign-in: no mail (${access.why}) course=${courseId} email=${email}`);
    return { requestId };
  }

  const course = access.course;
  const name = course.students.find((s) => s.email === email)?.name ?? '';
  const token = generateToken();
  const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const now = new Date();
  await db`
    INSERT INTO student_login_requests (request_id, email, course_id, token_hash, pin_hash, expires_at, created_at)
    VALUES (${requestId}, ${email}, ${courseId}, ${hashToken(token)}, ${pinHash(requestId, pin)},
            ${new Date(now.getTime() + STUDENT_LOGIN_MS)}, ${now})
  `;

  const link = `${config().publicStudentUrl}/#/signin?t=${token}`;
  void sendMail({
    to: email,
    subject: `Anmeldung bei SlideBuddy (${course.name})`,
    text:
      `Hallo ${name},\n\nmit diesem Link meldest du dich bei SlideBuddy an (${course.name}):\n${link}\n\n` +
      `Hast du die E-Mail auf einem anderen Gerät geöffnet? Gib stattdessen diesen Code in SlideBuddy ein:\n\n    ${pin}\n\n` +
      `Link und Code funktionieren einmal und sind 60 Minuten gültig. Wenn du das nicht angefordert hast, ignoriere diese E-Mail.\n\n` +
      `--------------------\n\n` +
      `Hi ${name},\n\nuse this link to sign in to SlideBuddy (${course.name}):\n${link}\n\n` +
      `Opened the mail on another device? Type this code into SlideBuddy instead:\n\n    ${pin}\n\n` +
      `The link and the code work once and are valid for 60 minutes. If you didn't ask for this, ignore this mail.`,
    html:
      `<p>Hallo ${escapeHtml(name)},</p><p><a href="${link}">Bei SlideBuddy anmelden</a> (${escapeHtml(course.name)})</p>` +
      `<p>Hast du die E-Mail auf einem anderen Gerät geöffnet? Gib stattdessen diesen Code in SlideBuddy ein:</p>` +
      `<p style="font-size:28px;font-weight:bold;letter-spacing:6px">${pin}</p>` +
      `<p>Link und Code funktionieren einmal und sind 60 Minuten gültig. Wenn du das nicht angefordert hast, ignoriere diese E-Mail.</p>` +
      `<hr>` +
      `<p>Hi ${escapeHtml(name)},</p><p><a href="${link}">Sign in to SlideBuddy</a> (${escapeHtml(course.name)})</p>` +
      `<p>Opened the mail on another device? Type this code into SlideBuddy instead:</p>` +
      `<p style="font-size:28px;font-weight:bold;letter-spacing:6px">${pin}</p>` +
      `<p>The link and the code work once and are valid for 60 minutes. If you didn't ask for this, ignore this mail.</p>`,
  }).then(
    () => console.info(`student sign-in: mail sent course=${courseId} email=${email}`),
    (err) => console.error(`student sign-in mail failed course=${courseId} email=${email}`, err)
  );

  return { requestId };
}

export interface StudentSignIn {
  sessionToken: string;
  email: string;
  name: string;
  courseId: string;
}

interface RequestRow {
  id: number;
  email: string;
  courseId: string;
  pinHash: string;
  pinAttempts: number;
}

export async function verifyStudentLogin(
  db: SQLInstance,
  proof: { token: string } | { requestId: string; pin: string },
  ip = 'unknown'
): Promise<StudentSignIn> {
  await refreshRoster(db);
  const now = new Date();
  let row: RequestRow | undefined;

  if ('token' in proof) {
    // Claim atomically so two concurrent requests cannot both succeed.
    const hash = hashToken(proof.token);
    const claim = await db`
      UPDATE student_login_requests SET used_at = ${now}
      WHERE token_hash = ${hash} AND used_at IS NULL AND expires_at > ${now}
    `;
    if (claim.affectedRows !== 1) throw INVALID();
    row = (
      await db<RequestRow[]>`
        SELECT id, email, course_id AS courseId, pin_hash AS pinHash, pin_attempts AS pinAttempts
        FROM student_login_requests WHERE token_hash = ${hash}
      `
    )[0];
  } else {
    // Wrong PINs are limited per client address and per email. Each guess reserves its place before
    // anything is awaited again, so a burst of parallel guesses cannot slip past the caps; a right PIN
    // gives the places back (successes never count: a class shares one address).
    const ipKey = `pin-ip:${ip}`;
    if (!hit(ipKey, PIN_IP_MAX, PIN_IP_WINDOW_MS)) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many wrong codes. Please wait a few minutes.');
    }
    const open = (
      await db<{ email: string }[]>`
        SELECT email FROM student_login_requests
        WHERE request_id = ${proof.requestId} AND used_at IS NULL AND expires_at > ${now}
      `
    )[0];
    // An unknown or expired request id counts for the address only.
    if (!open) throw INVALID();
    // Over the email's cap even a right PIN is refused; the mailed link still works.
    const emailKey = `pin-email:${open.email}`;
    if (!hit(emailKey, PIN_EMAIL_MAX, PIN_EMAIL_WINDOW_MS)) throw INVALID();
    const release = () => {
      releaseHit(ipKey);
      releaseHit(emailKey);
    };

    // Every guess is counted before it is checked; the fifth wrong one kills the request.
    const counted = await db`
      UPDATE student_login_requests SET pin_attempts = pin_attempts + 1
      WHERE request_id = ${proof.requestId} AND used_at IS NULL AND expires_at > ${now}
        AND pin_attempts < ${MAX_PIN_ATTEMPTS}
    `;
    if (counted.affectedRows !== 1) throw INVALID();
    row = (
      await db<RequestRow[]>`
        SELECT id, email, course_id AS courseId, pin_hash AS pinHash, pin_attempts AS pinAttempts
        FROM student_login_requests WHERE request_id = ${proof.requestId}
      `
    )[0];
    if (!row) throw INVALID();
    if (pinHash(proof.requestId, proof.pin) !== row.pinHash) {
      if (row.pinAttempts >= MAX_PIN_ATTEMPTS) {
        await db`UPDATE student_login_requests SET used_at = ${now} WHERE id = ${row.id} AND used_at IS NULL`;
      }
      throw INVALID();
    }
    const claim = await db`
      UPDATE student_login_requests SET used_at = ${now} WHERE id = ${row.id} AND used_at IS NULL
    `;
    if (claim.affectedRows !== 1) throw INVALID();
    release();
  }
  if (!row) throw INVALID();

  // The roster may have changed since the mail went out.
  const access = await checkAccess(db, row.email, row.courseId);
  if (!access.ok) throw INVALID();
  const name = access.course.students.find((s) => s.email === row!.email)!.name;

  // A mail proves more than a name the teacher approved: the name sessions and requests of this student end.
  const email = row.email;
  const sessionToken = await beginRetrying(db, async (tx) => {
    await declineOpenNameRequests(tx, email, now);
    await tx`DELETE FROM student_sessions WHERE email = ${email} AND method = 'name'`;
    return createStudentSession(tx, email, 'email', now);
  });
  return { sessionToken, email, name, courseId: row.courseId };
}

/**
 * Declines the student's pending and approved-but-not-redeemed name requests in every course. The rows
 * are locked by the update, so a redemption in flight has either finished (its session is then removed
 * by the caller afterwards) or finds the request declined.
 */
export async function declineOpenNameRequests(tx: TransactionSQL, email: string, now = new Date()): Promise<void> {
  await tx`
    UPDATE name_signin_requests SET status = 'declined', decided_at = ${now}
    WHERE email = ${email} AND (status = 'pending' OR (status = 'approved' AND consumed_at IS NULL))
    ORDER BY id
  `;
}

/**
 * Signs the student out everywhere: no session, no open name request, and the participant rows in live
 * presentations get a token nobody has, so a device that took part in the lesson leaves it as well.
 * Revoke keeps the participant rows as they are: its block check answers 403 REVOKED in the live view.
 */
export async function signOutStudent(db: SQLInstance, email: string, opts: { keepParticipants?: boolean } = {}): Promise<void> {
  await beginRetrying(db, async (tx) => {
    await declineOpenNameRequests(tx, email);
    await tx`DELETE FROM student_sessions WHERE email = ${email}`;
    if (!opts.keepParticipants) await rotateParticipantTokens(tx, email);
  });
}

async function rotateParticipantTokens(tx: TransactionSQL, email: string): Promise<void> {
  const rows = await tx<{ id: number }[]>`
    SELECT pa.id FROM participants pa JOIN presentations p ON p.id = pa.presentation_id
    WHERE pa.student_email = ${email} AND p.status = 'live' ORDER BY pa.id
  `;
  for (const r of rows) await tx`UPDATE participants SET token_hash = ${hashToken(generateToken())} WHERE id = ${r.id}`;
}

/** Stores a new session for the student and returns its token. */
export async function createStudentSession(
  db: TransactionSQL,
  email: string,
  method: 'email' | 'name',
  now = new Date()
): Promise<string> {
  const sessionToken = generateToken();
  await db`
    INSERT INTO student_sessions (email, token_hash, method, created_at, last_seen_at, expires_at)
    VALUES (${email}, ${hashToken(sessionToken)}, ${method}, ${now}, ${now}, ${new Date(now.getTime() + STUDENT_SESSION_MS)})
  `;
  return sessionToken;
}

/** The signed-in student for a session token, or null. Slides the expiry at most once an hour. */
export async function findStudentSession(
  db: SQLInstance,
  token: string
): Promise<{ sessionId: number; email: string } | null> {
  const now = new Date();
  const rows = await db<{ id: number; email: string; lastSeenAt: Date }[]>`
    SELECT id, email, last_seen_at AS lastSeenAt FROM student_sessions
    WHERE token_hash = ${hashToken(token)} AND expires_at > ${now}
  `;
  const s = rows[0];
  if (!s) return null;
  if (now.getTime() - new Date(s.lastSeenAt).getTime() >= SLIDE_AFTER_MS) {
    await db`
      UPDATE student_sessions SET last_seen_at = ${now}, expires_at = ${new Date(now.getTime() + STUDENT_SESSION_MS)}
      WHERE id = ${s.id}
    `;
  }
  return { sessionId: s.id, email: s.email };
}

export async function deleteStudentSession(db: SQLInstance, token: string): Promise<void> {
  await db`DELETE FROM student_sessions WHERE token_hash = ${hashToken(token)}`;
}

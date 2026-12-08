import { createHash, randomInt } from 'node:crypto';
import { beginRetrying, raw, type SQLInstance, type TransactionSQL } from '../db/sql.js';
import { AppError } from '../errors.js';
import { getOrCreateCourseCode } from './course_codes.js';
import { withAddedStudents } from './course_students.js';
import { getRoster, type Course } from './roster/index.js';
import { hashToken } from './hash.js';
import { generateToken } from './token.js';
import { checkAccess, createStudentSession, refreshRoster, type StudentSignIn } from './student_auth.js';

// Sign-in by name (docs/spec-courses.md §5): while the teacher keeps a short window open, students
// without the mail pick their name from the course list. With the course's approval switch on they ask and
// the teacher approves on a device each; with it off (the default) the name signs in at once.
// A name sign-in replaces the student's earlier sessions, so a student who lost a device can take the name back.

export const NAME_SIGNIN_DEFAULT_MINUTES = 15;
export const NAME_SIGNIN_MAX_MINUTES = 60;

export const CLOSED = () =>
  new AppError(403, 'NAME_SIGNIN_CLOSED', 'Sign-in by name is closed. Use the mail or ask your teacher.');
const TAKEN = () =>
  new AppError(409, 'ALREADY_TAKEN', "This name was just taken. If that wasn't you, tell your teacher.");
const NOT_OPEN = () => new AppError(409, 'ALREADY_DECIDED', 'This request is no longer open.');

/** An approved request can be redeemed this long after the decision. */
export const NAME_SIGNIN_REDEEM_MS = 10 * 60_000;
const MAX_PENDING_PER_NAME = 5;
const MAX_PENDING_PER_COURSE = 100;
const KEEP_REQUESTS_MS = 24 * 60 * 60_000;

/** Opens (or restarts) the window. Minutes are clamped to 1..60. Returns the window end. */
export async function openNameSignin(db: SQLInstance, courseId: string, minutes?: number): Promise<Date> {
  const m = Math.min(Math.max(Math.round(minutes ?? NAME_SIGNIN_DEFAULT_MINUTES), 1), NAME_SIGNIN_MAX_MINUTES);
  await getOrCreateCourseCode(db, courseId); // the window lives on the course_codes row
  await db`DELETE FROM name_signin_requests WHERE course_id = ${courseId} AND created_at < ${new Date(Date.now() - KEEP_REQUESTS_MS)}`;
  const until = new Date(Math.floor(Date.now() / 1000) * 1000 + m * 60_000);
  await db`UPDATE course_codes SET name_signin_until = ${until} WHERE course_id = ${courseId}`;
  return until;
}

// Closing leaves the requests: pending ones expire with the window, approved ones stay redeemable.
export async function closeNameSignin(db: SQLInstance, courseId: string): Promise<void> {
  await db`UPDATE course_codes SET name_signin_until = NULL WHERE course_id = ${courseId}`;
}

/** Teacher switch: must each name sign-in be approved? Off by default. */
export async function setNameSigninApproval(db: SQLInstance, courseId: string, required: boolean): Promise<void> {
  await getOrCreateCourseCode(db, courseId);
  await db`UPDATE course_codes SET name_signin_approval = ${required} WHERE course_id = ${courseId}`;
}

/** Teacher switch: do students see the slide the teacher is on in the live view? Off by default. */
export async function setLiveShowCurrent(db: SQLInstance, courseId: string, enabled: boolean): Promise<void> {
  await getOrCreateCourseCode(db, courseId);
  await db`UPDATE course_codes SET live_show_current = ${enabled} WHERE course_id = ${courseId}`;
  // Students and the presenter view poll by rev; a change must reach them on the next poll.
  await db`UPDATE presentations SET rev = rev + 1 WHERE course_id = ${courseId} AND status = 'live'`;
}

/** Read at request time; presentations without a course (null) never show the current slide. */
export async function liveShowCurrent(db: SQLInstance, courseId: string | null): Promise<boolean> {
  if (!courseId) return false;
  const rows = await db<{ v: number | boolean }[]>`SELECT live_show_current AS v FROM course_codes WHERE course_id = ${courseId}`;
  return !!rows[0]?.v;
}

export async function nameSigninApproval(db: SQLInstance, courseId: string): Promise<boolean> {
  const rows = await db<{ approval: number | boolean }[]>`
    SELECT name_signin_approval AS approval FROM course_codes WHERE course_id = ${courseId}
  `;
  return !!rows[0]?.approval;
}

/** End of the open window, or null when closed or past. */
export async function nameSigninUntil(db: SQLInstance, courseId: string): Promise<Date | null> {
  const rows = await db<{ until: Date | null }[]>`
    SELECT name_signin_until AS until FROM course_codes WHERE course_id = ${courseId}
  `;
  const until = rows[0]?.until ? new Date(rows[0].until) : null;
  return until && until.getTime() > Date.now() ? until : null;
}

/** Opaque id of a roster student in the list; never the email. */
export function nameSigninId(courseId: string, email: string): string {
  return createHash('sha256').update(`${courseId}:${email}`).digest('hex').slice(0, 16);
}

async function openWindow(db: SQLInstance, courseId: string): Promise<Date> {
  const until = await nameSigninUntil(db, courseId);
  if (!until) throw CLOSED();
  return until;
}

/** Roster students that may still pick their name: not revoked. Signed-in students stay listed (a name sign-in replaces their sessions). Pending requests do not hide a name. */
async function available(db: SQLInstance, course: Course): Promise<Course['students']> {
  const emails = course.students.map((s) => s.email);
  if (emails.length === 0) return [];
  const deleted = await db<{ id: string }[]>`
    SELECT id FROM school_years WHERE id = ${course.schoolYearId} AND deleted_at IS NOT NULL
  `;
  if (deleted.length > 0) return [];
  const blocked = await db<{ email: string }[]>`SELECT email FROM course_blocks WHERE course_id = ${course.id}`;
  const excluded = new Set(blocked.map((r) => r.email));
  return course.students.filter((s) => !excluded.has(s.email));
}

export interface NameSigninList {
  courseName: string;
  until: string;
  students: { id: string; name: string }[];
}

export async function listNameSignin(db: SQLInstance, courseId: string): Promise<NameSigninList> {
  await refreshRoster(db);
  const rosterCourse = getRoster()?.course(courseId);
  if (!rosterCourse) throw new AppError(404, 'CODE_NOT_FOUND', 'We couldn’t find anything with this code.');
  const course = await withAddedStudents(db, rosterCourse);
  const until = await openWindow(db, courseId);
  const students = (await available(db, course))
    .map((s) => ({ id: nameSigninId(course.id, s.email), name: s.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return { courseName: course.name, until: until.toISOString(), students };
}

const sameInstant = (a: Date | string, b: Date) => new Date(a).getTime() === b.getTime();

/** A name sign-in replaces every earlier session of the student (any method). */
async function replaceSessions(tx: TransactionSQL, email: string, now: Date): Promise<string> {
  await tx`DELETE FROM student_sessions WHERE email = ${email}`;
  return createStudentSession(tx, email, 'name', now);
}

export interface NameSigninRequested {
  requestToken: string;
  confirmCode: string;
  name: string;
}

export interface NameSigninImmediate {
  name: string;
  session: StudentSignIn;
}

/**
 * A student picks a roster name. With approval on nothing is signed in until the teacher approves (a request
 * comes back); with approval off the student is signed in at once.
 */
export async function requestNameSignin(
  db: SQLInstance,
  courseId: string,
  studentId: string
): Promise<NameSigninRequested | NameSigninImmediate> {
  await refreshRoster(db);
  const rosterCourse = getRoster()?.course(courseId);
  if (!rosterCourse) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  const course = await withAddedStudents(db, rosterCourse);
  await openWindow(db, courseId);
  const student = course.students.find((s) => nameSigninId(course.id, s.email) === studentId);
  if (!student) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  const access = await checkAccess(db, student.email, courseId);
  if (!access.ok) throw new AppError(404, 'NOT_FOUND', 'Not found.');

  const requestToken = generateToken();
  const outcome = await beginRetrying(db, async (tx): Promise<{ sessionToken: string } | { confirmCode: string }> => {
    // The course_codes row serialises requests of one course, so the caps and the code choice hold.
    const lock = await tx<{ until: Date | null; approval: number | boolean }[]>`
      SELECT name_signin_until AS until, name_signin_approval AS approval FROM course_codes WHERE course_id = ${courseId} FOR UPDATE
    `;
    const now = new Date();
    const until = lock[0]?.until ? new Date(lock[0].until) : null;
    if (!until || until.getTime() <= now.getTime()) throw CLOSED();
    if (!lock[0]?.approval) return { sessionToken: await replaceSessions(tx, student.email, now) };
    const open = await tx<{ email: string; status: string; confirmCode: string; decidedAt: Date | null; consumedAt: Date | null }[]>`
      SELECT email, status, confirm_code AS confirmCode, decided_at AS decidedAt, consumed_at AS consumedAt
      FROM name_signin_requests
      WHERE course_id = ${courseId} AND window_until = ${until} AND status IN ('pending', 'approved')
    `;
    const redeemable = (r: (typeof open)[number]) =>
      r.status === 'approved' && !r.consumedAt && r.decidedAt && now.getTime() - new Date(r.decidedAt).getTime() < NAME_SIGNIN_REDEEM_MS;
    const mine = open.filter((r) => r.email === student.email);
    if (mine.some(redeemable)) throw TAKEN();
    const pending = open.filter((r) => r.status === 'pending');
    const pendingMine = pending.filter((r) => r.email === student.email);
    if (pendingMine.length >= MAX_PENDING_PER_NAME || pending.length >= MAX_PENDING_PER_COURSE) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment.');
    }
    const used = new Set(pendingMine.map((r) => r.confirmCode));
    let code: string;
    do code = String(randomInt(0, 100)).padStart(2, '0');
    while (used.has(code));
    await tx`
      INSERT INTO name_signin_requests (course_id, email, window_until, token_hash, confirm_code, status, created_at)
      VALUES (${courseId}, ${student.email}, ${until}, ${hashToken(requestToken)}, ${code}, 'pending', ${now})
    `;
    return { confirmCode: code };
  });
  if ('sessionToken' in outcome) {
    console.info(`student sign-in: by name (no approval) course=${courseId} email=${student.email}`);
    return {
      name: student.name,
      session: { sessionToken: outcome.sessionToken, email: student.email, name: student.name, courseId },
    };
  }
  console.info(`student sign-in: name requested course=${courseId} email=${student.email}`);
  return { requestToken, confirmCode: outcome.confirmCode, name: student.name };
}

export type NameSigninStatus = { status: 'pending' | 'declined' | 'expired' } | { status: 'approved'; session: StudentSignIn };

interface RequestRow {
  id: number;
  courseId: string;
  email: string;
  windowUntil: Date;
  status: 'pending' | 'approved' | 'declined';
  decidedAt: Date | null;
  consumedAt: Date | null;
}

const REQUEST = `id, course_id AS courseId, email, window_until AS windowUntil, status, decided_at AS decidedAt, consumed_at AS consumedAt`;

/** A pending request lives while its window is the course's current one (closing or reopening ends it). */
async function windowStillOpen(db: TransactionSQL, row: Pick<RequestRow, 'courseId' | 'windowUntil'>): Promise<boolean> {
  const rows = await db<{ until: Date | null }[]>`SELECT name_signin_until AS until FROM course_codes WHERE course_id = ${row.courseId}`;
  const until = rows[0]?.until ? new Date(rows[0].until) : null;
  return !!until && until.getTime() > Date.now() && sameInstant(row.windowUntil, until);
}

/**
 * The student's poll. An approved request turns into a session exactly once: the session is created in the
 * same transaction that marks the request consumed. Anything unknown, used, too old or no longer allowed is
 * `expired`, so the answer reveals nothing without the token.
 */
export async function nameSigninStatus(db: SQLInstance, requestToken: string): Promise<NameSigninStatus> {
  const hash = hashToken(requestToken);
  const row = (await db<RequestRow[]>`SELECT ${raw(REQUEST)} FROM name_signin_requests WHERE token_hash = ${hash}`)[0];
  if (!row) return { status: 'expired' };
  if (row.status === 'declined') return { status: 'declined' };
  if (row.status === 'pending') return { status: (await windowStillOpen(db, row)) ? 'pending' : 'expired' };

  const now = new Date();
  if (row.consumedAt || !row.decidedAt || now.getTime() - new Date(row.decidedAt).getTime() >= NAME_SIGNIN_REDEEM_MS) {
    return { status: 'expired' };
  }
  await refreshRoster(db);
  const access = await checkAccess(db, row.email, row.courseId);
  if (!access.ok) return { status: 'expired' };
  const sessionToken = await beginRetrying(db, async (tx) => {
    const claim = await tx`
      UPDATE name_signin_requests SET consumed_at = ${now}
      WHERE id = ${row.id} AND status = 'approved' AND consumed_at IS NULL AND decided_at > ${new Date(now.getTime() - NAME_SIGNIN_REDEEM_MS)}
    `;
    if (claim.affectedRows !== 1) return null;
    return replaceSessions(tx, row.email, now);
  });
  if (!sessionToken) return { status: 'expired' };
  const name = access.course.students.find((s) => s.email === row.email)!.name;
  console.info(`student sign-in: by name course=${row.courseId} email=${row.email}`);
  return { status: 'approved', session: { sessionToken, email: row.email, name, courseId: row.courseId } };
}

export interface OpenRequests {
  until: string | null;
  requests: { id: number; name: string; email: string; confirmCode: string; createdAt: string }[];
}

/** Pending requests of the current window, oldest first. Never tokens or hashes. */
export async function listNameRequests(db: SQLInstance, course: Course): Promise<OpenRequests> {
  const until = await nameSigninUntil(db, course.id);
  if (!until) return { until: null, requests: [] };
  const rows = await db<{ id: number; email: string; confirmCode: string; createdAt: Date }[]>`
    SELECT id, email, confirm_code AS confirmCode, created_at AS createdAt FROM name_signin_requests
    WHERE course_id = ${course.id} AND window_until = ${until} AND status = 'pending' ORDER BY id
  `;
  const names = new Map(course.students.map((s) => [s.email, s.name]));
  return {
    until: until.toISOString(),
    requests: rows
      .filter((r) => names.has(r.email))
      .map((r) => ({ id: Number(r.id), name: names.get(r.email)!, email: r.email, confirmCode: r.confirmCode, createdAt: new Date(r.createdAt).toISOString() })),
  };
}

async function requestOf(db: SQLInstance, courseId: string, id: number): Promise<RequestRow> {
  const row = (await db<RequestRow[]>`SELECT ${raw(REQUEST)} FROM name_signin_requests WHERE id = ${id} AND course_id = ${courseId}`)[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  return row;
}

/**
 * Approves one request and declines the others for that name. All requests of the name in this window are
 * locked in id order first, so two teachers (or two clicks) approve exactly one device. A request whose
 * window is over is 409 ALREADY_DECIDED like a decided one; a student no longer on the roster or blocked is 404.
 */
export async function approveNameRequest(db: SQLInstance, course: Course, id: number, teacherId: number): Promise<void> {
  const target = await requestOf(db, course.id, id);
  await refreshRoster(db);
  const access = await checkAccess(db, target.email, course.id);
  if (!access.ok) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  await beginRetrying(db, async (tx) => {
    const group = await tx<RequestRow[]>`
      SELECT ${raw(REQUEST)} FROM name_signin_requests
      WHERE course_id = ${course.id} AND email = ${target.email} AND window_until = ${target.windowUntil}
      ORDER BY id FOR UPDATE
    `;
    const row = group.find((r) => r.id === id);
    const now = new Date();
    if (!row || row.status !== 'pending' || !(await windowStillOpen(tx, row))) throw NOT_OPEN();
    const approvedBefore = group.some(
      (r) => r.status === 'approved' && !r.consumedAt && r.decidedAt && now.getTime() - new Date(r.decidedAt).getTime() < NAME_SIGNIN_REDEEM_MS
    );
    if (approvedBefore) throw NOT_OPEN();
    await tx`
      UPDATE name_signin_requests SET status = 'declined', decided_at = ${now}, decided_by = ${teacherId}
      WHERE course_id = ${course.id} AND email = ${target.email} AND window_until = ${target.windowUntil}
        AND status = 'pending' AND id <> ${id}
    `;
    await tx`UPDATE name_signin_requests SET status = 'approved', decided_at = ${now}, decided_by = ${teacherId} WHERE id = ${id}`;
  });
}

export async function declineNameRequest(db: SQLInstance, course: Course, id: number, teacherId: number): Promise<void> {
  await requestOf(db, course.id, id);
  const res = await db`
    UPDATE name_signin_requests SET status = 'declined', decided_at = ${new Date()}, decided_by = ${teacherId}
    WHERE id = ${id} AND course_id = ${course.id} AND status = 'pending'
  `;
  if (res.affectedRows !== 1) throw NOT_OPEN();
}

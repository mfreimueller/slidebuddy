import { createHash } from 'node:crypto';
import type { SQLInstance } from '../db/sql.js';
import { sql } from '../db/sql.js';
import { AppError } from '../errors.js';
import { getOrCreateCourseCode } from './course_codes.js';
import { getRoster, type Course } from './roster/index.js';
import { checkAccess, createStudentSession, refreshRoster, type StudentSignIn } from './student_auth.js';

// Sign-in by name (docs/spec-courses.md §5): while the teacher keeps a short window open, students
// without the mail pick their name from the course list. Each name can be taken once per window.

export const NAME_SIGNIN_DEFAULT_MINUTES = 15;
export const NAME_SIGNIN_MAX_MINUTES = 60;

export const CLOSED = () =>
  new AppError(403, 'NAME_SIGNIN_CLOSED', 'Sign-in by name is closed. Use the mail or ask your teacher.');
const TAKEN = () =>
  new AppError(409, 'ALREADY_TAKEN', "This name was just taken. If that wasn't you, tell your teacher.");

/** Opens (or restarts) the window. Minutes are clamped to 1..60. Returns the window end. */
export async function openNameSignin(db: SQLInstance, courseId: string, minutes?: number): Promise<Date> {
  const m = Math.min(Math.max(Math.round(minutes ?? NAME_SIGNIN_DEFAULT_MINUTES), 1), NAME_SIGNIN_MAX_MINUTES);
  await getOrCreateCourseCode(db, courseId); // the window lives on the course_codes row
  const until = new Date(Math.floor(Date.now() / 1000) * 1000 + m * 60_000);
  await db`UPDATE course_codes SET name_signin_until = ${until} WHERE course_id = ${courseId}`;
  return until;
}

export async function closeNameSignin(db: SQLInstance, courseId: string): Promise<void> {
  await db`UPDATE course_codes SET name_signin_until = NULL WHERE course_id = ${courseId}`;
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

/** Roster students that may still pick their name: not revoked, no valid session, not claimed in this window. */
async function available(db: SQLInstance, course: Course, until: Date): Promise<Course['students']> {
  const emails = course.students.map((s) => s.email);
  if (emails.length === 0) return [];
  const deleted = await db<{ id: string }[]>`
    SELECT id FROM school_years WHERE id = ${course.schoolYearId} AND deleted_at IS NOT NULL
  `;
  if (deleted.length > 0) return [];
  const [blocked, signedIn, claimed] = await Promise.all([
    db<{ email: string }[]>`SELECT email FROM course_blocks WHERE course_id = ${course.id}`,
    db<{ email: string }[]>`
      SELECT DISTINCT email FROM student_sessions WHERE expires_at > ${new Date()} AND email IN ${sql(emails)}
    `,
    db<{ email: string }[]>`
      SELECT email FROM name_signin_claims WHERE course_id = ${course.id} AND window_until = ${until}
    `,
  ]);
  const excluded = new Set([...blocked, ...signedIn, ...claimed].map((r) => r.email));
  return course.students.filter((s) => !excluded.has(s.email));
}

export interface NameSigninList {
  courseName: string;
  until: string;
  students: { id: string; name: string }[];
}

export async function listNameSignin(db: SQLInstance, courseId: string): Promise<NameSigninList> {
  await refreshRoster(db);
  const course = getRoster()?.course(courseId);
  if (!course) throw new AppError(404, 'CODE_NOT_FOUND', 'We couldn’t find anything with this code.');
  const until = await openWindow(db, courseId);
  const students = (await available(db, course, until))
    .map((s) => ({ id: nameSigninId(course.id, s.email), name: s.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return { courseName: course.name, until: until.toISOString(), students };
}

export async function signInByName(db: SQLInstance, courseId: string, studentId: string): Promise<StudentSignIn> {
  await refreshRoster(db);
  const course = getRoster()?.course(courseId);
  if (!course) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  const until = await openWindow(db, courseId);
  const student = course.students.find((s) => nameSigninId(course.id, s.email) === studentId);
  if (!student) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  const access = await checkAccess(db, student.email, courseId);
  if (!access.ok) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  if (!(await available(db, course, until)).some((s) => s.email === student.email)) throw TAKEN();

  const now = new Date();
  try {
    await db`
      INSERT INTO name_signin_claims (course_id, email, window_until, claimed_at)
      VALUES (${courseId}, ${student.email}, ${until}, ${now})
    `;
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw TAKEN();
    throw err;
  }
  let sessionToken: string;
  try {
    sessionToken = await createStudentSession(db, student.email, 'name', now);
  } catch (err) {
    await db`DELETE FROM name_signin_claims WHERE course_id = ${courseId} AND email = ${student.email} AND window_until = ${until}`;
    throw err;
  }
  console.info(`student sign-in: by name course=${courseId} email=${student.email}`);
  return { sessionToken, email: student.email, name: student.name, courseId };
}

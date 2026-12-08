import type { SQLInstance } from '../db/sql.js';
import { sql } from '../db/sql.js';
import { AppError } from '../errors.js';
import { getRoster, normalizeEmail, type Course } from './roster/index.js';

// Teachers invited to a course inside SlideBuddy (docs/spec-ownership-public-auth.md §3.3). The roster stays pure
// master data and knows nothing about them; everything that asks "does this teacher teach the course?" goes through here.

export interface CourseTeacher {
  email: string;
  name: string | null;
  source: 'roster' | 'invited';
}

export async function invitedEmails(db: SQLInstance, courseId: string): Promise<string[]> {
  const rows = await db<{ email: string }[]>`SELECT teacher_email AS email FROM course_teachers WHERE course_id = ${courseId} ORDER BY added_at, teacher_email`;
  return rows.map((r) => r.email);
}

/** The course's teachers: roster first, then the invited ones (without duplicates). */
export async function allTeacherEmails(db: SQLInstance, course: Pick<Course, 'id' | 'teachers'>): Promise<string[]> {
  return [...new Set([...course.teachers, ...(await invitedEmails(db, course.id))])];
}

/** Roster teachers need no query; others are looked up in the invites (one primary-key read). */
export async function teachesCourse(db: SQLInstance, course: Pick<Course, 'id' | 'teachers'>, teacherEmail: string): Promise<boolean> {
  const email = normalizeEmail(teacherEmail);
  if (course.teachers.includes(email)) return true;
  const rows = await db<{ n: number }[]>`SELECT 1 AS n FROM course_teachers WHERE course_id = ${course.id} AND teacher_email = ${email}`;
  return rows.length > 0;
}

/** Courses of the teacher in the roster's order: the ones the roster names plus the invited ones. */
export async function coursesOfTeacherWithInvites(db: SQLInstance, teacherEmail: string): Promise<Course[]> {
  const roster = getRoster();
  if (!roster) return [];
  const email = normalizeEmail(teacherEmail);
  const own = new Set(roster.coursesOfTeacher(email).map((c) => c.id));
  const rows = await db<{ id: string }[]>`SELECT course_id AS id FROM course_teachers WHERE teacher_email = ${email}`;
  const invited = new Set(rows.map((r) => r.id));
  return roster.listing().courses.filter((c) => own.has(c.id) || invited.has(c.id));
}

export async function listCourseTeachers(db: SQLInstance, course: Pick<Course, 'id' | 'teachers'>): Promise<CourseTeacher[]> {
  const invited = (await invitedEmails(db, course.id)).filter((e) => !course.teachers.includes(e));
  const all = [...course.teachers, ...invited];
  const names = new Map<string, string>();
  if (all.length > 0) {
    const rows = await db<{ email: string; name: string }[]>`SELECT email, display_name AS name FROM teachers WHERE email IN ${sql(all)}`;
    for (const r of rows) names.set(r.email, r.name);
  }
  return all.map((email) => ({ email, name: names.get(email) ?? null, source: course.teachers.includes(email) ? 'roster' : 'invited' }));
}

/** Invites a registered teacher. 404 TEACHER_NOT_FOUND if nobody has that email; 409 ALREADY_TEACHER if they teach the course. */
export async function inviteTeacher(db: SQLInstance, course: Pick<Course, 'id' | 'teachers'>, rawEmail: string, invitedBy: number): Promise<CourseTeacher> {
  const email = normalizeEmail(rawEmail);
  const teacher = (await db<{ name: string }[]>`SELECT display_name AS name FROM teachers WHERE email = ${email}`)[0];
  if (!teacher) throw new AppError(404, 'TEACHER_NOT_FOUND', 'No teacher is registered with this email.');
  if (await teachesCourse(db, course, email)) throw new AppError(409, 'ALREADY_TEACHER', 'This teacher already teaches the course.');
  try {
    await db`INSERT INTO course_teachers (course_id, teacher_email, added_by, added_at) VALUES (${course.id}, ${email}, ${invitedBy}, ${new Date()})`;
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new AppError(409, 'ALREADY_TEACHER', 'This teacher already teaches the course.');
    throw err;
  }
  return { email, name: teacher.name, source: 'invited' };
}

/** Removes an invited teacher. 409 ROSTER_TEACHER for roster teachers, 404 for everybody else. */
export async function removeInvitedTeacher(db: SQLInstance, course: Pick<Course, 'id' | 'teachers'>, rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  if (course.teachers.includes(email)) throw new AppError(409, 'ROSTER_TEACHER', 'Teachers from the roster cannot be removed here.');
  const res = await db`DELETE FROM course_teachers WHERE course_id = ${course.id} AND teacher_email = ${email}`;
  if (res.affectedRows === 0) throw new AppError(404, 'NOT_FOUND', 'Not found.');
}

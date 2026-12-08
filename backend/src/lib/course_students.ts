import type { SQLInstance } from '../db/sql.js';
import { sql } from '../db/sql.js';
import { AppError } from '../errors.js';
import { getRoster, normalizeEmail, type Course } from './roster/index.js';
import { compareStudents, emailSchema } from './roster/schema.js';

// Students added to a course inside SlideBuddy (docs/spec-course-students-web.md). The roster stays pure master data
// and knows nothing about them; everything that reads a course's students goes through a merged course from here.

type Student = Course['students'][number];

export interface NewStudent {
  email: string;
  name: string;
  lastName?: string | undefined;
}

const NAME_MAX = 200;

interface AddedRow {
  courseId: string;
  email: string;
  name: string;
  lastName: string | null;
}

const toStudent = (r: AddedRow): Student => ({ email: r.email, name: r.name, ...(r.lastName ? { lastName: r.lastName } : {}) });

function merge(course: Course, added: Student[]): Course {
  const known = new Set(course.students.map((s) => s.email));
  const extra = added.filter((s) => !known.has(s.email));
  if (extra.length === 0) return course;
  return { ...course, students: [...course.students, ...extra].sort(compareStudents) };
}

async function addedOf(db: SQLInstance, courseIds: string[]): Promise<Map<string, Student[]>> {
  const byCourse = new Map<string, Student[]>();
  if (courseIds.length === 0) return byCourse;
  const rows = await db<AddedRow[]>`
    SELECT course_id AS courseId, email, name, last_name AS lastName FROM course_students WHERE course_id IN ${sql(courseIds)}
  `;
  for (const r of rows) {
    const list = byCourse.get(r.courseId) ?? [];
    list.push(toStudent(r));
    byCourse.set(r.courseId, list);
  }
  return byCourse;
}

/** The course with its roster students plus the web-added ones (the roster entry wins on a duplicate email). */
export async function withAddedStudents(db: SQLInstance, course: Course): Promise<Course> {
  return merge(course, (await addedOf(db, [course.id])).get(course.id) ?? []);
}

/** Merges several courses with one query, keeping their order. */
export async function withAddedStudentsMany(db: SQLInstance, courses: Course[]): Promise<Course[]> {
  const added = await addedOf(db, courses.map((c) => c.id));
  return courses.map((c) => merge(c, added.get(c.id) ?? []));
}

/** Number of students per course (roster plus web-added, no duplicates) with one query for all courses. */
export async function addedStudentCounts(db: SQLInstance, courses: Course[]): Promise<Map<string, number>> {
  const merged = await withAddedStudentsMany(db, courses);
  return new Map(merged.map((c) => [c.id, c.students.length]));
}

/** Roster courses of the student plus the courses they were added to, in roster order, each merged. */
export async function coursesOfStudentWithAdded(db: SQLInstance, rawEmail: string): Promise<Course[]> {
  const roster = getRoster();
  if (!roster) return [];
  const email = normalizeEmail(rawEmail);
  const ids = new Set(roster.coursesOfStudent(email).map((c) => c.id));
  const rows = await db<{ id: string }[]>`SELECT course_id AS id FROM course_students WHERE email = ${email}`;
  for (const r of rows) ids.add(r.id);
  return withAddedStudentsMany(db, roster.listing().courses.filter((c) => ids.has(c.id)));
}

/** `rosterCourse` is the course as the roster has it (not merged): a roster entry wins over a web-added one. */
export function studentSource(rosterCourse: Pick<Course, 'students'>, email: string): 'roster' | 'added' {
  return rosterCourse.students.some((s) => s.email === email) ? 'roster' : 'added';
}

/** Validates and normalises the request. 400 VALIDATION names the failing index; nothing is saved then. */
export function validateNewStudents(input: NewStudent[]): Student[] {
  const seen = new Set<string>();
  return input.map((s, i) => {
    const fail = (field: string, message: string) => new AppError(400, 'VALIDATION', `students.${i}.${field}: ${message}`, { index: i });
    const email = emailSchema.safeParse(s.email);
    if (!email.success) throw fail('email', 'invalid email');
    if (seen.has(email.data)) throw fail('email', `duplicate email ${email.data}`);
    seen.add(email.data);
    return { email: email.data, ...validateNames(s, fail) };
  });
}

function validateNames(
  s: { name: string; lastName?: string | null | undefined },
  fail: (field: string, message: string) => AppError
): { name: string; lastName?: string } {
  const name = s.name.trim();
  if (!name) throw fail('name', 'name must not be empty');
  if (name.length > NAME_MAX) throw fail('name', `name must be at most ${NAME_MAX} characters`);
  const lastName = s.lastName?.trim();
  if (lastName && lastName.length > NAME_MAX) throw fail('lastName', `last name must be at most ${NAME_MAX} characters`);
  return { name, ...(lastName ? { lastName } : {}) };
}

/**
 * Adds students to the course (`course` is the merged course). Emails that already belong to it are skipped.
 * One transaction; returns what was added and the skipped (normalised) emails.
 */
export async function addCourseStudents(
  db: SQLInstance,
  course: Course,
  input: NewStudent[],
  addedBy: number
): Promise<{ added: Student[]; skipped: string[] }> {
  const students = validateNewStudents(input);
  const existing = new Set(course.students.map((s) => s.email));
  const added = students.filter((s) => !existing.has(s.email));
  const skipped = students.filter((s) => existing.has(s.email)).map((s) => s.email);
  if (added.length > 0) {
    const now = new Date();
    await db.begin(async (tx) => {
      for (const s of added) {
        // INSERT IGNORE: a concurrent identical request must not fail the whole batch.
        await tx`
          INSERT IGNORE INTO course_students (course_id, email, name, last_name, added_by, added_at)
          VALUES (${course.id}, ${s.email}, ${s.name}, ${s.lastName ?? null}, ${addedBy}, ${now})
        `;
      }
    });
  }
  return { added, skipped };
}

/** Removes a web-added student. 409 ROSTER_STUDENT for roster students, 404 if not a student of the course. */
export async function removeAddedStudent(db: SQLInstance, course: Pick<Course, 'id'>, rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const inRoster = getRoster()?.course(course.id)?.students.some((s) => s.email === email) ?? false;
  if (inRoster) throw new AppError(409, 'ROSTER_STUDENT', 'Students from the roster cannot be removed here.');
  const res = await db`DELETE FROM course_students WHERE course_id = ${course.id} AND email = ${email}`;
  if (res.affectedRows === 0) throw new AppError(404, 'NOT_FOUND', 'Not found.');
}

/** Changes the name of a web-added student. 409 ROSTER_STUDENT for roster students, 404 if not a student of the course. */
export async function updateAddedStudent(
  db: SQLInstance,
  course: Pick<Course, 'id'>,
  rawEmail: string,
  input: { name: string; lastName?: string | null | undefined }
): Promise<Student> {
  const email = normalizeEmail(rawEmail);
  if (getRoster()?.course(course.id)?.students.some((s) => s.email === email)) {
    throw new AppError(409, 'ROSTER_STUDENT', 'Students from the roster cannot be changed here.');
  }
  const names = validateNames(input, (field, message) => new AppError(400, 'VALIDATION', `${field}: ${message}`));
  const res = await db`
    UPDATE course_students SET name = ${names.name}, last_name = ${names.lastName ?? null}
    WHERE course_id = ${course.id} AND email = ${email}
  `;
  if (res.affectedRows === 0) {
    // MySQL reports unchanged rows as 0 affected unless asked otherwise: tell "unchanged" from "not there".
    const row = await db<{ n: number }[]>`SELECT 1 AS n FROM course_students WHERE course_id = ${course.id} AND email = ${email}`;
    if (row.length === 0) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  }
  return { email, ...names };
}

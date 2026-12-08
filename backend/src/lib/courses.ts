import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { teachesCourse } from './course_teachers.js';
import { withAddedStudents } from './course_students.js';
import { getRoster, type Course, type SchoolYear } from './roster/index.js';

const viennaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * A year is archived once today (Europe/Vienna calendar date, the school's clock) is after `endsOn`.
 * ISO dates compare correctly as strings.
 */
export function isArchived(year: Pick<SchoolYear, 'endsOn'>, now: Date = new Date()): boolean {
  return viennaDate.format(now) > year.endsOn;
}

/**
 * The course if it exists and the teacher teaches it (roster or invited); everything else is a 404 so ids do not leak.
 * Its students are the roster's plus the ones added in the web UI.
 */
export async function requireTeacherCourse(teacherEmail: string, courseId: string): Promise<Course> {
  const course = getRoster()?.course(courseId);
  if (!course || !(await teachesCourse(getDb(), course, teacherEmail))) throw new AppError(404, 'NOT_FOUND', 'Course not found.');
  return withAddedStudents(getDb(), course);
}

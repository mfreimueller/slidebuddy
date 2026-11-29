import { Hono } from 'hono';
import { getDb } from '../db/connection.js';
import { sql } from '../db/sql.js';
import type {
  CourseCodeResponse,
  CourseDetailResponse,
  CourseListResponse,
  CourseStudentState,
} from '../lib/api_types.js';
import { getOrCreateCourseCode, rotateCourseCode } from '../lib/course_codes.js';
import { isArchived, requireTeacherCourse } from '../lib/courses.js';
import { getRoster, type RosterListing, type SchoolYear } from '../lib/roster/index.js';
import { teacherAuth, type TeacherVariables } from '../middleware/teacher_auth.js';

export const courseRoutes = new Hono<{ Variables: TeacherVariables }>();
courseRoutes.use('*', teacherAuth);

const yearInfo = (y: SchoolYear) => ({ id: y.id, startsOn: y.startsOn, endsOn: y.endsOn, archived: isArchived(y) });

const DISABLED: CourseListResponse = { enabled: false, years: [], courses: [], errors: [], loadedAt: null };

async function listFor(email: string, listing: RosterListing): Promise<CourseListResponse> {
  const roster = getRoster()!;
  const mine = roster.coursesOfTeacher(email);
  const yearIds = new Set(mine.map((c) => c.schoolYearId));
  const deckCounts = new Map<string, number>();
  if (mine.length > 0) {
    const rows = await getDb()<{ courseId: string; n: number }[]>`
      SELECT course_id AS courseId, COUNT(*) AS n FROM course_decks
      WHERE course_id IN ${sql(mine.map((c) => c.id))} GROUP BY course_id
    `;
    for (const r of rows) deckCounts.set(r.courseId, Number(r.n));
  }
  return {
    enabled: true,
    years: listing.years.filter((y) => yearIds.has(y.id)).map(yearInfo),
    courses: mine.map((c) => ({
      id: c.id,
      name: c.name,
      subject: c.subject,
      className: c.className,
      schoolYearId: c.schoolYearId,
      studentCount: c.students.length,
      deckCount: deckCounts.get(c.id) ?? 0,
    })),
    errors: listing.errors,
    loadedAt: listing.loadedAt,
  };
}

courseRoutes.get('/', async (c) => {
  const roster = getRoster();
  if (!roster) return c.json(DISABLED);
  return c.json(await listFor(c.get('teacher').email, await roster.reloadIfChanged()));
});

courseRoutes.post('/reload', async (c) => {
  const roster = getRoster();
  if (!roster) return c.json(DISABLED);
  return c.json(await listFor(c.get('teacher').email, await roster.reload()));
});

courseRoutes.get('/:id', async (c) => {
  const course = requireTeacherCourse(c.get('teacher').email, c.req.param('id'));
  const db = getDb();
  const year = getRoster()!.listing().years.find((y) => y.id === course.schoolYearId)!;
  const code = await getOrCreateCourseCode(db, course.id);

  const emails = course.students.map((s) => s.email);
  const blocked = new Set<string>();
  const seen = new Map<string, Date | null>();
  if (emails.length > 0) {
    const blocks = await db<{ email: string }[]>`
      SELECT email FROM course_blocks WHERE course_id = ${course.id}
    `;
    for (const b of blocks) blocked.add(b.email);
    const sessions = await db<{ email: string; lastSeenAt: Date }[]>`
      SELECT email, MAX(last_seen_at) AS lastSeenAt FROM student_sessions
      WHERE expires_at > ${new Date()} AND email IN ${sql(emails)} GROUP BY email
    `;
    for (const s of sessions) seen.set(s.email, s.lastSeenAt);
  }

  const students: CourseStudentState[] = course.students.map((s) => {
    const last = seen.get(s.email);
    return {
      email: s.email,
      name: s.name,
      blocked: blocked.has(s.email),
      signedIn: last !== undefined,
      lastSeenAt: last ? new Date(last).toISOString() : null,
    };
  });
  const body: CourseDetailResponse = {
    id: course.id,
    name: course.name,
    subject: course.subject,
    className: course.className,
    schoolYear: yearInfo(year),
    code,
    teachers: course.teachers,
    students,
  };
  return c.json(body);
});

courseRoutes.post('/:id/code', async (c) => {
  const course = requireTeacherCourse(c.get('teacher').email, c.req.param('id'));
  const body: CourseCodeResponse = { code: await rotateCourseCode(getDb(), course.id) };
  return c.json(body);
});

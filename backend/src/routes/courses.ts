import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { sql } from '../db/sql.js';
import { AppError } from '../errors.js';
import type {
  AddCourseStudentsResponse,
  CopyCourseDecksResponse,
  CreatePresentationResponse,
  CourseCodeResponse,
  CourseDeckItem,
  CourseDecksResponse,
  CourseDetailResponse,
  CourseListResponse,
  NameSigninRequestsResponse,
  NameSigninResponse,
  CourseStudentState,
} from '../lib/api_types.js';
import { addCourseStudents, removeAddedStudent, studentSource, updateAddedStudent, withAddedStudents, withAddedStudentsMany } from '../lib/course_students.js';
import { allTeacherEmails, coursesOfTeacherWithInvites, inviteTeacher, listCourseTeachers, removeInvitedTeacher, teachesCourse, type CourseTeacher } from '../lib/course_teachers.js';
import { getOrCreateCourseCode, rotateCourseCode } from '../lib/course_codes.js';
import {
  addCourseDeck,
  copyCourseDecks,
  listCourseDecks,
  removeCourseDeck,
  reorderCourseDecks,
  setUnlockedTo,
} from '../lib/course_decks.js';
import { isArchived, requireTeacherCourse } from '../lib/courses.js';
import {
  approveNameRequest,
  closeNameSignin,
  declineNameRequest,
  listNameRequests,
  nameSigninApproval,
  liveShowCurrent,
  setLiveShowCurrent,
  nameSigninUntil,
  openNameSignin,
  setNameSigninApproval,
} from '../lib/name_signin.js';
import { deckAccessInfo, mayAssign, requireDeckAccess } from '../lib/deck_access.js';
import { getDeckStore } from '../lib/decks/store.js';
import { parseJson } from '../lib/http.js';
import { attendanceOf, blockStudent, courseParticipation, participationCsv, unblockStudent } from '../lib/participation.js';
import { createPresentation, findLiveForCourse, liveIdsForCourses } from '../lib/presentations.js';
import { deleteSchoolYear, ensureArchived } from '../lib/school_years.js';
import { signOutStudent } from '../lib/student_auth.js';
import { getRoster, normalizeEmail, type Course, type RosterListing, type SchoolYear } from '../lib/roster/index.js';
import { teacherAuth, type TeacherVariables } from '../middleware/teacher_auth.js';

export const courseRoutes = new Hono<{ Variables: TeacherVariables }>();
courseRoutes.use('*', teacherAuth);

const yearInfo = (y: SchoolYear) => ({ id: y.id, startsOn: y.startsOn, endsOn: y.endsOn, archived: isArchived(y) });

const DISABLED: CourseListResponse = { enabled: false, years: [], courses: [], errors: [], loadedAt: null };

async function listFor(email: string, listing: RosterListing): Promise<CourseListResponse> {
  const mine = await withAddedStudentsMany(getDb(), await coursesOfTeacherWithInvites(getDb(), email));
  const yearIds = new Set(mine.map((c) => c.schoolYearId));
  const deckCounts = new Map<string, number>();
  const live = await liveIdsForCourses(getDb(), mine.map((c) => c.id));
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
      livePresentationId: live.get(c.id) ?? null,
    })),
    errors: listing.errors,
    loadedAt: listing.loadedAt,
  };
}

/** Archiving must never break a request: a failure is logged and retried on the next reload. */
async function archiveQuietly(): Promise<void> {
  try {
    await ensureArchived(getDb());
  } catch (err) {
    console.error('archiving school years failed', err);
  }
}

courseRoutes.get('/', async (c) => {
  const roster = getRoster();
  if (!roster) return c.json(DISABLED);
  const listing = await roster.reloadIfChanged();
  await archiveQuietly();
  return c.json(await listFor(c.get('teacher').email, listing));
});

courseRoutes.post('/reload', async (c) => {
  const roster = getRoster();
  if (!roster) return c.json(DISABLED);
  const listing = await roster.reload();
  await archiveQuietly();
  return c.json(await listFor(c.get('teacher').email, listing));
});

// Registered before the '/:id' routes. Archived years only (spec §8).
courseRoutes.post('/years/delete', async (c) => {
  const { yearId, confirm } = await parseJson(c, z.object({ yearId: z.string().min(1), confirm: z.string() }));
  if (confirm !== yearId) throw new AppError(400, 'VALIDATION', 'confirm must repeat the school year id.');
  return c.json(await deleteSchoolYear(getDb(), c.get('teacher').email, yearId));
});

/** The students of a (merged) course with their sign-in state and participation. */
async function studentStates(db: ReturnType<typeof getDb>, course: Course): Promise<{ students: CourseStudentState[]; lessonCount: number }> {
  const emails = course.students.map((s) => s.email);
  const blocked = new Set<string>();
  const seen = new Map<string, Date | null>();
  const methods = new Map<string, 'email' | 'name'>();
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
    // Ordered by id, so the newest session wins.
    const bySession = await db<{ email: string; method: 'email' | 'name' }[]>`
      SELECT email, method FROM student_sessions
      WHERE expires_at > ${new Date()} AND email IN ${sql(emails)} ORDER BY id
    `;
    for (const s of bySession) methods.set(s.email, s.method);
  }

  const { lessonCount, attended } = await attendanceOf(db, course.id);
  const rosterCourse = getRoster()!.course(course.id)!;
  const students = course.students.map((s) => {
    const last = seen.get(s.email);
    return {
      email: s.email,
      name: s.name,
      lastName: s.lastName ?? null,
      source: studentSource(rosterCourse, s.email),
      blocked: blocked.has(s.email),
      signedIn: last !== undefined,
      lastSeenAt: last ? new Date(last).toISOString() : null,
      attended: attended.get(s.email) ?? 0,
      signInMethod: methods.get(s.email) ?? null,
    };
  });
  return { students, lessonCount };
}

courseRoutes.get('/:id', async (c) => {
  const course = await requireTeacherCourse(c.get('teacher').email, c.req.param('id'));
  const db = getDb();
  const year = getRoster()!.listing().years.find((y) => y.id === course.schoolYearId)!;
  const code = await getOrCreateCourseCode(db, course.id);

  const { students, lessonCount } = await studentStates(db, course);
  const archived = isArchived(year);
  const pinWarning = archived && (await listCourseDecks(db, course.id)).some((d) => !d.pinnedSnapshotId);
  const body: CourseDetailResponse = {
    pinWarning,
    lessonCount,
    id: course.id,
    name: course.name,
    subject: course.subject,
    className: course.className,
    schoolYear: yearInfo(year),
    code,
    nameSigninUntil: (await nameSigninUntil(db, course.id))?.toISOString() ?? null,
    nameSigninApproval: await nameSigninApproval(db, course.id),
    liveShowCurrent: await liveShowCurrent(db, course.id),
    teachers: await allTeacherEmails(db, course),
    students,
    livePresentationId: (await findLiveForCourse(db, course.id))?.id ?? null,
  };
  return c.json(body);
});

courseRoutes.post('/:id/code', async (c) => {
  const course = await requireTeacherCourse(c.get('teacher').email, c.req.param('id'));
  const body: CourseCodeResponse = { code: await rotateCourseCode(getDb(), course.id) };
  return c.json(body);
});

// Co-teachers: any teacher of the course (roster or invited) may invite a registered teacher and remove invited ones.
// The roster's own teachers cannot be removed here. Archived courses are read-only, like the other mutations.
courseRoutes.get('/:id/teachers', async (c) => {
  const course = await requireTeacherCourse(c.get('teacher').email, c.req.param('id'));
  return c.json((await listCourseTeachers(getDb(), course)) satisfies CourseTeacher[]);
});

courseRoutes.post('/:id/teachers', async (c) => {
  const teacher = c.get('teacher');
  const course = await requireWritableCourse(teacher.email, c.req.param('id'));
  const { email } = await parseJson(c, z.object({ email: z.string().trim().min(1).max(255) }));
  return c.json((await inviteTeacher(getDb(), course, email, teacher.id)) satisfies CourseTeacher, 201);
});

courseRoutes.delete('/:id/teachers/:email', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  await removeInvitedTeacher(getDb(), course, c.req.param('email'));
  return c.body(null, 204);
});

// Sign-in by name: a short window in which students may pick their name from the course list.
courseRoutes.post('/:id/name-signin', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  const raw = await c.req.json().catch(() => ({}));
  const { minutes } = z.object({ minutes: z.number().positive().finite().optional() }).catch({}).parse(raw ?? {});
  const until = await openNameSignin(getDb(), course.id, minutes);
  return c.json({ until: until.toISOString() } satisfies NameSigninResponse);
});

courseRoutes.delete('/:id/name-signin', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  await closeNameSignin(getDb(), course.id);
  return c.body(null, 204);
});

// Does each sign-in by name need the teacher's approval? Off by default.
courseRoutes.put('/:id/name-signin/approval', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  const { required } = await parseJson(c, z.object({ required: z.boolean() }));
  await setNameSigninApproval(getDb(), course.id, required);
  return c.body(null, 204);
});

// Do students see the slide the teacher is on in the live view? Off by default.
courseRoutes.put('/:id/live/show-current', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  const { enabled } = await parseJson(c, z.object({ enabled: z.boolean() }));
  await setLiveShowCurrent(getDb(), course.id, enabled);
  return c.body(null, 204);
});

// Requests to sign in by name: the teacher approves or declines each.
courseRoutes.get('/:id/name-signin/requests', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  return c.json((await listNameRequests(getDb(), course)) satisfies NameSigninRequestsResponse);
});

const requestId = (raw: string | undefined): number => {
  if (!/^\d{1,10}$/.test(raw ?? '')) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  return Number(raw);
};

courseRoutes.post('/:id/name-signin/requests/:rid/approve', async (c) => {
  const teacher = c.get('teacher');
  const course = await requireWritableCourse(teacher.email, c.req.param('id'));
  await approveNameRequest(getDb(), course, requestId(c.req.param('rid')), teacher.id);
  return c.body(null, 204);
});

courseRoutes.post('/:id/name-signin/requests/:rid/decline', async (c) => {
  const teacher = c.get('teacher');
  const course = await requireWritableCourse(teacher.email, c.req.param('id'));
  await declineNameRequest(getDb(), course, requestId(c.req.param('rid')), teacher.id);
  return c.body(null, 204);
});

// Students: revoke / restore. Allowed for archived courses too (spec §8).

async function rosterStudent(teacherEmail: string, courseId: string, rawEmail: string) {
  const course = await requireTeacherCourse(teacherEmail, courseId);
  const email = normalizeEmail(rawEmail);
  if (!course.students.some((s) => s.email === email)) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  return { course, email };
}

courseRoutes.post('/:id/students/:email/revoke', async (c) => {
  const teacher = c.get('teacher');
  const { course, email } = await rosterStudent(teacher.email, c.req.param('id'), c.req.param('email'));
  await blockStudent(getDb(), course.id, email, teacher.id);
  return c.body(null, 204);
});

// Students added in the web UI: any teacher of the course (roster or invited); archived years are read-only.
// Roster students can only be revoked. Removing keeps answers, participation and blocks; access ends because every
// course request checks membership.
const nameField = z.string().max(1000);
const newStudentsSchema = z.object({
  students: z.array(z.object({ email: z.string().max(320), name: nameField, lastName: nameField.optional() })).min(1).max(200),
});
const patchStudentSchema = z.object({ name: nameField, lastName: nameField.nullable().optional() });

courseRoutes.post('/:id/students', async (c) => {
  const teacher = c.get('teacher');
  const course = await requireWritableCourse(teacher.email, c.req.param('id'));
  const { students } = await parseJson(c, newStudentsSchema);
  const db = getDb();
  const { added, skipped } = await addCourseStudents(db, course, students, teacher.id);
  const states = added.map(addedState);
  return c.json({ added: states, skipped } satisfies AddCourseStudentsResponse, 201);
});

/** State of a student nobody has used yet. */
const addedState = (s: { email: string; name: string; lastName?: string | undefined }): CourseStudentState => ({
  email: s.email,
  name: s.name,
  lastName: s.lastName ?? null,
  source: 'added',
  blocked: false,
  signedIn: false,
  lastSeenAt: null,
  attended: 0,
  signInMethod: null,
});

courseRoutes.patch('/:id/students/:email', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  const body = await parseJson(c, patchStudentSchema);
  const db = getDb();
  const student = await updateAddedStudent(db, course, c.req.param('email'), body);
  const detail = (await studentStates(db, await withAddedStudents(db, getRoster()!.course(course.id)!))).students.find((s) => s.email === student.email);
  return c.json(detail!);
});

courseRoutes.delete('/:id/students/:email', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  await removeAddedStudent(getDb(), course, c.req.param('email'));
  return c.body(null, 204);
});

// Sign out everywhere (sessions, name requests, the running lesson). Not a block; allowed for archived courses too.
courseRoutes.post('/:id/students/:email/sign-out', async (c) => {
  const { email } = await rosterStudent(c.get('teacher').email, c.req.param('id'), c.req.param('email'));
  await signOutStudent(getDb(), email);
  return c.body(null, 204);
});

courseRoutes.post('/:id/students/:email/restore', async (c) => {
  const { course, email } = await rosterStudent(c.get('teacher').email, c.req.param('id'), c.req.param('email'));
  await unblockStudent(getDb(), course.id, email);
  return c.body(null, 204);
});

// Participation

courseRoutes.get('/:id/participation', async (c) => {
  const course = await requireTeacherCourse(c.get('teacher').email, c.req.param('id'));
  return c.json(await courseParticipation(getDb(), course));
});

courseRoutes.get('/:id/participation.csv', async (c) => {
  const course = await requireTeacherCourse(c.get('teacher').email, c.req.param('id'));
  const csv = participationCsv(await courseParticipation(getDb(), course));
  const filename = `${course.name.replace(/[^A-Za-z0-9 ._-]+/g, '_').trim() || 'course'} participation.csv`;
  return c.body(csv, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
  });
});

// Decks of a course

const slugSchema = z.string().min(1).max(100);

/** Mutating deck routes: an archived year's courses are read-only (spec §8). */
async function requireWritableCourse(teacherEmail: string, courseId: string) {
  const course = await requireTeacherCourse(teacherEmail, courseId);
  const year = getRoster()!.listing().years.find((y) => y.id === course.schoolYearId);
  if (year && isArchived(year)) {
    throw new AppError(409, 'ARCHIVED', 'This school year is archived; its courses are read-only.');
  }
  return course;
}

/**
 * Assigning needs `edit` on the deck (or a public deck); a deck the teacher cannot see does not exist. Unassigning
 * needs nothing but teaching the course, so a teacher who only has `use` through this course can still drop it.
 */
async function requireAssignable(teacher: { id: number; email: string }, slug: string): Promise<void> {
  const info = await deckAccessInfo(getDb(), teacher.id, teacher.email, slug);
  if (!info) throw new AppError(404, 'DECK_NOT_FOUND', 'Deck not found.');
  if (!mayAssign(info.access, info.isPublic)) throw new AppError(403, 'DECK_FORBIDDEN', 'You need edit rights on a deck to assign it to a course.');
}

/** Slides as the presentation numbers them: a dashboard follows every exercise slide (parseDeck). `unlocked_to` counts these. */
const totalSlides = (d: { slideCount: number; exerciseSlideCount: number } | null | undefined) => (d ? d.slideCount + d.exerciseSlideCount : 0);

async function deckInfo(slug: string) {
  return getDeckStore().getSummary(slug);
}

courseRoutes.get('/:id/decks', async (c) => {
  const course = await requireTeacherCourse(c.get('teacher').email, c.req.param('id'));
  const [rows, listing] = await Promise.all([listCourseDecks(getDb(), course.id), getDeckStore().list()]);
  const bySlug = new Map(listing.decks.map((d) => [d.slug, d]));
  const decks: CourseDeckItem[] = rows.map((r) => {
    const d = bySlug.get(r.deckSlug);
    return {
      slug: r.deckSlug,
      title: d?.title ?? r.deckSlug,
      slideCount: d?.slideCount ?? 0,
      exerciseSlideCount: d?.exerciseSlideCount ?? 0,
      totalSlides: totalSlides(d),
      // The deck may have become shorter since.
      unlockedTo: d ? Math.min(r.unlockedTo, totalSlides(d)) : r.unlockedTo,
      position: r.position,
      missing: !d,
      ...(d?.error ? { error: d.error } : {}),
    };
  });
  const body: CourseDecksResponse = { decks };
  return c.json(body);
});

courseRoutes.post('/:id/decks', async (c) => {
  const teacher = c.get('teacher');
  const course = await requireWritableCourse(teacher.email, c.req.param('id'));
  const { slug } = await parseJson(c, z.object({ slug: slugSchema }));
  await requireAssignable(teacher, slug);
  await addCourseDeck(getDb(), course.id, slug);
  return c.json({ slug }, 201);
});

// Registered before '/:id/decks/:slug' so "order" and "copy" are never read as slugs.
courseRoutes.put('/:id/decks/order', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  const { slugs } = await parseJson(c, z.object({ slugs: z.array(slugSchema) }));
  await reorderCourseDecks(getDb(), course.id, slugs);
  return c.body(null, 204);
});

/**
 * Copies decks from this course into other courses of the same teacher. The source may be archived
 * (carrying last year's decks into this year is the main use); every target must be a course the
 * teacher teaches in a school year that is not archived. Years need not match.
 */
courseRoutes.post('/:id/decks/copy', async (c) => {
  const email = c.get('teacher').email;
  const source = await requireTeacherCourse(email, c.req.param('id'));
  const body = await parseJson(c, z.object({ slugs: z.array(slugSchema).min(1), targets: z.array(z.string().min(1)).min(1) }));
  const roster = getRoster()!;
  const years = new Map(roster.listing().years.map((y) => [y.id, y]));
  const targets = [...new Set(body.targets)];
  for (const id of targets) {
    const target = roster.course(id);
    const year = target && years.get(target.schoolYearId);
    if (!target || !(await teachesCourse(getDb(), target, email)) || !year) {
      throw new AppError(400, 'VALIDATION', `targets: ${id} is not one of your courses.`);
    }
    if (isArchived(year)) throw new AppError(400, 'VALIDATION', `targets: ${id} is in an archived school year.`);
  }
  const assigned = new Set((await listCourseDecks(getDb(), source.id)).map((d) => d.deckSlug));
  const slugs = [...new Set(body.slugs)];
  const unknown = slugs.find((s) => !assigned.has(s));
  if (unknown) throw new AppError(400, 'VALIDATION', `slugs: ${unknown} is not assigned to this course.`);
  // Copying is assigning to other courses.
  for (const slug of slugs) await requireAssignable(c.get('teacher'), slug);
  const res: CopyCourseDecksResponse = { results: await copyCourseDecks(getDb(), source.id, slugs, targets) };
  return c.json(res);
});

courseRoutes.patch('/:id/decks/:slug', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  const { unlockedTo } = await parseJson(c, z.object({ unlockedTo: z.number().int() }));
  const slug = c.req.param('slug');
  await setUnlockedTo(getDb(), course.id, slug, unlockedTo, totalSlides(await deckInfo(slug)));
  return c.json({ slug, unlockedTo });
});

courseRoutes.delete('/:id/decks/:slug', async (c) => {
  const course = await requireWritableCourse(c.get('teacher').email, c.req.param('id'));
  await removeCourseDeck(getDb(), course.id, c.req.param('slug'));
  return c.body(null, 204);
});

// Presentations of a course

courseRoutes.post('/:id/presentations', async (c) => {
  const teacher = c.get('teacher');
  const course = await requireWritableCourse(teacher.email, c.req.param('id'));
  const { slug } = await parseJson(c, z.object({ slug: slugSchema }));
  const db = getDb();
  if (!(await listCourseDecks(db, course.id)).some((d) => d.deckSlug === slug)) {
    throw new AppError(404, 'NOT_ASSIGNED', 'This deck is not assigned to the course.');
  }
  await requireDeckAccess(db, teacher, slug, 'use');
  if (!(await getDeckStore().getSummary(slug))) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
  const running = await findLiveForCourse(db, course.id);
  if (running) {
    throw new AppError(409, 'ALREADY_LIVE', 'This course already has a running presentation.', { presentationId: running.id });
  }
  const p = await createPresentation(db, teacher.id, slug, course.id, await getDeckStore().snapshot(slug));
  return c.json({ id: p.id, liveCode: p.liveCode! } satisfies CreatePresentationResponse, 201);
});

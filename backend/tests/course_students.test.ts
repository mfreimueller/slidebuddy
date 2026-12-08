import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { raw } from '../src/db/sql.js';
import type { AddCourseStudentsResponse, CourseDetailResponse, CourseListResponse, ParticipationResponse } from '../src/lib/api_types.js';
import { getOrCreateCourseCode } from '../src/lib/course_codes.js';
import { setMailSender, type Mail } from '../src/lib/mailer.js';
import { nameSigninId } from '../src/lib/name_signin.js';
import { createPresentation } from '../src/lib/presentations.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';
import { setDeletedYears } from '../src/lib/roster/index.js';
import { COURSE_A, COURSE_OLD, TEACHER_EMAIL, studentSession, useCourseRoster } from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { usePilotDeck } from './live_helpers.js';

const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let other: TestTeacher;
let code: string;
let mails: Mail[] = [];

beforeAll(async () => {
  await usePilotDeck();
  cleanup = await useCourseRoster();
  setMailSender(async (m) => {
    mails.push(m);
  });
  teacher = await signedInTeacher(t.current().db, TEACHER_EMAIL, 'T');
  other = await signedInTeacher(t.current().db, 'other@example.org', 'O');
  code = await getOrCreateCourseCode(t.current().db, COURSE_A);
});
afterAll(() => {
  setMailSender(null);
  setDeletedYears([]);
  cleanup();
});
beforeEach(async () => {
  mails = [];
  resetRateLimits();
  setDeletedYears([]);
  const db = t.current().db;
  await db`DELETE FROM course_students`;
  await db`DELETE FROM school_years`;
  await db`DELETE FROM student_sessions`;
  await db`DELETE FROM student_login_requests`;
  await db`DELETE FROM course_blocks`;
  await db`DELETE FROM name_signin_requests`;
  await db`DELETE FROM presentations`;
  await db`UPDATE course_codes SET name_signin_until = NULL, name_signin_approval = FALSE`;
});

const base = (id = COURSE_A) => `/api/courses/${id}`;
const add = (students: unknown[], who = teacher, id = COURSE_A) => who.call('POST', `${base(id)}/students`, { students });
const remove = (email: string, who = teacher, id = COURSE_A) => who.call('DELETE', `${base(id)}/students/${encodeURIComponent(email)}`);
const patch = (email: string, body: unknown, who = teacher, id = COURSE_A) => who.call('PATCH', `${base(id)}/students/${encodeURIComponent(email)}`, body);
const detail = async (id = COURSE_A) => (await (await teacher.call('GET', base(id))).json()) as CourseDetailResponse;
const post = (p: string, body: unknown) =>
  app.request(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const ZOE = { email: 'Zoe@Example.org ', name: ' Zoe Zach ' };
const ZOE_EMAIL = 'zoe@example.org';

describe('POST /api/courses/:id/students', () => {
  it('adds one student, normalised, and shows it in the detail with source and lastName', async () => {
    const res = await add([{ ...ZOE, lastName: ' Zach ' }]);
    expect(res.status).toBe(201);
    const body = (await res.json()) as AddCourseStudentsResponse;
    expect(body.skipped).toEqual([]);
    expect(body.added).toEqual([
      { email: ZOE_EMAIL, name: 'Zoe Zach', lastName: 'Zach', source: 'added', blocked: false, signedIn: false, lastSeenAt: null, attended: 0, signInMethod: null },
    ]);
    const d = await detail();
    const byEmail = new Map(d.students.map((s) => [s.email, s]));
    expect(byEmail.get(ZOE_EMAIL)).toMatchObject({ name: 'Zoe Zach', lastName: 'Zach', source: 'added' });
    expect(byEmail.get('anna@example.org')).toMatchObject({ source: 'roster', lastName: null });
    // Sorted by last name (fallback name): Anna Aigner, Ben Bauer, Zach.
    expect(d.students.map((s) => s.email)).toEqual(['anna@example.org', 'ben@example.org', ZOE_EMAIL]);
    const list = (await (await teacher.call('GET', '/api/courses')).json()) as CourseListResponse;
    expect(list.courses.find((c) => c.id === COURSE_A)?.studentCount).toBe(3);
  });

  it('adds a batch and skips students already in the course', async () => {
    const res = await add([ZOE, { email: 'ANNA@example.org', name: 'Anna' }, { email: 'max@example.org', name: 'Max' }]);
    expect(res.status).toBe(201);
    const body = (await res.json()) as AddCourseStudentsResponse;
    expect(body.added.map((s) => s.email)).toEqual([ZOE_EMAIL, 'max@example.org']);
    expect(body.skipped).toEqual(['anna@example.org']);
    // Adding the same again skips everything.
    const again = (await (await add([ZOE])).json()) as AddCourseStudentsResponse;
    expect(again).toEqual({ added: [], skipped: [ZOE_EMAIL] });
    expect((await detail()).students).toHaveLength(4);
  });

  it('rejects an invalid batch as a whole, naming the index', async () => {
    const cases: unknown[][] = [
      [ZOE, { email: 'not-an-email', name: 'X' }],
      [ZOE, { email: 'a@example.org', name: '   ' }],
      [ZOE, { email: 'a@example.org', name: 'x'.repeat(201) }],
      [ZOE, { email: 'zoe@example.org', name: 'Dup' }],
      [],
    ];
    for (const students of cases) {
      const res = await add(students);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('VALIDATION');
    }
    const res = await add([ZOE, { email: 'bad', name: 'X' }]);
    expect(JSON.stringify(await res.json())).toContain('students.1.email');
    expect((await detail()).students).toHaveLength(2);
    expect((await add(Array.from({ length: 201 }, (_, i) => ({ email: `s${i}@example.org`, name: 'S' })))).status).toBe(400);
  });

  it('is limited to teachers of the course and to current years', async () => {
    expect((await add([ZOE], other)).status).toBe(404);
    const res = await add([ZOE], teacher, COURSE_OLD);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe('ARCHIVED');
    expect((await app.request(`${base()}/students`, { method: 'POST' })).status).toBe(401);
  });
});

describe('added students are full course students', () => {
  it('can request a magic link and sign in by name', async () => {
    await add([ZOE]);
    const res = await post('/api/student/login', { code, email: 'zoe@example.org' });
    expect(res.status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(mails.map((m) => m.to)).toEqual([ZOE_EMAIL]);
    expect(mails[0]!.text).toContain('Zoe Zach');

    expect((await teacher.call('POST', `${base()}/name-signin`)).status).toBe(200);
    const list = (await (await post('/api/student/name-signin/list', { code })).json()) as { students: { id: string; name: string }[] };
    expect(list.students.map((s) => s.name)).toContain('Zoe Zach');
    const claim = await post('/api/student/name-signin', { code, studentId: nameSigninId(COURSE_A, ZOE_EMAIL) });
    expect(claim.status).toBe(200);
    expect(((await claim.json()) as { name: string }).name).toBe('Zoe Zach');
  });

  it('appears in participation and in the student own course list', async () => {
    await add([ZOE]);
    const p = (await (await teacher.call('GET', `${base()}/participation`)).json()) as ParticipationResponse;
    expect(p.students.map((s) => s.email)).toContain(ZOE_EMAIL);
    const zoe = await studentSession(t.current().db, ZOE_EMAIL);
    const me = (await (await zoe.get('/api/student/me')).json()) as { name: string; courses: { id: string }[] };
    expect(me).toMatchObject({ name: 'Zoe Zach' });
    expect(me.courses.map((c) => c.id)).toEqual([COURSE_A]);
    expect((await zoe.get(`/api/student/courses/${COURSE_A}`)).status).toBe(200);
    // Revoke works like for roster students.
    expect((await teacher.call('POST', `${base()}/students/${ZOE_EMAIL}/revoke`)).status).toBe(204);
    expect((await detail()).students.find((s) => s.email === ZOE_EMAIL)?.blocked).toBe(true);
    expect((await zoe.get(`/api/student/courses/${COURSE_A}`)).status).not.toBe(200);
  });

  it('shows a duplicate of a roster email once, as roster', async () => {
    const db = t.current().db;
    await db`INSERT INTO course_students (course_id, email, name, added_by, added_at) VALUES (${COURSE_A}, 'anna@example.org', 'Anna Dup', ${teacher.id}, ${new Date()})`;
    const d = await detail();
    expect(d.students.filter((s) => s.email === 'anna@example.org')).toEqual([expect.objectContaining({ name: 'Anna Aigner', source: 'roster' })]);
    expect(d.students).toHaveLength(2);
    const list = (await (await teacher.call('GET', '/api/courses')).json()) as CourseListResponse;
    expect(list.courses.find((c) => c.id === COURSE_A)?.studentCount).toBe(2);
    expect((await remove('anna@example.org')).status).toBe(409);
  });
});

describe('DELETE /api/courses/:id/students/:email', () => {
  it('ends access at once but keeps participation data', async () => {
    const db = t.current().db;
    await add([ZOE]);
    const zoe = await studentSession(db, ZOE_EMAIL);
    const pres = await createPresentation(db, teacher.id, '06-tdd-first', COURSE_A);
    await db`INSERT INTO participants (presentation_id, token_hash, name, last_seen_at, student_email) VALUES (${pres.id}, 'zoe-token', 'Zoe', ${new Date()}, ${ZOE_EMAIL})`;
    expect((await zoe.get(`/api/student/courses/${COURSE_A}`)).status).toBe(200);

    expect((await remove(' ZOE@example.org')).status).toBe(204);
    expect((await zoe.get(`/api/student/courses/${COURSE_A}`)).status).toBe(404);
    expect((await detail()).students.map((s) => s.email)).not.toContain(ZOE_EMAIL);
    expect((await post('/api/student/login', { code, email: ZOE_EMAIL })).status).toBe(202);
    expect(mails).toHaveLength(0);
    const kept = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM participants WHERE student_email = ${ZOE_EMAIL}`;
    expect(Number(kept[0]?.n)).toBe(1);
    expect(Number((await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM course_students`)[0]?.n)).toBe(0);
  });

  it('refuses roster students (409), unknown ones (404), other teachers and archived courses', async () => {
    const roster = await remove('anna@example.org');
    expect(roster.status).toBe(409);
    expect(((await roster.json()) as { error: string }).error).toBe('ROSTER_STUDENT');
    expect((await remove('nobody@example.org')).status).toBe(404);
    await add([ZOE]);
    expect((await remove(ZOE_EMAIL, other)).status).toBe(404);
    const old = await remove(ZOE_EMAIL, teacher, COURSE_OLD);
    expect(old.status).toBe(409);
    expect(((await old.json()) as { error: string }).error).toBe('ARCHIVED');
  });
});

describe('PATCH /api/courses/:id/students/:email', () => {
  it('changes the name and last name of an added student and shows it everywhere', async () => {
    await add([{ ...ZOE, lastName: 'Zach' }]);
    const res = await patch(ZOE_EMAIL, { name: ' Zoe Neu ', lastName: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ email: ZOE_EMAIL, name: 'Zoe Neu', lastName: null, source: 'added', blocked: false });
    expect((await detail()).students.find((s) => s.email === ZOE_EMAIL)).toMatchObject({ name: 'Zoe Neu', lastName: null });
    // Same values again are fine.
    expect((await patch(ZOE_EMAIL, { name: 'Zoe Neu' })).status).toBe(200);
    // lastName is set when given.
    expect(await (await patch(ZOE_EMAIL, { name: 'Zoe Neu', lastName: 'Neu' })).json()).toMatchObject({ lastName: 'Neu' });

    await teacher.call('POST', `${base()}/name-signin`);
    const list = (await (await post('/api/student/name-signin/list', { code })).json()) as { students: { name: string }[] };
    expect(list.students.map((s) => s.name)).toContain('Zoe Neu');
    expect(list.students.map((s) => s.name)).not.toContain('Zoe Zach');
    const p = (await (await teacher.call('GET', `${base()}/participation`)).json()) as ParticipationResponse;
    expect(p.students.find((s) => s.email === ZOE_EMAIL)?.name).toBe('Zoe Neu');
  });

  it('validates, and refuses roster students, unknown ones, other teachers and archived courses', async () => {
    await add([ZOE]);
    expect((await patch(ZOE_EMAIL, { name: '  ' })).status).toBe(400);
    expect((await patch(ZOE_EMAIL, { name: 'x'.repeat(201) })).status).toBe(400);
    const roster = await patch('anna@example.org', { name: 'Anna X' });
    expect(roster.status).toBe(409);
    expect(((await roster.json()) as { error: string }).error).toBe('ROSTER_STUDENT');
    expect((await detail()).students.find((s) => s.email === 'anna@example.org')?.name).toBe('Anna Aigner');
    expect((await patch('nobody@example.org', { name: 'N' })).status).toBe(404);
    expect((await patch(ZOE_EMAIL, { name: 'N' }, other)).status).toBe(404);
    const old = await patch(ZOE_EMAIL, { name: 'N' }, teacher, COURSE_OLD);
    expect(old.status).toBe(409);
    expect(((await old.json()) as { error: string }).error).toBe('ARCHIVED');
  });
});

describe('deleting a school year', () => {
  const count = async (table: string, where: string) =>
    Number((await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM ${raw(table)} WHERE ${raw(where)}`)[0]?.n);
  const del = () => teacher.call('POST', '/api/courses/years/delete', { yearId: '2001/02', confirm: '2001/02' });

  it('removes the added students of the year and keeps sessions of students still enrolled', async () => {
    const db = t.current().db;
    const now = new Date();
    // Web-added students (inserted directly: the old year is read-only through the API).
    for (const [course, email] of [[COURSE_OLD, 'only-old@example.org'], [COURSE_OLD, 'both@example.org'], [COURSE_A, 'both@example.org']] as const) {
      await db`INSERT INTO course_students (course_id, email, name, added_by, added_at) VALUES (${course}, ${email}, 'N', ${teacher.id}, ${now})`;
    }
    const onlyOld = await studentSession(db, 'only-old@example.org');
    const both = await studentSession(db, 'both@example.org');

    expect((await del()).status).toBe(200);
    expect(await count('course_students', `course_id = '${COURSE_OLD}'`)).toBe(0);
    expect(await count('course_students', `course_id = '${COURSE_A}'`)).toBe(1);
    // Orphan computation counts web-added students of other years.
    expect(await count('student_sessions', `token_hash = '${(await import('../src/lib/hash.js')).hashToken(onlyOld.token)}'`)).toBe(0);
    expect(await count('student_sessions', `token_hash = '${(await import('../src/lib/hash.js')).hashToken(both.token)}'`)).toBe(1);
  });
});

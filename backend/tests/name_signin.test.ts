import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { getOrCreateCourseCode } from '../src/lib/course_codes.js';
import { nameSigninId } from '../src/lib/name_signin.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';
import { COURSE_A, COURSE_FOREIGN, COURSE_OLD, TEACHER_EMAIL, studentSession, useCourseRoster } from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';

const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let code: string;

beforeAll(async () => {
  cleanup = await useCourseRoster();
  teacher = await signedInTeacher(t.current().db, TEACHER_EMAIL, 'T');
  code = await getOrCreateCourseCode(t.current().db, COURSE_A);
});
afterAll(() => cleanup());
beforeEach(async () => {
  resetRateLimits();
  const db = t.current().db;
  await db`DELETE FROM student_sessions`;
  await db`DELETE FROM course_blocks`;
  await db`DELETE FROM name_signin_claims`;
  await db`UPDATE course_codes SET name_signin_until = NULL`;
});

const post = (p: string, body: unknown, ip?: string) =>
  app.request(p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}) },
    body: JSON.stringify(body),
  });
const list = (c = code, ip?: string) => post('/api/student/name-signin/list', { code: c }, ip);
const claim = (studentId: string, c = code, ip?: string) => post('/api/student/name-signin', { code: c, studentId }, ip);
const open = (id = COURSE_A, body?: unknown) => teacher.call('POST', `/api/courses/${id}/name-signin`, body);
const detail = async () => (await teacher.call('GET', `/api/courses/${COURSE_A}`)).json();
const idOf = (email: string) => nameSigninId(COURSE_A, email);
const untilOf = async (): Promise<Date | null> =>
  (await t.current().db<{ u: Date | null }[]>`SELECT name_signin_until AS u FROM course_codes WHERE course_id = ${COURSE_A}`)[0]!.u;

describe('teacher: open and close', () => {
  it('opens for 15 minutes by default and shows it in the course detail', async () => {
    const res = await open();
    expect(res.status).toBe(200);
    const { until } = await res.json();
    const diff = new Date(until).getTime() - Date.now();
    expect(diff).toBeGreaterThan(14 * 60_000);
    expect(diff).toBeLessThanOrEqual(15 * 60_000);
    expect((await detail()).nameSigninUntil).toBe(until);
  });

  it('is closed by default', async () => {
    expect((await detail()).nameSigninUntil).toBeNull();
  });

  it('takes minutes and caps them at 60', async () => {
    const short = await (await open(COURSE_A, { minutes: 5 })).json();
    expect(new Date(short.until).getTime() - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    const long = await (await open(COURSE_A, { minutes: 500 })).json();
    const diff = new Date(long.until).getTime() - Date.now();
    expect(diff).toBeGreaterThan(59 * 60_000);
    expect(diff).toBeLessThanOrEqual(60 * 60_000);
  });

  it('DELETE closes the window', async () => {
    await open();
    const res = await teacher.call('DELETE', `/api/courses/${COURSE_A}/name-signin`);
    expect(res.status).toBe(204);
    expect((await detail()).nameSigninUntil).toBeNull();
    expect((await list()).status).toBe(403);
  });

  it('reports a window in the past as closed', async () => {
    await open();
    await t.current().db`UPDATE course_codes SET name_signin_until = ${new Date(Date.now() - 1000)}`;
    expect((await detail()).nameSigninUntil).toBeNull();
    const res = await list();
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe('NAME_SIGNIN_CLOSED');
  });

  it('404 for a course of another teacher or an unknown course', async () => {
    expect((await open(COURSE_FOREIGN)).status).toBe(404);
    expect((await teacher.call('DELETE', `/api/courses/${COURSE_FOREIGN}/name-signin`)).status).toBe(404);
    expect((await open('00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('409 ARCHIVED for an archived course', async () => {
    const res = await open(COURSE_OLD);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe('ARCHIVED');
    expect((await teacher.call('DELETE', `/api/courses/${COURSE_OLD}/name-signin`)).status).toBe(409);
  });

  it('needs a teacher session', async () => {
    const res = await app.request(`/api/courses/${COURSE_A}/name-signin`, { method: 'POST' });
    expect(res.status).toBe(401);
  });
});

describe('student: lookup and list', () => {
  it('lookup tells whether the window is open', async () => {
    expect(await (await post('/api/student/lookup', { code })).json()).toMatchObject({ kind: 'course', nameSignin: false });
    await open();
    expect(await (await post('/api/student/lookup', { code })).json()).toMatchObject({ kind: 'course', nameSignin: true });
  });

  it('403 NAME_SIGNIN_CLOSED while closed, for both endpoints', async () => {
    for (const res of [await list(), await claim(idOf('anna@example.org'))]) {
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe('NAME_SIGNIN_CLOSED');
    }
  });

  it('lists names with opaque ids and no emails', async () => {
    await open();
    const res = await list();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('example.org');
    expect(text).not.toContain('@');
    const body = JSON.parse(text);
    expect(body.courseName).toBe('POS 3EHIF');
    expect(body.students).toEqual([
      { id: idOf('anna@example.org'), name: 'Anna Aigner' },
      { id: idOf('ben@example.org'), name: 'Ben Bauer' },
    ]);
    expect(idOf('anna@example.org')).toMatch(/^[a-f0-9]{16}$/);
    expect(new Date(body.until).getTime()).toBeGreaterThan(Date.now());
  });

  it('leaves out revoked students, students with a valid session and claimed names', async () => {
    const db = t.current().db;
    await open();
    await db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_A}, 'ben@example.org', ${new Date()}, 1)`;
    expect((await (await list()).json()).students).toEqual([{ id: idOf('anna@example.org'), name: 'Anna Aigner' }]);
    await db`DELETE FROM course_blocks`;

    await studentSession(db, 'anna@example.org');
    expect((await (await list()).json()).students).toEqual([{ id: idOf('ben@example.org'), name: 'Ben Bauer' }]);
    await db`DELETE FROM student_sessions`;

    expect((await claim(idOf('ben@example.org'))).status).toBe(200);
    await db`DELETE FROM student_sessions`; // the claim alone must keep the name off the list
    expect((await (await list()).json()).students).toEqual([{ id: idOf('anna@example.org'), name: 'Anna Aigner' }]);
  });

  it('an expired session does not hide the student', async () => {
    const db = t.current().db;
    await open();
    await studentSession(db, 'anna@example.org');
    await db`UPDATE student_sessions SET expires_at = ${new Date(Date.now() - 1000)}`;
    expect((await (await list()).json()).students).toHaveLength(2);
  });

  it('404 CODE_NOT_FOUND for an unknown code', async () => {
    const res = await list('ZZZZZZ');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe('CODE_NOT_FOUND');
  });
});

describe('student: claim a name', () => {
  it('creates a name session that works for /api/student/me', async () => {
    await open();
    const res = await claim(idOf('anna@example.org'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ sessionToken: expect.any(String), email: 'anna@example.org', name: 'Anna Aigner', courseId: COURSE_A });
    const me = await app.request('/api/student/me', { headers: { Authorization: `Bearer ${body.sessionToken}` } });
    expect(me.status).toBe(200);
    expect((await me.json()).email).toBe('anna@example.org');
    const rows = await t.current().db<{ method: string }[]>`SELECT method FROM student_sessions`;
    expect(rows).toEqual([{ method: 'name' }]);
  });

  it('a name can be taken once: the second claim is 409 ALREADY_TAKEN', async () => {
    await open();
    expect((await claim(idOf('anna@example.org'))).status).toBe(200);
    const res = await claim(idOf('anna@example.org'));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe('ALREADY_TAKEN');
    expect(await t.current().db`SELECT id FROM student_sessions`).toHaveLength(1);
  });

  it('concurrent claims create one session only', async () => {
    await open();
    const results = await Promise.all([1, 2, 3].map(() => claim(idOf('anna@example.org'))));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await t.current().db`SELECT id FROM student_sessions`).toHaveLength(1);
  });

  it('a student with a valid session cannot be claimed again', async () => {
    await open();
    await studentSession(t.current().db, 'anna@example.org');
    expect((await claim(idOf('anna@example.org'))).status).toBe(409);
  });

  it('a revoked student or an unknown id gets 404', async () => {
    await open();
    await t.current().db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_A}, 'ben@example.org', ${new Date()}, 1)`;
    expect((await claim(idOf('ben@example.org'))).status).toBe(404);
    expect((await claim('0123456789abcdef')).status).toBe(404);
    expect((await claim('anna@example.org')).status).toBe(404);
  });

  it('a new window frees names again', async () => {
    await open();
    expect((await claim(idOf('anna@example.org'))).status).toBe(200);
    await t.current().db`DELETE FROM student_sessions`;
    const before = await untilOf();
    await t.current().db`UPDATE course_codes SET name_signin_until = ${new Date(before!.getTime() + 60_000)}`;
    expect((await claim(idOf('anna@example.org'))).status).toBe(200);
  });

  it('is refused once the window is over', async () => {
    await open();
    await t.current().db`UPDATE course_codes SET name_signin_until = ${new Date(Date.now() - 1000)}`;
    expect((await claim(idOf('anna@example.org'))).status).toBe(403);
  });

  it('shows the method in the teacher course detail', async () => {
    await open();
    await claim(idOf('anna@example.org'));
    await studentSession(t.current().db, 'ben@example.org');
    const students = (await detail()).students;
    expect(students.find((s: { email: string }) => s.email === 'anna@example.org')).toMatchObject({ signedIn: true, signInMethod: 'name' });
    expect(students.find((s: { email: string }) => s.email === 'ben@example.org')).toMatchObject({ signedIn: true, signInMethod: 'email' });
  });
});

describe('limits', () => {
  it('counts unknown codes as guesses (429 after 300 misses)', async () => {
    for (let i = 0; i < 300; i++) await list('ZZZZZZ', '9.9.9.9');
    const res = await list('ZZZZZZ', '9.9.9.9');
    expect(res.status).toBe(429);
    expect((await list(code, '8.8.8.8')).status).toBe(403); // other addresses are unaffected
  });

  it('rate limits claims per address without touching other addresses', async () => {
    await open();
    for (let i = 0; i < 100; i++) await claim('0123456789abcdef', code, '7.7.7.7');
    expect((await claim('0123456789abcdef', code, '7.7.7.7')).status).toBe(429);
    expect((await claim('0123456789abcdef', code, '6.6.6.6')).status).toBe(404);
  });
});

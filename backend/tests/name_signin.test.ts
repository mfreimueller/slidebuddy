import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { getOrCreateCourseCode } from '../src/lib/course_codes.js';
import { hashToken } from '../src/lib/hash.js';
import { nameSigninId } from '../src/lib/name_signin.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';
import { COURSE_A, COURSE_B, COURSE_FOREIGN, COURSE_OLD, TEACHER_EMAIL, assignDeck, studentSession, useCourseRoster } from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { PILOT, studentFor, usePilotDeck } from './live_helpers.js';
import type { CourseJoinResponse } from '../src/lib/api_types.js';

const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let code: string;

beforeAll(async () => {
  await usePilotDeck();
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
  await db`DELETE FROM name_signin_requests`;
  await db`DELETE FROM presentations`;
  await db`DELETE FROM course_decks`;
  await db`UPDATE course_codes SET name_signin_until = NULL, name_signin_approval = FALSE`;
});

const post = (p: string, body: unknown, ip?: string) =>
  app.request(p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}) },
    body: JSON.stringify(body),
  });
const list = (c = code, ip?: string) => post('/api/student/name-signin/list', { code: c }, ip);
const claim = (studentId: string, c = code, ip?: string) => post('/api/student/name-signin', { code: c, studentId }, ip);
const setApproval = (required: boolean, who = teacher, id = COURSE_A) =>
  who.call('PUT', `/api/courses/${id}/name-signin/approval`, { required });
/** Opens the window with the teacher's approval switched on, as most tests below need. */
const open = async (id = COURSE_A, body?: unknown) => {
  const res = await teacher.call('POST', `/api/courses/${id}/name-signin`, body);
  if (res.ok) expect((await setApproval(true, teacher, id)).status).toBe(204);
  return res;
};
/** Opens the window with approval off (the default). */
const openNoApproval = (id = COURSE_A, body?: unknown) => teacher.call('POST', `/api/courses/${id}/name-signin`, body);
const detail = async () => (await teacher.call('GET', `/api/courses/${COURSE_A}`)).json();
const status = (requestToken: string) => post('/api/student/name-signin/status', { requestToken });
const requests = async (who = teacher, id = COURSE_A) => who.call('GET', `/api/courses/${id}/name-signin/requests`);
const pending = async () =>
  ((await (await requests()).json()) as { requests: { id: number; name: string; email: string; confirmCode: string }[] }).requests;
const decide = (what: 'approve' | 'decline', rid: number, who = teacher, id = COURSE_A) =>
  who.call('POST', `/api/courses/${id}/name-signin/requests/${rid}/${what}`);
const signOut = (email: string, who = teacher, id = COURSE_A) =>
  who.call('POST', `/api/courses/${id}/students/${encodeURIComponent(email)}/sign-out`);
const revoke = (email: string) => teacher.call('POST', `/api/courses/${COURSE_A}/students/${encodeURIComponent(email)}/revoke`);
const restore = (email: string) => teacher.call('POST', `/api/courses/${COURSE_A}/students/${encodeURIComponent(email)}/restore`);
const ANNA = 'anna@example.org';
const BEN = 'ben@example.org';
interface Asked { token: string; code: string }
/** A student asks for a name; returns the token and confirm number. */
async function ask(email = ANNA, c = code, ip?: string): Promise<Asked> {
  const res = await claim(idOf(email), c, ip);
  expect(res.status).toBe(202);
  const body = await res.json();
  expect(body.name).toMatch(/^(Anna Aigner|Ben Bauer)$/);
  return { token: body.requestToken, code: body.confirmCode };
}
/** A pending request created directly, for a student who already has a session (ask would refuse). */
async function insertPending(email: string, token: string) {
  await t.current().db`INSERT INTO name_signin_requests (course_id, email, window_until, token_hash, confirm_code, status, created_at)
    VALUES (${COURSE_A}, ${email}, ${(await untilOf())!}, ${hashToken(token)}, '42', 'pending', ${new Date()})`;
}
const requestIdOf = async (email: string, nth = 0) => (await pending()).filter((r) => r.email === email)[nth]!.id;
const sessionCount = async (email = ANNA) =>
  (await t.current().db<{ id: number }[]>`SELECT id FROM student_sessions WHERE email = ${email}`).length;
/** Asks, the teacher approves, the student redeems. */
async function signInByApproval(email = ANNA) {
  const a = await ask(email);
  expect((await decide('approve', await requestIdOf(email))).status).toBe(204);
  const res = await status(a.token);
  const body = await res.json();
  expect(body.status).toBe('approved');
  return body.session as { sessionToken: string; email: string; name: string; courseId: string };
}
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

  it('leaves out revoked students; signed-in students and pending names stay listed', async () => {
    const db = t.current().db;
    await open();
    await db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_A}, 'ben@example.org', ${new Date()}, 1)`;
    expect((await (await list()).json()).students).toEqual([{ id: idOf('anna@example.org'), name: 'Anna Aigner' }]);
    await db`DELETE FROM course_blocks`;

    await studentSession(db, 'anna@example.org');
    expect((await (await list()).json()).students).toHaveLength(2); // signed in once does not hide the name
    await db`DELETE FROM student_sessions`;

    expect((await claim(idOf('ben@example.org'))).status).toBe(202);
    expect((await (await list()).json()).students).toHaveLength(2); // a pending request cannot squat the name
  });

  it('an expired session does not hide the student either', async () => {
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


describe('student: ask for a name', () => {
  it('202 with token, two-digit number and name; nothing is signed in', async () => {
    await open();
    const res = await claim(idOf(ANNA));
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body).toEqual({ requestToken: expect.stringMatching(/^[0-9a-f]{64}$/), confirmCode: expect.stringMatching(/^\d\d$/), name: 'Anna Aigner' });
    expect(await sessionCount()).toBe(0);
    const stored = await t.current().db<{ token_hash: string; status: string }[]>`SELECT token_hash, status FROM name_signin_requests`;
    expect(stored).toEqual([{ token_hash: expect.stringMatching(/^[0-9a-f]{64}$/), status: 'pending' }]);
    expect(stored[0]!.token_hash).not.toBe(body.requestToken);
    expect((await status(body.requestToken)).status).toBe(200);
    expect(await (await status(body.requestToken)).json()).toEqual({ status: 'pending' });
    expect(await sessionCount()).toBe(0);
  });

  it('full happy path: ask, approve, redeem once, session works', async () => {
    await open();
    const a = await ask();
    expect(await (await requests()).json()).toEqual({
      until: expect.any(String),
      requests: [{ id: expect.any(Number), name: 'Anna Aigner', email: ANNA, confirmCode: a.code, createdAt: expect.any(String) }],
    });
    expect((await decide('approve', await requestIdOf(ANNA))).status).toBe(204);
    expect(await pending()).toEqual([]);
    const res = await status(a.token);
    const body = await res.json();
    expect(body).toEqual({ status: 'approved', session: { sessionToken: expect.any(String), email: ANNA, name: 'Anna Aigner', courseId: COURSE_A } });
    const me = await app.request('/api/student/me', { headers: { Authorization: `Bearer ${body.session.sessionToken}` } });
    expect(me.status).toBe(200);
    expect(await t.current().db`SELECT method FROM student_sessions`).toEqual([{ method: 'name' }]);
    expect(await (await status(a.token)).json()).toEqual({ status: 'expired' });
    expect(await sessionCount()).toBe(1);
  });

  it('the teacher list never carries tokens or hashes', async () => {
    await open();
    const a = await ask();
    const text = await (await requests()).text();
    expect(text).not.toContain(a.token);
    expect(text).not.toContain('token');
    expect(text).not.toContain('hash');
  });

  it('declined: status says declined, no session', async () => {
    await open();
    const a = await ask();
    expect((await decide('decline', await requestIdOf(ANNA))).status).toBe(204);
    expect(await (await status(a.token)).json()).toEqual({ status: 'declined' });
    expect(await sessionCount()).toBe(0);
    expect((await decide('decline', 1)).status).toBeGreaterThanOrEqual(404);
  });

  it('status: unknown or malformed tokens reveal nothing', async () => {
    expect(await (await status('a'.repeat(64))).json()).toEqual({ status: 'expired' });
    expect((await status('short')).status).toBe(400);
    expect((await post('/api/student/name-signin/status', {})).status).toBe(400);
  });

  it('status has no per-address limit', async () => {
    await open();
    const a = await ask();
    for (let i = 0; i < 150; i++) expect((await status(a.token)).status).toBe(200);
  });

  it('several devices may ask for one name; confirm numbers differ', async () => {
    await open();
    const asked = [await ask(), await ask(), await ask(), await ask(), await ask()];
    expect(new Set(asked.map((a) => a.code)).size).toBe(5);
    const res = await claim(idOf(ANNA));
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe('RATE_LIMITED');
    expect((await claim(idOf(BEN))).status).toBe(202); // other names are unaffected
  });

  it('caps pending requests at 100 per course', async () => {
    await open();
    const db = t.current().db;
    const until = (await untilOf())!;
    for (let i = 0; i < 100; i++) {
      await db`INSERT INTO name_signin_requests (course_id, email, window_until, token_hash, confirm_code, status, created_at)
               VALUES (${COURSE_A}, ${'x' + (i % 20) + '@example.org'}, ${until}, ${String(i).padStart(64, 'a')}, '00', 'pending', ${new Date()})`;
    }
    expect((await claim(idOf(ANNA))).status).toBe(429);
  });

  it('confirm numbers are two digits with a leading zero', async () => {
    await open();
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const a = await ask(i % 2 ? ANNA : BEN);
      expect(a.code).toMatch(/^\d\d$/);
      seen.add(a.code);
      if (i % 5 === 4) await t.current().db`UPDATE name_signin_requests SET status = 'declined'`;
    }
    expect(seen.size).toBeGreaterThan(5);
  });

  it('a signed-in student may ask again; a revoked student or an unknown id is 404', async () => {
    await open();
    await studentSession(t.current().db, ANNA);
    expect((await claim(idOf(ANNA))).status).toBe(202);
    await t.current().db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_A}, ${BEN}, ${new Date()}, 1)`;
    expect((await claim(idOf(BEN))).status).toBe(404);
    expect((await claim('0123456789abcdef')).status).toBe(404);
    expect((await claim(ANNA)).status).toBe(404);
  });

  it('is refused once the window is over', async () => {
    await open();
    await t.current().db`UPDATE course_codes SET name_signin_until = ${new Date(Date.now() - 1000)}`;
    expect((await claim(idOf(ANNA))).status).toBe(403);
  });

  it('shows the method in the teacher course detail', async () => {
    await open();
    await signInByApproval(ANNA);
    await studentSession(t.current().db, BEN);
    const students = (await detail()).students;
    expect(students.find((s: { email: string }) => s.email === ANNA)).toMatchObject({ signedIn: true, signInMethod: 'name' });
    expect(students.find((s: { email: string }) => s.email === BEN)).toMatchObject({ signedIn: true, signInMethod: 'email' });
  });
});

describe('two devices, one name', () => {
  it('approving one declines the other', async () => {
    await open();
    const first = await ask();
    const second = await ask();
    const pend = await pending();
    expect(pend).toHaveLength(2);
    expect((await decide('approve', pend[1]!.id)).status).toBe(204);
    expect(await (await status(first.token)).json()).toEqual({ status: 'declined' });
    expect((await (await status(second.token)).json()).status).toBe('approved');
    expect(await pending()).toEqual([]);
  });

  it('concurrent approvals of two devices yield exactly one approval and one session', async () => {
    await open();
    const a = await ask();
    const b = await ask();
    const [r1, r2] = (await pending()).map((r) => r.id);
    const res = await Promise.all([decide('approve', r1!), decide('approve', r2!)]);
    expect(res.map((r) => r.status).sort()).toEqual([204, 409]);
    expect(((await (res.find((r) => r.status === 409)!).json()) as { error: string }).error).toBe('ALREADY_DECIDED');
    const states = await Promise.all([status(a.token), status(b.token)]);
    const bodies = await Promise.all(states.map((r) => r.json()));
    expect(bodies.map((x) => x.status).sort()).toEqual(['approved', 'declined']);
    expect(await sessionCount()).toBe(1);
  });

  it('an already approved name cannot be approved again by a later request in this window', async () => {
    await open();
    await ask();
    await decide('approve', await requestIdOf(ANNA));
    expect((await claim(idOf(ANNA))).status).toBe(409); // approved and waiting for redemption
    const db = t.current().db;
    await db`INSERT INTO name_signin_requests (course_id, email, window_until, token_hash, confirm_code, status, created_at)
             VALUES (${COURSE_A}, ${ANNA}, ${(await untilOf())!}, ${'b'.repeat(64)}, '07', 'pending', ${new Date()})`;
    const rid = await requestIdOf(ANNA);
    const res = await decide('approve', rid);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe('ALREADY_DECIDED');
  });

  it('approve still works when the student got a session meanwhile', async () => {
    await open();
    await ask();
    await studentSession(t.current().db, ANNA);
    expect((await decide('approve', await requestIdOf(ANNA))).status).toBe(204);
  });
});

describe('redemption', () => {
  it('concurrent polls of an approved request create one session', async () => {
    await open();
    const a = await ask();
    await decide('approve', await requestIdOf(ANNA));
    const res = await Promise.all([1, 2, 3, 4].map(() => status(a.token)));
    const bodies = await Promise.all(res.map((r) => r.json()));
    expect(bodies.map((b) => b.status).sort()).toEqual(['approved', 'expired', 'expired', 'expired']);
    expect(await sessionCount()).toBe(1);
  });

  it('10 minutes after the decision the approval is gone', async () => {
    await open();
    const a = await ask();
    await decide('approve', await requestIdOf(ANNA));
    await t.current().db`UPDATE name_signin_requests SET decided_at = ${new Date(Date.now() - 10 * 60_000 - 2000)}`;
    expect(await (await status(a.token)).json()).toEqual({ status: 'expired' });
    expect(await sessionCount()).toBe(0);
  });

  it('an approved request stays redeemable when the teacher closes the window afterwards', async () => {
    await open();
    const a = await ask();
    await decide('approve', await requestIdOf(ANNA));
    await teacher.call('DELETE', `/api/courses/${COURSE_A}/name-signin`);
    expect((await (await status(a.token)).json()).status).toBe('approved');
  });

  it('a student blocked between approval and redemption gets no session', async () => {
    await open();
    const a = await ask();
    await decide('approve', await requestIdOf(ANNA));
    await t.current().db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_A}, ${ANNA}, ${new Date()}, 1)`;
    expect(await (await status(a.token)).json()).toEqual({ status: 'expired' });
    expect(await sessionCount()).toBe(0);
  });

  it('revoke between approval and redemption kills the approval', async () => {
    await open();
    const a = await ask();
    await decide('approve', await requestIdOf(ANNA));
    expect((await revoke(ANNA)).status).toBe(204);
    expect(await (await status(a.token)).json()).toEqual({ status: 'declined' });
    expect(await sessionCount()).toBe(0);
  });

  it('a student removed from the roster after the request cannot be approved (404) or redeem', async () => {
    await open();
    const a = await ask(BEN);
    const rid = await requestIdOf(BEN);
    const db = t.current().db;
    // BEN is in the roster; simulate "no longer on the roster" through a request for an unknown email.
    await db`UPDATE name_signin_requests SET email = 'gone@example.org' WHERE id = ${rid}`;
    expect((await decide('approve', rid)).status).toBe(404);
    expect((await (await status(a.token)).json()).status).toBe('pending');
    expect(await pending()).toEqual([]); // the list leaves out names that are not on the roster
  });

  it('a deleted school year refuses the redemption', async () => {
    await open();
    const a = await ask();
    await decide('approve', await requestIdOf(ANNA));
    await t.current().db`INSERT INTO school_years (id, archived_at, deleted_at) VALUES ('2099/00', ${new Date()}, ${new Date()})`;
    try {
      expect(await (await status(a.token)).json()).toEqual({ status: 'expired' });
    } finally {
      await t.current().db`DELETE FROM school_years`;
    }
  });
});

describe('window: expired, closed, reopened', () => {
  it('a pending request expires when the window ends', async () => {
    await open();
    const a = await ask();
    await t.current().db`UPDATE course_codes SET name_signin_until = ${new Date(Date.now() - 1000)}`;
    expect(await (await status(a.token)).json()).toEqual({ status: 'expired' });
    expect(await (await requests()).json()).toEqual({ until: null, requests: [] });
  });

  it('a pending request expires when the window is closed', async () => {
    await open();
    const a = await ask();
    const rid = await requestIdOf(ANNA);
    await teacher.call('DELETE', `/api/courses/${COURSE_A}/name-signin`);
    expect(await (await status(a.token)).json()).toEqual({ status: 'expired' });
    const res = await decide('approve', rid);
    expect(res.status).toBe(409);
  });

  it('30 devices asking at the same moment are never answered with 500', async () => {
    await open();
    const res = await Promise.all(Array.from({ length: 30 }, (_, i) => claim(idOf(i % 2 ? ANNA : BEN))));
    expect(res.filter((r) => r.status === 202)).toHaveLength(10); // 5 per name
    expect(res.filter((r) => r.status === 429)).toHaveLength(20);
    const asked = await Promise.all(res.filter((r) => r.status === 202).map(async (r) => ((await r.json()) as { requestToken: string }).requestToken));
    const rids = (await pending()).map((r) => r.id);
    const all = await Promise.all([
      ...rids.map((id) => decide('approve', id)),
      ...asked.map((token) => status(token)),
      signOut(ANNA),
      signOut(BEN),
    ]);
    expect(all.every((r) => r.status < 500)).toBe(true);
  });

  it('approvals of one name in two windows: the last redemption wins, one session remains', async () => {
    await open();
    const first = await ask();
    expect((await decide('approve', await requestIdOf(ANNA))).status).toBe(204);
    await open(COURSE_A, { minutes: 20 });
    const second = await ask();
    expect((await decide('approve', await requestIdOf(ANNA))).status).toBe(204);
    expect((await (await status(second.token)).json()).status).toBe('approved');
    expect((await (await status(first.token)).json()).status).toBe('approved');
    expect(await sessionCount()).toBe(1);
  });

  it('a pending request expires when the window is reopened', async () => {
    await open();
    const a = await ask();
    const rid = await requestIdOf(ANNA);
    await t.current().db`UPDATE course_codes SET name_signin_until = ${new Date(((await untilOf())!).getTime() + 120_000)}`;
    expect(await (await status(a.token)).json()).toEqual({ status: 'expired' });
    expect(await pending()).toEqual([]);
    expect((await decide('approve', rid)).status).toBe(409);
  });

  it('opening a window deletes requests older than 24 hours', async () => {
    await open();
    await ask();
    await t.current().db`UPDATE name_signin_requests SET created_at = ${new Date(Date.now() - 25 * 3600_000)}`;
    await ask(BEN);
    await open();
    expect(await t.current().db`SELECT id FROM name_signin_requests`).toHaveLength(1);
  });
});

describe('teacher access', () => {
  it('404 for a teacher of another course, 401 without a session, 409 for archived courses', async () => {
    await open();
    await ask();
    const rid = await requestIdOf(ANNA);
    const other = await signedInTeacher(t.current().db, 'other@example.org', 'O');
    expect((await requests(other)).status).toBe(404);
    expect((await decide('approve', rid, other)).status).toBe(404);
    expect((await decide('decline', rid, other)).status).toBe(404);
    expect((await signOut(ANNA, other)).status).toBe(404);
    for (const p of ['GET /name-signin/requests', `POST /name-signin/requests/${rid}/approve`, `POST /name-signin/requests/${rid}/decline`]) {
      const [method, path] = p.split(' ');
      expect((await app.request(`/api/courses/${COURSE_A}${path}`, { method })).status).toBe(401);
    }
    expect((await requests(teacher, COURSE_OLD)).status).toBe(409);
    expect((await requests(teacher, COURSE_FOREIGN)).status).toBe(404);
  });

  it('a request id of another course or an unknown id is 404', async () => {
    await open();
    await ask();
    const rid = await requestIdOf(ANNA);
    await teacher.call('POST', `/api/courses/${COURSE_B}/name-signin`);
    expect((await decide('approve', rid, teacher, COURSE_B)).status).toBe(404);
    expect((await decide('approve', 999999)).status).toBe(404);
    expect((await teacher.call('POST', `/api/courses/${COURSE_A}/name-signin/requests/abc/approve`)).status).toBe(404);
    expect((await decide('approve', rid)).status).toBe(204);
    expect((await decide('approve', rid)).status).toBe(409);
    expect((await decide('decline', rid)).status).toBe(409);
  });
});

describe('sign out everywhere', () => {
  async function liveAs(email: string) {
    await assignDeck(t.current().db, COURSE_A, PILOT, 1, 0);
    const started = await teacher.call('POST', `/api/courses/${COURSE_A}/presentations`, { slug: PILOT });
    expect(started.status).toBe(201);
    const s = await studentSession(t.current().db, email);
    const res = await s.call('POST', `/api/student/courses/${COURSE_A}/live/join`);
    expect(res.status).toBe(201);
    const body = (await res.json()) as CourseJoinResponse;
    return { s, live: studentFor(body.code, body.token), code: body.code, token: body.token };
  }

  it('deletes the sessions of that student only and answers 204', async () => {
    const db = t.current().db;
    await studentSession(db, ANNA);
    await studentSession(db, ANNA);
    const ben = await studentSession(db, BEN);
    expect((await signOut(ANNA)).status).toBe(204);
    expect(await sessionCount(ANNA)).toBe(0);
    expect((await ben.get('/api/student/me')).status).toBe(200);
    expect(await db`SELECT * FROM course_blocks`).toHaveLength(0); // not blocked
  });

  it('declines open requests in all courses and keeps other students', async () => {
    await open();
    await teacher.call('POST', `/api/courses/${COURSE_B}/name-signin`);
    const a = await ask(ANNA);
    const b = await ask(BEN);
    const db = t.current().db;
    const until = (await db<{ u: Date }[]>`SELECT name_signin_until AS u FROM course_codes WHERE course_id = ${COURSE_B}`)[0]!.u;
    await db`INSERT INTO name_signin_requests (course_id, email, window_until, token_hash, confirm_code, status, created_at, decided_at)
             VALUES (${COURSE_B}, ${ANNA}, ${until}, ${hashToken('c'.repeat(64))}, '11', 'approved', ${new Date()}, ${new Date()})`;
    expect((await signOut(ANNA)).status).toBe(204);
    expect(await (await status(a.token)).json()).toEqual({ status: 'declined' });
    expect(await (await status('c'.repeat(64))).json()).toEqual({ status: 'declined' });
    expect(await (await status(b.token)).json()).toEqual({ status: 'pending' });
  });

  it('an approved but not yet redeemed request cannot be redeemed after sign-out', async () => {
    await open();
    const a = await ask();
    await decide('approve', await requestIdOf(ANNA));
    await signOut(ANNA);
    expect(await (await status(a.token)).json()).toEqual({ status: 'declined' });
    expect(await sessionCount()).toBe(0);
  });

  it('a redemption racing with sign-out leaves no live session', async () => {
    for (let i = 0; i < 5; i++) {
      await open();
      const a = await ask();
      await decide('approve', await requestIdOf(ANNA));
      await Promise.all([status(a.token), signOut(ANNA)]);
      expect(await sessionCount()).toBe(0);
      await t.current().db`DELETE FROM name_signin_requests`;
    }
  });

  it('rotates the participant token in a live presentation; others stay', async () => {
    const anna = await liveAs(ANNA);
    expect((await anna.live.get('/state')).status).toBe(200);
    expect((await signOut(ANNA)).status).toBe(204);
    expect((await anna.live.get('/state')).status).toBe(410);
    expect((await anna.s.get('/api/student/me')).status).toBe(401);
    const left = await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM participants WHERE student_email = ${ANNA}`;
    expect(Number(left[0]!.n)).toBe(1); // the row and its answers stay
  });

  it('is 404 for a student who is not on the roster of that course', async () => {
    expect((await signOut('nobody@example.org')).status).toBe(404);
    expect((await signOut(BEN, teacher, COURSE_B)).status).toBe(404);
  });

  it('works for archived courses like revoke', async () => {
    expect((await signOut(ANNA, teacher, COURSE_OLD)).status).toBe(204);
  });

  it('revoke signs out, keeps the participant token (403 REVOKED in the live view), restore brings nothing back', async () => {
    const anna = await liveAs(ANNA);
    await open();
    await insertPending(ANNA, 'f'.repeat(64));
    const a = { token: 'f'.repeat(64) };
    expect((await revoke(ANNA)).status).toBe(204);
    expect(await sessionCount()).toBe(0);
    expect(await (await status(a.token)).json()).toEqual({ status: 'declined' });
    const res = await anna.live.get('/state');
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe('REVOKED');
    expect((await restore(ANNA)).status).toBe(204);
    expect(await sessionCount()).toBe(0);
    expect((await anna.s.get('/api/student/me')).status).toBe(401);
    expect((await anna.live.get('/state')).status).toBe(200); // the old participant token works again
  });

  it('revoke in one course signs the student out of their other courses too (intended)', async () => {
    await studentSession(t.current().db, ANNA);
    await revoke(ANNA);
    expect(await sessionCount()).toBe(0);
  });
});

describe('approval switch', () => {
  const approval = (who = teacher, id = COURSE_A) => who.call('GET', `/api/courses/${id}`).then((r) => r.json());

  it('is off by default and round-trips in the course detail', async () => {
    expect((await detail()).nameSigninApproval).toBe(false);
    expect((await setApproval(true)).status).toBe(204);
    expect((await detail()).nameSigninApproval).toBe(true);
    expect((await setApproval(false)).status).toBe(204);
    expect((await detail()).nameSigninApproval).toBe(false);
    expect((await approval()).nameSigninApproval).toBe(false);
  });

  it('409 ARCHIVED for an archived course, 404 for a foreign one, 401 without a session, 400 for a bad body', async () => {
    const old = await setApproval(true, teacher, COURSE_OLD);
    expect(old.status).toBe(409);
    expect(((await old.json()) as { error: string }).error).toBe('ARCHIVED');
    expect((await setApproval(true, teacher, COURSE_FOREIGN)).status).toBe(404);
    const anon = await app.request(`/api/courses/${COURSE_A}/name-signin/approval`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ required: true }),
    });
    expect(anon.status).toBe(401);
    expect((await teacher.call('PUT', `/api/courses/${COURSE_A}/name-signin/approval`, { required: 'yes' })).status).toBe(400);
  });

  it('off: 200 with a working session, method name, no request row', async () => {
    await openNoApproval();
    const res = await claim(idOf(ANNA));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      name: 'Anna Aigner',
      session: { sessionToken: expect.any(String), email: ANNA, name: 'Anna Aigner', courseId: COURSE_A },
    });
    const me = await app.request(`/api/student/courses/${COURSE_A}`, { headers: { Authorization: `Bearer ${body.session.sessionToken}` } });
    expect(me.status).toBe(200);
    expect(await t.current().db`SELECT method FROM student_sessions`).toEqual([{ method: 'name' }]);
    expect(await t.current().db`SELECT id FROM name_signin_requests`).toHaveLength(0);
  });

  it('off: a signed-in student is still listed and signing in again replaces the old session', async () => {
    await openNoApproval();
    const old = await studentSession(t.current().db, ANNA);
    expect((await (await list()).json()).students).toHaveLength(2);
    const res = await claim(idOf(ANNA));
    expect(res.status).toBe(200);
    const fresh = (await res.json()).session.sessionToken as string;
    expect((await old.get('/api/student/me')).status).toBe(401);
    expect((await app.request('/api/student/me', { headers: { Authorization: `Bearer ${fresh}` } })).status).toBe(200);
    expect(await sessionCount()).toBe(1);
    expect(await sessionCount(BEN)).toBe(0);
  });

  it('off: closed window 403, revoked or unknown student 404', async () => {
    const closed = await claim(idOf(ANNA));
    expect(closed.status).toBe(403);
    expect(((await closed.json()) as { error: string }).error).toBe('NAME_SIGNIN_CLOSED');
    await openNoApproval();
    await t.current().db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_A}, ${BEN}, ${new Date()}, 1)`;
    expect((await claim(idOf(BEN))).status).toBe(404);
    expect((await claim('0123456789abcdef')).status).toBe(404);
    expect(await sessionCount(BEN)).toBe(0);
  });

  it('on: 202 path still applies and a redemption replaces an earlier session', async () => {
    await open();
    const old = await studentSession(t.current().db, ANNA);
    const session = await signInByApproval(ANNA);
    expect((await old.get('/api/student/me')).status).toBe(401);
    expect((await app.request('/api/student/me', { headers: { Authorization: `Bearer ${session.sessionToken}` } })).status).toBe(200);
    expect(await sessionCount()).toBe(1);
  });

  it('switching on afterwards makes new asks need approval again', async () => {
    await openNoApproval();
    expect((await claim(idOf(ANNA))).status).toBe(200);
    await setApproval(true);
    expect((await claim(idOf(ANNA))).status).toBe(202);
  });
});

describe('mail sign-in', () => {
  async function mailLogin(email: string) {
    const { hashToken } = await import('../src/lib/hash.js');
    const { verifyStudentLogin } = await import('../src/lib/student_auth.js');
    const db = t.current().db;
    const token = 'm'.repeat(64);
    await db`INSERT INTO student_login_requests (request_id, email, course_id, token_hash, pin_hash, expires_at, created_at)
             VALUES (${'r'.repeat(32)}, ${email}, ${COURSE_A}, ${hashToken(token)}, 'x', ${new Date(Date.now() + 60_000)}, ${new Date()})`;
    await db`DELETE FROM student_login_requests WHERE request_id <> ${'r'.repeat(32)}`;
    return verifyStudentLogin(db, { token });
  }
  beforeEach(async () => {
    await t.current().db`DELETE FROM student_login_requests`;
  });

  it('kills name sessions and open name requests of that student, not mail sessions or other students', async () => {
    const db = t.current().db;
    await open();
    const session = await signInByApproval(ANNA);
    await insertPending(ANNA, '9'.repeat(64));
    const pendingAsk = { token: '9'.repeat(64) };
    const benName = await signInByApproval(BEN);
    const mailSession = await studentSession(db, ANNA); // method 'email'
    await mailLogin(ANNA);
    const me = await app.request('/api/student/me', { headers: { Authorization: `Bearer ${session.sessionToken}` } });
    expect(me.status).toBe(401);
    expect((await mailSession.get('/api/student/me')).status).toBe(200);
    expect(await (await status(pendingAsk.token)).json()).toEqual({ status: 'declined' });
    const benMe = await app.request('/api/student/me', { headers: { Authorization: `Bearer ${benName.sessionToken}` } });
    expect(benMe.status).toBe(200);
    expect(await db`SELECT id FROM student_sessions WHERE email = ${ANNA} AND method = 'email'`).toHaveLength(2);
  });
});

describe('school year deletion', () => {
  it('removes the requests of the deleted courses', async () => {
    const db = t.current().db;
    await db`INSERT INTO name_signin_requests (course_id, email, window_until, token_hash, confirm_code, status, created_at)
             VALUES (${COURSE_OLD}, ${ANNA}, ${new Date()}, ${'d'.repeat(64)}, '01', 'pending', ${new Date()}),
                    (${COURSE_A}, ${ANNA}, ${new Date()}, ${'e'.repeat(64)}, '02', 'pending', ${new Date()})`;
    const res = await teacher.call('POST', '/api/courses/years/delete', { yearId: '2001/02', confirm: '2001/02' });
    expect(res.status).toBe(200);
    const left = await db<{ course_id: string }[]>`SELECT course_id FROM name_signin_requests`;
    expect(left).toEqual([{ course_id: COURSE_A }]);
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

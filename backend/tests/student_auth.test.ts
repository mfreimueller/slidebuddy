import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { app } from '../src/app.js';
import { setMailSender, type Mail } from '../src/lib/mailer.js';
import { hit, resetRateLimits, trackedKeys } from '../src/lib/rate_limit.js';
import { JsonRosterSource, setRoster } from '../src/lib/roster/index.js';
import { requestStudentLogin, requireCourseAccess } from '../src/lib/student_auth.js';
import { addTeacher } from '../src/lib/teachers.js';
import { createReviewCode } from '../src/lib/review_codes.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();
const COURSE_ID = '0b6f2c1e-6d0a-4c43-9b5e-3f1a2d8e7c10';
const CODE = 'K7Q2MF';
let dir: string;
let teacherId: number;
let mails: Mail[] = [];

beforeAll(async () => {
  const db = t.current().db;
  setMailSender(async (m) => {
    mails.push(m);
  });
  dir = mkdtempSync(path.join(tmpdir(), 'student-auth-'));
  writeFileSync(
    path.join(dir, 'pos.json'),
    JSON.stringify({
      id: COURSE_ID,
      schoolYear: { id: '2026/27', startsOn: '2026-09-07', endsOn: '2027-07-02' },
      class: '3EHIF',
      subject: 'POS 3xHIF',
      name: 'POS 3EHIF',
      teachers: ['teacher@example.org'],
      students: [
        { email: 'anna@example.org', name: 'Anna Aigner' },
        { email: 'ben@example.org', name: 'Ben Bauer' },
      ],
    })
  );
  const roster = new JsonRosterSource(dir);
  await roster.reload();
  setRoster(roster);
  teacherId = (await addTeacher(db, 'sa-teacher@example.org', 'T')).teacher.id;
  await db`INSERT INTO course_codes (course_id, code, created_at) VALUES (${COURSE_ID}, ${CODE}, ${new Date()})`;
});
afterAll(() => {
  setMailSender(null);
  setRoster(undefined);
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  mails = [];
  resetRateLimits();
  const db = t.current().db;
  await db`DELETE FROM student_login_requests`;
  await db`DELETE FROM student_sessions`;
  await db`DELETE FROM course_blocks`;
  await db`DELETE FROM school_years`;
});

const post = (p: string, body: unknown, token?: string, ip?: string) =>
  app.request(p, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(ip ? { 'x-forwarded-for': ip } : {}),
    },
    body: JSON.stringify(body),
  });
const login = (email: string, code = CODE, ip?: string) => post('/api/student/login', { code, email }, undefined, ip);
const tokenOf = (m: Mail) => /#\/signin\?t=([a-f0-9]+)/.exec(m.text)![1]!;
const pinOf = (m: Mail) => /\n\s+(\d{6})\n/.exec(m.text)![1]!;
const requestIdOf = async (res: Response) => ((await res.json()) as { requestId: string }).requestId;
const requestRows = () => t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM student_login_requests`;

async function signedIn(email = 'anna@example.org'): Promise<string> {
  await login(email);
  const res = await post('/api/student/login/verify', { token: tokenOf(mails.at(-1)!) });
  return ((await res.json()) as { sessionToken: string }).sessionToken;
}

describe('lookup and join with a course code', () => {
  it('lookup answers kind course with the course name', async () => {
    const res = await post('/api/student/lookup', { code: 'k7q-2mf' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ kind: 'course', title: 'POS 3EHIF', courseId: expect.any(String), nameSignin: false });
  });

  it('join with a course code answers USE_COURSE', async () => {
    const res = await post('/api/student/join', { code: CODE, name: 'Anna' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('USE_COURSE');
  });

  it('keeps the review code behaviour', async () => {
    const rc = await createReviewCode(t.current().db, teacherId, 'deck', 3);
    const res = await post('/api/student/join', { code: rc.code, name: 'Anna' });
    expect(((await res.json()) as { error: string }).error).toBe('USE_REVIEW');
  });
});

describe('POST /api/student/login', () => {
  it('mails link and PIN to a roster student', async () => {
    const res = await login(' Anna@Example.org ');
    expect(res.status).toBe(202);
    expect(await requestIdOf(res)).toMatch(/^[a-f0-9]{32}$/);
    expect(mails).toHaveLength(1);
    const m = mails[0]!;
    expect(m.to).toBe('anna@example.org');
    expect(m.subject).toBe('Anmeldung bei SlideBuddy (POS 3EHIF)');
    expect(m.text).toContain('/#/signin?t=');
    expect(pinOf(m)).toMatch(/^\d{6}$/);
    expect(m.html).toContain(pinOf(m));
    // German first, then English, with the same link and PIN in both parts.
    for (const part of [m.text, m.html]) {
      expect(part.indexOf('Hallo ')).toBeGreaterThanOrEqual(0);
      expect(part.indexOf('Hallo ')).toBeLessThan(part.indexOf('Hi '));
      expect(part).toMatch(/sign in to SlideBuddy/i);
      expect(part.split(`/#/signin?t=${tokenOf(m)}`)).toHaveLength(3);
      expect(part.split(pinOf(m))).toHaveLength(3);
    }
  });

  it('link and PIN are valid for 60 minutes', async () => {
    await login('anna@example.org');
    for (const part of [mails[0]!.text, mails[0]!.html]) {
      expect(part).toContain('60 Minuten gültig');
      expect(part).toContain('valid for 60 minutes');
    }
    const rows = await t.current().db<{ e: Date }[]>`SELECT expires_at AS e FROM student_login_requests`;
    const left = new Date(rows[0]!.e).getTime() - Date.now();
    expect(left).toBeGreaterThan(59 * 60_000);
    expect(left).toBeLessThanOrEqual(60 * 60_000);
  });

  it('answers 202, sends nothing and stores nothing for an unknown email', async () => {
    const res = await login('stranger@example.org');
    expect(res.status).toBe(202);
    expect(await requestIdOf(res)).toMatch(/^[a-f0-9]{32}$/);
    expect(mails).toHaveLength(0);
    expect((await requestRows())[0]!.n).toBe(0);
  });

  it('sends nothing to a blocked student', async () => {
    await t.current().db`
      INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by)
      VALUES (${COURSE_ID}, 'anna@example.org', ${new Date()}, ${teacherId})`;
    expect((await login('anna@example.org')).status).toBe(202);
    expect(mails).toHaveLength(0);
    expect((await requestRows())[0]!.n).toBe(0);
  });

  it('sends nothing when the school year is deleted', async () => {
    await t.current().db`INSERT INTO school_years (id, deleted_at) VALUES ('2026/27', ${new Date()})`;
    expect((await login('anna@example.org')).status).toBe(202);
    expect(mails).toHaveLength(0);
  });

  it('answers 404 for an unknown code', async () => {
    const res = await login('anna@example.org', 'ZZZZZZ');
    expect(res.status).toBe(404);
  });

  it('limits to 3 requests per email', async () => {
    for (let i = 0; i < 3; i++) expect((await login('anna@example.org')).status).toBe(202);
    const res = await login('anna@example.org');
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('MAIL_LIMIT');
    expect(body.message).toMatch(/already sent/);
    expect(body.message).toMatch(/earlier mails still work/);
    expect((await login('ben@example.org')).status).toBe(202);
  });

  it('answers the mail limit identically for an address that is not on the roster', async () => {
    const known = await (async () => {
      for (let i = 0; i < 3; i++) await login('anna@example.org');
      return (await login('anna@example.org')).json();
    })();
    for (let i = 0; i < 3; i++) expect((await login('stranger@example.org')).status).toBe(202);
    const res = await login('stranger@example.org');
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual(known);
  });

  it('checks the address first: both limits hit answers RATE_LIMITED', async () => {
    for (let i = 0; i < 60; i++) await login('anna@example.org', CODE, '203.0.113.9');
    const res = await login('anna@example.org', CODE, '203.0.113.9');
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe('RATE_LIMITED');
  });

  it('limits to 60 requests per IP (a class shares one)', async () => {
    for (let i = 0; i < 60; i++) expect((await login(`x${i}@example.org`, CODE, '203.0.113.1')).status).toBe(202);
    expect((await login('y@example.org', CODE, '203.0.113.1')).status).toBe(429);
    expect((await login('y@example.org', CODE, '203.0.113.2')).status).toBe(202);
  });
});

describe('POST /api/student/login/verify', () => {
  it('signs in with the link token, once', async () => {
    await login('anna@example.org');
    const token = tokenOf(mails[0]!);
    const res = await post('/api/student/login/verify', { token });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessionToken: string; email: string; name: string; courseId: string };
    expect(body).toMatchObject({ email: 'anna@example.org', name: 'Anna Aigner', courseId: COURSE_ID });
    expect(body.sessionToken).toMatch(/^[a-f0-9]{64}$/);

    const again = await post('/api/student/login/verify', { token });
    expect(again.status).toBe(400);
    expect(((await again.json()) as { error: string }).error).toBe('LINK_INVALID');
  });

  it('signs in with request id and PIN, once; the link dies with it', async () => {
    const requestId = await requestIdOf(await login('ben@example.org'));
    const m = mails[0]!;
    const res = await post('/api/student/login/verify', { requestId, pin: pinOf(m) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ email: 'ben@example.org', name: 'Ben Bauer' });
    expect((await post('/api/student/login/verify', { requestId, pin: pinOf(m) })).status).toBe(400);
    expect((await post('/api/student/login/verify', { token: tokenOf(m) })).status).toBe(400);
  });

  it('rejects an expired request', async () => {
    await login('anna@example.org');
    await t.current().db`UPDATE student_login_requests SET expires_at = ${new Date(Date.now() - 1000)}`;
    expect((await post('/api/student/login/verify', { token: tokenOf(mails[0]!) })).status).toBe(400);
  });

  it('kills the request after 5 wrong PINs, even for the right one', async () => {
    const requestId = await requestIdOf(await login('anna@example.org'));
    const right = pinOf(mails[0]!);
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      expect((await post('/api/student/login/verify', { requestId, pin: wrong })).status).toBe(400);
    }
    expect((await post('/api/student/login/verify', { requestId, pin: right })).status).toBe(400);
    expect((await post('/api/student/login/verify', { token: tokenOf(mails[0]!) })).status).toBe(400);
  });

  it('refuses when the student was blocked after the mail', async () => {
    await login('anna@example.org');
    await t.current().db`
      INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by)
      VALUES (${COURSE_ID}, 'anna@example.org', ${new Date()}, ${teacherId})`;
    expect((await post('/api/student/login/verify', { token: tokenOf(mails[0]!) })).status).toBe(400);
  });

  it('rejects unknown tokens and malformed bodies', async () => {
    expect((await post('/api/student/login/verify', { token: 'nope' })).status).toBe(400);
    expect((await post('/api/student/login/verify', { requestId: 'a'.repeat(32), pin: '123456' })).status).toBe(400);
    expect((await post('/api/student/login/verify', { requestId: 'a', pin: 'x' })).status).toBe(400);
  });
});

describe('sessions', () => {
  it('logout needs a session and deletes it', async () => {
    expect((await post('/api/student/logout', {})).status).toBe(401);
    const bad = await post('/api/student/logout', {}, 'f'.repeat(64));
    expect(bad.status).toBe(401);
    expect(((await bad.json()) as { error: string }).error).toBe('SIGNED_OUT');

    const token = await signedIn();
    expect((await post('/api/student/logout', {}, token)).status).toBe(204);
    expect((await post('/api/student/logout', {}, token)).status).toBe(401);
  });

  it('slides the expiry at most once an hour', async () => {
    const db = t.current().db;
    const { findStudentSession } = await import('../src/lib/student_auth.js');
    const token = await signedIn();
    const read = () =>
      db<{ lastSeenAt: Date; expiresAt: Date }[]>`SELECT last_seen_at AS lastSeenAt, expires_at AS expiresAt FROM student_sessions`;

    const fresh = (await read())[0]!;
    expect(await findStudentSession(db, token)).toMatchObject({ email: 'anna@example.org' });
    expect((await read())[0]).toEqual(fresh);

    const old = new Date(Date.now() - 2 * 3600_000);
    const soon = new Date(Date.now() + 24 * 3600_000);
    await db`UPDATE student_sessions SET last_seen_at = ${old}, expires_at = ${soon}`;
    expect(await findStudentSession(db, token)).not.toBeNull();
    const after = (await read())[0]!;
    expect(after.lastSeenAt.getTime()).toBeGreaterThan(old.getTime() + 3600_000);
    expect(after.expiresAt.getTime()).toBeGreaterThan(Date.now() + 179 * 24 * 3600_000);

    await db`UPDATE student_sessions SET expires_at = ${new Date(Date.now() - 1000)}`;
    expect(await findStudentSession(db, token)).toBeNull();
  });
});

describe('requireCourseAccess', () => {
  it('returns the course for a roster student', async () => {
    const course = await requireCourseAccess(t.current().db, 'Anna@example.org', COURSE_ID);
    expect(course.name).toBe('POS 3EHIF');
  });

  it('answers 404 for an unknown course, a foreign student and a deleted year', async () => {
    const db = t.current().db;
    await expect(requireCourseAccess(db, 'anna@example.org', 'nope')).rejects.toMatchObject({ status: 404 });
    await expect(requireCourseAccess(db, 'stranger@example.org', COURSE_ID)).rejects.toMatchObject({ status: 404 });
    await db`INSERT INTO school_years (id, deleted_at) VALUES ('2026/27', ${new Date()})`;
    await expect(requireCourseAccess(db, 'anna@example.org', COURSE_ID)).rejects.toMatchObject({ status: 404 });
  });

  it('answers 403 REVOKED for a blocked student', async () => {
    const db = t.current().db;
    await db`
      INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by)
      VALUES (${COURSE_ID}, 'anna@example.org', ${new Date()}, ${teacherId})`;
    await expect(requireCourseAccess(db, 'anna@example.org', COURSE_ID)).rejects.toMatchObject({
      status: 403,
      code: 'REVOKED',
    });
  });
});

describe('roster changes picked up without a teacher request', () => {
  const NEW_COURSE_ID = '5d1f7a52-3c0e-4b8e-8f0a-9a7c1e2b4d33';
  const NEW_CODE = 'N3W9XQ';
  const courseFile = (students: { email: string; name: string }[], id = COURSE_ID, name = 'POS 3EHIF') =>
    JSON.stringify({
      id,
      schoolYear: { id: '2026/27', startsOn: '2026-09-07', endsOn: '2027-07-02' },
      class: '3EHIF',
      subject: 'POS 3xHIF',
      name,
      teachers: ['teacher@example.org'],
      students,
    });
  const bump = (file: string) => {
    const when = new Date(Date.now() + 5000 + Math.floor(Math.random() * 1000));
    utimesSync(file, when, when);
  };
  const flush = () => new Promise((r) => setTimeout(r, 20));

  it('mails a student added to the file after the source was loaded', async () => {
    expect((await login('carla@example.org')).status).toBe(202);
    expect(mails).toHaveLength(0);

    const file = path.join(dir, 'pos.json');
    writeFileSync(
      file,
      courseFile([
        { email: 'anna@example.org', name: 'Anna Aigner' },
        { email: 'ben@example.org', name: 'Ben Bauer' },
        { email: 'carla@example.org', name: 'Carla Cerny' },
      ])
    );
    bump(file);

    expect((await login('carla@example.org')).status).toBe(202);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toBe('carla@example.org');
    const res = await post('/api/student/login/verify', { token: tokenOf(mails[0]!) });
    expect(await res.json()).toMatchObject({ email: 'carla@example.org', name: 'Carla Cerny' });
  });

  it('looks up the code of a course whose file was added after startup', async () => {
    await t.current().db`INSERT INTO course_codes (course_id, code, created_at) VALUES (${NEW_COURSE_ID}, ${NEW_CODE}, ${new Date()})`;
    expect((await post('/api/student/lookup', { code: NEW_CODE })).status).toBe(404);

    const file = path.join(dir, 'later.json');
    writeFileSync(file, courseFile([{ email: 'dora@example.org', name: 'Dora Dietl' }], NEW_COURSE_ID, 'Later course'));
    bump(file);

    const res = await post('/api/student/lookup', { code: NEW_CODE });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ kind: 'course', title: 'Later course', courseId: NEW_COURSE_ID, nameSignin: false });
    expect((await login('dora@example.org', NEW_CODE)).status).toBe(202);
    expect(mails.at(-1)!.to).toBe('dora@example.org');
  });

  describe('log lines', () => {
    let info: MockInstance<typeof console.info>;
    beforeEach(() => {
      info = vi.spyOn(console, 'info').mockImplementation(() => {});
    });
    afterEach(() => info.mockRestore());
    const lines = () => info.mock.calls.map((c) => String(c[0]));

    it('logs a sent mail', async () => {
      expect((await login('anna@example.org')).status).toBe(202);
      await flush();
      expect(lines()).toContain(`student sign-in: mail sent course=${COURSE_ID} email=anna@example.org`);
    });

    it('logs why no mail went out, with the same response', async () => {
      const unknown = await login('stranger@example.org');
      expect(unknown.status).toBe(202);
      expect(Object.keys((await unknown.json()) as object)).toEqual(['requestId']);
      expect(lines()).toContain(`student sign-in: no mail (not on roster) course=${COURSE_ID} email=stranger@example.org`);

      await t.current().db`
        INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by)
        VALUES (${COURSE_ID}, 'anna@example.org', ${new Date()}, ${teacherId})`;
      expect((await login('anna@example.org')).status).toBe(202);
      expect(lines()).toContain(`student sign-in: no mail (revoked) course=${COURSE_ID} email=anna@example.org`);

      await t.current().db`INSERT INTO school_years (id, deleted_at) VALUES ('2026/27', ${new Date()})`;
      expect((await login('ben@example.org')).status).toBe(202);
      expect(lines()).toContain(`student sign-in: no mail (year deleted) course=${COURSE_ID} email=ben@example.org`);
      expect(mails).toHaveLength(0);
    });

    it('logs course unknown when the course is not on the roster', async () => {
      const gone = '9c2e7b10-0000-4000-8000-000000000001';
      await requestStudentLogin(t.current().db, gone, 'eva@example.org', '10.9.9.9');
      expect(lines()).toContain(`student sign-in: no mail (course unknown) course=${gone} email=eva@example.org`);
      expect(mails).toHaveLength(0);
    });
  });
});

describe('wrong PIN limits', () => {
  const verify = (body: unknown, ip = '203.0.113.50') => post('/api/student/login/verify', body, undefined, ip);
  const seed = (key: string, n: number) => {
    for (let i = 0; i < n; i++) hit(key, 1000, 24 * 3_600_000);
  };
  const wrongPin = (pin: string) => (pin === '000000' ? '000001' : '000000');
  const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

  it('refuses even the right PIN of an email at its 20 wrong PINs, while the link still works', async () => {
    const res = await login('anna@example.org');
    const requestId = await requestIdOf(res);
    const m = mails[0]!;
    seed('pin-email:anna@example.org', 19);
    expect((await verify({ requestId, pin: wrongPin(pinOf(m)) })).status).toBe(400); // the 20th
    const refused = await verify({ requestId, pin: pinOf(m) });
    expect(refused.status).toBe(400);
    expect(await errorOf(refused)).toBe('LINK_INVALID');
    expect((await post('/api/student/login/verify', { token: tokenOf(m) })).status).toBe(200);
  });

  it('counts wrong PINs per email across addresses', async () => {
    const requestId = await requestIdOf(await login('anna@example.org'));
    const m = mails[0]!;
    seed('pin-email:anna@example.org', 20);
    expect((await verify({ requestId, pin: pinOf(m) }, '203.0.113.77')).status).toBe(400);
  });

  it('a right PIN does not count: a class behind one address signs in without limit', async () => {
    seed('pin-ip:203.0.113.50', 59);
    for (const email of ['anna@example.org', 'ben@example.org', 'anna@example.org', 'ben@example.org']) {
      mails = [];
      const requestId = await requestIdOf(await login(email, CODE, '203.0.113.51'));
      expect((await verify({ requestId, pin: pinOf(mails[0]!) })).status).toBe(200);
    }
  });

  it('limits wrong PINs per address (60), with unknown request ids counting for the address only', async () => {
    for (let i = 0; i < 60; i++) {
      expect((await verify({ requestId: 'a'.repeat(32), pin: '123456' })).status).toBe(400);
    }
    expect(trackedKeys().hits).toBe(1); // no per-email key for an unknown request id
    const res = await verify({ requestId: 'a'.repeat(32), pin: '123456' });
    expect(res.status).toBe(429);
    expect(await errorOf(res)).toBe('RATE_LIMITED');
    expect((await verify({ requestId: 'a'.repeat(32), pin: '123456' }, '203.0.113.99')).status).toBe(400);
  });

  it('holds the cap under a burst of parallel guesses', async () => {
    const results = await Promise.all(
      Array.from({ length: 90 }, () => verify({ requestId: 'b'.repeat(32), pin: '654321' }))
    );
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 400)).toHaveLength(60);
    expect(codes.filter((c) => c === 429)).toHaveLength(30);
  });
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { setMailSender, type Mail } from '../src/lib/mailer.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';
import { JsonRosterSource, setRoster } from '../src/lib/roster/index.js';
import { addTeacher } from '../src/lib/teachers.js';
import { useTestDb } from './helpers.js';

// Email-only sign-in (docs/spec-email-signin.md §4.3).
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
  dir = mkdtempSync(path.join(tmpdir(), 'student-email-signin-'));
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
  teacherId = (await addTeacher(db, 'se-teacher@example.org', 'T')).teacher.id;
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

const post = (p: string, body: unknown, ip?: string) =>
  app.request(p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}) },
    body: JSON.stringify(body),
  });
const codeLogin = (email: string) => post('/api/student/login', { code: CODE, email });
const emailLogin = (email: string, ip?: string) => post('/api/student/login/email', { email }, ip);
const verify = (proof: unknown) => post('/api/student/login/verify', proof);
const tokenOf = (m: Mail) => /#\/signin\?t=([a-f0-9]+)/.exec(m.text)![1]!;
const pinOf = (m: Mail) => /\n\s+(\d{6})\n/.exec(m.text)![1]!;
const requestIdOf = async (res: Response) => ((await res.json()) as { requestId: string }).requestId;
const rowCount = async () =>
  Number((await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM student_login_requests`)[0]!.n);

/** A completed course email sign-in (used link), then a clean slate for mails and limits. */
async function signedInBefore(email = 'anna@example.org') {
  await codeLogin(email);
  expect((await verify({ token: tokenOf(mails.at(-1)!) })).status).toBe(200);
  mails = [];
  resetRateLimits();
}

describe('POST /api/student/login/email', () => {
  it('mails link and PIN to a returning student; the link signs in without a course', async () => {
    await signedInBefore();
    const res = await emailLogin(' Anna@Example.org ');
    expect(res.status).toBe(202);
    expect(await requestIdOf(res)).toMatch(/^[a-f0-9]{32}$/);
    expect(mails).toHaveLength(1);
    const m = mails[0]!;
    expect(m.to).toBe('anna@example.org');
    expect(m.subject).toBe('Anmeldung bei SlideBuddy');
    for (const part of [m.text, m.html]) {
      expect(part).toContain('Hallo Anna Aigner');
      expect(part).not.toContain('POS 3EHIF');
    }
    expect(m.text).toContain('mit diesem Link meldest du dich bei SlideBuddy an:');
    const rows = await t.current().db<{ c: string | null }[]>`
      SELECT course_id AS c FROM student_login_requests WHERE used_at IS NULL`;
    expect(rows).toEqual([{ c: null }]);

    const v = await verify({ token: tokenOf(m) });
    expect(v.status).toBe(200);
    const body = (await v.json()) as { sessionToken: string; email: string; name: string; courseId: string | null };
    expect(body).toMatchObject({ email: 'anna@example.org', name: 'Anna Aigner', courseId: null });
    const sessions = await t.current().db<{ method: string }[]>`
      SELECT method FROM student_sessions WHERE email = 'anna@example.org'`;
    // The earlier course sign-in keeps its session (one per device); the new one is added.
    expect(sessions.map((s) => s.method)).toEqual(['email', 'email']);
    // The link works once.
    expect((await verify({ token: tokenOf(m) })).status).toBe(400);
  });

  it('PIN verify works the same way', async () => {
    await signedInBefore();
    const requestId = await requestIdOf(await emailLogin('anna@example.org'));
    const v = await verify({ requestId, pin: pinOf(mails[0]!) });
    expect(v.status).toBe(200);
    expect(((await v.json()) as { courseId: unknown }).courseId).toBeNull();
  });

  it('answers 202 and sends nothing for a student who never signed in', async () => {
    const res = await emailLogin('anna@example.org');
    expect(res.status).toBe(202);
    expect(await requestIdOf(res)).toMatch(/^[a-f0-9]{32}$/);
    expect(mails).toHaveLength(0);
    expect(await rowCount()).toBe(0);
  });

  it('sends nothing for an unknown email', async () => {
    expect((await emailLogin('stranger@example.org')).status).toBe(202);
    expect(mails).toHaveLength(0);
    expect(await rowCount()).toBe(0);
  });

  it('sends nothing for a student who only signed in by name', async () => {
    const db = t.current().db;
    const now = new Date();
    await db`
      INSERT INTO student_sessions (email, token_hash, method, created_at, last_seen_at, expires_at)
      VALUES ('anna@example.org', ${'a'.repeat(64)}, 'name', ${now}, ${now}, ${new Date(now.getTime() + 86_400_000)})`;
    expect((await emailLogin('anna@example.org')).status).toBe(202);
    expect(mails).toHaveLength(0);
    expect(await rowCount()).toBe(0);
  });

  it('sends nothing when the earlier request was never used', async () => {
    await codeLogin('anna@example.org');
    mails = [];
    resetRateLimits();
    const before = await rowCount();
    expect((await emailLogin('anna@example.org')).status).toBe(202);
    expect(mails).toHaveLength(0);
    expect(await rowCount()).toBe(before);
  });

  it('sends nothing when the only earlier course is revoked', async () => {
    await signedInBefore();
    const db = t.current().db;
    await db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by)
             VALUES (${COURSE_ID}, 'anna@example.org', ${new Date()}, ${teacherId})`;
    const before = await rowCount();
    expect((await emailLogin('anna@example.org')).status).toBe(202);
    expect(mails).toHaveLength(0);
    expect(await rowCount()).toBe(before);
  });

  it('sends nothing when the earlier course is in a deleted year', async () => {
    await signedInBefore();
    await t.current().db`INSERT INTO school_years (id, deleted_at) VALUES ('2026/27', ${new Date()})`;
    const before = await rowCount();
    expect((await emailLogin('anna@example.org')).status).toBe(202);
    expect(mails).toHaveLength(0);
    expect(await rowCount()).toBe(before);
  });

  it('answers LINK_INVALID when the student is revoked between request and verify', async () => {
    await signedInBefore();
    await emailLogin('anna@example.org');
    const db = t.current().db;
    await db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by)
             VALUES (${COURSE_ID}, 'anna@example.org', ${new Date()}, ${teacherId})`;
    const v = await verify({ token: tokenOf(mails[0]!) });
    expect(v.status).toBe(400);
    expect(((await v.json()) as { error: string }).error).toBe('LINK_INVALID');
  });

  it('shares the 3 mails per email limit with POST /student/login', async () => {
    await signedInBefore();
    expect((await codeLogin('anna@example.org')).status).toBe(202);
    expect((await emailLogin('anna@example.org')).status).toBe(202);
    expect((await codeLogin('anna@example.org')).status).toBe(202);
    expect(mails).toHaveLength(3);
    const res = await emailLogin('anna@example.org');
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe('MAIL_LIMIT');
    const other = await codeLogin('anna@example.org');
    expect(other.status).toBe(429);
  });

  it('counts requests without a mail against the limit too', async () => {
    for (let i = 0; i < 3; i++) expect((await emailLogin('stranger@example.org')).status).toBe(202);
    const res = await emailLogin('stranger@example.org');
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe('MAIL_LIMIT');
  });

  it('shares the per-address limit of 60 with POST /student/login', async () => {
    for (let i = 0; i < 60; i++) expect((await emailLogin(`s${i}@example.org`, '9.9.9.9')).status).toBe(202);
    const res = await emailLogin('s99@example.org', '9.9.9.9');
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe('RATE_LIMITED');
  });

  it('rejects an invalid email', async () => {
    expect((await emailLogin('not-an-email')).status).toBe(400);
  });

  it('keeps the code flow unchanged: courseId in the session response', async () => {
    await codeLogin('anna@example.org');
    const v = await verify({ token: tokenOf(mails[0]!) });
    expect(((await v.json()) as { courseId: string }).courseId).toBe(COURSE_ID);
  });
});

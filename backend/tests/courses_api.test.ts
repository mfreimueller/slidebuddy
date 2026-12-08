import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeTaken } from '../src/lib/access_code.js';
import { findCourseByCode, getOrCreateCourseCode } from '../src/lib/course_codes.js';
import { isArchived } from '../src/lib/courses.js';
import { JsonRosterSource, setRoster } from '../src/lib/roster/index.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';

const ID_A = '0b6f2c1e-6d0a-4c43-9b5e-3f1a2d8e7c10';
const ID_B = '5d1e9a42-8c37-4f0b-a6d2-91e4b7c3f8a5';
const ID_C = '9a3c1d77-2b4e-4f6a-8d15-6c0e7f2b9a31';

const dir = mkdtempSync(path.join(tmpdir(), 'courses-api-'));
const t = useTestDb();
let teacher: TestTeacher;
let other: TestTeacher;

function put(file: string, content: unknown) {
  const p = path.join(dir, file);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(content));
}

function course(id: string, teachers: string[], over: Record<string, unknown> = {}) {
  return {
    id,
    schoolYear: { id: '2099/00', startsOn: '2099-09-01', endsOn: '2100-07-01' },
    class: '3EHIF',
    subject: 'POS',
    name: `Course ${id.slice(0, 4)}`,
    teachers,
    students: [
      { email: 'anna@example.org', name: 'Anna' },
      { email: 'ben@example.org', name: 'Ben' },
    ],
    ...over,
  };
}

beforeAll(async () => {
  const db = t.current().db;
  teacher = await signedInTeacher(db, 'teacher@example.org', 'T');
  other = await signedInTeacher(db, 'other@example.org', 'O');
  put('a.json', course(ID_A, ['Teacher@example.org']));
  put('b.json', course(ID_B, ['other@example.org']));
  setRoster(new JsonRosterSource(dir));
});

afterAll(() => {
  setRoster(undefined);
  rmSync(dir, { recursive: true, force: true });
});

describe('GET /api/courses', () => {
  it('lists only the teacher\'s own courses and their years', async () => {
    const body = await (await teacher.call('GET', '/api/courses')).json();
    expect(body.enabled).toBe(true);
    expect(body.courses.map((c: { id: string }) => c.id)).toEqual([ID_A]);
    expect(body.courses[0]).toMatchObject({ studentCount: 2, deckCount: 0, className: '3EHIF' });
    expect(body.years).toEqual([{ id: '2099/00', startsOn: '2099-09-01', endsOn: '2100-07-01', archived: false }]);
    expect(body.loadedAt).toEqual(expect.any(String));
  });

  it('counts assigned decks', async () => {
    const db = t.current().db;
    await db`INSERT INTO course_decks (course_id, deck_slug, position, added_at) VALUES (${ID_A}, 'x', 1, ${new Date()}), (${ID_A}, 'y', 2, ${new Date()})`;
    const body = await (await teacher.call('GET', '/api/courses')).json();
    expect(body.courses[0].deckCount).toBe(2);
    await db`DELETE FROM course_decks WHERE course_id = ${ID_A}`;
  });

  it('requires a teacher session', async () => {
    const res = await (await import('../src/app.js')).app.request('/api/courses');
    expect(res.status).toBe(401);
  });

  it('picks up a new file on reload', async () => {
    put('c.json', course(ID_C, ['teacher@example.org']));
    const body = await (await teacher.call('POST', '/api/courses/reload')).json();
    expect(body.courses.map((c: { id: string }) => c.id).sort()).toEqual([ID_A, ID_C].sort());
    const again = await (await teacher.call('GET', '/api/courses')).json();
    expect(again.courses).toHaveLength(2);
  });

  it('reports archived years', async () => {
    put('old.json', course('c1d2e3f4-0000-4000-8000-000000000001', ['teacher@example.org'], {
      schoolYear: { id: '2001/02', startsOn: '2001-09-01', endsOn: '2002-07-01' },
    }));
    const body = await (await teacher.call('POST', '/api/courses/reload')).json();
    const old = body.years.find((y: { id: string }) => y.id === '2001/02');
    expect(old.archived).toBe(true);
    expect(body.years.find((y: { id: string }) => y.id === '2099/00').archived).toBe(false);
  });
});

describe('isArchived', () => {
  it('is true only after endsOn (Vienna date)', () => {
    const y = { endsOn: '2027-07-02' };
    expect(isArchived(y, new Date('2027-07-02T12:00:00Z'))).toBe(false);
    expect(isArchived(y, new Date('2027-07-02T22:30:00Z'))).toBe(true); // already 3 July in Vienna
    expect(isArchived(y, new Date('2027-07-03T12:00:00Z'))).toBe(true);
  });
});

describe('GET /api/courses/:id', () => {
  it('404s for a course of another teacher and for unknown ids', async () => {
    expect((await teacher.call('GET', `/api/courses/${ID_B}`)).status).toBe(404);
    expect((await teacher.call('POST', `/api/courses/${ID_B}/code`)).status).toBe(404);
    expect((await teacher.call('GET', '/api/courses/nope')).status).toBe(404);
    expect((await other.call('GET', `/api/courses/${ID_A}`)).status).toBe(404);
  });

  it('creates the code once and keeps it stable', async () => {
    const a = await (await teacher.call('GET', `/api/courses/${ID_A}`)).json();
    const b = await (await teacher.call('GET', `/api/courses/${ID_A}`)).json();
    expect(a.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(b.code).toBe(a.code);
    expect(a.teachers).toEqual(['teacher@example.org']);
    expect(a.schoolYear.id).toBe('2099/00');
    expect(await findCourseByCode(t.current().db, a.code)).toBe(ID_A);
    expect(await codeTaken(t.current().db, a.code)).toBe(true);
  });

  it('rotates the code and the old one stops working', async () => {
    const db = t.current().db;
    const before = await getOrCreateCourseCode(db, ID_A);
    const res = await teacher.call('POST', `/api/courses/${ID_A}/code`);
    const { code } = await res.json();
    expect(code).not.toBe(before);
    expect(await findCourseByCode(db, before)).toBeNull();
    expect(await findCourseByCode(db, code)).toBe(ID_A);
    expect((await (await teacher.call('GET', `/api/courses/${ID_A}`)).json()).code).toBe(code);
  });

  it('rotating before the first view creates a code', async () => {
    const { code } = await (await teacher.call('POST', `/api/courses/${ID_C}/code`)).json();
    expect(await findCourseByCode(t.current().db, code)).toBe(ID_C);
  });

  it('never reuses a live code', async () => {
    const db = t.current().db;
    // Fill the namespace as far as feasible: a live code must be reported taken.
    const now = new Date();
    await db`INSERT INTO presentations (teacher_id, deck_slug, live_code, current_slide, max_reached, rev, status, secret, started_at, last_activity_at)
             VALUES (${teacher.id}, 'd', 'ABCDEF', 1, 1, 1, 'live', ${'0'.repeat(64)}, ${now}, ${now})`;
    expect(await codeTaken(db, 'ABCDEF')).toBe(true);
    for (let i = 0; i < 20; i++) {
      const { code } = await (await teacher.call('POST', `/api/courses/${ID_A}/code`)).json();
      expect(code).not.toBe('ABCDEF');
    }
  });

  it('reports blocked and signed-in students', async () => {
    const db = t.current().db;
    const now = new Date();
    const seen = new Date(Math.floor(now.getTime() / 1000) * 1000 - 60_000);
    await db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${ID_A}, 'ben@example.org', ${now}, ${teacher.id})`;
    await db`INSERT INTO student_sessions (email, token_hash, created_at, last_seen_at, expires_at)
             VALUES ('anna@example.org', 'h1', ${now}, ${seen}, ${new Date(now.getTime() + 3600_000)}),
                    ('anna@example.org', 'h2', ${now}, ${new Date(seen.getTime() - 5000)}, ${new Date(now.getTime() + 3600_000)}),
                    ('ben@example.org', 'h3', ${now}, ${seen}, ${new Date(now.getTime() - 1000)})`;
    const body = await (await teacher.call('GET', `/api/courses/${ID_A}`)).json();
    expect(body.students).toEqual([
      { email: 'anna@example.org', name: 'Anna', lastName: null, source: 'roster', attended: 0, blocked: false, signedIn: true, lastSeenAt: seen.toISOString(), signInMethod: 'email' },
      { email: 'ben@example.org', name: 'Ben', lastName: null, source: 'roster', attended: 0, blocked: true, signedIn: false, lastSeenAt: null, signInMethod: null },
    ]);
  });
});

describe('roster disabled', () => {
  it('returns an empty listing and 404 for details', async () => {
    setRoster(null);
    try {
      expect(await (await teacher.call('GET', '/api/courses')).json()).toEqual({
        enabled: false, years: [], courses: [], errors: [], loadedAt: null,
      });
      expect(await (await teacher.call('POST', '/api/courses/reload')).json()).toMatchObject({ enabled: false });
      expect((await teacher.call('GET', `/api/courses/${ID_A}`)).status).toBe(404);
    } finally {
      setRoster(new JsonRosterSource(dir));
    }
  });
});

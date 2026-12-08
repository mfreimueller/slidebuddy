import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { TeacherPresentationState } from '../src/lib/api_types.js';
import { MAX_PARTICIPANTS } from '../src/lib/participants.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';
import { COURSE_A, TEACHER_EMAIL, assignDeck, studentSession, useCourseRoster, type TestStudentSession } from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { ownDecks } from './deck_fixtures.js';
import { PILOT, joinAs, startPresentation, usePilotDeck } from './live_helpers.js';

const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let anna: TestStudentSession;

beforeAll(async () => {
  await usePilotDeck();
  cleanup = await useCourseRoster();
  const db = t.current().db;
  teacher = await signedInTeacher(db, TEACHER_EMAIL, 'T');
  await ownDecks(teacher);
  anna = await studentSession(db, 'anna@example.org');
});
afterAll(() => cleanup());
beforeEach(async () => {
  resetRateLimits();
  const db = t.current().db;
  await db`DELETE FROM presentations`;
  await db`DELETE FROM course_decks`;
});

const joinRaw = (code: string, name: string, ip = '203.0.113.7') =>
  app.request('/api/student/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ code, name }),
  });
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;
const lock = (id: number, locked: boolean) => teacher.call('POST', `/api/teacher/presentations/${id}/join-lock`, { locked });

describe('join lock', () => {
  it('locks and unlocks joining and shows the state; participants already in are unaffected', async () => {
    const { id, liveCode } = await startPresentation(teacher);
    const early = await joinAs(liveCode, 'Early');
    const state0 = (await (await teacher.call('GET', `/api/teacher/presentations/${id}`)).json()) as TeacherPresentationState;
    expect(state0.joinLocked).toBe(false);

    const res = await lock(id, true);
    expect(res.status).toBe(200);
    expect(((await res.json()) as TeacherPresentationState).joinLocked).toBe(true);

    const refused = await joinRaw(liveCode, 'Late');
    expect(refused.status).toBe(403);
    expect(await errorOf(refused)).toBe('JOIN_LOCKED');
    // Lookup still answers live; the joined participant keeps working.
    const lookup = await app.request('/api/student/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: liveCode }),
    });
    expect(((await lookup.json()) as { kind: string }).kind).toBe('live');
    expect((await early.get('/state')).status).toBe(200);

    expect(((await (await lock(id, false)).json()) as TeacherPresentationState).joinLocked).toBe(false);
    expect((await joinRaw(liveCode, 'Late')).status).toBe(201);
  });

  it('is for the owner only and validates the body', async () => {
    const { id } = await startPresentation(teacher);
    const other = await signedInTeacher(t.current().db, 'someone@example.org', 'S');
    expect((await other.call('POST', `/api/teacher/presentations/${id}/join-lock`, { locked: true })).status).toBe(404);
    expect((await lock(id, 'yes' as unknown as boolean)).status).toBe(400);
  });

  it('answers 409 NOT_AD_HOC for a course presentation', async () => {
    await assignDeck(t.current().db, COURSE_A, PILOT, 1, 0);
    const started = await teacher.call('POST', `/api/courses/${COURSE_A}/presentations`, { slug: PILOT });
    const { id } = (await started.json()) as { id: number };
    const res = await lock(id, true);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe('NOT_AD_HOC');
    const state = (await (await teacher.call('GET', `/api/teacher/presentations/${id}`)).json()) as TeacherPresentationState;
    expect(state.joinLocked).toBe(false);
    // Signed-in students are not affected by anything about the lock.
    expect((await anna.call('POST', `/api/student/courses/${COURSE_A}/live/join`)).status).toBe(201);
  });
});

describe('join limits', () => {
  it('takes 300 participants and answers 429 PRESENTATION_FULL for the next', async () => {
    const { id, liveCode } = await startPresentation(teacher);
    const db = t.current().db;
    const now = new Date();
    for (let i = 0; i < MAX_PARTICIPANTS - 1; i++) {
      await db`INSERT INTO participants (presentation_id, name, token_hash, last_seen_at, joined_at)
               VALUES (${id}, ${`p${i}`}, ${String(i).padStart(64, '0')}, ${now}, ${now})`;
    }
    expect((await joinRaw(liveCode, 'Last')).status).toBe(201);
    const full = await joinRaw(liveCode, 'TooMany');
    expect(full.status).toBe(429);
    expect(await errorOf(full)).toBe('PRESENTATION_FULL');
  });

  it('stops a flood near the cap and never answers 500', async () => {
    const { id, liveCode } = await startPresentation(teacher);
    const db = t.current().db;
    const now = new Date();
    for (let i = 0; i < MAX_PARTICIPANTS - 10; i++) {
      await db`INSERT INTO participants (presentation_id, name, token_hash, last_seen_at, joined_at)
               VALUES (${id}, ${`p${i}`}, ${String(i).padStart(64, '0')}, ${now}, ${now})`;
    }
    const res = await Promise.all(Array.from({ length: 40 }, (_, i) => joinRaw(liveCode, `N${i}`, `203.0.113.${i + 1}`)));
    const ok = res.filter((r) => r.status === 201).length;
    expect(ok).toBeGreaterThanOrEqual(10);
    expect(res.every((r) => r.status === 201 || r.status === 429)).toBe(true);
    // Afterwards the cap holds.
    expect((await joinRaw(liveCode, 'After', '203.0.113.99')).status).toBe(429);
  });

  it('lets a whole class join at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const { liveCode } = await startPresentation(teacher);
      resetRateLimits();
      const res = await Promise.all(Array.from({ length: 35 }, (_, i) => joinRaw(liveCode, `S${i}`)));
      expect(res.map((r) => r.status)).toEqual(Array(35).fill(201));
    }
  });

  it('allows 120 joins per address and minute, then RATE_LIMITED; other addresses are fine', async () => {
    const { liveCode } = await startPresentation(teacher);
    for (let i = 0; i < 120; i++) expect((await joinRaw(liveCode, `S${i}`)).status).toBe(201);
    const res = await joinRaw(liveCode, 'One too many');
    expect(res.status).toBe(429);
    expect(await errorOf(res)).toBe('RATE_LIMITED');
    expect((await joinRaw(liveCode, 'Elsewhere', '203.0.113.8')).status).toBe(201);
  });
});

describe('course live/join and answers', () => {
  it('limits course live/join to 20 per student and minute', async () => {
    await assignDeck(t.current().db, COURSE_A, PILOT, 1, 0);
    await teacher.call('POST', `/api/courses/${COURSE_A}/presentations`, { slug: PILOT });
    for (let i = 0; i < 20; i++) expect((await anna.call('POST', `/api/student/courses/${COURSE_A}/live/join`)).status).toBe(201);
    const res = await anna.call('POST', `/api/student/courses/${COURSE_A}/live/join`);
    expect(res.status).toBe(429);
    expect(await errorOf(res)).toBe('RATE_LIMITED');
    const ben = await studentSession(t.current().db, 'ben@example.org');
    expect((await ben.call('POST', `/api/student/courses/${COURSE_A}/live/join`)).status).toBe(201);
  });

  it('limits answers to 30 per participant and minute, not per address', async () => {
    const { liveCode } = await startPresentation(teacher);
    const a = await joinAs(liveCode, 'A');
    const b = await joinAs(liveCode, 'B');
    const submit = (s: typeof a) => s.call('POST', '/answers', { slide: 1, answers: [{ exerciseId: 'x', payload: { type: 'mc', choice: 0 } }] });
    for (let i = 0; i < 30; i++) expect((await submit(a)).status).toBe(409); // counted, though nothing is open
    const res = await submit(a);
    expect(res.status).toBe(429);
    expect(await errorOf(res)).toBe('RATE_LIMITED');
    expect((await submit(b)).status).toBe(409);
  });
});

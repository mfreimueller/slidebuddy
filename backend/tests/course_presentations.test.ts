import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type {
  CourseDetailResponse,
  CourseJoinResponse,
  CourseListResponse,
  PresentationListItem,
  StudentSlideResponse,
  TeacherPresentationState,
} from '../src/lib/api_types.js';
import { createPresentation, expireStale, findPresentationById } from '../src/lib/presentations.js';
import {
  COURSE_A,
  COURSE_B,
  COURSE_FOREIGN,
  COURSE_OLD,
  TEACHER_EMAIL,
  assignDeck,
  studentSession,
  useCourseRoster,
  type TestStudentSession,
} from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { PILOT, publicIdFor, studentFor, usePilotDeck, wrongPayload } from './live_helpers.js';
import type { RenderedDeck } from '../src/lib/decks/parse.js';

// Pilot deck: slide 11 is an exercise slide.
const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let other: TestTeacher;
let anna: TestStudentSession;
let ben: TestStudentSession;
let deck: RenderedDeck;

beforeAll(async () => {
  deck = await usePilotDeck();
  cleanup = await useCourseRoster();
  const db = t.current().db;
  teacher = await signedInTeacher(db, TEACHER_EMAIL, 'T');
  other = await signedInTeacher(db, 'other@example.org', 'O');
  anna = await studentSession(db, 'anna@example.org');
  ben = await studentSession(db, 'ben@example.org');
});
afterAll(() => {
  cleanup();
});
beforeEach(async () => {
  const db = t.current().db;
  await db`DELETE FROM presentations`;
  await db`DELETE FROM course_decks`;
  await db`DELETE FROM course_blocks`;
  await assignDeck(db, COURSE_A, PILOT, 1, 0);
});

const start = (courseId = COURSE_A, who = teacher, slug = PILOT) =>
  who.call('POST', `/api/courses/${courseId}/presentations`, { slug });
const join = (s = anna, courseId = COURSE_A) => s.call('POST', `/api/student/courses/${courseId}/live/join`);
const unlockedTo = async (courseId = COURSE_A) =>
  Number((await t.current().db<{ n: number }[]>`SELECT unlocked_to AS n FROM course_decks WHERE course_id = ${courseId} AND deck_slug = ${PILOT}`)[0]!.n);

async function startCourse() {
  const res = await start();
  expect(res.status).toBe(201);
  return (await res.json()) as { id: number; liveCode: string };
}
async function joined(s = anna) {
  const res = await join(s);
  expect(res.status).toBe(201);
  const body = (await res.json()) as CourseJoinResponse;
  return { ...body, live: studentFor(body.code, body.token) };
}
const state = async (id: number) => (await (await teacher.call('GET', `/api/teacher/presentations/${id}`)).json()) as TeacherPresentationState;

describe('POST /api/courses/:id/presentations', () => {
  it('starts a course presentation with a live code and shows it in the course', async () => {
    const { id, liveCode } = await startCourse();
    expect(liveCode).toMatch(/^[A-Z0-9]{6}$/);
    const p = await findPresentationById(t.current().db, id);
    expect(p).toMatchObject({ courseId: COURSE_A, deckSlug: PILOT, status: 'live', liveCode });

    const list = (await (await teacher.call('GET', '/api/courses')).json()) as CourseListResponse;
    expect(Object.fromEntries(list.courses.map((c) => [c.id, c.livePresentationId]))).toEqual({ [COURSE_A]: id, [COURSE_B]: null, [COURSE_OLD]: null });
    const detail = (await (await teacher.call('GET', `/api/courses/${COURSE_A}`)).json()) as CourseDetailResponse;
    expect(detail.livePresentationId).toBe(id);
    const idle = (await (await teacher.call('GET', `/api/courses/${COURSE_B}`)).json()) as CourseDetailResponse;
    expect(idle.livePresentationId).toBeNull();
  });

  it('reports the course on the projector state and the presentation list', async () => {
    const { id } = await startCourse();
    expect((await state(id)).course).toEqual({ id: COURSE_A, name: 'POS 3EHIF' });
    const list = (await (await teacher.call('GET', '/api/teacher/presentations')).json()) as { presentations: PresentationListItem[] };
    expect(list.presentations.map((p) => p.course)).toEqual([{ id: COURSE_A, name: 'POS 3EHIF' }]);
  });

  it('allows one live presentation per course: 409 ALREADY_LIVE with its id', async () => {
    const { id } = await startCourse();
    const res = await start();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'ALREADY_LIVE', presentationId: id });
  });

  it('409s for an archived course, 404s for an unassigned deck and for foreign teachers', async () => {
    await assignDeck(t.current().db, COURSE_OLD, PILOT, 1, 0);
    const archived = await start(COURSE_OLD);
    expect(archived.status).toBe(409);
    expect(await archived.json()).toMatchObject({ error: 'ARCHIVED' });

    const unassigned = await start(COURSE_B);
    expect(unassigned.status).toBe(404);
    expect(await unassigned.json()).toMatchObject({ error: 'NOT_ASSIGNED' });

    expect((await start(COURSE_A, other)).status).toBe(404);
    expect((await start(COURSE_FOREIGN)).status).toBe(404);
    expect((await teacher.call('POST', `/api/courses/${COURSE_A}/presentations`, {})).status).toBe(400);
  });

  it('leaves ad-hoc presentations alone: they can run next to a course one', async () => {
    await startCourse();
    const res = await teacher.call('POST', '/api/teacher/presentations', { deck: PILOT });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: number };
    expect((await state(id)).course).toBeNull();
    expect((await findPresentationById(t.current().db, id))?.courseId).toBeNull();
  });
});

describe('POST /api/student/courses/:id/live/join', () => {
  it('404s NOT_LIVE without a running presentation, 404 for foreign courses, 403 when revoked', async () => {
    const none = await join();
    expect(none.status).toBe(404);
    expect(await none.json()).toMatchObject({ error: 'NOT_LIVE' });
    await startCourse();
    expect((await join(anna, COURSE_FOREIGN)).status).toBe(404);
    expect((await join(anna, COURSE_B)).status).toBe(404); // B has no live presentation
    await t.current().db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_A}, 'anna@example.org', ${new Date()}, 1)`;
    const res = await join();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'REVOKED' });
    expect((await app.request(`/api/student/courses/${COURSE_A}/live/join`, { method: 'POST' })).status).toBe(401);
  });

  it('joins under the roster name and works with the live API', async () => {
    const { id, liveCode } = await startCourse();
    const j = await joined();
    expect(j).toMatchObject({ code: liveCode, name: 'Anna Aigner', initials: 'AA' });
    const st = await j.live.get('/state');
    expect(st.status).toBe(200);
    const s = await state(id);
    expect(s.participants).toMatchObject([{ name: 'Anna Aigner', initials: 'AA', online: true }]);
    const row = await t.current().db<{ studentEmail: string; joinedAt: Date }[]>`SELECT student_email AS studentEmail, joined_at AS joinedAt FROM participants WHERE presentation_id = ${id}`;
    expect(row[0]).toMatchObject({ studentEmail: 'anna@example.org' });
    expect(row[0]!.joinedAt).toBeInstanceOf(Date);
  });

  it('keeps one participant per student, rotates the token and keeps answers (criterion 5)', async () => {
    const { id } = await startCourse();
    const first = await joined();
    const second = await studentSession(t.current().db, 'anna@example.org');
    await teacher.call('POST', `/api/teacher/presentations/${id}/goto`, { slide: 11 });
    await teacher.call('POST', `/api/teacher/presentations/${id}/exercise/start`, { slide: 11 });

    const slide = (await (await first.live.get('/slides/11')).json()) as StudentSlideResponse;
    const ex = deck.slides[10]!.exercises[0]!;
    expect(slide.exercises).toHaveLength(deck.slides[10]!.exercises.length);
    const sent = await first.live.call('POST', '/answers', { slide: 11, answers: [{ exerciseId: await publicIdFor(t.current().db, id, ex.id), payload: wrongPayload(ex) }] });
    expect(sent.status).toBe(200);

    // Second device
    const again = await joined(second);
    expect(again.token).not.toBe(first.token);
    expect(again.code).toBe(first.code);
    const s = await state(id);
    expect(s.participants).toHaveLength(1);

    // Old token is dead, new one sees the own answer
    expect((await first.live.get('/state')).status).toBe(410);
    const mine = (await (await again.live.get('/slides/11')).json()) as StudentSlideResponse;
    expect(mine.mine?.[await publicIdFor(t.current().db, id, ex.id)]?.payload).toEqual(wrongPayload(ex));
    const answers = await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM answers`;
    expect(Number(answers[0]!.n)).toBe(1);
  });

  it('a kicked student gets a token but is turned away by the live API', async () => {
    const { id } = await startCourse();
    const first = await joined();
    const pid = (await state(id)).participants[0]!.id;
    expect((await teacher.call('POST', `/api/teacher/presentations/${id}/participants/${pid}/kick`)).status).toBe(200);
    const again = await joined();
    const res = await again.live.get('/state');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'KICKED' });
    expect((await first.live.get('/state')).status).toBe(410);
    expect((await state(id)).participants).toMatchObject([{ id: pid, kicked: true }]);
  });

  it('gives each student their own participant row', async () => {
    const { id } = await startCourse();
    await joined(anna);
    await joined(ben);
    expect((await state(id)).participants.map((p) => p.name)).toEqual(['Anna Aigner', 'Ben Bauer']);
  });
});

describe('course live codes are no anonymous way in', () => {
  const anon = (path: string, body: unknown) =>
    app.request(`/api/student/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('refuses the anonymous join with USE_COURSE and creates no participant', async () => {
    const { liveCode } = await startCourse();
    const res = await anon('join', { code: liveCode, name: 'Mallory' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'USE_COURSE' });
    const n = await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM participants`;
    expect(Number(n[0]!.n)).toBe(0);
  });

  it('looks up a course live code like an unknown code', async () => {
    const { liveCode } = await startCourse();
    const res = await anon('lookup', { code: liveCode });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'CODE_NOT_FOUND' });
  });

  it('signed-in students still reach /p/:code/* with the live code', async () => {
    const { liveCode } = await startCourse();
    const j = await joined();
    expect(j.code).toBe(liveCode);
    expect((await j.live.get('/state')).status).toBe(200);
  });

  it('keeps the anonymous flow for ad-hoc presentations', async () => {
    const res = await teacher.call('POST', '/api/teacher/presentations', { deck: PILOT });
    const { liveCode } = (await res.json()) as { liveCode: string };
    expect(await (await anon('lookup', { code: liveCode })).json()).toMatchObject({ kind: 'live' });
    expect((await anon('join', { code: liveCode, name: 'Max' })).status).toBe(201);
  });
});

describe('ending a course presentation (criteria 5 and 7)', () => {
  it('keeps participants and answers, frees the code and raises unlocked_to to max_reached', async () => {
    const { id, liveCode } = await startCourse();
    const j = await joined();
    await teacher.call('POST', `/api/teacher/presentations/${id}/goto`, { slide: 11 });
    await teacher.call('POST', `/api/teacher/presentations/${id}/exercise/start`, { slide: 11 });
    const ex = deck.slides[10]!.exercises[0]!;
    await j.live.call('POST', '/answers', { slide: 11, answers: [{ exerciseId: await publicIdFor(t.current().db, id, ex.id), payload: wrongPayload(ex) }] });
    await teacher.call('POST', `/api/teacher/presentations/${id}/goto`, { slide: 14 });
    await teacher.call('POST', `/api/teacher/presentations/${id}/goto`, { slide: 5 });

    const end = await teacher.call('POST', `/api/teacher/presentations/${id}/end`, { review: 'none' });
    expect(end.status).toBe(200);

    expect(await unlockedTo()).toBe(14);
    const db = t.current().db;
    expect(await findPresentationById(db, id)).toMatchObject({ status: 'ended', liveCode: null, maxReached: 14 });
    expect(Number((await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM participants WHERE presentation_id = ${id}`)[0]!.n)).toBe(1);
    expect(Number((await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM answers`)[0]!.n)).toBe(1);

    // Students are out of the live view; joining again needs a new presentation
    expect((await j.live.get('/state')).status).toBe(410);
    expect((await join()).status).toBe(404);
    const home = await anna.get(`/api/student/courses/${COURSE_A}`);
    expect(((await home.json()) as { live: unknown; decks: { unlockedTo: number }[] }).decks[0]!.unlockedTo).toBe(14);
    expect(liveCode).toBeTruthy();
  });

  it('never lowers an unlock point the teacher set higher', async () => {
    await t.current().db`UPDATE course_decks SET unlocked_to = 20`;
    const { id } = await startCourse();
    await teacher.call('POST', `/api/teacher/presentations/${id}/end`, { review: 'none' });
    expect(await unlockedTo()).toBe(20);
  });

  it('teacher routes treat an ended course presentation as gone, never 500', async () => {
    const { id } = await startCourse();
    await teacher.call('POST', `/api/teacher/presentations/${id}/end`, { review: 'none' });
    const base = `/api/teacher/presentations/${id}`;
    const calls: [string, string, unknown?][] = [
      ['GET', base],
      ['GET', `${base}/deck`],
      ['POST', `${base}/goto`, { slide: 2 }],
      ['POST', `${base}/exercise/start`, { slide: 11 }],
      ['POST', `${base}/participants/1/kick`],
      ['POST', `${base}/end`, { review: 'none' }],
    ];
    for (const [method, p, body] of calls) {
      const res = await teacher.call(method, p, body);
      expect(res.status, `${method} ${p}`).toBe(404);
    }
    const list = (await (await teacher.call('GET', '/api/teacher/presentations')).json()) as { presentations: unknown[] };
    expect(list.presentations).toEqual([]);
    const detail = (await (await teacher.call('GET', `/api/courses/${COURSE_A}`)).json()) as CourseDetailResponse;
    expect(detail.livePresentationId).toBeNull();
    // A new presentation can start right away
    expect((await start()).status).toBe(201);
  });

  it('idle expiry ends a course presentation the same way', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, (await db<{ id: number }[]>`SELECT id FROM teachers LIMIT 1`)[0]!.id, PILOT, COURSE_A);
    await db`UPDATE presentations SET max_reached = 7 WHERE id = ${p.id}`;
    await db`UPDATE course_decks SET unlocked_to = 2`;
    expect(await expireStale(db, new Date(Date.now() + 13 * 3_600_000))).toBe(1);
    expect(await findPresentationById(db, p.id)).toMatchObject({ status: 'ended', liveCode: null });
    expect(await unlockedTo()).toBe(7);
  });

  it('ad-hoc end still deletes everything', async () => {
    const res = await teacher.call('POST', '/api/teacher/presentations', { deck: PILOT });
    const { id } = (await res.json()) as { id: number };
    await teacher.call('POST', `/api/teacher/presentations/${id}/end`, { review: 'none' });
    expect(await findPresentationById(t.current().db, id)).toBeNull();
    expect(await unlockedTo()).toBe(0);
  });
});

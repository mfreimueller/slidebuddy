import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { StudentCourseResponse, StudentMeResponse, ReviewResponse } from '../src/lib/api_types.js';
import { createPresentation } from '../src/lib/presentations.js';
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
import { signedInTeacher, useTestDb } from './helpers.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { ownDecks, seedDeck } from './deck_fixtures.js';
import { PILOT, usePilotDeck } from './live_helpers.js';

// Pilot deck (21 slides): 11 and 16 are exercises, 12 and 17 dashboards, the rest plain slides.
const t = useTestDb();
let cleanup: () => void;
let anna: TestStudentSession;
let ben: TestStudentSession;
let teacherId: number;

beforeAll(async () => {
  await usePilotDeck();
  cleanup = await useCourseRoster();
  const owner = await signedInTeacher(t.current().db, TEACHER_EMAIL, 'T');
  teacherId = owner.id;
  await ownDecks(owner);
  anna = await studentSession(t.current().db, 'anna@example.org');
  ben = await studentSession(t.current().db, 'ben@example.org');
});
afterAll(() => {
  cleanup();
});
beforeEach(async () => {
  const db = t.current().db;
  await db`DELETE FROM course_decks`;
  await db`DELETE FROM course_blocks`;
  await db`DELETE FROM presentations`;
});

const A = `/api/student/courses/${COURSE_A}`;

describe('GET /api/student/me', () => {
  it('needs a session', async () => {
    expect((await app.request('/api/student/me')).status).toBe(401);
    expect((await app.request('/api/student/me', { headers: { Authorization: 'Bearer nope' } })).status).toBe(401);
  });

  it('lists current courses first, then by year and name, with deck counts', async () => {
    const db = t.current().db;
    await assignDeck(db, COURSE_A, PILOT, 1, 13);
    await assignDeck(db, COURSE_A, 'other', 2, 0);
    await assignDeck(db, COURSE_OLD, PILOT, 1, 3);
    const body = (await (await anna.get('/api/student/me')).json()) as StudentMeResponse;
    expect(body.email).toBe('anna@example.org');
    expect(body.name).toBe('Anna Aigner');
    expect(body.courses).toEqual([
      { id: COURSE_B, name: 'AAA 3EHIF', schoolYearId: '2099/00', archived: false, live: false, deckCount: 0 },
      { id: COURSE_A, name: 'POS 3EHIF', schoolYearId: '2099/00', archived: false, live: false, deckCount: 1 },
      { id: COURSE_OLD, name: 'Old POS', schoolYearId: '2001/02', archived: true, live: false, deckCount: 1 },
    ]);
  });

  it('hides blocked courses and flags a running presentation', async () => {
    const db = t.current().db;
    await db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_B}, 'anna@example.org', ${new Date()}, 1)`;
    await createPresentation(db, teacherId, PILOT, COURSE_A);
    const body = (await (await anna.get('/api/student/me')).json()) as StudentMeResponse;
    expect(body.courses.map((c) => [c.id, c.live])).toEqual([
      [COURSE_A, true],
      [COURSE_OLD, false],
    ]);
    const benMe = (await (await ben.get('/api/student/me')).json()) as StudentMeResponse;
    expect(benMe.courses.map((c) => c.id).sort()).toEqual([COURSE_A, COURSE_FOREIGN].sort());
  });
});

describe('GET /api/student/courses/:id', () => {
  it('shows only unlocked decks in position order and skips decks missing from the repo', async () => {
    const db = t.current().db;
    await assignDeck(db, COURSE_A, 'gone', 1, 3);
    await assignDeck(db, COURSE_A, PILOT, 2, 15);
    const body = (await (await anna.get(A)).json()) as StudentCourseResponse;
    expect(body).toMatchObject({ id: COURSE_A, name: 'POS 3EHIF', subject: 'POS', schoolYearId: '2099/00', archived: false, live: null });
    expect(body.decks).toEqual([{ slug: PILOT, title: expect.any(String), unlockedTo: 15, slideCount: 25, openSlides: 11, totalOpenSlides: expect.any(Number) }]);
    await db`UPDATE course_decks SET unlocked_to = 0`;
    expect(((await (await anna.get(A)).json()) as StudentCourseResponse).decks).toEqual([]);
  });

  it('counts only slides that can be opened, with exercises before and after the unlock point', async () => {
    const db = t.current().db;
    const deck = (await getDeckStore().getDeck(PILOT))!;
    const plain = deck.slides.filter((s) => s.kind === 'slide').map((s) => s.index);
    const firstExercise = deck.slides.find((s) => s.kind === 'exercise')!.index;
    expect(plain.length).toBeLessThan(deck.slides.length);
    await assignDeck(db, COURSE_A, PILOT, 1, 1);
    const open = async (unlockedTo: number) => {
      await db`UPDATE course_decks SET unlocked_to = ${unlockedTo}`;
      const [d] = ((await (await anna.get(A)).json()) as StudentCourseResponse).decks;
      return d!;
    };
    // Unlocked right before, on and after the first exercise: the exercise and its dashboard never count.
    for (const n of [firstExercise - 1, firstExercise, firstExercise + 1, deck.slides.length]) {
      const d = await open(n);
      expect(d).toMatchObject({ unlockedTo: n, slideCount: deck.slides.length, openSlides: plain.filter((i) => i <= n).length, totalOpenSlides: plain.length });
    }
    expect((await open(deck.slides.length)).openSlides).toBe(plain.length);
  });

  it('has nothing to open when only an exercise is unlocked', async () => {
    const db = t.current().db;
    const mc = { type: 'mc', title: 'Pick', question: 'Q?', options: ['a', 'b'], correctIndex: 1 };
    const md = ['---\nmarp: true\ntitle: Ex first\n---\n\n```exercise\n' + JSON.stringify(mc) + '\n```', '# Plain', '# Last'].join('\n\n---\n\n');
    await seedDeck('ex-first', md); // 1 exercise, 2 its dashboard, 3 and 4 plain
    await assignDeck(db, COURSE_A, 'ex-first', 1, 2);
    const deckOf = async () => ((await (await anna.get(A)).json()) as StudentCourseResponse).decks[0]!;
    expect(await deckOf()).toMatchObject({ unlockedTo: 2, slideCount: 4, openSlides: 0, totalOpenSlides: 2 });
    await db`UPDATE course_decks SET unlocked_to = 3`;
    expect(await deckOf()).toMatchObject({ openSlides: 1, totalOpenSlides: 2 });
  });

  it('answers 404 for a foreign or unknown course and 403 REVOKED for a blocked student', async () => {
    expect((await anna.get(`/api/student/courses/${COURSE_FOREIGN}`)).status).toBe(404);
    expect((await anna.get('/api/student/courses/nope')).status).toBe(404);
    await t.current().db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_A}, 'anna@example.org', ${new Date()}, 1)`;
    const res = await anna.get(A);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'REVOKED' });
    expect((await ben.get(A)).status).toBe(200);
  });
});

describe('review of a course deck (criterion 4)', () => {
  const deckUrl = `${A}/decks/${PILOT}`;

  it('serves plain and exercise slides up to unlockedTo, never dashboards', async () => {
    // The fixture deck has two exercise slides (11 and 13, each followed by its dashboard).
    await assignDeck(t.current().db, COURSE_A, PILOT, 1, 15);
    const body = (await (await anna.get(deckUrl)).json()) as ReviewResponse;
    expect(body.maxSlide).toBe(15);
    expect(body.slides.map((s) => s.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15]);
    expect(body.css).not.toBe('');
    // The solution travels in `solutions` only, never inside the exercises.
    for (const sl of body.slides) if (sl.kind === 'exercise') expect(JSON.stringify(sl.exercises)).not.toContain('correctIndex');

    for (const i of [1, 10, 11, 13, 15]) expect((await anna.get(`${deckUrl}/slides/${i}`)).status).toBe(200);
    // dashboards (12, 14) and beyond the unlock point (16, 18)
    for (const i of [12, 14, 16, 18]) {
      const res = await anna.get(`${deckUrl}/slides/${i}`);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: 'SLIDE_LOCKED' });
    }
    expect((await anna.get(`${deckUrl}/slides/99`)).status).toBe(404);
    expect((await anna.get(`${deckUrl}/slides/x`)).status).toBe(404);
    const slide = (await (await anna.get(`${deckUrl}/slides/2`)).json()) as { index: number; kind: string; html: string };
    expect(slide).toMatchObject({ index: 2, kind: 'slide' });

    const css = await anna.get(`${deckUrl}/deck-css`);
    expect(css.status).toBe(200);
    expect(css.headers.get('Content-Type')).toContain('text/css');
  });

  it('answers 404 when the deck is not unlocked, not assigned or the course is not theirs', async () => {
    const db = t.current().db;
    await assignDeck(db, COURSE_A, PILOT, 1, 0);
    for (const suffix of ['', '/slides/1', '/deck-css', '/assets/meme.jpg']) {
      expect((await anna.get(deckUrl + suffix)).status).toBe(404);
    }
    expect((await anna.get(`${A}/decks/unassigned`)).status).toBe(404);
    await db`UPDATE course_decks SET unlocked_to = 3`;
    expect((await anna.get(`/api/student/courses/${COURSE_FOREIGN}/decks/${PILOT}`)).status).toBe(404);
    expect((await anna.get(`/api/student/courses/${COURSE_B}/decks/${PILOT}`)).status).toBe(404); // not assigned there
    expect((await app.request(deckUrl)).status).toBe(401);
  });

  it('serves deck images only for decks the student may review', async () => {
    const db = t.current().db;
    await assignDeck(db, COURSE_A, PILOT, 1, 3);
    const res = await anna.get(`${deckUrl}/assets/meme.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect((await anna.get(`${deckUrl}/assets/deck.md`)).status).toBe(404);
    expect((await anna.get(`${deckUrl}/assets/..%2Fx.png`)).status).toBe(404);
    expect((await app.request(`${deckUrl}/assets/meme.jpg`)).status).toBe(401);
    await db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_A}, 'anna@example.org', ${new Date()}, 1)`;
    expect((await anna.get(`${deckUrl}/assets/meme.jpg`)).status).toBe(403);
  });

  it('serves the current deck of an archived course', async () => {
    await assignDeck(t.current().db, COURSE_OLD, PILOT, 1, 3);
    const body = (await (await anna.get(`/api/student/courses/${COURSE_OLD}/decks/${PILOT}`)).json()) as ReviewResponse;
    expect(body.slides.map((s) => s.index)).toEqual([1, 2, 3]);
  });
});

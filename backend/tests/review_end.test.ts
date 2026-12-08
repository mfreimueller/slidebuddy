import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { EndPresentationResponse, ReviewCodeListItem, ReviewResponse } from '../src/lib/api_types.js';
import type { RenderedDeck } from '../src/lib/decks/parse.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';
import { useTestDb, type TestTeacher } from './helpers.js';
import { raw } from '../src/db/sql.js';
import { PILOT, joinAs, newTeacher, publicIdFor, sharePilot, startPresentation, usePilotDeck, wrongPayload } from './live_helpers.js';

const t = useTestDb();
let deck: RenderedDeck;
let teacher: TestTeacher;
let other: TestTeacher;

beforeAll(async () => {
  await usePilotDeck();
  // Review codes serve the current revision (not the snapshot the presentation ran on).
  deck = (await getDeckStore().getDeck(PILOT))!;
  teacher = await newTeacher(t.current().db, 'end-a@example.com');
  other = await newTeacher(t.current().db, 'end-b@example.com');
  await sharePilot(teacher, other);
});

beforeEach(() => resetRateLimits());

const review = (code: string, ip = '198.51.100.1') => app.request(`/api/review/${code}`, { headers: { 'X-Forwarded-For': ip } });

async function endAt(slide: number, body: unknown) {
  const { id, liveCode } = await startPresentation(teacher);
  const base = `/api/teacher/presentations/${id}`;
  expect((await teacher.call('POST', `${base}/goto`, { slide })).status).toBe(200);
  const student = await joinAs(liveCode, 'Anna Huber');
  const res = await teacher.call('POST', `${base}/end`, body);
  return { id, liveCode, base, student, res };
}

const reviewable = (maxSlide: number) =>
  deck.slides.filter((s) => s.kind !== 'dashboard' && s.index <= maxSlide).map((s) => s.index);

describe('end presentation (spec criterion 6)', () => {
  it("'current' returns a review code up to the slide the teacher is on, with exercise slides (self-study), without dashboards", async () => {
    const exercise = deck.slides.find((s) => s.kind === 'exercise')!.index;
    // One slide past the first exercise and its dashboard.
    const at = exercise + 3;
    const { res } = await endAt(at, { review: 'current', label: 'Class 3A' });
    expect(res.status).toBe(200);
    const { reviewCode } = (await res.json()) as EndPresentationResponse;
    expect(reviewCode).toEqual({ code: expect.stringMatching(/^[A-Z0-9]{6}$/), maxSlide: at });

    const r = await review(reviewCode!.code);
    expect(r.status).toBe(200);
    const body = (await r.json()) as ReviewResponse;
    expect(body).toMatchObject({ title: deck.title, maxSlide: at, css: deck.css });
    expect(body.slides.map((s) => s.index)).toEqual(reviewable(at));
    expect(body.slides.map((s) => s.index)).toContain(exercise);
    expect(body.slides.map((s) => s.index)).not.toContain(exercise + 1); // its dashboard
    expect(body.slides.every((s) => s.html !== '')).toBe(true);
    expect(body.slides.map((s) => s.html)).toEqual(reviewable(at).map((i) => deck.slides[i - 1]!.html));

    // The same code works for the student lookup but cannot be used to join.
    const lookup = await app.request('/api/student/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: reviewCode!.code }),
    });
    expect(await lookup.json()).toEqual({ kind: 'review', title: deck.title, maxSlide: at });
    const join = await app.request('/api/student/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: reviewCode!.code, name: 'Anna' }),
    });
    expect(join.status).toBe(400);
    expect(await join.json()).toMatchObject({ error: 'USE_REVIEW' });
  });

  it("'current' on an exercise slide includes that slide", async () => {
    const exercise = deck.slides.find((s) => s.kind === 'exercise')!.index;
    const { res } = await endAt(exercise, { review: 'current' });
    const { reviewCode } = (await res.json()) as EndPresentationResponse;
    expect(reviewCode!.maxSlide).toBe(exercise);
    const body = (await (await review(reviewCode!.code)).json()) as ReviewResponse;
    expect(body.slides.map((s) => s.index)).toEqual(range(1, exercise));
  });

  it("'all' covers the whole deck minus dashboard slides; 'none' makes no code", async () => {
    const all = await endAt(3, { review: 'all' });
    const { reviewCode } = (await all.res.json()) as EndPresentationResponse;
    expect(reviewCode!.maxSlide).toBe(deck.slides.length);
    const body = (await (await review(reviewCode!.code)).json()) as ReviewResponse;
    expect(body.slides.map((s) => s.index)).toEqual(reviewable(deck.slides.length));

    const none = await endAt(3, { review: 'none' });
    expect(await none.res.json()).toEqual({ reviewCode: null });
  });

  it('deletes participants, runs and answers and tells students the presentation is over', async () => {
    const { id, liveCode, base, student, res } = await endAt(2, { review: 'none' });
    expect(res.status).toBe(200);
    expect((await teacher.call('GET', base)).status).toBe(404);
    const state = await student.get('/state');
    expect(state.status).toBe(410);
    expect(await state.json()).toMatchObject({ error: 'PRESENTATION_ENDED' });
    expect((await student.get('/slides/1')).status).toBe(410);

    const db = t.current().db;
    for (const table of ['participants', 'exercise_runs']) {
      const rows = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM ${raw(table)} WHERE presentation_id = ${id}`;
      expect(Number(rows[0]!.n)).toBe(0);
    }
    const lookup = await app.request('/api/student/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: liveCode }),
    });
    expect(lookup.status).toBe(404);
    // Ending twice is a 404, not a crash.
    expect((await teacher.call('POST', `${base}/end`, { review: 'none' })).status).toBe(404);
  });

  it('removes answers together with the presentation', async () => {
    const slide = deck.slides.find((s) => s.kind === 'exercise')!.index;
    const { id, liveCode } = await startPresentation(teacher);
    const base = `/api/teacher/presentations/${id}`;
    const student = await joinAs(liveCode, 'Ben');
    await teacher.call('POST', `${base}/goto`, { slide });
    await teacher.call('POST', `${base}/exercise/start`, { slide });
    const ex = deck.slides[slide - 1]!.exercises[0]!;
    const answered = await student.call('POST', '/answers', {
      slide,
      answers: [{ exerciseId: await publicIdFor(t.current().db, id, ex.id), payload: wrongPayload(ex) }],
    });
    expect(answered.status).toBe(200);
    const db = t.current().db;
    const before = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM answers a JOIN participants p ON p.id = a.participant_id WHERE p.presentation_id = ${id}`;
    expect(Number(before[0]!.n)).toBe(1);
    await teacher.call('POST', `${base}/end`, { review: 'none' });
    const after = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM answers`;
    expect(Number(after[0]!.n)).toBe(0);
  });

  it('validates the body and only lets the owner end it', async () => {
    const { id } = await startPresentation(teacher);
    const base = `/api/teacher/presentations/${id}`;
    expect((await teacher.call('POST', `${base}/end`, { review: 'some' })).status).toBe(400);
    expect((await teacher.call('POST', `${base}/end`, {})).status).toBe(400);
    expect((await other.call('POST', `${base}/end`, { review: 'all' })).status).toBe(404);
    expect((await teacher.call('GET', base)).status).toBe(200);
  });
});

describe('review codes', () => {
  it('lists with deck titles, revokes, and revoked codes look unknown', async () => {
    const { res } = await endAt(4, { review: 'current', label: 'Monday' });
    const { reviewCode } = (await res.json()) as EndPresentationResponse;

    const list = (await (await teacher.call('GET', '/api/teacher/review-codes')).json()) as ReviewCodeListItem[];
    const mine = list.find((r) => r.code === reviewCode!.code)!;
    expect(mine).toMatchObject({ deckSlug: PILOT, deckTitle: deck.title, maxSlide: 4, label: 'Monday', revokedAt: null });
    const otherList = (await (await other.call('GET', '/api/teacher/review-codes')).json()) as ReviewCodeListItem[];
    expect(otherList.map((r) => r.id)).not.toContain(mine.id);

    // Not yours: 404 and still alive.
    expect((await other.call('DELETE', `/api/teacher/review-codes/${mine.id}`)).status).toBe(404);
    expect((await review(reviewCode!.code)).status).toBe(200);

    expect((await teacher.call('DELETE', `/api/teacher/review-codes/${mine.id}`)).status).toBe(200);
    const gone = await review(reviewCode!.code);
    expect(gone.status).toBe(404);
    expect(await gone.json()).toMatchObject({ error: 'CODE_NOT_FOUND' });
    const lookup = await app.request('/api/student/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: reviewCode!.code }),
    });
    expect(lookup.status).toBe(404);
    const after = (await (await teacher.call('GET', '/api/teacher/review-codes')).json()) as ReviewCodeListItem[];
    expect(after.find((r) => r.id === mine.id)!.revokedAt).not.toBeNull();
    expect((await teacher.call('DELETE', '/api/teacher/review-codes/999999')).status).toBe(404);
  });

  it('needs sign-in for the list but not for the review itself', async () => {
    expect((await app.request('/api/teacher/review-codes')).status).toBe(401);
    expect((await review('ZZZZZZ')).status).toBe(404);
    expect((await review('nonsense')).status).toBe(404);
  });

  it('rate-limits wrong review codes like the lookup', async () => {
    for (let i = 0; i < 300; i++) await review('ZZZZZZ', '198.51.100.9');
    expect((await review('ZZZZZZ', '198.51.100.9')).status).toBe(429);
    expect((await review('ZZZZZZ', '198.51.100.8')).status).toBe(404);
  });
});

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

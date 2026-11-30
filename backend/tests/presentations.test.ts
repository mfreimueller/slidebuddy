import { describe, it, expect, beforeAll } from 'vitest';
import { CODE_LENGTH, codeTaken } from '../src/lib/access_code.js';
import {
  IDLE_EXPIRY_MS,
  createPresentation,
  endPresentation,
  expireStale,
  findByLiveCode,
  findForTeacher,
  findPresentationById,
  goto,
  listForTeacher,
  requireForTeacher,
  touch,
} from '../src/lib/presentations.js';
import { joinPresentation } from '../src/lib/participants.js';
import { startRun, upsertAnswer } from '../src/lib/answers.js';
import { addTeacher } from '../src/lib/teachers.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();
let teacherId: number;
let otherTeacherId: number;

beforeAll(async () => {
  const db = t.current().db;
  teacherId = (await addTeacher(db, 'a@example.com', 'A')).teacher.id;
  otherTeacherId = (await addTeacher(db, 'b@example.com', 'B')).teacher.id;
});

describe('createPresentation', () => {
  it('starts on slide 1 with rev 1 and a fresh code', async () => {
    const p = await createPresentation(t.current().db, teacherId, 'tdd-first');
    expect(p).toMatchObject({ deckSlug: 'tdd-first', currentSlide: 1, maxReached: 1, rev: 1, status: 'live' });
    expect(p.liveCode).toHaveLength(CODE_LENGTH);
    expect(await findPresentationById(t.current().db, p.id)).toEqual(p);
  });

  it('finds by live code and scopes teacher lookups to the owner', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, teacherId, 'a-deck');
    expect((await findByLiveCode(db, p.liveCode!))?.id).toBe(p.id);
    expect(await findByLiveCode(db, 'ZZZZZZ')).toBeNull();
    expect((await findForTeacher(db, teacherId, p.id))?.id).toBe(p.id);
    expect(await findForTeacher(db, otherTeacherId, p.id)).toBeNull();
    await expect(requireForTeacher(db, otherTeacherId, p.id)).rejects.toMatchObject({ status: 404 });
    expect((await listForTeacher(db, teacherId)).map((x) => x.id)).toContain(p.id);
    expect((await listForTeacher(db, otherTeacherId)).map((x) => x.id)).not.toContain(p.id);
  });
});

describe('goto', () => {
  it('moves the slide, raises max_reached and bumps rev every time', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, teacherId, 'goto');
    const a = await goto(db, p.id, 5);
    expect(a).toMatchObject({ currentSlide: 5, maxReached: 5, rev: 2 });
    const b = await goto(db, p.id, 3);
    expect(b).toMatchObject({ currentSlide: 3, maxReached: 5, rev: 3 });
    const c = await goto(db, p.id, 3);
    expect(c!.rev).toBe(4);
    const d = await goto(db, p.id, 9);
    expect(d).toMatchObject({ currentSlide: 9, maxReached: 9 });
  });

  it('max_reached never decreases, even across many random moves', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, teacherId, 'goto-random');
    let max = 1;
    for (const slide of [4, 2, 7, 1, 6, 7, 3]) {
      max = Math.max(max, slide);
      const after = await goto(db, p.id, slide);
      expect(after!.maxReached).toBe(max);
    }
  });

  it('rejects invalid slides and reports missing presentations', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, teacherId, 'goto-bad');
    await expect(goto(db, p.id, 0)).rejects.toMatchObject({ status: 400 });
    await expect(goto(db, p.id, 1.5)).rejects.toMatchObject({ status: 400 });
    expect(await goto(db, 999_999, 2)).toBeNull();
    expect((await findPresentationById(db, p.id))!.rev).toBe(1);
  });
});

describe('end and expiry', () => {
  it('ending deletes the presentation and cascades participants, runs and answers', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, teacherId, 'ending');
    const who = await joinPresentation(db, p.id, 'Anna');
    const run = await startRun(db, p.id, 2);
    await upsertAnswer(db, run.id, who.id, 'ex1', { type: 'mc', choice: 0 }, 1);

    expect(await endPresentation(db, p.id)).toBe(true);
    expect(await findPresentationById(db, p.id)).toBeNull();
    const left = await db<{ n: number }[]>`
      SELECT (SELECT COUNT(*) FROM participants WHERE presentation_id = ${p.id})
           + (SELECT COUNT(*) FROM exercise_runs WHERE presentation_id = ${p.id})
           + (SELECT COUNT(*) FROM answers WHERE run_id = ${run.id}) AS n
    `;
    expect(Number(left[0]!.n)).toBe(0);
    expect(await endPresentation(db, p.id)).toBe(false);
  });

  it('expires presentations idle for more than 12 h and keeps active ones', async () => {
    const db = t.current().db;
    const stale = await createPresentation(db, teacherId, 'stale');
    const fresh = await createPresentation(db, teacherId, 'fresh');
    const touched = await createPresentation(db, teacherId, 'touched');
    const now = new Date();
    await touch(db, stale.id, new Date(now.getTime() - IDLE_EXPIRY_MS - 60_000));
    await touch(db, fresh.id, new Date(now.getTime() - IDLE_EXPIRY_MS + 60_000));
    await touch(db, touched.id, new Date(now.getTime() - IDLE_EXPIRY_MS - 60_000));
    await touch(db, touched.id, now); // activity restarts the clock

    const removed = await expireStale(db, now);
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(await findPresentationById(db, stale.id)).toBeNull();
    expect(await findPresentationById(db, fresh.id)).not.toBeNull();
    expect(await findPresentationById(db, touched.id)).not.toBeNull();
  });
});

describe('course presentations', () => {
  it('ending keeps participants, runs and answers and frees the code', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, teacherId, 'course-end', 'c0000000-0000-4000-8000-000000000001');
    expect(p.courseId).toBe('c0000000-0000-4000-8000-000000000001');
    const who = await joinPresentation(db, p.id, 'Anna');
    const run = await startRun(db, p.id, 2);
    await upsertAnswer(db, run.id, who.id, 'ex1', { type: 'mc', choice: 0 }, 1);
    const code = p.liveCode!;
    expect(await codeTaken(db, code)).toBe(true);

    expect(await endPresentation(db, p.id)).toBe(true);
    const ended = await findPresentationById(db, p.id);
    expect(ended).toMatchObject({ status: 'ended', liveCode: null, rev: 3 });
    expect(ended!.endedAt).not.toBeNull();
    const kept = await db<{ n: number }[]>`
      SELECT (SELECT COUNT(*) FROM participants WHERE presentation_id = ${p.id})
           + (SELECT COUNT(*) FROM exercise_runs WHERE presentation_id = ${p.id})
           + (SELECT COUNT(*) FROM answers WHERE run_id = ${run.id}) AS n
    `;
    expect(Number(kept[0]!.n)).toBe(3);
    expect(await endPresentation(db, p.id)).toBe(false); // already ended

    // The code is free: lookups ignore the ended row and another presentation can take it.
    expect(await codeTaken(db, code)).toBe(false);
    expect(await findByLiveCode(db, code)).toBeNull();
    const now = new Date();
    await db`INSERT INTO presentations (teacher_id, deck_slug, live_code, secret, started_at, last_activity_at)
             VALUES (${teacherId}, 'reuse', ${code}, ${'0'.repeat(64)}, ${now}, ${now})`;
    expect((await findByLiveCode(db, code))?.deckSlug).toBe('reuse');
  });

  it('findByLiveCode ignores ended rows even if a code were still set', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, teacherId, 'ghost', 'c0000000-0000-4000-8000-000000000002');
    await db`UPDATE presentations SET status = 'ended' WHERE id = ${p.id}`;
    expect(await findByLiveCode(db, p.liveCode!)).toBeNull();
    expect((await listForTeacher(db, teacherId)).map((x) => x.id)).not.toContain(p.id);
  });

  it('ad-hoc presentations still cascade on end', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, teacherId, 'adhoc-end');
    expect(p.courseId).toBeNull();
    await joinPresentation(db, p.id, 'Ben');
    expect(await endPresentation(db, p.id)).toBe(true);
    expect(await findPresentationById(db, p.id)).toBeNull();
  });

  it('expireStale ends idle course presentations and deletes idle ad-hoc ones', async () => {
    const db = t.current().db;
    const adhoc = await createPresentation(db, teacherId, 'idle-adhoc');
    const course = await createPresentation(db, teacherId, 'idle-course', 'c0000000-0000-4000-8000-000000000003');
    const freshCourse = await createPresentation(db, teacherId, 'fresh-course', 'c0000000-0000-4000-8000-000000000003');
    await joinPresentation(db, course.id, 'Cy');
    const now = new Date();
    const old = new Date(now.getTime() - IDLE_EXPIRY_MS - 60_000);
    await touch(db, adhoc.id, old);
    await touch(db, course.id, old);

    expect(await expireStale(db, now)).toBeGreaterThanOrEqual(2);
    expect(await findPresentationById(db, adhoc.id)).toBeNull();
    expect(await findPresentationById(db, course.id)).toMatchObject({ status: 'ended', liveCode: null });
    expect(await findPresentationById(db, freshCourse.id)).toMatchObject({ status: 'live' });
    const left = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM participants WHERE presentation_id = ${course.id}`;
    expect(Number(left[0]!.n)).toBe(1);
    // Already ended rows are not touched again.
    expect(await expireStale(db, now)).toBe(0);
  });

  it('codeTaken sees course codes', async () => {
    const db = t.current().db;
    expect(await codeTaken(db, 'K7Q2MF')).toBe(false);
    await db`INSERT INTO course_codes (course_id, code, created_at) VALUES ('c0000000-0000-4000-8000-000000000004', 'K7Q2MF', ${new Date()})`;
    expect(await codeTaken(db, 'K7Q2MF')).toBe(true);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { ReviewResponse, StudentCourseResponse } from '../src/lib/api_types.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { createReviewCode } from '../src/lib/review_codes.js';
import { COURSE_A, TEACHER_EMAIL, assignDeck, studentSession, useCourseRoster, type TestStudentSession } from './course_fixtures.js';
import { seedDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb } from './helpers.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';

// Spec self-study: review shows unlocked exercise slides with exercises and solutions.
const t = useTestDb();
let cleanup: () => void;
let anna: TestStudentSession;
let teacherId: number;

const ex = (o: object) => '```exercise\n' + JSON.stringify(o) + '\n```';
const mc = { type: 'mc', title: 'Pick', question: 'Q?', options: ['a', 'b', 'c'], correctIndex: 2 };
const text = { type: 'text', title: 'Name', prompt: 'P?', accepted: ['Foo', 'bar'], caseSensitive: true };
const textPlain = { type: 'text', title: 'Name', prompt: 'P?', accepted: ['Foo'] };
const parsons = {
  type: 'parsons',
  title: 'Order',
  solution: [{ code: 'if x:' }, { code: 'go()', indent: 1 }, { code: 'go()', indent: 1 }],
  redHerrings: [{ code: 'stop()', indent: 1 }],
};
const open = { type: 'open', title: 'Think', prompt: 'Why?' };
// 1-4 plain, 5 mc (6 dashboard), 7-8 plain, 9 text (10), 11 parsons (12), 13 open (14), 15 plain, 16 plain text (17)
const parts = ['# S1', '# S2', '# S3', '# S4', ex(mc), '# S7', '# S8', ex(text), ex(parsons), ex(open), '# S15', ex(textPlain)];
const slug = 'self-study';
const url = `/api/student/courses/${COURSE_A}/decks/${slug}`;

beforeAll(async () => {
  cleanup = await useCourseRoster();
  const owner = await signedInTeacher(t.current().db, TEACHER_EMAIL, 'T');
  teacherId = owner.id;
  await seedDeck(slug, `---\nmarp: true\ntitle: Self study\n---\n\n${parts.join('\n\n---\n\n')}\n`, [], `decks/${slug}`, teacherId);
  anna = await studentSession(t.current().db, 'anna@example.org');
});
afterAll(() => cleanup());

const body = async (res: Response) => (await res.json()) as ReviewResponse;

describe('course deck review with exercises', () => {
  it('lists the exercise with exercises and solutions, and never dashboards or exercises beyond the unlock point', async () => {
    await t.current().db`DELETE FROM course_decks`;
    await assignDeck(t.current().db, COURSE_A, slug, 1, 8);
    const review = await body(await anna.get(url));
    expect(review.slides.map((s) => [s.index, s.kind])).toEqual([
      [1, 'slide'], [2, 'slide'], [3, 'slide'], [4, 'slide'], [5, 'exercise'], [7, 'slide'], [8, 'slide'],
    ]);
    const exercise = review.slides.find((s) => s.index === 5)!;
    if (exercise.kind !== 'exercise') throw new Error('expected an exercise slide');
    expect(exercise.exercises).toHaveLength(1);
    const pub = exercise.exercises[0]!;
    expect(pub).toMatchObject({ type: 'mc', title: 'Pick', options: ['a', 'b', 'c'] });
    expect(exercise.solutions).toEqual({ [pub.id]: { type: 'mc', correctIndex: 2 } });
    expect(JSON.stringify(exercise.exercises)).not.toContain('correctIndex');
    // plain slides carry no exercise fields
    expect(review.slides[0]).not.toHaveProperty('solutions');

    // The per-slide endpoint is consistent with the list.
    const single = (await (await anna.get(`${url}/slides/5`)).json()) as Record<string, unknown>;
    expect(single).toMatchObject({ index: 5, kind: 'exercise', exercises: exercise.exercises, solutions: exercise.solutions });
    // Dashboard and the exercise beyond the unlock point are locked.
    for (const i of [6, 9, 10]) expect((await anna.get(`${url}/slides/${i}`)).status).toBe(403);
    expect(((await (await anna.get(`${url}/slides/2`)).json()) as Record<string, unknown>)).not.toHaveProperty('solutions');
  });

  it('keeps ids stable between requests and does not count exercises in openSlides / totalOpenSlides', async () => {
    const a = await body(await anna.get(url));
    const b = await body(await anna.get(url));
    expect(a).toEqual(b);
    const course = (await (await anna.get(`/api/student/courses/${COURSE_A}`)).json()) as StudentCourseResponse;
    // plain slides up to 8: 1-4, 7, 8; in total: 1-4, 7, 8, 15
    expect(course.decks[0]).toMatchObject({ slug, unlockedTo: 8, openSlides: 6, totalOpenSlides: 7 });
  });

  it('serves every exercise type: text with caseSensitive, parsons order through public line ids, open without solution', async () => {
    await t.current().db`UPDATE course_decks SET unlocked_to = 13`;
    const review = await body(await anna.get(url));
    const exercises = review.slides.flatMap((s) => (s.kind === 'exercise' ? [s] : []));
    expect(exercises.map((s) => s.index)).toEqual([5, 9, 11, 13]);
    const [, textSlide, parsonsSlide, openSlide] = exercises as [unknown, ...typeof exercises] as [unknown, (typeof exercises)[number], (typeof exercises)[number], (typeof exercises)[number]];

    expect(textSlide.solutions[textSlide.exercises[0]!.id]).toEqual({ type: 'text', accepted: ['Foo', 'bar'], caseSensitive: true });
    expect(JSON.stringify(textSlide.exercises)).not.toContain('accepted');

    const p = parsonsSlide.exercises[0]!;
    const sol = parsonsSlide.solutions[p.id]!;
    if (p.type !== 'parsons' || sol.type !== 'parsons') throw new Error('expected parsons');
    expect(p.lines).toHaveLength(4);
    const byId = new Map(p.lines.map((l) => [l.id, l]));
    expect(sol.order.map((id) => [byId.get(id)!.code, byId.get(id)!.indent])).toEqual([['if x:', 0], ['go()', 1], ['go()', 1]]);
    expect(new Set(sol.order).size).toBe(3);

    expect(openSlide.exercises[0]).toMatchObject({ type: 'open' });
    expect(openSlide.solutions).toEqual({});
  });

  it('omits caseSensitive when the exercise does not set it', async () => {
    await t.current().db`UPDATE course_decks SET unlocked_to = 17`;
    const review = await body(await anna.get(url));
    const last = review.slides.at(-1)!;
    if (last.kind !== 'exercise') throw new Error('expected an exercise slide');
    expect(Object.values(last.solutions)).toEqual([{ type: 'text', accepted: ['Foo'] }]);
  });
});

describe('review code with exercises', () => {
  it('includes the exercise with its solution, but not dashboards or exercises beyond maxSlide', async () => {
    resetRateLimits();
    const db = t.current().db;
    const rc = await createReviewCode(db, teacherId, slug, 8);
    const res = await app.request(`/api/review/${rc.code}`, { headers: { 'X-Forwarded-For': '198.51.100.7' } });
    expect(res.status).toBe(200);
    const review = await body(res);
    expect(review.slides.map((s) => [s.index, s.kind])).toEqual([
      [1, 'slide'], [2, 'slide'], [3, 'slide'], [4, 'slide'], [5, 'exercise'], [7, 'slide'], [8, 'slide'],
    ]);
    const exercise = review.slides.find((s) => s.kind === 'exercise')!;
    if (exercise.kind !== 'exercise') throw new Error('unreachable');
    expect(exercise.solutions[exercise.exercises[0]!.id]).toEqual({ type: 'mc', correctIndex: 2 });
    // The id is keyed per source: the same deck through a course gives other public ids.
    await t.current().db`DELETE FROM course_decks`;
    await assignDeck(db, COURSE_A, slug, 1, 8);
    const viaCourse = (await body(await anna.get(url))).slides.find((s) => s.kind === 'exercise')!;
    if (viaCourse.kind !== 'exercise') throw new Error('unreachable');
    expect(viaCourse.exercises[0]!.id).not.toBe(exercise.exercises[0]!.id);
    expect((await getDeckStore().getDeck(slug))!.slides[4]!.kind).toBe('exercise');
  });
});

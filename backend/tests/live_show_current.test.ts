import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CourseDetailResponse, CourseJoinResponse, TeacherPresentationState } from '../src/lib/api_types.js';
import { COURSE_A, COURSE_FOREIGN, COURSE_OLD, TEACHER_EMAIL, assignDeck, studentSession, useCourseRoster } from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { PILOT, studentFor, usePilotDeck } from './live_helpers.js';

// Per-course switch "students see the current slide" (docs/spec-self-study-and-live-current.md §2).
const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let other: TestTeacher;

beforeAll(async () => {
  await usePilotDeck();
  cleanup = await useCourseRoster();
  const db = t.current().db;
  teacher = await signedInTeacher(db, TEACHER_EMAIL, 'T');
  other = await signedInTeacher(db, 'other@example.org', 'O');
});
afterAll(() => cleanup());
beforeEach(async () => {
  const db = t.current().db;
  await db`DELETE FROM presentations`;
  await db`DELETE FROM course_decks`;
  await db`DELETE FROM course_blocks`;
  await db`UPDATE course_codes SET live_show_current = 0`;
  await assignDeck(db, COURSE_A, PILOT, 1, 0);
});

const put = (enabled: unknown, courseId = COURSE_A, who = teacher) =>
  who.call('PUT', `/api/courses/${courseId}/live/show-current`, { enabled });
const detail = async () =>
  ((await (await teacher.call('GET', `/api/courses/${COURSE_A}`)).json()) as CourseDetailResponse).liveShowCurrent;
const state = async (id: number) =>
  (await (await teacher.call('GET', `/api/teacher/presentations/${id}`)).json()) as TeacherPresentationState;
const goto = (id: number, slide: number) => teacher.call('POST', `/api/teacher/presentations/${id}/goto`, { slide });

describe('PUT /api/courses/:id/live/show-current', () => {
  it('persists the switch, default off', async () => {
    expect(await detail()).toBe(false);
    expect((await put(true)).status).toBe(204);
    expect(await detail()).toBe(true);
    expect((await put(false)).status).toBe(204);
    expect(await detail()).toBe(false);
  });

  it('409 for an archived course, 404 for a non-course teacher, 400 for a non-boolean', async () => {
    expect((await put(true, COURSE_OLD)).status).toBe(409);
    expect((await put(true, COURSE_A, other)).status).toBe(404);
    expect((await put(true, COURSE_FOREIGN)).status).toBe(404);
    expect((await put('yes')).status).toBe(400);
    expect((await put(undefined)).status).toBe(400);
    expect(await detail()).toBe(false);
  });
});

describe('live visibility with the switch', () => {
  async function liveStudent() {
    const started = await teacher.call('POST', `/api/courses/${COURSE_A}/presentations`, { slug: PILOT });
    expect(started.status).toBe(201);
    const { id } = (await started.json()) as { id: number };
    const anna = await studentSession(t.current().db, 'anna@example.org');
    const joined = await anna.call('POST', `/api/student/courses/${COURSE_A}/live/join`);
    expect(joined.status).toBe(201);
    const { code, token } = (await joined.json()) as CourseJoinResponse;
    return { id, live: studentFor(code, token) };
  }

  it('the student sees the current slide only with the switch on; the presenter view agrees', async () => {
    const { id, live } = await liveStudent();
    await goto(id, 3);
    const visible = async () => ((await (await live.get('/state')).json()) as { visible: number[] }).visible;

    expect((await live.get('/slides/3')).status).toBe(403);
    expect(await visible()).toEqual([1, 2]);
    expect((await state(id)).studentVisible).toEqual([1, 2]);

    expect((await put(true)).status).toBe(204);
    expect((await live.get('/slides/3')).status).toBe(200);
    expect((await live.get('/slides/4')).status).toBe(403);
    expect(await visible()).toEqual([1, 2, 3]);
    expect((await state(id)).studentVisible).toEqual([1, 2, 3]);

    expect((await put(false)).status).toBe(204);
    expect((await live.get('/slides/3')).status).toBe(403);
    expect((await state(id)).studentVisible).toEqual([1, 2]);
  });

  it('a presentation without a course never shows the current slide', async () => {
    await put(true);
    const res = await teacher.call('POST', '/api/teacher/presentations', { deck: PILOT });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: number };
    await goto(id, 3);
    expect((await state(id)).studentVisible).toEqual([1, 2]);
  });
});

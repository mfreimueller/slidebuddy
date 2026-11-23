import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { app } from '../src/app.js';
import { parsonsLines, exerciseSeed } from '../src/lib/grading.js';
import type { ParsonsExercise } from '../src/lib/exercises.js';
import { resetFailureLimits } from '../src/lib/rate_limit.js';
import { useTestDb, signedInTeacher, type TestTeacher } from './helpers.js';

const t = useTestDb();
let teacher: TestTeacher;

beforeAll(async () => {
  teacher = await signedInTeacher(t.current().db, 'teacher@school.edu', 'Teacher');
});
beforeEach(() => {
  resetFailureLimits();
});

const post = (path: string, body: unknown, token?: string) =>
  app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
const get = (path: string, token?: string) =>
  app.request(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

const mc = {
  type: 'mc',
  title: 'Loop range',
  question: 'Which line prints 0, 1, 2?',
  options: ['for i in range(3):', 'for i in range(1, 3):'],
  correctIndex: 0,
};
const text = { type: 'text', title: 'HTTP verb', prompt: 'Which verb creates a resource?', accepted: ['POST'] };
const parsons = {
  type: 'parsons',
  title: 'Sum',
  description: 'Sum 1..n',
  solution: [
    { code: 'n = int(input())', indent: 0 },
    { code: 'total = 0', indent: 0 },
    { code: 'print(total)', indent: 0 },
  ],
  redHerrings: [{ code: 'print(n)', indent: 0 }],
};

interface Room {
  id: number;
  code: string;
  exercises: { id: string; type: string }[];
}

async function runningRoom(): Promise<Room> {
  const setRes = await teacher.call('POST', '/api/teacher/sets', { title: 'Loops', nameMode: 'anonymous' });
  const { set } = (await setRes.json()) as { set: { id: number } };
  await teacher.call('POST', `/api/teacher/sets/${set.id}/import`, { exercises: [mc, text, parsons] });
  const res = await teacher.call('POST', '/api/teacher/sessions', { setId: set.id });
  const { session } = (await res.json()) as { session: Room };
  await teacher.call('POST', `/api/teacher/sessions/${session.id}/start`);
  return session;
}

async function join(code: string): Promise<string> {
  const res = await post('/api/student/join', { code });
  expect(res.status).toBe(201);
  return ((await res.json()) as { token: string }).token;
}

const open = (room: Room, i: number) =>
  teacher.call('POST', `/api/teacher/sessions/${room.id}/open`, { exerciseId: room.exercises[i]!.id });
const close = (room: Room) => teacher.call('POST', `/api/teacher/sessions/${room.id}/close`);
const answer = (room: Room, token: string, exerciseId: string, payload: unknown) =>
  post(`/api/student/sessions/${room.code}/answer`, { exerciseId, payload }, token);

interface State {
  exercise: null | ({ id: string; type: string; phase: string } & Record<string, unknown>);
  answer: null | { submittedAt: string; score?: number; correct?: boolean };
}
const state = async (room: Room, token: string): Promise<State> =>
  (await (await get(`/api/student/sessions/${room.code}/state`, token)).json()) as State;

describe('answering', () => {
  it('rejects answers in the lobby and for non-current exercises', async () => {
    const room = await runningRoom();
    const token = await join(room.code);
    // Running, but nothing opened yet.
    expect((await answer(room, token, room.exercises[0]!.id, { type: 'mc', choice: 0 })).status).toBe(409);
    await open(room, 0);
    expect((await answer(room, token, room.exercises[1]!.id, { type: 'text', answer: 'POST' })).status).toBe(409);
  });

  it('accepts an answer without revealing the verdict, and re-submission replaces it', async () => {
    const room = await runningRoom();
    const token = await join(room.code);
    await open(room, 0);
    const exerciseId = room.exercises[0]!.id;

    expect((await answer(room, token, exerciseId, { type: 'mc', choice: 0 })).status).toBe(200);
    let s = await state(room, token);
    expect(s.exercise).toMatchObject({ id: exerciseId, type: 'mc', phase: 'active' });
    expect(s.answer).not.toBeNull();
    expect(s.answer!.score).toBeUndefined();
    expect(s.answer!.correct).toBeUndefined();

    // Change the answer while still open: latest counts.
    expect((await answer(room, token, exerciseId, { type: 'mc', choice: 1 })).status).toBe(200);
    await close(room);
    s = await state(room, token);
    expect(s.exercise).toMatchObject({ phase: 'closed' });
    expect(s.answer).toMatchObject({ score: 0, correct: false });

    // Closed: no more answers.
    expect((await answer(room, token, exerciseId, { type: 'mc', choice: 0 })).status).toBe(409);
  });

  it('validates the payload against the exercise type', async () => {
    const room = await runningRoom();
    const token = await join(room.code);
    await open(room, 0);
    const exerciseId = room.exercises[0]!.id;
    expect((await answer(room, token, exerciseId, { type: 'text', answer: 'POST' })).status).toBe(400);
    expect((await answer(room, token, exerciseId, { type: 'mc', choice: 99 })).status).toBe(400);
    expect((await answer(room, token, exerciseId, { type: 'mc' })).status).toBe(400);
  });

  it('never leaks solutions through the state endpoint', async () => {
    const room = await runningRoom();
    const token = await join(room.code);
    for (const i of [0, 1, 2]) {
      await open(room, i);
      const raw = await (await get(`/api/student/sessions/${room.code}/state`, token)).text();
      expect(raw).not.toContain('correctIndex');
      expect(raw).not.toContain('accepted');
      expect(raw).not.toContain('solution');
      expect(raw).not.toContain('redHerrings');
      await close(room);
    }
  });

  it('grades text answers with normalization and parsons with the public line order', async () => {
    const room = await runningRoom();
    const token = await join(room.code);

    await open(room, 0);
    await close(room);
    await open(room, 1);
    await answer(room, token, room.exercises[1]!.id, { type: 'text', answer: '  post ' });
    await close(room);
    expect((await state(room, token)).answer).toMatchObject({ score: 1, correct: true });

    await open(room, 2);
    const s = await state(room, token);
    const lines = (s.exercise as unknown as { lines: { id: string; code: string; indent: number }[] }).lines;
    expect(lines).toHaveLength(4);
    // Rebuild the perfect order from the public view (the test knows the solution).
    const want = parsons.solution;
    const order = want.map((w) => lines.find((l) => l.code === w.code && l.indent === w.indent)!.id);
    await answer(room, token, room.exercises[2]!.id, { type: 'parsons', order });
    await close(room);
    expect((await state(room, token)).answer).toMatchObject({ score: 1, correct: true });
  });

  it('serves the same shuffled line order to every student and poll', async () => {
    const room = await runningRoom();
    const a = await join(room.code);
    const b = await join(room.code);
    await open(room, 0);
    await close(room);
    await open(room, 1);
    await close(room);
    await open(room, 2);
    const la = (await state(room, a)).exercise as unknown as { lines: unknown[] };
    const lb = (await state(room, b)).exercise as unknown as { lines: unknown[] };
    expect(la.lines).toEqual(lb.lines);
    // And it matches the server-side grading map.
    const expected = parsonsLines(parsons as unknown as ParsonsExercise, exerciseSeed(room.id, room.exercises[2]!.id));
    expect(la.lines).toEqual(expected);
  });
});

import { describe, it, expect, beforeAll } from 'vitest';
import { upsertAnswer } from '../src/lib/answers.js';
import { joinSession } from '../src/lib/participants.js';
import { useTestDb, signedInTeacher, type TestTeacher } from './helpers.js';

const t = useTestDb();
let teacher: TestTeacher;

beforeAll(async () => {
  teacher = await signedInTeacher(t.current().db, 'teacher@school.edu', 'Teacher');
});

const mc = {
  type: 'mc',
  title: 'Loop range',
  question: 'Which line prints 0, 1, 2?',
  options: ['for i in range(3):', 'for i in range(1, 3):'],
  correctIndex: 0,
};
const text = {
  type: 'text',
  title: 'HTTP verb',
  prompt: 'Which verb creates a resource?',
  accepted: ['POST'],
};

interface ExerciseState {
  id: string;
  type: string;
  title: string;
  state: 'pending' | 'active' | 'closed';
  answeredCount: number;
}
interface Dashboard {
  session: { id: number; status: string; currentExerciseId: string | null };
  exercises: ExerciseState[];
  current: null | {
    exerciseId: string;
    phase: 'active' | 'closed';
    answeredCount: number;
    distribution: null | { kind: string };
    perStudent: { label: string; score: number }[];
  };
}

async function runningSession(): Promise<Dashboard> {
  const setRes = await teacher.call('POST', '/api/teacher/sets', { title: 'Loops', nameMode: 'anonymous' });
  const { set } = (await setRes.json()) as { set: { id: number } };
  await teacher.call('POST', `/api/teacher/sets/${set.id}/import`, { exercises: [mc, text] });
  const res = await teacher.call('POST', '/api/teacher/sessions', { setId: set.id });
  const { session } = (await res.json()) as { session: { id: number } };
  await teacher.call('POST', `/api/teacher/sessions/${session.id}/start`);
  return dashboard(session.id);
}

async function dashboard(id: number): Promise<Dashboard> {
  return (await (await teacher.call('GET', `/api/teacher/sessions/${id}`)).json()) as Dashboard;
}

const open = (id: number, exerciseId: string) =>
  teacher.call('POST', `/api/teacher/sessions/${id}/open`, { exerciseId });
const close = (id: number) => teacher.call('POST', `/api/teacher/sessions/${id}/close`);

describe('open / close', () => {
  it('opens an exercise, shows it active without distribution, then closes it', async () => {
    const d = await runningSession();
    const id = d.session.id;
    expect(d.exercises.map((e) => e.state)).toEqual(['pending', 'pending']);
    expect(d.current).toBeNull();

    expect((await open(id, d.exercises[0]!.id)).status).toBe(200);
    let now = await dashboard(id);
    expect(now.exercises[0]!.state).toBe('active');
    expect(now.current).toMatchObject({ phase: 'active', distribution: null });

    expect((await close(id)).status).toBe(200);
    now = await dashboard(id);
    expect(now.exercises[0]!.state).toBe('closed');
    expect(now.current).toMatchObject({ phase: 'closed' });
    expect(now.current!.distribution).toMatchObject({ kind: 'mc' });
  });

  it('rejects double open, open while active, and close without active', async () => {
    const d = await runningSession();
    const id = d.session.id;
    const [first, second] = d.exercises;
    expect((await close(id)).status).toBe(409);
    await open(id, first!.id);
    expect((await open(id, first!.id)).status).toBe(409);
    expect((await open(id, second!.id)).status).toBe(409);
    await close(id);
    expect((await close(id)).status).toBe(409);
    expect((await open(id, first!.id)).status).toBe(409); // already opened, even after close
    expect((await open(id, second!.id)).status).toBe(200);
  });

  it('requires a running session and a known exercise', async () => {
    const setRes = await teacher.call('POST', '/api/teacher/sets', { title: 'Lobby only' });
    const { set } = (await setRes.json()) as { set: { id: number } };
    await teacher.call('POST', `/api/teacher/sets/${set.id}/import`, { exercises: [mc] });
    const res = await teacher.call('POST', '/api/teacher/sessions', { setId: set.id });
    const { session } = (await res.json()) as { session: { id: number } };
    const d = await dashboard(session.id);
    expect((await open(session.id, d.exercises[0]!.id)).status).toBe(409);
    await teacher.call('POST', `/api/teacher/sessions/${session.id}/start`);
    expect((await open(session.id, 'nope')).status).toBe(404);
  });
});

describe('dashboard aggregates', () => {
  it('counts answers live and reveals the distribution only after close', async () => {
    const d = await runningSession();
    const id = d.session.id;
    const exerciseId = d.exercises[0]!.id;
    const anna = await joinSession(t.current().db, id, 'anonymous', null);
    const bert = await joinSession(t.current().db, id, 'anonymous', null);
    await open(id, exerciseId);

    await upsertAnswer(t.current().db, id, exerciseId, anna.id, { type: 'mc', choice: 0 }, 1);
    let now = await dashboard(id);
    expect(now.current!.answeredCount).toBe(1);
    expect(now.exercises[0]!.answeredCount).toBe(1);
    expect(now.current!.distribution).toBeNull();

    await upsertAnswer(t.current().db, id, exerciseId, bert.id, { type: 'mc', choice: 1 }, 0);
    // Re-submission replaces, never duplicates.
    await upsertAnswer(t.current().db, id, exerciseId, bert.id, { type: 'mc', choice: 0 }, 1);
    await close(id);
    now = await dashboard(id);
    expect(now.current!.answeredCount).toBe(2);
    expect(now.current!.distribution).toEqual({
      kind: 'mc',
      options: [
        { text: 'for i in range(3):', count: 2, correct: true },
        { text: 'for i in range(1, 3):', count: 0, correct: false },
      ],
    });
    expect(now.current!.perStudent.map((p) => p.score)).toEqual([1, 1]);
  });
});

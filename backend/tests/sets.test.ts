import { describe, it, expect, beforeAll } from 'vitest';
import { MAX_EXERCISES } from '../src/lib/exercises.js';
import { useTestDb, signedInTeacher, type TestTeacher } from './helpers.js';

const t = useTestDb();
let alice: TestTeacher;
let bob: TestTeacher;

beforeAll(async () => {
  alice = await signedInTeacher(t.current().db, 'alice@school.edu', 'Alice');
  bob = await signedInTeacher(t.current().db, 'bob@school.edu', 'Bob');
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
  prompt: 'Which HTTP verb creates a resource?',
  accepted: ['POST'],
};

interface SetBody {
  set: {
    id: number;
    title: string;
    nameMode: string;
    exercises: { id: string; type: string; title: string }[];
    createdAt: string;
    updatedAt: string;
  };
}

async function newSet(teacher: TestTeacher, title = 'Loops 101'): Promise<SetBody['set']> {
  const res = await teacher.call('POST', '/api/teacher/sets', { title });
  expect(res.status).toBe(201);
  return ((await res.json()) as SetBody).set;
}

async function importExercises(teacher: TestTeacher, setId: number, exercises: unknown[], mode?: string) {
  return teacher.call('POST', `/api/teacher/sets/${setId}/import`, { exercises, ...(mode ? { mode } : {}) });
}

describe('sets CRUD', () => {
  it('creates a set and lists it with zero exercises', async () => {
    const set = await newSet(alice);
    expect(set.title).toBe('Loops 101');
    expect(set.nameMode).toBe('named');
    expect(set.exercises).toEqual([]);

    const res = await alice.call('GET', '/api/teacher/sets');
    const body = (await res.json()) as { sets: { id: number; exerciseCount: number }[] };
    expect(body.sets.find((s) => s.id === set.id)).toMatchObject({ exerciseCount: 0 });
  });

  it('lists only the own sets', async () => {
    const set = await newSet(alice, 'Private');
    const res = await bob.call('GET', '/api/teacher/sets');
    const body = (await res.json()) as { sets: { id: number }[] };
    expect(body.sets.some((s) => s.id === set.id)).toBe(false);
  });

  it('hides foreign sets behind 404 on every route', async () => {
    const set = await newSet(alice);
    for (const [method, path, body] of [
      ['GET', `/api/teacher/sets/${set.id}`, undefined],
      ['PATCH', `/api/teacher/sets/${set.id}`, { title: 'x' }],
      ['DELETE', `/api/teacher/sets/${set.id}`, undefined],
      ['POST', `/api/teacher/sets/${set.id}/import`, { exercises: [mc] }],
      ['PUT', `/api/teacher/sets/${set.id}/order`, { exerciseIds: ['x'] }],
      ['DELETE', `/api/teacher/sets/${set.id}/exercises/x`, undefined],
    ] as const) {
      const res = await bob.call(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
  });

  it('updates title and name mode', async () => {
    const set = await newSet(alice);
    const res = await alice.call('PATCH', `/api/teacher/sets/${set.id}`, { title: 'Renamed', nameMode: 'anonymous' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as SetBody).set).toMatchObject({ title: 'Renamed', nameMode: 'anonymous' });
  });

  it('rejects an empty patch and an invalid name mode', async () => {
    const set = await newSet(alice);
    expect((await alice.call('PATCH', `/api/teacher/sets/${set.id}`, {})).status).toBe(400);
    expect((await alice.call('PATCH', `/api/teacher/sets/${set.id}`, { nameMode: 'secret' })).status).toBe(400);
  });

  it('deletes a set', async () => {
    const set = await newSet(alice);
    expect((await alice.call('DELETE', `/api/teacher/sets/${set.id}`)).status).toBe(200);
    expect((await alice.call('GET', `/api/teacher/sets/${set.id}`)).status).toBe(404);
  });
});

describe('import', () => {
  it('replaces by default and assigns distinct ids', async () => {
    const set = await newSet(alice);
    const res = await importExercises(alice, set.id, [mc, text]);
    expect(res.status).toBe(201);
    const body = (await res.json()) as SetBody & { imported: number };
    expect(body.imported).toBe(2);
    expect(body.set.exercises.map((e) => e.type)).toEqual(['mc', 'text']);
    expect(body.set.exercises[0]!.id).not.toBe(body.set.exercises[1]!.id);

    const again = await importExercises(alice, set.id, [text]);
    expect(((await again.json()) as SetBody).set.exercises).toHaveLength(1);
  });

  it('appends when asked', async () => {
    const set = await newSet(alice);
    await importExercises(alice, set.id, [mc]);
    const res = await importExercises(alice, set.id, [text], 'append');
    const body = (await res.json()) as SetBody;
    expect(body.set.exercises.map((e) => e.type)).toEqual(['mc', 'text']);
  });

  it('is all or nothing: one bad exercise rejects the whole file', async () => {
    const set = await newSet(alice);
    await importExercises(alice, set.id, [mc]);
    const res = await importExercises(alice, set.id, [text, { ...mc, correctIndex: 99 }]);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'VALIDATION' });
    const after = (await (await alice.call('GET', `/api/teacher/sets/${set.id}`)).json()) as SetBody;
    expect(after.set.exercises).toHaveLength(1);
    expect(after.set.exercises[0]!.type).toBe('mc');
  });

  it('enforces the 50-exercise cap on append', async () => {
    const set = await newSet(alice);
    const full = Array.from({ length: MAX_EXERCISES }, () => mc);
    expect((await importExercises(alice, set.id, full)).status).toBe(201);
    const res = await importExercises(alice, set.id, [mc], 'append');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'VALIDATION' });
  });
});

describe('order and exercise delete', () => {
  it('reorders with a full permutation', async () => {
    const set = await newSet(alice);
    const body = (await (await importExercises(alice, set.id, [mc, text, mc])).json()) as SetBody;
    const ids = body.set.exercises.map((e) => e.id);
    const wanted = [ids[2]!, ids[0]!, ids[1]!];
    const res = await alice.call('PUT', `/api/teacher/sets/${set.id}/order`, { exerciseIds: wanted });
    expect(res.status).toBe(200);
    expect(((await res.json()) as SetBody).set.exercises.map((e) => e.id)).toEqual(wanted);
  });

  it('rejects an order that is not a permutation', async () => {
    const set = await newSet(alice);
    const body = (await (await importExercises(alice, set.id, [mc, text])).json()) as SetBody;
    const ids = body.set.exercises.map((e) => e.id);
    expect((await alice.call('PUT', `/api/teacher/sets/${set.id}/order`, { exerciseIds: [ids[0]!] })).status).toBe(400);
    expect((await alice.call('PUT', `/api/teacher/sets/${set.id}/order`, { exerciseIds: [ids[0]!, ids[0]!] })).status).toBe(400);
  });

  it('deletes a single exercise and 404s on unknown ids', async () => {
    const set = await newSet(alice);
    const body = (await (await importExercises(alice, set.id, [mc, text])).json()) as SetBody;
    const [first, second] = body.set.exercises;
    const res = await alice.call('DELETE', `/api/teacher/sets/${set.id}/exercises/${first!.id}`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as SetBody).set.exercises.map((e) => e.id)).toEqual([second!.id]);
    expect((await alice.call('DELETE', `/api/teacher/sets/${set.id}/exercises/nope`)).status).toBe(404);
  });
});

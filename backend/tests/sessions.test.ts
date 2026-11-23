import { describe, it, expect, beforeAll } from 'vitest';
import { CODE_ALPHABET } from '../src/lib/access_code.js';
import { joinSession } from '../src/lib/participants.js';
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

interface SessionBody {
  session: {
    id: number;
    setId: number;
    title: string;
    nameMode: string;
    code: string;
    status: string;
    joinLocked: boolean;
    exercises: { id: string; type: string }[];
    endedAt: string | null;
  };
}

async function setWithExercise(teacher: TestTeacher, nameMode?: string): Promise<number> {
  const res = await teacher.call('POST', '/api/teacher/sets', { title: 'Loops 101', ...(nameMode ? { nameMode } : {}) });
  const { set } = (await res.json()) as { set: { id: number } };
  await teacher.call('POST', `/api/teacher/sets/${set.id}/import`, { exercises: [mc] });
  return set.id;
}

async function newSession(teacher: TestTeacher, setId: number, nameMode?: string): Promise<SessionBody['session']> {
  const res = await teacher.call('POST', '/api/teacher/sessions', { setId, ...(nameMode ? { nameMode } : {}) });
  expect(res.status).toBe(201);
  return ((await res.json()) as SessionBody).session;
}

describe('POST /api/teacher/sessions', () => {
  it('snapshots the set under a fresh readable code', async () => {
    const setId = await setWithExercise(alice, 'anonymous');
    const session = await newSession(alice, setId);
    expect(session.status).toBe('lobby');
    expect(session.nameMode).toBe('anonymous');
    expect(session.title).toBe('Loops 101');
    expect(session.exercises).toHaveLength(1);
    expect(session.code).toHaveLength(6);
    for (const ch of session.code) expect(CODE_ALPHABET).toContain(ch);
  });

  it('inherits the name mode from the set and allows an override', async () => {
    const setId = await setWithExercise(alice, 'anonymous');
    expect((await newSession(alice, setId)).nameMode).toBe('anonymous');
    expect((await newSession(alice, setId, 'named')).nameMode).toBe('named');
  });

  it('is isolated from later set edits', async () => {
    const setId = await setWithExercise(alice);
    const session = await newSession(alice, setId);
    await alice.call('POST', `/api/teacher/sets/${setId}/import`, { exercises: [mc, mc] });
    const res = await alice.call('GET', `/api/teacher/sessions/${session.id}`);
    expect(((await res.json()) as SessionBody).session.exercises).toHaveLength(1);
  });

  it('draws distinct codes', async () => {
    const setId = await setWithExercise(alice);
    const codes = new Set<string>();
    for (let i = 0; i < 5; i++) codes.add((await newSession(alice, setId)).code);
    expect(codes.size).toBe(5);
  });

  it('404s for a foreign set', async () => {
    const setId = await setWithExercise(alice);
    expect((await bob.call('POST', '/api/teacher/sessions', { setId })).status).toBe(404);
  });
});

describe('session lifecycle', () => {
  it('starts only from the lobby and ends idempotently', async () => {
    const session = await newSession(alice, await setWithExercise(alice));
    expect((await alice.call('POST', `/api/teacher/sessions/${session.id}/start`)).status).toBe(200);
    expect((await alice.call('POST', `/api/teacher/sessions/${session.id}/start`)).status).toBe(409);
    expect((await alice.call('POST', `/api/teacher/sessions/${session.id}/end`)).status).toBe(200);
    expect((await alice.call('POST', `/api/teacher/sessions/${session.id}/end`)).status).toBe(200);
    const res = await alice.call('GET', `/api/teacher/sessions/${session.id}`);
    const body = (await res.json()) as SessionBody;
    expect(body.session.status).toBe('ended');
    expect(body.session.endedAt).not.toBeNull();
  });

  it('locks and unlocks joining', async () => {
    const session = await newSession(alice, await setWithExercise(alice));
    expect((await alice.call('POST', `/api/teacher/sessions/${session.id}/lock`, { locked: true })).status).toBe(200);
    let body = (await (await alice.call('GET', `/api/teacher/sessions/${session.id}`)).json()) as SessionBody;
    expect(body.session.joinLocked).toBe(true);
    await alice.call('POST', `/api/teacher/sessions/${session.id}/lock`, { locked: false });
    body = (await (await alice.call('GET', `/api/teacher/sessions/${session.id}`)).json()) as SessionBody;
    expect(body.session.joinLocked).toBe(false);
  });

  it('lists sessions with participant counts, newest first', async () => {
    const setId = await setWithExercise(alice);
    const first = await newSession(alice, setId);
    const second = await newSession(alice, setId);
    await joinSession(t.current().db, second.id, 'anonymous', null);
    const res = await alice.call('GET', '/api/teacher/sessions');
    const { sessions } = (await res.json()) as { sessions: { id: number; participantCount: number }[] };
    const mine = sessions.filter((s) => s.id === first.id || s.id === second.id);
    expect(mine[0]!.id).toBe(second.id);
    expect(mine.find((s) => s.id === second.id)!.participantCount).toBe(1);
    expect(mine.find((s) => s.id === first.id)!.participantCount).toBe(0);
  });
});

describe('participants in the teacher view', () => {
  it('shows fresh joins as online and kicks them', async () => {
    const session = await newSession(alice, await setWithExercise(alice));
    const joined = await joinSession(t.current().db, session.id, 'named', '  Anna   Huber ');
    expect(joined.label).toBe('Anna Huber');

    let body = (await (await alice.call('GET', `/api/teacher/sessions/${session.id}`)).json()) as {
      participants: { id: number; label: string; online: boolean; kicked: boolean }[];
    };
    expect(body.participants).toHaveLength(1);
    expect(body.participants[0]).toMatchObject({ label: 'Anna Huber', online: true, kicked: false });

    expect((await alice.call('POST', `/api/teacher/sessions/${session.id}/participants/${joined.id}/kick`)).status).toBe(200);
    body = (await (await alice.call('GET', `/api/teacher/sessions/${session.id}`)).json()) as typeof body;
    expect(body.participants[0]).toMatchObject({ kicked: true, online: false });
  });

  it('marks stale participants offline', async () => {
    const session = await newSession(alice, await setWithExercise(alice));
    const joined = await joinSession(t.current().db, session.id, 'anonymous', null);
    await t.current().db`UPDATE participants SET last_seen_at = ${new Date(Date.now() - 60_000)} WHERE id = ${joined.id}`;
    const body = (await (await alice.call('GET', `/api/teacher/sessions/${session.id}`)).json()) as {
      participants: { online: boolean }[];
    };
    expect(body.participants[0]!.online).toBe(false);
  });

  it('404s for foreign sessions and unknown participants', async () => {
    const session = await newSession(alice, await setWithExercise(alice));
    const joined = await joinSession(t.current().db, session.id, 'anonymous', null);
    for (const [method, path, body] of [
      ['GET', `/api/teacher/sessions/${session.id}`, undefined],
      ['POST', `/api/teacher/sessions/${session.id}/start`, undefined],
      ['POST', `/api/teacher/sessions/${session.id}/end`, undefined],
      ['POST', `/api/teacher/sessions/${session.id}/lock`, { locked: true }],
      ['POST', `/api/teacher/sessions/${session.id}/participants/${joined.id}/kick`, undefined],
    ] as const) {
      expect((await bob.call(method, path, body)).status, `${method} ${path}`).toBe(404);
    }
    expect((await alice.call('POST', `/api/teacher/sessions/${session.id}/participants/99999/kick`)).status).toBe(404);
  });
});

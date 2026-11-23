import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { app } from '../src/app.js';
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

const post = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const get = (path: string, token?: string) =>
  app.request(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

interface SessionInfo {
  id: number;
  code: string;
  status: string;
  nameMode: string;
  joinLocked: boolean;
}

async function newSession(nameMode: 'named' | 'anonymous' = 'named'): Promise<SessionInfo> {
  const setRes = await teacher.call('POST', '/api/teacher/sets', { title: 'Loops 101', nameMode });
  const { set } = (await setRes.json()) as { set: { id: number } };
  const res = await teacher.call('POST', '/api/teacher/sessions', { setId: set.id });
  return ((await res.json()) as { session: SessionInfo }).session;
}

async function join(code: string, name?: string): Promise<{ token: string; label: string }> {
  const res = await post('/api/student/join', { code, ...(name !== undefined ? { name } : {}) });
  expect(res.status).toBe(201);
  return (await res.json()) as { token: string; label: string };
}

describe('POST /api/student/lookup', () => {
  it('finds a session by code in any formatting', async () => {
    const session = await newSession();
    const res = await post('/api/student/lookup', { code: `${session.code.slice(0, 3)}-${session.code.slice(3)}`.toLowerCase() });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: 'Loops 101', nameMode: 'named', status: 'lobby', joinLocked: false });
  });

  it('404s for unknown and malformed codes', async () => {
    for (const code of ['ZZZZZZ', 'abc', '000000']) {
      const res = await post('/api/student/lookup', { code });
      expect(res.status, code).toBe(404);
      expect(await res.json()).toMatchObject({ error: 'CODE_NOT_FOUND' });
    }
  });

  it('410s for an ended session', async () => {
    const session = await newSession();
    await teacher.call('POST', `/api/teacher/sessions/${session.id}/end`);
    const res = await post('/api/student/lookup', { code: session.code });
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ error: 'SESSION_ENDED', sessionTitle: 'Loops 101' });
  });

  it('limits wrong codes per address but never successful lookups', async () => {
    const session = await newSession();
    for (let i = 0; i < 300; i++) {
      expect((await post('/api/student/lookup', { code: 'ZZZZZZ' })).status).toBe(404);
    }
    expect((await post('/api/student/lookup', { code: 'ZZZZZZ' })).status).toBe(429);
    // Even a correct code is blocked while the failure window is hot (same key).
    expect((await post('/api/student/lookup', { code: session.code })).status).toBe(429);
    resetFailureLimits();
    for (let i = 0; i < 40; i++) {
      expect((await post('/api/student/lookup', { code: session.code })).status).toBe(200);
    }
  });
});

describe('POST /api/student/join', () => {
  it('requires a cleaned name in named mode', async () => {
    const session = await newSession('named');
    expect((await post('/api/student/join', { code: session.code })).status).toBe(400);
    expect((await post('/api/student/join', { code: session.code, name: '   ' })).status).toBe(400);
    const joined = await join(session.code, '  Anna   Huber ');
    expect(joined.label).toBe('Anna Huber');
    expect(joined.token).toMatch(/^[a-f0-9]{64}$/);
  });

  it('labels anonymous joins by order and ignores names', async () => {
    const session = await newSession('anonymous');
    expect((await join(session.code)).label).toBe('Student 1');
    expect((await join(session.code, 'Ignored')).label).toBe('Student 2');
  });

  it('allows duplicate names', async () => {
    const session = await newSession('named');
    expect((await join(session.code, 'Anna')).label).toBe('Anna');
    expect((await join(session.code, 'Anna')).label).toBe('Anna');
  });

  it('rejects joins while locked', async () => {
    const session = await newSession('anonymous');
    await teacher.call('POST', `/api/teacher/sessions/${session.id}/lock`, { locked: true });
    const res = await post('/api/student/join', { code: session.code });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'JOIN_LOCKED' });
  });

  it('rejects joins to ended sessions', async () => {
    const session = await newSession('anonymous');
    await teacher.call('POST', `/api/teacher/sessions/${session.id}/end`);
    expect((await post('/api/student/join', { code: session.code })).status).toBe(410);
  });
});

describe('GET /api/student/sessions/:code/state', () => {
  it('returns the waiting-room state and refreshes the heartbeat', async () => {
    const session = await newSession('anonymous');
    const joined = await join(session.code);
    await t.current().db`
      UPDATE participants SET last_seen_at = ${new Date(Date.now() - 60_000)} WHERE session_id = ${session.id}
    `;
    const res = await get(`/api/student/sessions/${session.code}/state`, joined.token);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      session: { title: 'Loops 101', status: 'lobby' },
      participant: { label: 'Student 1' },
      exercise: null,
    });
    const rows = await t.current().db<{ lastSeenAt: Date }[]>`SELECT last_seen_at AS lastSeenAt FROM participants WHERE session_id = ${session.id}`;
    expect(Date.now() - rows[0]!.lastSeenAt.getTime()).toBeLessThan(10_000);
  });

  it('keeps working while joining is locked, and reports ended sessions', async () => {
    const session = await newSession('anonymous');
    const joined = await join(session.code);
    await teacher.call('POST', `/api/teacher/sessions/${session.id}/lock`, { locked: true });
    expect((await get(`/api/student/sessions/${session.code}/state`, joined.token)).status).toBe(200);
    await teacher.call('POST', `/api/teacher/sessions/${session.id}/end`);
    const res = await get(`/api/student/sessions/${session.code}/state`, joined.token);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ session: { status: 'ended' } });
  });

  it('requires a token and rejects foreign or made-up ones', async () => {
    const session = await newSession('anonymous');
    expect((await get(`/api/student/sessions/${session.code}/state`)).status).toBe(401);
    expect((await get(`/api/student/sessions/${session.code}/state`, 'garbage')).status).toBe(401);
    const other = await newSession('anonymous');
    const joined = await join(other.code);
    expect((await get(`/api/student/sessions/${session.code}/state`, joined.token)).status).toBe(404);
  });

  it('403s a kicked participant', async () => {
    const session = await newSession('anonymous');
    const joined = await join(session.code);
    const body = (await (await teacher.call('GET', `/api/teacher/sessions/${session.id}`)).json()) as {
      participants: { id: number }[];
    };
    await teacher.call('POST', `/api/teacher/sessions/${session.id}/participants/${body.participants[0]!.id}/kick`);
    const res = await get(`/api/student/sessions/${session.code}/state`, joined.token);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'KICKED' });
  });

  it('reconnects with the same token without creating a new participant', async () => {
    const session = await newSession('named');
    const joined = await join(session.code, 'Anna');
    const res = await get(`/api/student/sessions/${session.code}/state`, joined.token);
    expect(await res.json()).toMatchObject({ participant: { label: 'Anna' } });
    const rows = await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM participants WHERE session_id = ${session.id}`;
    expect(Number(rows[0]!.n)).toBe(1);
  });
});

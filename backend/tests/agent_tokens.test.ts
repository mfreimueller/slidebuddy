import { describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { createAgentToken, listAgentTokens, parseDays, revokeAgentToken } from '../src/lib/agent_tokens.js';
import { hashToken } from '../src/lib/hash.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { teacherDeckRoutes } from '../src/routes/decks.js';
import { ownDecks, seedDeck, shareDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb } from './helpers.js';

const t = useTestDb();
const BASE = '/api/teacher/decks';
const deckMd = (body: string) => `---\nmarp: true\ntitle: Tok\n---\n\n${body}\n`;
const BAD = '---\nmarp: true\n---\n\n# One\n\n```exercise\n{ not json\n```\n';
const json = async (res: Response) => (await res.json()) as any;

let n = 0;
async function teacher(name = 'Tina Teacher') {
  n++;
  const tc = await signedInTeacher(t.current().db, `at${n}@example.org`, name);
  await ownDecks(tc, { takeOver: true });
  return tc;
}
/** An agent token for a new teacher. */
async function agent(days?: number) {
  const tc = await teacher();
  const made = await createAgentToken(t.current().db, tc.email, 'Laptop', days);
  const call = (method: string, path: string, body?: unknown, token = made.token) =>
    app.request(path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { ...made, tc, call };
}
const store = () => getDeckStore();
const rev = async (slug: string) => (await store().getSource(slug))!.revision;
const versionCount = async (slug: string) => (await store().listVersions(slug))!.length;

describe('token management', () => {
  it('stores only the hash and lists without the token', async () => {
    const db = t.current().db;
    const a = await agent();
    expect(a.token).toMatch(/^sbp_[0-9a-f]{64}$/);
    const rows = await db<{ tokenHash: string; name: string }[]>`SELECT token_hash AS tokenHash, name FROM agent_tokens WHERE id = ${a.id}`;
    expect(rows[0]).toEqual({ tokenHash: hashToken(a.token), name: 'Laptop' });
    const list = await listAgentTokens(db);
    expect(list.find((r) => r.id === a.id)).toMatchObject({ teacherEmail: a.tc.email, name: 'Laptop', lastUsedAt: null, revokedAt: null });
    expect(JSON.stringify(list)).not.toContain(a.token);
    const days = (a.expiresAt.getTime() - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(179.9);
    expect(days).toBeLessThan(180.1);
  });

  it('validates days, name and teacher', async () => {
    const db = t.current().db;
    const tc = await teacher();
    expect(parseDays(undefined)).toBe(180);
    expect(parseDays('1')).toBe(1);
    expect(parseDays('365')).toBe(365);
    for (const bad of ['0', '366', '-1', '1.5', 'abc', '', '1e2']) expect(() => parseDays(bad)).toThrow(/--days/);
    await expect(createAgentToken(db, tc.email, 'x', 366)).rejects.toThrow(/Days/);
    await expect(createAgentToken(db, tc.email, '   ')).rejects.toThrow(/name/);
    await expect(createAgentToken(db, tc.email, 'x'.repeat(81))).rejects.toThrow(/name/);
    await expect(createAgentToken(db, 'nobody@example.org', 'x')).rejects.toThrow(/No teacher/);
    await expect(createAgentToken(db, tc.email.toUpperCase(), 'x'.repeat(80))).resolves.toMatchObject({ teacher: { id: tc.id } });
  });

  it('revokes once', async () => {
    const a = await agent();
    expect(await revokeAgentToken(t.current().db, a.id)).toBe(true);
    expect(await revokeAgentToken(t.current().db, a.id)).toBe(false);
    expect(await revokeAgentToken(t.current().db, 999999)).toBe(false);
  });
});

describe('authentication', () => {
  it('accepts a valid token on the deck list', async () => {
    const a = await agent();
    expect((await a.call('GET', BASE)).status).toBe(200);
  });

  it('answers unknown, expired and revoked tokens with 401', async () => {
    const db = t.current().db;
    const a = await agent();
    expect((await a.call('GET', BASE, undefined, 'sbp_' + '0'.repeat(64))).status).toBe(401);
    await db`UPDATE agent_tokens SET expires_at = ${new Date(Date.now() - 1000)} WHERE id = ${a.id}`;
    const res = await a.call('GET', BASE);
    expect(res.status).toBe(401);
    expect((await json(res)).error).toBe('UNAUTHORIZED');
    const b = await agent();
    expect((await b.call('GET', BASE)).status).toBe(200);
    await revokeAgentToken(db, b.id);
    expect((await b.call('GET', BASE)).status).toBe(401);
    // An invalid token gets 401 even on a route that would be forbidden.
    expect((await b.call('DELETE', `${BASE}/x`)).status).toBe(401);
  });

  it('never treats an sbp_ token as a teacher session', async () => {
    const db = t.current().db;
    const tc = await teacher();
    const token = 'sbp_' + 'a'.repeat(64);
    await db`INSERT INTO teacher_sessions (teacher_id, token_hash, expires_at, created_at) VALUES (${tc.id}, ${hashToken(token)}, ${new Date(Date.now() + 1e6)}, ${new Date()})`;
    const res = await app.request(BASE, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(401);
  });

  it('keeps teacher sessions working', async () => {
    const tc = await teacher();
    expect((await tc.call('GET', BASE)).status).toBe(200);
    expect((await app.request(BASE)).status).toBe(401);
  });

  it('is refused outside the deck router', async () => {
    const a = await agent();
    for (const path of ['/api/courses', '/api/teacher/presentations', '/api/teacher/review-codes', '/api/teacher/me']) {
      expect((await a.call('GET', path)).status, path).toBe(401);
    }
  });

  it('updates last_used_at at most once per minute', async () => {
    const db = t.current().db;
    const a = await agent();
    const used = async () => (await db<{ at: Date | null }[]>`SELECT last_used_at AS at FROM agent_tokens WHERE id = ${a.id}`)[0]!.at;
    expect(await used()).toBeNull();
    await a.call('GET', BASE);
    expect(await used()).not.toBeNull();
    const recent = new Date(Math.floor((Date.now() - 30_000) / 1000) * 1000);
    await db`UPDATE agent_tokens SET last_used_at = ${recent} WHERE id = ${a.id}`;
    await a.call('GET', BASE);
    expect(new Date((await used())!).getTime()).toBe(recent.getTime());
    await db`UPDATE agent_tokens SET last_used_at = ${new Date(Date.now() - 120_000)} WHERE id = ${a.id}`;
    await a.call('GET', BASE);
    expect(Date.now() - new Date((await used())!).getTime()).toBeLessThan(10_000);
  });
});

describe('default deny for agents', () => {
  // The allowlist of docs/spec-agent-access.md §2.2, written out independently of the middleware.
  const ALLOWED = new Set(['GET /', 'GET /:slug/source', 'POST /', 'POST /:slug/render', 'POST /:slug/assets', 'PUT /:slug/source']);

  it('allows exactly the listed routes, for every registered route', async () => {
    const a = await agent();
    await seedDeck('deny-d', deckMd('# A'));
    const routes = teacherDeckRoutes.routes.filter((r) => !(r.method === 'ALL' && r.path === '/*')); // only the middleware
    expect(routes.some((r) => r.method === 'ALL'), 'register routes with explicit methods').toBe(false);
    expect(routes.length).toBeGreaterThan(ALLOWED.size);
    const seen = new Set<string>();
    for (const r of routes) {
      const key = `${r.method} ${r.path}`;
      seen.add(key);
      const path = BASE + (r.path === '/' ? '' : r.path).replace(':versionId', '1').replace(':slug', 'deny-d').replace('*', 'img.png');
      const res = await a.call(r.method, path);
      if (ALLOWED.has(key)) expect([401, 403], key).not.toContain(res.status);
      else {
        expect(res.status, key).toBe(403);
        expect((await json(res)).error).toBe('AGENT_FORBIDDEN');
      }
    }
    for (const key of ALLOWED) expect(seen.has(key), `${key} is registered`).toBe(true);
    // Nothing was changed by the refused calls.
    expect(await store().getSummary('deny-d')).not.toBeNull();
  });

  it('refuses HEAD, trailing slashes, encoded and unknown paths', async () => {
    const a = await agent();
    await seedDeck('deny-e', deckMd('# A'));
    const cases: [string, string][] = [
      ['HEAD', BASE],
      ['HEAD', `${BASE}/deny-e/source`],
      ['GET', `${BASE}/`],
      ['GET', `${BASE}/deny-e/source/`],
      ['GET', `${BASE}/deny-e/source%2F`],
      ['GET', `${BASE}/deny-e%2Fsource`],
      ['GET', `${BASE}/deny-e/%73ource%2f..%2fversions`],
      ['GET', `${BASE}/deny-e%2Fsource`],
      ['GET', `${BASE}//deny-e/source`],
      ['GET', `${BASE}/deny-e/source/../versions`],
      ['GET', `${BASE}/deny-e/download.md`],
      ['GET', `${BASE}/download-all.zip`],
      ['DELETE', `${BASE}/deny-e/source`],
      ['PATCH', `${BASE}/deny-e/source`],
      ['GET', `${BASE}/nothing/here/at/all`],
    ];
    for (const [method, path] of cases) expect((await a.call(method, path)).status, `${method} ${path}`).toBe(403);
    expect((await a.call('GET', `${BASE}/deny-e/source`)).status).toBe(200);
  });

  it('records the agent as the author of a create and a save', async () => {
    const a = await agent();
    const res = await a.call('POST', BASE, { title: 'By agent' });
    expect(res.status).toBe(201);
    const slug = (await json(res)).slug as string;
    expect((await store().getSource(slug))!.updatedVia).toBe('agent');
    const src = (await store().getSource(slug))!;
    expect((await a.call('PUT', `${BASE}/${slug}/source`, { markdown: src.markdown + '\nMore\n', revision: src.revision })).status).toBe(200);
    expect((await store().getSource(slug))!.updatedVia).toBe('agent');
  });
});

describe('strict agent saves', () => {
  const put = (a: Awaited<ReturnType<typeof agent>>, slug: string, markdown: string, revision: number) =>
    a.call('PUT', `${BASE}/${slug}/source`, { markdown, revision });

  it('refuses markdown that does not render and stores nothing', async () => {
    const a = await agent();
    await seedDeck('strict-a', deckMd('# A'));
    const before = await store().getSource('strict-a');
    const res = await put(a, 'strict-a', BAD, before!.revision);
    expect(res.status).toBe(422);
    const body = await json(res);
    expect(body.error).toBe('DECK_INVALID');
    expect(typeof body.message).toBe('string');
    expect(body.problem).toMatchObject({ message: expect.any(String) });
    expect(body.problem).toHaveProperty('slide');
    expect(await store().getSource('strict-a')).toEqual(before);
    expect(await versionCount('strict-a')).toBe(0);
  });

  it('checks 404, then 409, then 422', async () => {
    const a = await agent();
    await seedDeck('strict-b', deckMd('# A'));
    expect((await put(a, 'no-such-deck', BAD, 1)).status).toBe(404);
    const stale = await put(a, 'strict-b', BAD, (await rev('strict-b')) + 5);
    expect(stale.status).toBe(409);
    expect((await json(stale)).error).toBe('REVISION_CONFLICT');
  });

  it('refuses identical markdown that does not render', async () => {
    const tc = await teacher();
    const a = await agent();
    await seedDeck('strict-c', deckMd('# A'));
    const saved = await store().saveSource('strict-c', BAD, await rev('strict-c'), tc.id, 'teacher');
    expect(saved.error).toBeDefined();
    const before = await store().getSource('strict-c');
    expect((await put(a, 'strict-c', BAD, before!.revision)).status).toBe(422);
    expect(await store().getSource('strict-c')).toEqual(before);
  });

  it('leaves teacher saves lenient and accepts valid agent saves', async () => {
    const tc = await teacher();
    const a = await agent();
    await seedDeck('strict-d', deckMd('# A'));
    await shareDeck('strict-d', tc); // the agent's teacher owns it; tc may edit too
    const res = await tc.call('PUT', `${BASE}/strict-d/source`, { markdown: BAD, revision: await rev('strict-d') });
    expect(res.status).toBe(200);
    expect((await json(res)).error).toBeDefined();
    const fixed = await put(a, 'strict-d', deckMd('# Fixed'), await rev('strict-d'));
    expect(fixed.status).toBe(200);
    expect((await json(fixed)).error).toBeUndefined();
  });
});

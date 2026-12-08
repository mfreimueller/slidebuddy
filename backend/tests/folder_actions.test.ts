import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { createAgentToken } from '../src/lib/agent_tokens.js';
import type { DeckSummary, FolderActionResponse } from '../src/lib/api_types.js';
import { resetFailureLimits, resetRateLimits } from '../src/lib/rate_limit.js';
import { COURSE_A, assignDeck, useCourseRoster } from './course_fixtures.js';
import { seedDeck, shareDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';

// Folder actions (docs/spec-folder-filter-actions.md §3, §5).

const t = useTestDb();
const db = () => t.current().db;
const BASE = '/api/teacher/decks';
const json = async (res: Response) => (await res.json()) as any;
const md = (title: string) => `---\nmarp: true\ntitle: ${title}\n---\n\n# ${title}\n`;

let cleanup: () => void;
let owner: TestTeacher;
let editor: TestTeacher;
let other: TestTeacher;
let n = 0;

beforeAll(async () => {
  cleanup = await useCourseRoster();
  owner = await signedInTeacher(db(), 'fa-owner@example.org', 'Olga Owner');
  editor = await signedInTeacher(db(), 'fa-editor@example.org', 'Edi Editor');
  other = await signedInTeacher(db(), 'fa-other@example.org', 'Otto Other');
});
afterAll(() => cleanup());
beforeEach(() => {
  resetFailureLimits();
  resetRateLimits();
});

/** A fresh root folder per test, so tests do not see each other's decks. */
const root = () => `R${++n}`;
async function deck(folder: string, ownerOf: TestTeacher = owner): Promise<string> {
  const slug = `fa-${++n}`;
  await seedDeck(slug, md(slug), [], folder, ownerOf.id);
  return slug;
}
const act = (body: unknown, who = owner) => who.call('POST', `${BASE}/folder-actions`, body);
const run = async (body: unknown, who = owner) => {
  const res = await act(body, who);
  expect(res.status).toBe(200);
  return (await json(res)) as FolderActionResponse;
};
const sorted = (a: string[]) => [...a].sort();
const listing = async (who = owner) => (await json(await who.call('GET', BASE))).decks as DeckSummary[];
const info = async (slug: string, who = owner) => (await listing(who)).find((d) => d.slug === slug);

describe('public and private', () => {
  it('switches the owned decks in the folder and below, and only those', async () => {
    const r = root();
    const a = await deck(`${r}/3xHIF`);
    const b = await deck(`${r}/3xHIF/Data`);
    const sibling = await deck(`${r}/3xHIFX`); // not below by whole segments
    const outside = await deck(`${r}/4xHIF`);
    const foreign = await deck(`${r}/3xHIF`, other);
    const shared = await deck(`${r}/3xHIF`, other);
    await shareDeck(shared, owner); // editor only: not the owner

    const on = await run({ folder: `${r}/3xHIF`, action: 'public' });
    expect(sorted(on.changed)).toEqual(sorted([a, b]));
    expect(on.skipped).toEqual([{ slug: shared, reason: 'DECK_FORBIDDEN' }]);
    expect((await info(a))?.public).toBe(true);
    expect((await info(b))?.public).toBe(true);
    for (const s of [sibling, outside]) expect((await info(s))?.public).toBe(false);
    expect((await info(foreign, other))?.public).toBe(false);

    const off = await run({ folder: `${r}/3xHIF`, action: 'private' });
    expect(sorted(off.changed)).toEqual(sorted([a, b]));
    expect((await info(a))?.public).toBe(false);
  });

  it('skips another teacher public deck as DECK_FORBIDDEN (use access only)', async () => {
    const r = root();
    const mine = await deck(`${r}/x`);
    const theirs = await deck(`${r}/x`, other);
    expect((await other.call('PUT', `${BASE}/${theirs}/public`, { public: true })).status).toBe(200);
    const res = await run({ folder: `${r}/x`, action: 'public' });
    expect(res.changed).toEqual([mine]);
    expect(res.skipped).toEqual([{ slug: theirs, reason: 'DECK_FORBIDDEN' }]);
    expect((await info(theirs, other))?.public).toBe(true); // untouched
  });
});

describe('delete', () => {
  it('deletes owned decks in scope, reports DECK_IN_USE like the single route, leaves the rest', async () => {
    const r = root();
    const a = await deck(`${r}/del`);
    const b = await deck(`${r}/del/sub`);
    const used = await deck(`${r}/del`);
    await assignDeck(db(), COURSE_A, used, 1, 0);
    const outside = await deck(`${r}/keep`);
    const foreign = await deck(`${r}/del`, other);

    expect((await json(await owner.call('DELETE', `${BASE}/${used}`))).error).toBe('DECK_IN_USE');
    const res = await run({ folder: `${r}/del`, action: 'delete' });
    expect(sorted(res.changed)).toEqual(sorted([a, b]));
    expect(res.skipped).toEqual([{ slug: used, reason: 'DECK_IN_USE' }]);
    const slugs = (await listing()).map((d) => d.slug);
    expect(slugs).toContain(used);
    expect(slugs).toContain(outside);
    expect(slugs).not.toContain(a);
    expect(slugs).not.toContain(b);
    expect(await info(foreign, other)).toBeDefined();
  });
});

describe('move', () => {
  it('rewrites the prefix of nested folders', async () => {
    const r = root();
    const top = await deck(`${r}/3xHIF`);
    const nested = await deck(`${r}/3xHIF/Data_Modeling`);
    const sibling = await deck(`${r}/3xHIFX`);
    const res = await run({ folder: `${r}/3xHIF`, action: 'move', to: `${r}/4xHIF` });
    expect(sorted(res.changed)).toEqual(sorted([top, nested]));
    expect((await info(top))?.folder).toBe(`${r}/4xHIF`);
    expect((await info(nested))?.folder).toBe(`${r}/4xHIF/Data_Modeling`);
    expect((await info(sibling))?.folder).toBe(`${r}/3xHIFX`);
  });

  it('moves to the top level, and normalises slashes', async () => {
    const r = root();
    const a = await deck(`${r}/a/b`);
    await run({ folder: `${r}/a`, action: 'move', to: '' });
    expect((await info(a))?.folder).toBe('b');
    const c = await deck(`${r}/c/d`);
    await run({ folder: ` /${r}/c/ `, action: 'move', to: '/Z/' });
    expect((await info(c))?.folder).toBe('Z/d');
  });

  it('lets an editor move, skips use-only decks, and leaves other teachers decks alone', async () => {
    const r = root();
    const shared = await deck(`${r}/m`, other);
    await shareDeck(shared, editor);
    const own = await deck(`${r}/m`, editor);
    const pub = await deck(`${r}/m`, other);
    expect((await other.call('PUT', `${BASE}/${pub}/public`, { public: true })).status).toBe(200);
    const hidden = await deck(`${r}/m`, owner); // no access for the editor

    const res = await run({ folder: `${r}/m`, action: 'move', to: `${r}/n` }, editor);
    expect(sorted(res.changed)).toEqual(sorted([shared, own]));
    expect(res.skipped).toEqual([{ slug: pub, reason: 'DECK_FORBIDDEN' }]);
    expect((await info(pub, other))?.folder).toBe(`${r}/m`);
    expect((await info(hidden))?.folder).toBe(`${r}/m`);
  });

  it('skips a deck whose new folder is too long with VALIDATION', async () => {
    const r = root();
    const long = await deck(`${r}/v/${'x'.repeat(200)}`);
    const ok = await deck(`${r}/v`);
    const res = await run({ folder: `${r}/v`, action: 'move', to: 'y'.repeat(100) });
    expect(res.changed).toEqual([ok]);
    expect(res.skipped).toEqual([{ slug: long, reason: 'VALIDATION' }]);
    expect((await info(long))?.folder).toBe(`${r}/v/${'x'.repeat(200)}`);
  });
});

describe('request validation and access', () => {
  it('answers an empty scope with empty lists', async () => {
    expect(await run({ folder: `${root()}/nothing`, action: 'delete' })).toEqual({ changed: [], skipped: [] });
  });

  it('refuses an empty folder, a missing to, and an unknown action with 400', async () => {
    for (const body of [
      { folder: '', action: 'public' },
      { folder: ' / ', action: 'delete' },
      { action: 'public' },
      { folder: 'a', action: 'move' },
      { folder: 'a', action: 'explode' },
      { folder: '../a', action: 'public' },
    ]) {
      const res = await act(body);
      expect([res.status, (await json(res)).error], JSON.stringify(body)).toEqual([400, 'VALIDATION']);
    }
  });

  it('is refused for agent tokens and changes nothing', async () => {
    const r = root();
    const slug = await deck(`${r}/ag`);
    const { token } = await createAgentToken(db(), owner.email, 'Laptop');
    const res = await app.request(`${BASE}/folder-actions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: `${r}/ag`, action: 'delete' }),
    });
    expect([res.status, (await json(res)).error]).toEqual([403, 'AGENT_FORBIDDEN']);
    expect(await info(slug)).toBeDefined();
  });

  it('needs a teacher session', async () => {
    const res = await app.request(`${BASE}/folder-actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
  });
});

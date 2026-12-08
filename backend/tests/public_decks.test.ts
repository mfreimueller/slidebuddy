import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { createTestDb, dropTestDb } from '../src/db/connection.js';
import { MIGRATIONS } from '../src/db/migrations/index.js';
import { config } from '../src/config.js';
import { createAgentToken } from '../src/lib/agent_tokens.js';
import type { DeckPublicResponse, DeckSummary, PublicDeckResponse } from '../src/lib/api_types.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { resetFailureLimits, resetRateLimits } from '../src/lib/rate_limit.js';
import { COURSE_A, TEACHER_EMAIL, assignDeck, useCourseRoster } from './course_fixtures.js';
import { seedDeck, shareDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';

// Public decks (docs/spec-ownership-public-auth.md §4, criteria 8 and 9).

const t = useTestDb();
const db = () => t.current().db;
const BASE = '/api/teacher/decks';
const json = async (res: Response) => (await res.json()) as any;
const fence = (o: unknown) => '```exercise\n' + JSON.stringify(o) + '\n```';

const MC = { type: 'mc', title: 'Pick one', question: 'Which is right?', options: ['alpha', 'beta', 'gamma'], correctIndex: 1 };
const TEXT = { type: 'text', title: 'Name it', prompt: 'Which verb creates?', accepted: ['ZZACCEPTEDZZ', 'zzother-acceptedzz'] };
const PARSONS = {
  type: 'parsons',
  title: 'Order',
  description: 'Sort the lines.',
  solution: ['one = 1', 'two = 2', 'three = 3', 'four = 4', 'five = 5', 'six = 6'].map((code) => ({ code })),
  redHerrings: [{ code: 'seven = 7' }, { code: 'eight = 8' }],
};
const OPEN = { type: 'open', title: 'Think', prompt: 'Discuss with a buddy.', input: 'text', placeholder: 'Write here' };

const md = (title: string) =>
  ['---\nmarp: true\ntitle: ' + title + '\n---\n\n# ' + title, fence(MC), fence(TEXT), fence(PARSONS), '## Plain\n\nafter', fence(OPEN)].join('\n\n---\n\n');

let cleanup: () => void;
let owner: TestTeacher;
let editor: TestTeacher;
let stranger: TestTeacher;
let courseTeacher: TestTeacher;
let n = 0;

beforeAll(async () => {
  cleanup = await useCourseRoster();
  owner = await signedInTeacher(db(), 'pub-owner@example.org', 'Olga Owner');
  editor = await signedInTeacher(db(), 'pub-editor@example.org', 'Edi Editor');
  stranger = await signedInTeacher(db(), 'pub-stranger@example.org', 'Sven Stranger');
  courseTeacher = await signedInTeacher(db(), TEACHER_EMAIL, 'Rita Roster');
});
afterAll(() => cleanup());
beforeEach(() => {
  resetFailureLimits();
  resetRateLimits();
});

async function deck(): Promise<string> {
  const slug = `pub-${++n}`;
  await seedDeck(slug, md(slug), [], `F/${slug}`, owner.id);
  await shareDeck(slug, editor);
  return slug;
}
const setPublic = (slug: string, on: boolean, who = owner) => who.call('PUT', `${BASE}/${slug}/public`, { public: on });
const rotate = (slug: string, who = owner) => who.call('POST', `${BASE}/${slug}/public/rotate`);
const idOf = (url: string) => url.split('/d/')[1]!;
const fetchPublic = (id: string, headers: Record<string, string> = {}) => app.request(`/api/public/decks/${id}`, { headers });
async function publish(slug: string): Promise<{ url: string; id: string }> {
  const body = (await json(await setPublic(slug, true))) as DeckPublicResponse;
  return { url: body.url!, id: idOf(body.url!) };
}

describe('migration 0018', () => {
  it('adds nullable columns and a unique key, and is rerun-safe', async () => {
    const fresh = await createTestDb(); // all migrations
    const own = fresh.db;
    try {
      for (const stmt of MIGRATIONS.find((x) => x.version === 18)!.statements) await own.unsafe(stmt); // second run
      const cols = await own<{ name: string; nullable: string }[]>`
        SELECT COLUMN_NAME AS name, IS_NULLABLE AS nullable FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'decks' AND COLUMN_NAME IN ('public_id', 'public_secret', 'public_since')`;
      expect(cols.map((c) => c.name).sort()).toEqual(['public_id', 'public_secret', 'public_since']);
      expect(cols.every((c) => c.nullable === 'YES')).toBe(true);
      const idx = await own<{ n: number }[]>`
        SELECT COUNT(*) AS n FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'decks' AND COLUMN_NAME = 'public_id' AND NON_UNIQUE = 0`;
      expect(Number(idx[0]!.n)).toBe(1);
    } finally {
      await dropTestDb(fresh);
    }
  });
});

describe('the public switch', () => {
  it('lets only the owner switch and rotate, with the right error codes', async () => {
    const slug = await deck();
    await assignDeck(db(), COURSE_A, slug, 1, 0);
    const codes = async (who: TestTeacher) => [
      (await setPublic(slug, true, who)).status,
      (await rotate(slug, who)).status,
    ];
    expect(await codes(editor)).toEqual([403, 403]);
    expect(await codes(courseTeacher)).toEqual([403, 403]);
    expect(await codes(stranger)).toEqual([404, 404]);
    expect((await json(await setPublic(slug, true, editor))).error).toBe('DECK_FORBIDDEN');
    expect((await json(await setPublic(slug, true, stranger))).error).toBe('DECK_NOT_FOUND');
    const res = await setPublic(slug, true);
    expect(res.status).toBe(200);
    const body = (await json(res)) as DeckPublicResponse;
    expect(body.public).toBe(true);
    expect(body.url).toMatch(new RegExp(`^${config().publicStudentUrl}/d/[A-Za-z0-9_-]{22}$`));
    // Once public, every teacher has `use` but still no right to switch.
    expect((await setPublic(slug, false, stranger)).status).toBe(403);
    expect((await rotate(slug, stranger)).status).toBe(403);
    expect((await owner.call('PUT', `${BASE}/${slug}/public`, { public: 'yes' })).status).toBe(400);
    expect((await owner.call('PUT', `${BASE}/no-such/public`, { public: true })).status).toBe(404);
  });

  it('is refused for agent tokens', async () => {
    const slug = await deck();
    const { token } = await createAgentToken(db(), owner.email, 'Laptop');
    const asAgent = (method: string, path: string, body?: unknown) =>
      app.request(path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const res of [await asAgent('PUT', `${BASE}/${slug}/public`, { public: true }), await asAgent('POST', `${BASE}/${slug}/public/rotate`)]) {
      expect([res.status, (await json(res)).error]).toEqual([403, 'AGENT_FORBIDDEN']);
    }
    expect((await json(await owner.call('GET', `${BASE}/${slug}/source`))).public).toBe(false);
  });

  it('keeps the id across private and public, and rotate kills the old link', async () => {
    const slug = await deck();
    const first = await publish(slug);
    expect((await json(await setPublic(slug, true))).url).toBe(first.url); // idempotent
    const off = (await json(await setPublic(slug, false))) as DeckPublicResponse;
    expect(off).toEqual({ public: false, url: null });
    expect((await fetchPublic(first.id)).status).toBe(404);
    expect((await publish(slug)).url).toBe(first.url);
    expect((await fetchPublic(first.id)).status).toBe(200);

    const rotated = (await json(await rotate(slug))) as DeckPublicResponse;
    expect(rotated.public).toBe(true);
    expect(rotated.url).not.toBe(first.url);
    expect((await fetchPublic(first.id)).status).toBe(404);
    expect((await fetchPublic(idOf(rotated.url!))).status).toBe(200);
    // Rotating a private deck gives a new id but does not publish it.
    await setPublic(slug, false);
    const again = (await json(await rotate(slug))) as DeckPublicResponse;
    expect(again).toEqual({ public: false, url: null });
    expect((await publish(slug)).url).not.toBe(rotated.url);
  });

  it('shows public and publicUrl in the list and the source response', async () => {
    const slug = await deck();
    const listed = async (who: TestTeacher) => ((await json(await who.call('GET', BASE))).decks as DeckSummary[]).find((d) => d.slug === slug);
    expect(await listed(owner)).toMatchObject({ public: false, publicUrl: null });
    const { url } = await publish(slug);
    expect(await listed(owner)).toMatchObject({ public: true, publicUrl: url, access: 'owner' });
    expect(await listed(editor)).toMatchObject({ public: true, publicUrl: url });
    expect(await json(await owner.call('GET', `${BASE}/${slug}/source`))).toMatchObject({ public: true, publicUrl: url });
    await setPublic(slug, false);
    expect(await listed(owner)).toMatchObject({ public: false, publicUrl: null });
  });
});

describe('the anonymous deck', () => {
  it('shows every content slide, exercises read-only, and no dashboards', async () => {
    const slug = await deck();
    const { id } = await publish(slug);
    const res = await fetchPublic(id);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
    const body = (await res.json()) as PublicDeckResponse;
    expect(body.title).toBe(slug);
    expect(typeof body.css).toBe('string');
    const full = (await getDeckStore().getDeck(slug))!;
    expect(full.slides.some((s) => s.kind === 'dashboard')).toBe(true);
    expect(body.slides.map((s) => s.index)).toEqual(full.slides.filter((s) => s.kind !== 'dashboard').map((s) => s.index));
    expect(body.slides.map((s) => s.kind)).toEqual(['slide', 'exercise', 'exercise', 'exercise', 'slide', 'exercise']);
    const ex = body.slides.filter((s) => s.kind === 'exercise').map((s) => s.exercises!);
    expect(ex.map((e) => e.map((x) => x.type))).toEqual([['mc'], ['text'], ['parsons'], ['open']]);
    expect(ex[0]![0]).toMatchObject({ question: 'Which is right?', options: ['alpha', 'beta', 'gamma'] });
    expect(ex[3]![0]).toMatchObject({ prompt: 'Discuss with a buddy.', input: 'text' });
  });

  it('contains no solution, correct flag or internal exercise id, and shuffles Parsons lines', async () => {
    const slug = await deck();
    const { id } = await publish(slug);
    const text = await (await fetchPublic(id)).text();
    const body = JSON.parse(text) as PublicDeckResponse;
    const keys = new Set<string>();
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (keys.add(k), walk(x));
    };
    walk(body);
    for (const bad of ['correct', 'correctIndex', 'accepted', 'solution', 'solutions', 'redHerrings', 'order', 'caseSensitive', 'mine', 'score']) {
      expect(keys.has(bad), bad).toBe(false);
    }
    expect(text).not.toContain('ZZACCEPTEDZZ');
    expect(text.toLowerCase()).not.toContain('zzother-acceptedzz');
    const full = (await getDeckStore().getDeck(slug))!;
    for (const s of full.slides) for (const e of s.exercises) expect(text, `internal id of ${e.type}`).not.toContain(e.id);
    // Public ids are not the internal ones, and the Parsons lines are not in solution order.
    const parsons = body.slides.flatMap((s) => s.exercises ?? []).find((e) => e.type === 'parsons');
    if (parsons?.type !== 'parsons') throw new Error('no parsons');
    expect(parsons.lines).toHaveLength(8);
    const codes = parsons.lines.map((l) => l.code);
    expect(codes).not.toEqual(PARSONS.solution.map((l) => l.code));
    expect(codes.slice(0, 6)).not.toEqual(PARSONS.solution.map((l) => l.code));
    // Stable between requests.
    expect(JSON.parse(await (await fetchPublic(id)).text())).toEqual(body);
  });

  it('answers 404 NOT_FOUND for unknown, malformed, private and deleted decks', async () => {
    const slug = await deck();
    const { id } = await publish(slug);
    for (const bad of ['x'.repeat(22), 'short', 'a'.repeat(23), `${id.slice(0, 21)}!`, `${id.slice(0, 21)}%2F`, id.toLowerCase() === id ? id.toUpperCase() : id.toLowerCase()]) {
      const res = await fetchPublic(bad);
      expect([res.status, (await json(res)).error], bad).toEqual([404, 'NOT_FOUND']);
    }
    await setPublic(slug, false);
    expect((await fetchPublic(id)).status).toBe(404);
    await setPublic(slug, true);
    expect((await fetchPublic(id)).status).toBe(200);
    expect((await owner.call('DELETE', `${BASE}/${slug}`)).status).toBe(204);
    expect((await fetchPublic(id)).status).toBe(404);
  });

  it('serves the last good version when the current revision does not render', async () => {
    const slug = await deck();
    const { id } = await publish(slug);
    await db()`UPDATE decks SET markdown = ${'---\nmarp: true\n---\n\n' + fence({ type: 'mc', title: 'x' }) }, parse_error = 'broken', revision = revision + 1 WHERE slug = ${slug}`;
    const res = await fetchPublic(id);
    expect([res.status, ((await res.json()) as PublicDeckResponse).title]).toEqual([200, slug]);
  });

  it('answers with an ETag and 304, and a new ETag after an edit or a rotate', async () => {
    const slug = await deck();
    const { id } = await publish(slug);
    const first = await fetchPublic(id);
    const etag = first.headers.get('ETag')!;
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    const cached = await fetchPublic(id, { 'If-None-Match': etag });
    expect(cached.status).toBe(304);
    expect(cached.headers.get('X-Robots-Tag')).toBe('noindex');
    const save = await owner.call('PUT', `${BASE}/${slug}/source`, { markdown: md(slug) + '\n\nmore\n', revision: 1 });
    expect(save.status).toBe(200);
    const edited = await fetchPublic(id, { 'If-None-Match': etag });
    expect(edited.status).toBe(200);
    expect(edited.headers.get('ETag')).not.toBe(etag);
    const newId = idOf((await json(await rotate(slug))).url);
    expect((await fetchPublic(newId, { 'If-None-Match': edited.headers.get('ETag')! })).status).toBe(200);
  });

  it('is rate limited per address like the review codes', async () => {
    for (let i = 0; i < 300; i++) expect((await fetchPublic('a'.repeat(21) + 'b')).status).toBe(404);
    const res = await fetchPublic('a'.repeat(21) + 'b');
    expect([res.status, (await json(res)).error]).toEqual([429, 'RATE_LIMITED']);
  });
});

describe('with other teachers and courses', () => {
  it('lists a public deck for every teacher with access use, and lets a course teacher assign it', async () => {
    const slug = await deck();
    const listed = async (who: TestTeacher) => ((await json(await who.call('GET', BASE))).decks as DeckSummary[]).find((d) => d.slug === slug);
    expect(await listed(courseTeacher)).toBeUndefined();
    expect((await courseTeacher.call('POST', `/api/courses/${COURSE_A}/decks`, { slug })).status).toBe(404);
    await publish(slug);
    expect(await listed(courseTeacher)).toMatchObject({ access: 'use', public: true });
    expect(await listed(stranger)).toMatchObject({ access: 'use' });
    expect((await courseTeacher.call('GET', `${BASE}/${slug}/source`)).status).toBe(200);
    expect((await courseTeacher.call('PUT', `${BASE}/${slug}/source`, { markdown: md(slug), revision: 1 })).status).toBe(403);
    expect((await courseTeacher.call('POST', `/api/courses/${COURSE_A}/decks`, { slug })).status).toBe(201);
    expect((await stranger.call('POST', `/api/courses/${COURSE_A}/decks`, { slug })).status).toBeGreaterThanOrEqual(400); // does not teach the course
    // Private again: the assignment stays and keeps giving `use` through the course.
    await setPublic(slug, false);
    expect(await listed(courseTeacher)).toMatchObject({ access: 'use', public: false });
    expect(await listed(stranger)).toBeUndefined();
  });

  it('does not change course assignments or presentations when switching, rotating or unpublishing', async () => {
    const slug = await deck();
    await assignDeck(db(), COURSE_A, slug, 1, 3);
    const snapshot = async () => ({
      assigned: await db()<object[]>`SELECT course_id, deck_slug, position, unlocked_to FROM course_decks ORDER BY course_id, deck_slug`,
      presentations: await db()<object[]>`SELECT id, deck_slug, deck_snapshot_id, secret, status FROM presentations ORDER BY id`,
    });
    const started = await owner.call('POST', '/api/teacher/presentations', { deck: slug });
    expect(started.status).toBeLessThan(300);
    const before = await snapshot();
    expect(before.presentations.length).toBeGreaterThan(0);
    await publish(slug);
    await rotate(slug);
    await setPublic(slug, false);
    await setPublic(slug, true);
    expect(await snapshot()).toEqual(before);
  });
});

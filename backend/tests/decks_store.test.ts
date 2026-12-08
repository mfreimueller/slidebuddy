import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { AppError } from '../src/errors.js';
import type { StudentSlideResponse, StudentState, TeacherPresentationState } from '../src/lib/api_types.js';
import { DeckStore, MAX_ASSET_BYTES, deckContentHash, getDeckStore } from '../src/lib/decks/store.js';
import { FIXTURE_DECKS, loadDeckFolder, ownDecks, seedDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { joinAs, newTeacher } from './live_helpers.js';

const t = useTestDb();
const store = () => getDeckStore();
const tmpDirs: string[] = [];
afterAll(() => tmpDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const GOOD = '---\nmarp: true\ntitle: Good deck\n---\n\n# One\n\n![pic](pic.png)\n\n---\n\n# Two\n';
const BAD = '---\nmarp: true\n---\n\n# One\n\n```exercise\n{ not json\n```\n';
const png = (text: string) => ({ path: 'pic.png', bytes: Buffer.from(text) });
const fenced = (json: string) => '```exercise\n' + json + '\n```';
const MC = fenced(JSON.stringify({ type: 'mc', title: 'Q', question: 'Which?', options: ['a', 'b'], correctIndex: 1 }));

describe('list', () => {
  it('reads the summary columns only, without parsing', async () => {
    await seedDeck('lst', GOOD, [png('x')], 'POS/3xHIF/lst');
    // If list() parsed the markdown, this would break it; the summary comes from the columns.
    await t.current().db`UPDATE decks SET markdown = ${BAD} WHERE slug = 'lst'`;
    const { decks } = await store().list();
    expect(decks.find((d) => d.slug === 'lst')).toMatchObject({
      slug: 'lst',
      path: 'POS/3xHIF/lst',
      folder: 'POS/3xHIF/lst',
      title: 'Good deck',
      slideCount: 2,
      exerciseSlideCount: 0,
      revision: 1,
      version: '1',
      updatedBy: null,
      source: 'import',
    });
    expect(typeof decks[0]!.updatedAt).toBe('string');
    expect(decks.every((d) => d.error === undefined || typeof d.error === 'string')).toBe(true);
  });

  it('sorts by slug, hides deleted decks and names the teacher who saved', async () => {
    const db = t.current().db;
    const teacher = await signedInTeacher(db, 'lister@example.org', 'Lena Lister');
    await seedDeck('zz-list', GOOD);
    await seedDeck('aa-list', GOOD);
    await store().upsertDeckFromFiles({ slug: 'aa-list', folder: 'x', markdown: GOOD + '\n---\n\n# Three\n', assets: [], source: 'app', updatedBy: teacher.id });
    await db`UPDATE decks SET deleted_at = ${new Date()} WHERE slug = 'zz-list'`;
    const decks = (await store().list()).decks;
    expect(decks.map((d) => d.slug)).not.toContain('zz-list');
    expect(decks.find((d) => d.slug === 'aa-list')).toMatchObject({ updatedBy: 'Lena Lister', slideCount: 3, source: 'import' });
    expect(await store().getSummary('zz-list')).toBeNull();
    expect(await store().getDeck('zz-list')).toBeNull();
  });

  it('is served by the teacher route (signed in only)', async () => {
    await seedDeck('route-list', GOOD);
    expect((await app.request('/api/teacher/decks')).status).toBe(401);
    const teacher = await newTeacher(t.current().db, 'route-list@example.org');
    await ownDecks(teacher);
    const body = await (await teacher.call('GET', '/api/teacher/decks')).json();
    expect(body.decks.map((d: { slug: string }) => d.slug)).toContain('route-list');
    expect(typeof body.syncedAt).toBe('string');
    expect((await teacher.call('POST', '/api/teacher/decks/sync')).status).toBe(404);
  });
});

describe('upsertDeckFromFiles', () => {
  it('creates, bumps the revision only on a change and replaces the asset set', async () => {
    const a = await seedDeck('up', GOOD, [png('1')]);
    expect(a).toMatchObject({ created: true, changed: true, revision: 1 });
    const same = await seedDeck('up', GOOD, [png('1')]);
    expect(same).toMatchObject({ created: false, changed: false, revision: 1 });
    const edited = await seedDeck('up', GOOD.replace('Two', 'Zwei'), [png('2')]);
    expect(edited).toMatchObject({ changed: true, revision: 2 });
    expect((await store().readAsset('up', 'pic.png'))?.body.toString()).toBe('2');
    const dropped = await seedDeck('up', GOOD.replace('Two', 'Zwei'), []);
    expect(dropped).toMatchObject({ changed: true, revision: 3 });
    expect(await store().readAsset('up', 'pic.png')).toBeNull();
  });

  it('keeps the markdown that does not render, records the error and keeps serving the last good version', async () => {
    await seedDeck('bad', GOOD);
    expect((await store().getDeck('bad'))?.title).toBe('Good deck');
    const res = await seedDeck('bad', BAD);
    expect(res.error).toContain('Slide 1');
    const summary = await store().getSummary('bad');
    expect(summary).toMatchObject({ title: 'Good deck', slideCount: 2, revision: 2 });
    expect(summary?.error).toContain('Slide 1');
    expect((await store().getDeck('bad'))?.title).toBe('Good deck');
    const [row] = await t.current().db<{ markdown: string }[]>`SELECT markdown FROM decks WHERE slug = 'bad'`;
    expect(row?.markdown).toBe(BAD);
    // Fixed again: the error clears.
    await seedDeck('bad', GOOD.replace('Good deck', 'Fixed'));
    expect((await store().getSummary('bad'))?.error).toBeUndefined();
    expect((await store().getDeck('bad'))?.title).toBe('Fixed');
  });

  it('a deck that never rendered is listed (slug as title) but cannot be shown or snapshotted', async () => {
    await seedDeck('never', BAD);
    expect(await store().getSummary('never')).toMatchObject({ title: 'never', slideCount: 0 });
    expect(await store().getDeck('never')).toBeNull();
    await expect(store().snapshot('never')).rejects.toMatchObject({ status: 409, code: 'DECK_INVALID' });
  });

  it('validates slug and assets', async () => {
    await expect(seedDeck('Bad_Slug', GOOD)).rejects.toBeInstanceOf(AppError);
    await expect(seedDeck('v1', GOOD, [{ path: '../x.png', bytes: Buffer.from('x') }])).rejects.toBeInstanceOf(AppError);
    await expect(seedDeck('v2', GOOD, [{ path: 'notes.txt', bytes: Buffer.from('x') }])).rejects.toBeInstanceOf(AppError);
    await expect(seedDeck('v3', GOOD, [{ path: 'a.png', bytes: Buffer.from('x'), contentType: 'image/jpeg' }])).rejects.toBeInstanceOf(AppError);
    await expect(seedDeck('v4', GOOD, [{ path: 'big.png', bytes: Buffer.alloc(MAX_ASSET_BYTES + 1) }])).rejects.toBeInstanceOf(AppError);
    expect(await store().getSummary('v1')).toBeNull();
  });

  it('revives a deleted deck and records the import hash', async () => {
    const db = t.current().db;
    await seedDeck('revive', GOOD, [png('1')]);
    const [row] = await db<{ h: string }[]>`SELECT imported_hash AS h FROM decks WHERE slug = 'revive'`;
    const [blob] = await db<{ sha: string }[]>`SELECT sha256 AS sha FROM deck_assets WHERE path = 'pic.png' AND deck_id = (SELECT id FROM decks WHERE slug = 'revive')`;
    expect(row?.h).toBe(deckContentHash(GOOD, { 'pic.png': blob!.sha }));
    await db`UPDATE decks SET deleted_at = ${new Date()} WHERE slug = 'revive'`;
    expect(await store().getSummary('revive')).toBeNull();
    expect(await seedDeck('revive', GOOD, [png('1')])).toMatchObject({ changed: true, revision: 2 });
    expect(await store().getSummary('revive')).not.toBeNull();
  });
});

describe('last good version survives a restart', () => {
  const goodRow = () => t.current().db<{ goodMarkdown: string | null; goodRevision: number | null }[]>`
    SELECT good_markdown AS goodMarkdown, good_revision AS goodRevision FROM decks WHERE slug = 'restart'`;
  let teacher: TestTeacher;
  beforeAll(async () => {
    teacher = await newTeacher(t.current().db, 'restart@example.org');
    await ownDecks(teacher);
  });

  it('persists good_markdown on every write path and keeps it when a save breaks', async () => {
    await seedDeck('restart', GOOD, [png('x')]);
    expect((await goodRow())[0]).toEqual({ goodMarkdown: GOOD, goodRevision: 1 });
    await seedDeck('restart', BAD);
    expect((await goodRow())[0]).toEqual({ goodMarkdown: GOOD, goodRevision: 1 });
    const edited = GOOD.replace('Good deck', 'Edited');
    const saved = await store().saveSource('restart', edited, 2, teacher.id, 'teacher');
    expect(saved.revision).toBe(3);
    expect((await goodRow())[0]).toEqual({ goodMarkdown: edited, goodRevision: 3 });
    expect((await store().saveSource('restart', BAD, 3, teacher.id, 'teacher')).error).toBeDefined();
    expect((await goodRow())[0]).toEqual({ goodMarkdown: edited, goodRevision: 3 });
    // Created and duplicated decks start with a good version.
    const created = await store().createDeck({ title: 'Fresh', folder: 'F', teacherId: teacher.id, via: 'teacher' });
    const [c] = await t.current().db<{ g: string | null }[]>`SELECT good_markdown AS g FROM decks WHERE slug = ${created.slug}`;
    expect(c?.g).toContain('# Fresh');
    const dup = await store().duplicateDeck(created.slug, teacher.id);
    const [d] = await t.current().db<{ g: string | null; r: number | null }[]>`SELECT good_markdown AS g, good_revision AS r FROM decks WHERE slug = ${dup!.slug}`;
    expect(d).toMatchObject({ r: 1 });
    expect(d?.g).toContain('Kopie von Fresh');
    // A title rewrite that renders moves the good version along.
    await store().updateDeckMeta(created.slug, { title: 'Renamed' }, teacher.id, 'teacher');
    const [m] = await t.current().db<{ g: string | null; r: number | null }[]>`SELECT good_markdown AS g, good_revision AS r FROM decks WHERE slug = ${created.slug}`;
    expect(m).toMatchObject({ r: 2 });
    expect(m?.g).toContain('Renamed');
  });

  it('serves and snapshots the good version after a restart when the latest save is broken and nothing was presented', async () => {
    await seedDeck('restart-2', GOOD, [png('x')]);
    await seedDeck('restart-2', BAD);
    const fresh = new DeckStore(() => t.current().db); // a restarted server: empty caches
    const deck = await fresh.getDeck('restart-2');
    expect(deck?.title).toBe('Good deck');
    expect(deck?.slides.length).toBeGreaterThan(0);
    expect(await fresh.getDeck('restart-2')).toBe(deck); // cached
    expect((await fresh.getSummary('restart-2'))).toMatchObject({ title: 'Good deck', slideCount: 2, revision: 2 });
    const snapId = await fresh.snapshot('restart-2');
    expect((await fresh.getSnapshot(snapId))?.title).toBe('Good deck');
    expect(await fresh.snapshot('restart-2')).toBe(snapId); // deduped
    const [snap] = await t.current().db<{ markdown: string; revision: number }[]>`SELECT markdown, revision FROM deck_snapshots WHERE id = ${snapId}`;
    expect(snap).toEqual({ markdown: GOOD, revision: 1 });
  });

  it('starts a presentation and serves its review from the good version after a restart', async () => {
    await seedDeck('restart-3', GOOD, [png('x')]);
    await seedDeck('restart-3', BAD);
    (store() as unknown as { clearCaches(): void }).clearCaches();
    const res = await teacher.call('POST', '/api/teacher/presentations', { deck: 'restart-3' });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: number };
    (store() as unknown as { clearCaches(): void }).clearCaches();
    const end = await teacher.call('POST', `/api/teacher/presentations/${id}/end`, { review: 'all' });
    expect(end.status).toBe(200);
    const { reviewCode } = (await end.json()) as { reviewCode: { code: string } | null };
    expect(reviewCode).not.toBeNull();
    const review = await app.request(`/api/review/${reviewCode!.code}`, { headers: { 'X-Forwarded-For': '198.51.100.10' } });
    expect(review.status).toBe(200);
    expect(((await review.json()) as { title: string }).title).toBe('Good deck');
  });

  it('a deck that never rendered has no good version: getDeck null, snapshot 409', async () => {
    await seedDeck('restart-never', BAD);
    const fresh = new DeckStore(() => t.current().db);
    expect(await fresh.getDeck('restart-never')).toBeNull();
    await expect(fresh.snapshot('restart-never')).rejects.toMatchObject({ status: 409, code: 'DECK_INVALID' });
  });
});

describe('getDeck cache', () => {
  it('renders once per revision and re-renders after a save', async () => {
    await seedDeck('cache', GOOD);
    const a = await store().getDeck('cache');
    expect(await store().getDeck('cache')).toBe(a);
    await seedDeck('cache', GOOD.replace('Good deck', 'Changed'));
    const b = await store().getDeck('cache');
    expect(b).not.toBe(a);
    expect(b?.title).toBe('Changed');
    expect(b?.version).not.toBe(a?.version);
    expect(b?.slides[0]!.html).toContain('/api/decks/cache/assets/');
  });

  it('re-renders every deck when a theme changes', async () => {
    const md = '---\nmarp: true\ntheme: tt\n---\n\n# Hi\n';
    await seedDeck('themed', md);
    await store().upsertTheme('tt', '/* @theme tt */\nsection { color: rgb(1, 2, 3); }');
    const a = await store().getDeck('themed');
    expect(a?.css).toContain('rgb(1, 2, 3)');
    await store().upsertTheme('tt', '/* @theme tt */\nsection { color: rgb(4, 5, 6); }');
    const b = await store().getDeck('themed');
    expect(b?.css).toContain('rgb(4, 5, 6)');
    expect(b?.version).not.toBe(a?.version);
  });
});

describe('snapshots', () => {
  it('are created once per content and reused (dedupe by hash)', async () => {
    const db = t.current().db;
    await seedDeck('snap', GOOD, [png('1')]);
    const s1 = await store().snapshot('snap');
    expect(await store().snapshot('snap')).toBe(s1);
    // A save that changes nothing (same revision) and a save back to identical content both reuse it.
    await seedDeck('snap', GOOD, [png('1')]);
    expect(await store().snapshot('snap')).toBe(s1);

    await seedDeck('snap', GOOD.replace('Two', 'Zwei'), [png('1')]);
    const s2 = await store().snapshot('snap');
    expect(s2).not.toBe(s1);
    await seedDeck('snap', GOOD, [png('1')]); // back to the first content, revision 3
    expect(await store().snapshot('snap')).toBe(s1);
    // A changed asset alone is a different snapshot.
    await seedDeck('snap', GOOD, [png('other')]);
    const s3 = await store().snapshot('snap');
    expect(new Set([s1, s2, s3]).size).toBe(3);
    const [n] = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM deck_snapshots WHERE deck_id = (SELECT id FROM decks WHERE slug = 'snap')`;
    expect(Number(n?.n)).toBe(3);
  });

  it('concurrent snapshot calls end up with one row', async () => {
    await seedDeck('snap-race', GOOD);
    const ids = await Promise.all(Array.from({ length: 6 }, () => store().snapshot('snap-race')));
    expect(new Set(ids).size).toBe(1);
  });

  it('are immutable: the snapshot keeps the old deck and old assets after later saves', async () => {
    await seedDeck('frozen', GOOD, [png('OLD')]);
    const id = await store().snapshot('frozen');
    await seedDeck('frozen', GOOD.replace('Good deck', 'Newer'), [png('NEW')]);

    const snap = await store().getSnapshot(id);
    expect(snap?.title).toBe('Good deck');
    expect(snap?.slides[0]!.html).toContain(`/api/decks/frozen/s/${id}/assets/pic.png`);
    expect((await store().getDeck('frozen'))?.title).toBe('Newer');
    expect((await store().readSnapshotAsset(id, 'pic.png'))?.body.toString()).toBe('OLD');
    expect((await store().readAsset('frozen', 'pic.png'))?.body.toString()).toBe('NEW');
    expect(await store().getSnapshot(id)).toBe(snap); // cached
  });

  it('refuse unknown and deleted decks; an invalid current revision falls back to the last snapshot', async () => {
    await expect(store().snapshot('nope')).rejects.toMatchObject({ status: 404, code: 'DECK_NOT_FOUND' });
    await expect(store().snapshot('Bad_Slug')).rejects.toMatchObject({ status: 404 });
    await seedDeck('fallback', GOOD);
    const id = await store().snapshot('fallback');
    await seedDeck('fallback', BAD);
    expect(await store().snapshot('fallback')).toBe(id);
  });
});

describe('asset routes', () => {
  it('serve current and snapshot assets with type, ETag and cache headers', async () => {
    await seedDeck('assets', GOOD, [png('v1'), { path: 'img/deep.svg', bytes: Buffer.from('<svg/>') }]);
    const id = await store().snapshot('assets');
    await seedDeck('assets', GOOD, [png('v2')]);

    const cur = await app.request('/api/decks/assets/assets/pic.png');
    expect(cur.status).toBe(200);
    expect(cur.headers.get('Content-Type')).toBe('image/png');
    expect(cur.headers.get('Cache-Control')).toBe('public, no-cache');
    expect(await cur.text()).toBe('v2');
    const etag = cur.headers.get('ETag')!;
    const again = await app.request('/api/decks/assets/assets/pic.png', { headers: { 'If-None-Match': etag } });
    expect(again.status).toBe(304);

    const snap = await app.request(`/api/decks/assets/s/${id}/assets/pic.png`);
    expect(snap.status).toBe(200);
    expect(snap.headers.get('Cache-Control')).toBe('public, max-age=86400, immutable');
    expect(await snap.text()).toBe('v1');
    expect(await (await app.request(`/api/decks/assets/s/${id}/assets/img/deep.svg`)).text()).toBe('<svg/>');
    expect((await app.request('/api/decks/assets/assets/img/deep.svg')).status).toBe(404); // gone from the current set
  });

  it.each([
    ['plain ..', 'assets/assets/../../themes/secret.png'],
    ['encoded ..', 'assets/assets/%2e%2e/%2e%2e/themes/secret.png'],
    ['encoded slash', 'assets/assets/..%2f..%2fthemes%2fsecret.png'],
    ['double encoded', 'assets/assets/%252e%252e/themes/secret.png'],
    ['deck.md', 'assets/assets/deck.md'],
    ['dotfile', 'assets/assets/.hidden.png'],
    ['unknown extension', 'assets/assets/notes.txt'],
    ['missing file', 'assets/assets/nope.png'],
    ['unknown slug', 'nope/assets/pic.png'],
    ['bad slug', 'Bad_Slug/assets/pic.png'],
    ['malformed escape', 'assets/assets/%E0%A4%A.png'],
  ])('return 404 for %s', async (_name, p) => {
    await seedDeck('assets', GOOD, [png('v')]);
    expect((await app.request(`/api/decks/${p}`)).status).toBe(404);
  });
});

describe('a running presentation keeps its snapshot', () => {
  const DECK_V1 = `---\nmarp: true\ntitle: Live deck\n---\n\n# Intro\n\n![pic](pic.png)\n\n---\n\n${MC}\n\n---\n\n# Outro\n`;
  const DECK_V2 = `---\nmarp: true\ntitle: Live deck edited\n---\n\n# New first slide\n\n---\n\n# Another\n\n---\n\n# Intro\n\n![pic](pic.png)\n\n---\n\n${MC}\n\n---\n\n# Outro\n`;
  let teacher: TestTeacher;

  beforeAll(async () => {
    teacher = await newTeacher(t.current().db, 'snap-live@example.org');
    await ownDecks(teacher);
  });

  it('shows the same slides, exercise ids and images after the deck was edited; a new presentation sees the edit', async () => {
    await seedDeck('live', DECK_V1, [png('BYTES-V1')]);
    const res = await teacher.call('POST', '/api/teacher/presentations', { deck: 'live' });
    expect(res.status).toBe(201);
    const { id, liveCode } = (await res.json()) as { id: number; liveCode: string };
    const student = await joinAs(liveCode, 'Anna Huber');
    const base = `/api/teacher/presentations/${id}`;
    // Slides: 1 Intro, 2 exercise, 3 its dashboard, 4 Outro.
    expect((await teacher.call('POST', `${base}/goto`, { slide: 2 })).status).toBe(200);
    expect((await teacher.call('POST', `${base}/exercise/start`, { slide: 2 })).status).toBe(200);

    const stateBefore = (await (await teacher.call('GET', base)).json()) as TeacherPresentationState;
    const slideBefore = (await (await student.get('/slides/2')).json()) as StudentSlideResponse;
    const idsBefore = slideBefore.exercises!.map((e) => e.id);
    expect(stateBefore.slideCount).toBe(4);
    const [row] = await t.current().db<{ s: number | null }[]>`SELECT deck_snapshot_id AS s FROM presentations WHERE id = ${id}`;
    expect(row?.s).toBeGreaterThan(0);

    // The deck is edited: two slides inserted in front, other title, another picture.
    expect(await seedDeck('live', DECK_V2, [png('BYTES-V2')])).toMatchObject({ changed: true });
    expect((await store().getSummary('live'))?.slideCount).toBe(5); // authoring slides, without the dashboard

    const stateAfter = (await (await teacher.call('GET', base)).json()) as TeacherPresentationState;
    expect(stateAfter).toMatchObject({ title: 'Live deck', slideCount: 4, deckVersion: stateBefore.deckVersion });
    const studentState = (await (await student.get('/state')).json()) as StudentState;
    expect(studentState).toMatchObject({ title: 'Live deck', slideCount: 4 });
    const slideAfter = (await (await student.get('/slides/2')).json()) as StudentSlideResponse;
    expect(slideAfter.kind).toBe('exercise');
    expect(slideAfter.exercises!.map((e) => e.id)).toEqual(idsBefore);
    // Answering still works against the old slide position.
    const answer = await student.call('POST', '/answers', { slide: 2, answers: [{ exerciseId: idsBefore[0], payload: { type: 'mc', choice: 1 } }] });
    expect(answer.status).toBe(200);
    expect((await teacher.call('POST', `${base}/goto`, { slide: 5 })).status).toBe(400); // still 4 slides

    const intro = (await (await student.get('/slides/1')).json()) as StudentSlideResponse;
    const url = /src="([^"]*pic\.png)"/.exec(intro.html)![1]!;
    expect(url).toMatch(/^\/api\/decks\/live\/s\/\d+\/assets\/pic\.png$/);
    expect(await (await app.request(url)).text()).toBe('BYTES-V1');
    expect(await (await app.request('/api/decks/live/assets/pic.png')).text()).toBe('BYTES-V2');

    const second = await teacher.call('POST', '/api/teacher/presentations', { deck: 'live' });
    const next = (await second.json()) as { id: number };
    const nextState = (await (await teacher.call('GET', `/api/teacher/presentations/${next.id}`)).json()) as TeacherPresentationState;
    expect(nextState).toMatchObject({ title: 'Live deck edited', slideCount: 6 });
  });

  it('refuses to start a presentation for an unknown deck', async () => {
    expect((await teacher.call('POST', '/api/teacher/presentations', { deck: 'does-not-exist' })).status).toBe(404);
  });
});

describe('fixture loader', () => {
  it('loads the pilot deck with its image and theme', async () => {
    expect(await loadDeckFolder(FIXTURE_DECKS)).toContain('06-tdd-first');
    const deck = await store().getDeck('06-tdd-first');
    expect(deck?.slides.some((s) => s.html.includes('/api/decks/06-tdd-first/assets/meme.jpg'))).toBe(true);
    expect(deck?.css).toContain('Roboto+Condensed'); // from the theme CSS
    expect((await store().readAsset('06-tdd-first', 'meme.jpg'))!.body.length).toBeGreaterThan(100);
    expect((await store().getSummary('06-tdd-first'))).toMatchObject({ exerciseSlideCount: 4, path: 'decks' }) // two slides with two exercises each, split on import;
  });

  it('loads a nested layout: slug from the front matter, custom themes folder, nested assets', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'deckfix-'));
    tmpDirs.push(root);
    const write = (rel: string, content: string) => {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeFileSync(path.join(root, rel), content);
    };
    write('POS/3xHIF/06_TDD/deck.md', '---\nmarp: true\ntheme: nt\ntitle: Nested\nslug: nested-tdd\n---\n\n# Nested\n\n![pic](img/pic.png)\n');
    write('POS/3xHIF/06_TDD/img/pic.png', 'NESTED');
    write('POS/3xHIF/07_Derived/deck.md', GOOD);
    write('resources/slidebuddy-themes/nt.css', '/* @theme nt */\nsection { color: rgb(9, 8, 7); }');
    expect(await loadDeckFolder(root, 'resources/slidebuddy-themes')).toEqual(['nested-tdd', 'pos-3xhif-07-derived']);
    const deck = await store().getDeck('nested-tdd');
    expect(deck?.css).toContain('rgb(9, 8, 7)');
    expect((await store().readAsset('nested-tdd', 'img/pic.png'))?.body.toString()).toBe('NESTED');
    expect(await store().getSummary('nested-tdd')).toMatchObject({ folder: 'POS/3xHIF' });
  });
});

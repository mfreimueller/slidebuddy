import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { DeckRepo, getDeckRepo, setDeckRepo } from '../src/lib/decks/repo.js';
import { signedInTeacher, useTestDb } from './helpers.js';

const db = useTestDb();
const FIXTURE = path.resolve('fixtures/decks');
const tmpDirs: string[] = [];

function tmp(): string {
  const d = mkdtempSync(path.join(tmpdir(), 'deckrepo-'));
  tmpDirs.push(d);
  return d;
}

const GOOD = '---\nmarp: true\ntitle: Good deck\n---\n\n# One\n\n---\n\n# Two\n';
const BAD = '---\nmarp: true\n---\n\n# One\n\n```exercise\n{ not json\n```\n';

function writeDeck(root: string, slug: string, md: string) {
  mkdirSync(path.join(root, 'decks', slug), { recursive: true });
  writeFileSync(path.join(root, 'decks', slug, 'deck.md'), md);
}

const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' }).toString().trim();

afterEach(() => setDeckRepo(null));
afterAll(() => tmpDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('deck list', () => {
  it('lists the fixture deck', async () => {
    const { decks } = await new DeckRepo(FIXTURE).list();
    const deck = decks.find((d) => d.slug === '06-tdd-first');
    expect(deck).toMatchObject({ title: '06 - TDD, FIRST', exerciseSlideCount: 2 });
    expect(deck?.error).toBeUndefined();
    expect(deck!.slideCount).toBeGreaterThan(10);
    expect(deck!.version).toMatch(/^[0-9a-f]{16}$/);
  });

  it('shows the error of a broken deck and keeps the last good version', async () => {
    const root = tmp();
    writeDeck(root, 'ok', GOOD);
    writeDeck(root, 'flaky', GOOD);
    const repo = new DeckRepo(root);
    const first = await repo.list();
    expect(first.decks.map((d) => [d.slug, d.error])).toEqual([
      ['flaky', undefined],
      ['ok', undefined],
    ]);
    const goodVersion = first.decks[0]!.version;

    writeDeck(root, 'flaky', BAD);
    const second = await repo.list();
    const flaky = second.decks.find((d) => d.slug === 'flaky')!;
    expect(flaky.error).toMatch(/^Slide 1:/);
    expect(flaky.title).toBe('Good deck');
    expect(flaky.version).toBe(goodVersion);
    expect((await repo.getDeck('flaky'))?.title).toBe('Good deck');

    writeDeck(root, 'new-broken', BAD);
    const third = await repo.list();
    expect(third.decks.find((d) => d.slug === 'new-broken')?.error).toBeTruthy();
    expect(await repo.getDeck('new-broken')).toBeNull();
    expect(await repo.getDeck('nope')).toBeNull();
  });

  it('re-renders when a theme changes', async () => {
    const root = tmp();
    writeDeck(root, 'a', GOOD);
    mkdirSync(path.join(root, 'themes'));
    writeFileSync(path.join(root, 'themes', 't.css'), '/* @theme t */\nsection { color: red; }');
    const repo = new DeckRepo(root);
    const v1 = (await repo.list()).decks[0]!.version;
    writeFileSync(path.join(root, 'themes', 't.css'), '/* @theme t */\nsection { color: blue; }');
    expect((await repo.list()).decks[0]!.version).not.toBe(v1);
  });
});

describe('versions and sync with git', () => {
  it('uses the last commit touching the deck, and syncs a clone', async () => {
    const origin = tmp();
    run(origin, 'init', '-q', '-b', 'main');
    writeDeck(origin, 'a', GOOD);
    writeDeck(origin, 'b', GOOD);
    run(origin, 'add', '.');
    run(origin, 'commit', '-q', '-m', 'one');
    const repo = new DeckRepo(origin);
    const v1 = await repo.list();
    expect(v1.commit).toBe(run(origin, 'rev-parse', 'HEAD'));

    writeDeck(origin, 'a', GOOD + '\n---\n\n# Three\n');
    run(origin, 'commit', '-q', '-am', 'two');
    const v2 = await repo.list();
    const ver = (l: typeof v1, s: string) => l.decks.find((d) => d.slug === s)!.version;
    expect(ver(v2, 'a')).not.toBe(ver(v1, 'a'));
    expect(ver(v2, 'b')).toBe(ver(v1, 'b'));
    expect(v2.decks.find((d) => d.slug === 'a')!.slideCount).toBe(3);

    // a clone follows the origin through sync()
    const parent = tmp();
    run(parent, 'clone', '-q', origin, 'clone');
    const clone = new DeckRepo(path.join(parent, 'clone'));
    expect((await clone.list()).decks.find((d) => d.slug === 'a')!.slideCount).toBe(3);
    writeDeck(origin, 'a', GOOD);
    run(origin, 'commit', '-q', '-am', 'three');
    const synced = await clone.sync();
    expect(synced.pulled).toBe(true);
    expect(synced.decks.find((d) => d.slug === 'a')!.slideCount).toBe(2);
    expect(synced.commit).toBe(run(origin, 'rev-parse', 'HEAD'));
  });

  it('reports git failures as 502 SYNC_FAILED', async () => {
    const origin = tmp();
    run(origin, 'init', '-q', '-b', 'main');
    writeDeck(origin, 'a', GOOD);
    run(origin, 'add', '.');
    run(origin, 'commit', '-q', '-m', 'one');
    const clone = new DeckRepo(origin); // no upstream configured: pull fails
    await expect(clone.sync()).rejects.toMatchObject({ status: 502, code: 'SYNC_FAILED' });
  });

  it('sync is a no-op outside git and says so', async () => {
    const root = tmp();
    writeDeck(root, 'a', GOOD);
    const result = await new DeckRepo(root).sync();
    expect(result.pulled).toBe(false);
    expect(result.message).toMatch(/not a git checkout/i);
    expect(result.commit).toBeUndefined();
    expect(result.decks).toHaveLength(1);
  });

  it('does not treat a folder nested in another repo as a checkout', async () => {
    const outer = tmp();
    run(outer, 'init', '-q', '-b', 'main');
    const inner = path.join(outer, 'sub');
    writeDeck(inner, 'a', GOOD);
    const result = await new DeckRepo(inner).sync();
    expect(result.pulled).toBe(false);
  });
});

describe('teacher routes', () => {
  it('require sign-in and return the list and sync shape', async () => {
    setDeckRepo(new DeckRepo(FIXTURE));
    expect((await app.request('/api/teacher/decks')).status).toBe(401);
    expect((await app.request('/api/teacher/decks/sync', { method: 'POST' })).status).toBe(401);

    const teacher = await signedInTeacher(db.current().db, 'deck@example.org', 'Deck');
    const list = await (await teacher.call('GET', '/api/teacher/decks')).json();
    expect(list.decks[0]).toMatchObject({ slug: '06-tdd-first', exerciseSlideCount: 2 });
    expect(typeof list.syncedAt).toBe('string');

    const sync = await (await teacher.call('POST', '/api/teacher/decks/sync')).json();
    expect(sync).toMatchObject({ pulled: false });
    expect(sync.decks).toHaveLength(list.decks.length);
  });

  it('rewrites image urls to the asset route', async () => {
    const deck = await new DeckRepo(FIXTURE).getDeck('06-tdd-first');
    expect(deck?.slides.some((s) => s.html.includes('/api/decks/06-tdd-first/assets/meme.jpg'))).toBe(true);
  });
});

describe('print route', () => {
  it('requires a teacher, 404s for unknown decks and returns only plain slides', async () => {
    setDeckRepo(new DeckRepo(FIXTURE));
    expect((await app.request('/api/teacher/decks/06-tdd-first/print')).status).toBe(401);
    const teacher = await signedInTeacher(db.current().db, 'print@example.org', 'Print');
    expect((await teacher.call('GET', '/api/teacher/decks/nope/print')).status).toBe(404);

    const res = await teacher.call('GET', '/api/teacher/decks/06-tdd-first/print');
    expect(res.status).toBe(200);
    const body = await res.json();
    const deck = (await getDeckRepo().getDeck('06-tdd-first'))!;
    const plain = deck.slides.filter((s) => s.kind === 'slide');
    expect(plain.length).toBeLessThan(deck.slides.length);
    expect(body.title).toBe(deck.title);
    expect(typeof body.css).toBe('string');
    expect(body.slides.map((s: { index: number }) => s.index)).toEqual(plain.map((s) => s.index));
    expect(body.slides.every((s: { html: string }) => s.html.length > 0)).toBe(true);
  });
});

describe('asset route', () => {
  let root: string;
  beforeAll(() => {
    root = tmp();
    cpSync(FIXTURE, root, { recursive: true });
    const outside = tmp();
    writeFileSync(path.join(outside, 'secret.png'), 'secret');
    symlinkSync(path.join(outside, 'secret.png'), path.join(root, 'decks', '06-tdd-first', 'leak.png'));
    symlinkSync(outside, path.join(root, 'decks', '06-tdd-first', 'linkdir'));
    writeFileSync(path.join(root, 'decks', '06-tdd-first', '.hidden.png'), 'x');
    writeFileSync(path.join(root, 'decks', '06-tdd-first', 'notes.txt'), 'x');
    writeFileSync(path.join(root, 'themes', 'secret.png'), 'x');
    mkdirSync(path.join(root, 'decks', '06-tdd-first', 'dir.png'));
  });
  const get = (p: string) => {
    setDeckRepo(new DeckRepo(root));
    return app.request(`/api/decks/${p}`);
  };

  it('serves an image with type and cache headers', async () => {
    const res = await get('06-tdd-first/assets/meme.jpg');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=3600');
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(100);
  });

  it.each([
    ['plain ..', '06-tdd-first/assets/../../themes/secret.png'],
    ['encoded ..', '06-tdd-first/assets/%2e%2e/%2e%2e/themes/secret.png'],
    ['encoded slash', '06-tdd-first/assets/..%2f..%2fthemes%2fsecret.png'],
    ['double encoded', '06-tdd-first/assets/%252e%252e/themes/secret.png'],
    ['deck.md', '06-tdd-first/assets/deck.md'],
    ['symlink to outside file', '06-tdd-first/assets/leak.png'],
    ['symlinked dir', '06-tdd-first/assets/linkdir/secret.png'],
    ['dotfile', '06-tdd-first/assets/.hidden.png'],
    ['unknown extension', '06-tdd-first/assets/notes.txt'],
    ['directory', '06-tdd-first/assets/dir.png'],
    ['missing file', '06-tdd-first/assets/nope.png'],
    ['unknown slug', 'nope/assets/meme.jpg'],
    ['bad slug', 'Bad_Slug/assets/meme.jpg'],
    ['malformed escape', '06-tdd-first/assets/%E0%A4%A.png'],
  ])('returns 404 for %s', async (_name, p) => {
    expect((await get(p)).status).toBe(404);
  });

  it('singleton is built from DECKS_DIR', () => {
    const before = process.env.DECKS_DIR;
    process.env.DECKS_DIR = FIXTURE;
    setDeckRepo(null);
    expect(getDeckRepo().dir).toBe(FIXTURE);
    if (before === undefined) delete process.env.DECKS_DIR;
    else process.env.DECKS_DIR = before;
  });
});

const withSlug = (slug: string, title = 'Good deck') => `---\nmarp: true\ntitle: ${title}\nslug: ${slug}\n---\n\n# One\n\n![pic](pic.png)\n`;
const writeAt = (root: string, rel: string, content: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), content);
};
const summary = async (repo: DeckRepo) => (await repo.list()).decks.map((d) => [d.slug, d.path, d.error ? 'error' : 'ok']);

describe('nested deck layout', () => {
  it('finds deck.md at any depth and derives the slug from the folder', async () => {
    const root = tmp();
    writeAt(root, 'POS/3xHIF/06_TDD_FIRST/deck.md', GOOD);
    writeAt(root, 'POS/3xHIF/06_TDD_FIRST/lesson.adoc', 'text');
    writeAt(root, 'Algo and Data/2 AHIF/01__Intro/deck.md', GOOD);
    writeAt(root, 'POS/3xHIF/07_NO_DECK/notes.adoc', 'text');
    const decks = (await new DeckRepo(root).list()).decks;
    expect(decks.map((d) => [d.slug, d.path])).toEqual([
      ['algo-and-data-2-ahif-01-intro', 'Algo and Data/2 AHIF/01__Intro'],
      ['pos-3xhif-06-tdd-first', 'POS/3xHIF/06_TDD_FIRST'],
    ]);
    expect(decks.every((d) => !d.error)).toBe(true);
  });

  it('keeps the slug of the legacy decks/<slug> layout', async () => {
    const root = tmp();
    writeDeck(root, '06-tdd-first', GOOD);
    expect(await summary(new DeckRepo(root))).toEqual([['06-tdd-first', 'decks/06-tdd-first', 'ok']]);
  });

  it('prefers a front-matter slug and rejects an invalid one', async () => {
    const root = tmp();
    writeAt(root, 'POS/a/deck.md', withSlug('my-deck'));
    writeAt(root, 'POS/b/deck.md', withSlug('Not Valid'));
    writeAt(root, 'POS/c/deck.md', "---\nmarp: true\nslug: 'quoted-slug' # note\n---\n\n# One\n");
    const repo = new DeckRepo(root);
    const decks = (await repo.list()).decks;
    expect(decks.find((d) => d.path === 'POS/a')).toMatchObject({ slug: 'my-deck' });
    expect(decks.find((d) => d.path === 'POS/c')).toMatchObject({ slug: 'quoted-slug' });
    const bad = decks.find((d) => d.path === 'POS/b')!;
    expect(bad.error).toMatch(/invalid slug/i);
    expect(bad.slideCount).toBe(0);
    expect(await repo.getDeck('my-deck')).not.toBeNull();
    expect(await repo.getDeck('not-valid')).toBeNull();
  });

  it('flags every duplicate slug and serves none of them', async () => {
    const root = tmp();
    writeAt(root, 'A/x/deck.md', withSlug('same'));
    writeAt(root, 'B/y/deck.md', withSlug('same'));
    writeAt(root, 'C/deck.md', GOOD);
    writeDeck(root, 'c', GOOD); // derives to "c" as well
    const repo = new DeckRepo(root);
    const decks = (await repo.list()).decks;
    const dupes = decks.filter((d) => d.error);
    expect(dupes.map((d) => d.path).sort()).toEqual(['A/x', 'B/y', 'C', 'decks/c']);
    expect(dupes.find((d) => d.path === 'A/x')!.error).toBe('slug same also used by B/y. Give one of them a different slug: in its front matter.');
    expect(await repo.getDeck('same')).toBeNull();
    expect(await repo.getDeck('c')).toBeNull();
  });

  it('skips hidden folders and node_modules', async () => {
    const root = tmp();
    writeAt(root, 'ok/deck.md', GOOD);
    writeAt(root, '.git/x/deck.md', GOOD);
    writeAt(root, '.claude/skills/deck.md', GOOD);
    writeAt(root, 'node_modules/pkg/deck.md', GOOD);
    writeAt(root, 'ok/node_modules/deck.md', GOOD);
    writeAt(root, 'ok/.hidden/deck.md', GOOD);
    expect(await summary(new DeckRepo(root))).toEqual([['ok', 'ok', 'ok']]);
  });

  it('reads themes from a custom folder', async () => {
    const root = tmp();
    writeAt(root, 'lessons/a/deck.md', '---\nmarp: true\ntheme: custom\n---\n\n# One\n');
    writeAt(root, 'resources/slidebuddy-themes/custom.css', '/* @theme custom */\nsection { color: rgb(1, 2, 3); }');
    const deck = await new DeckRepo(root, { themesDir: 'resources/slidebuddy-themes' }).getDeck('lessons-a');
    expect(deck?.css).toContain('rgb(1, 2, 3)');
    const without = await new DeckRepo(root).getDeck('lessons-a');
    expect(without?.css).not.toContain('rgb(1, 2, 3)');
  });

  it('serves assets from the nested folder, with the same path rules', async () => {
    const root = tmp();
    writeAt(root, 'POS/3xHIF/06_TDD/deck.md', withSlug('tdd'));
    writeAt(root, 'POS/3xHIF/06_TDD/pic.png', 'PNG');
    writeAt(root, 'POS/3xHIF/06_TDD/img/deep.png', 'DEEP');
    writeAt(root, 'POS/3xHIF/secret.png', 'SECRET');
    setDeckRepo(new DeckRepo(root));
    const get = (p: string) => app.request(`/api/decks/${p}`);
    expect(await (await get('tdd/assets/pic.png')).text()).toBe('PNG');
    expect(await (await get('tdd/assets/img/deep.png')).text()).toBe('DEEP');
    expect((await get('tdd/assets/../secret.png')).status).toBe(404);
    expect((await get('tdd/assets/%2e%2e/secret.png')).status).toBe(404);
    expect((await get('tdd/assets/deck.md')).status).toBe(404);
    expect((await get('pos-3xhif-06-tdd/assets/pic.png')).status).toBe(404);
    const deck = await getDeckRepo().getDeck('tdd');
    expect(deck?.slides[0]!.html).toContain('/api/decks/tdd/assets/pic.png');
  });

  it('keeps the slug when a folder with a front-matter slug is moved', async () => {
    const root = tmp();
    run(root, 'init', '-q', '-b', 'main');
    writeAt(root, 'POS/3xHIF/06_TDD/deck.md', withSlug('tdd'));
    run(root, 'add', '.');
    run(root, 'commit', '-q', '-m', 'one');
    const repo = new DeckRepo(root);
    expect(await summary(repo)).toEqual([['tdd', 'POS/3xHIF/06_TDD', 'ok']]);
    mkdirSync(path.join(root, 'POS/4xHIF'), { recursive: true });
    renameSync(path.join(root, 'POS/3xHIF/06_TDD'), path.join(root, 'POS/4xHIF/06_TDD'));
    run(root, 'add', '-A');
    run(root, 'commit', '-q', '-m', 'move');
    expect(await summary(repo)).toEqual([['tdd', 'POS/4xHIF/06_TDD', 'ok']]);
    expect(await repo.getDeck('tdd')).not.toBeNull();
    expect(await repo.currentCommit('tdd')).toBe(run(root, 'rev-parse', 'HEAD'));
  });
});

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatReport, importDecks, type ImportOptions } from '../src/lib/decks/import.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { FIXTURE_DECKS } from './deck_fixtures.js';
import { useTestDb } from './helpers.js';
import { addTeacher } from '../src/lib/teachers.js';

const t = useTestDb();
const store = () => getDeckStore();
const OWNER = 'owner@example.org';
const run = (opts: Partial<ImportOptions> & { dir: string }) => importDecks(store(), t.current().db, { ownerEmail: OWNER, ...opts });
beforeAll(async () => {
  await addTeacher(t.current().db, OWNER, 'Owner');
});
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const deck = (title: string, body = '# One') => `---\nmarp: true\ntitle: ${title}\n---\n\n${body}\n`;
const THEME = '/* @theme school */\nsection { color: red; }\n';

function tmp(): string {
  const d = mkdtempSync(path.join(tmpdir(), 'decks-import-'));
  dirs.push(d);
  return d;
}
function put(root: string, file: string, content: string | Buffer) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}
const statusOf = (r: Awaited<ReturnType<typeof run>>, slug: string) => r.decks.find((d) => d.name === slug)?.status;

describe('import', () => {
  it('imports new decks, assets and themes, then reports unchanged', async () => {
    const root = tmp();
    put(root, 'themes/school.css', THEME);
    put(root, 'POS/a/deck.md', deck('A', '# One\n\n![x](pic.png)'));
    put(root, 'POS/a/pic.png', 'png-bytes');
    put(root, 'POS/a/notes.txt', 'ignored');
    put(root, 'POS/a/nested/deck.md', deck('Nested'));
    put(root, '.hidden/deck.md', deck('Hidden'));

    const first = await run({ dir: root });
    expect(first.counts).toMatchObject({ new: 3, error: 0 });
    expect(first.decks.map((d) => [d.name, d.status, d.folder])).toEqual([
      ['pos-a', 'new', 'POS'],
      ['pos-a-nested', 'new', 'POS/a'],
    ]);
    expect(first.themes).toEqual([{ name: 'school', status: 'new' }]);

    const a = await store().readAsset('pos-a', 'pic.png');
    expect(a?.body.toString()).toBe('png-bytes');
    expect(await store().readAsset('pos-a', 'notes.txt')).toBeNull();
    expect(await store().readAsset('pos-a-nested', 'pic.png')).toBeNull();
    const [row] = await t.current().db<{ source: string; hash: string | null; by: number | null }[]>`
      SELECT source, imported_hash AS hash, updated_by AS \`by\` FROM decks WHERE slug = 'pos-a'`;
    expect(row).toMatchObject({ source: 'import', by: null });
    expect(row!.hash).toMatch(/^[0-9a-f]{64}$/);

    const second = await run({ dir: root });
    expect(second.counts).toMatchObject({ new: 0, updated: 0, unchanged: 3, skipped: 0, error: 0 });
  });

  it('stores the parent path as folder (top-level decks get an empty folder)', async () => {
    const root = tmp();
    put(root, 'DBI/3xHIF/SQL/00_Introduction/deck.md', deck('Intro'));
    put(root, 'top/deck.md', deck('Top'));
    const r = await run({ dir: root });
    expect(r.counts.error).toBe(0);
    const rows = await t.current().db<{ slug: string; folder: string }[]>`SELECT slug, folder FROM decks WHERE slug IN ('dbi-3xhif-sql-00-introduction', 'top') ORDER BY slug`;
    const byFolder = Object.fromEntries(rows.map((x) => [x.slug, x.folder]));
    expect(Object.values(byFolder).sort()).toEqual(['', 'DBI/3xHIF/SQL']);
    expect(byFolder['dbi-3xhif-sql-00-introduction']).toBe('DBI/3xHIF/SQL');
  });

  it('re-import updates the folder of an unchanged deck without a new revision', async () => {
    const root = tmp();
    put(root, 'POS/x/y/deck.md', deck('Y'));
    await run({ dir: root });
    // Old behaviour stored the deck's own folder.
    await t.current().db`UPDATE decks SET folder = 'POS/x/y' WHERE slug = 'pos-x-y'`;
    const r = await run({ dir: root });
    expect(statusOf(r, 'pos-x-y')).toBe('updated');
    expect(await store().getSummary('pos-x-y')).toMatchObject({ folder: 'POS/x', revision: 1 });
    expect(statusOf(await run({ dir: root }), 'pos-x-y')).toBe('unchanged');
  });

  it('updates a deck changed in git and a changed theme', async () => {
    const root = tmp();
    put(root, 'themes/school.css', THEME);
    put(root, 'u/deck.md', deck('V1'));
    await run({ dir: root });
    put(root, 'u/deck.md', deck('V2'));
    put(root, 'u/pic.png', 'p');
    put(root, 'themes/school.css', THEME + 'h1 { color: blue; }\n');
    const r = await run({ dir: root });
    expect(statusOf(r, 'u')).toBe('updated');
    expect(r.themes[0]!.status).toBe('updated');
    const s = await store().getSummary('u');
    expect(s).toMatchObject({ title: 'V2', revision: 2, updatedBy: null, source: 'import' });
    expect(await store().readAsset('u', 'pic.png')).not.toBeNull();
  });

  it('skips a deck edited in the app unless --force', async () => {
    const root = tmp();
    put(root, 'e/deck.md', deck('Git'));
    await run({ dir: root });
    // An edit in the app: a new revision that is not an import.
    await store().upsertDeckFromFiles({ slug: 'e', folder: 'e', markdown: deck('App edit'), assets: [], source: 'app' });
    put(root, 'e/deck.md', deck('Git v2'));

    const skipped = await run({ dir: root });
    expect(statusOf(skipped, 'e')).toBe('skipped');
    expect(skipped.decks[0]!.message).toMatch(/--force/);
    expect((await store().getSummary('e'))!.title).toBe('App edit');

    const forced = await run({ dir: root, force: true });
    expect(statusOf(forced, 'e')).toBe('updated');
    expect((await store().getSummary('e'))!.title).toBe('Git v2');
    // After the forced import the deck counts as imported again.
    put(root, 'e/deck.md', deck('Git v3'));
    expect(statusOf(await run({ dir: root }), 'e')).toBe('updated');
  });

  it('writes nothing on --dry-run', async () => {
    const root = tmp();
    put(root, 'themes/dry.css', THEME.replace('school', 'dry'));
    put(root, 'd1/deck.md', deck('D1'));
    put(root, 'd2/deck.md', deck('D2'));
    const dry = await run({ dir: root, dryRun: true });
    expect(dry.counts).toMatchObject({ new: 3 });
    expect(await store().getSummary('d1')).toBeNull();
    expect(await t.current().db`SELECT 1 FROM deck_themes WHERE name = 'dry'`).toHaveLength(0);

    await run({ dir: root });
    put(root, 'd1/deck.md', deck('D1 changed'));
    const dry2 = await run({ dir: root, dryRun: true });
    expect(statusOf(dry2, 'd1')).toBe('updated');
    expect((await store().getSummary('d1'))!.title).toBe('D1');
  });

  it('reports invalid and duplicate slugs as errors and imports the rest', async () => {
    const root = tmp();
    put(root, 'ok/deck.md', deck('Ok'));
    put(root, 'bad/deck.md', '---\nslug: Bad Slug\n---\n\n# x\n');
    put(root, 'x1/deck.md', '---\nslug: same\n---\n\n# x\n');
    put(root, 'x2/deck.md', '---\nslug: same\n---\n\n# x\n');
    const r = await run({ dir: root });
    expect(r.counts).toMatchObject({ new: 1, error: 3 });
    expect(statusOf(r, 'ok')).toBe('new');
    expect(formatReport(r)).toMatch(/errors/);
  });

  it('stores a deck that does not render and reports it as an error', async () => {
    const root = tmp();
    put(root, 'broken/deck.md', '---\nmarp: true\n---\n\n# One\n\n```exercise\n{ not json\n```\n');
    const r = await run({ dir: root });
    expect(r.decks[0]).toMatchObject({ name: 'broken', status: 'error' });
    expect(await store().getSummary('broken')).toMatchObject({ error: expect.any(String) });
  });

  it('splits slides with several exercises on import, reports how many, and is unchanged the second time', async () => {
    const mcx = (q: string) => '```exercise\n' + JSON.stringify({ type: 'mc', title: 'T', question: q, options: ['a', 'b'], correctIndex: 1 }) + '\n```';
    const root = tmp();
    const source = deck('Split me', `# Intro\n\n---\n\n## Quiz\n\n${mcx('q1')}\n\n${mcx('q2')}\n`);
    put(root, 'two/deck.md', source);
    put(root, 'one/deck.md', deck('Fine', mcx('only')));
    const first = await run({ dir: root });
    expect(first.counts).toMatchObject({ new: 2, error: 0 });
    expect(first.decks.find((d) => d.name === 'two')).toMatchObject({ status: 'new', slidesSplit: 1 });
    expect(first.decks.find((d) => d.name === 'one')?.slidesSplit).toBeUndefined();
    expect(first.slidesSplit).toBe(1);
    expect(formatReport(first)).toContain('1 slide split into one exercise each.');
    const stored = await store().getDeck('two');
    expect(stored?.slides.map((s) => s.kind)).toEqual(['slide', 'exercise', 'dashboard', 'exercise', 'dashboard']);
    expect(stored?.slides.filter((s) => s.kind === 'exercise').every((s) => s.exercises.length === 1)).toBe(true);
    expect((await store().getSummary('two'))?.error).toBeUndefined();

    const second = await run({ dir: root });
    expect(second.counts).toMatchObject({ new: 0, updated: 0, unchanged: 2, skipped: 0, error: 0 });
    expect(second.slidesSplit).toBe(0);
    // a dry run on the unchanged folder agrees
    expect((await run({ dir: root, dryRun: true })).counts).toMatchObject({ unchanged: 2, updated: 0 });
  });

  it('imports the fixture decks and themes', async () => {
    const r = await run({ dir: FIXTURE_DECKS });
    expect(r.counts.error).toBe(0);
    expect(r.decks.map((d) => d.name)).toContain('06-tdd-first');
    expect(await store().getDeck('06-tdd-first')).not.toBeNull();
  });

  it('does not accept a missing directory', async () => {
    await expect(run({ dir: path.join(tmpdir(), 'nope-does-not-exist') })).rejects.toThrow(/not a directory/);
  });
});

describe('--pins-from-git', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

  it('turns commit pins into snapshots', async () => {
    const db = t.current().db;
    const root = tmp();
    git(root, 'init', '-q');
    put(root, 'themes/school.css', THEME);
    put(root, 'POS/pinned/deck.md', deck('Old title', '# Old\n\n![x](img/a.png)'));
    put(root, 'POS/pinned/img/a.png', 'old-image');
    put(root, 'POS/other/deck.md', deck('Other'));
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'v1');
    const c1 = git(root, 'rev-parse', 'HEAD');
    put(root, 'POS/pinned/deck.md', deck('New title', '# New'));
    put(root, 'POS/pinned/img/a.png', 'new-image');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'v2');

    const missing = 'f'.repeat(40);
    const now = new Date();
    for (const [course, slug, commit] of [
      ['c1', 'pos-pinned', c1],
      ['c2', 'pos-pinned', c1],
      ['c3', 'pos-other', c1],
      ['c4', 'pos-pinned', missing],
      ['c5', 'pos-pinned', null],
    ] as const) {
      await db`INSERT INTO course_decks (course_id, deck_slug, position, pinned_commit, added_at) VALUES (${course}, ${slug}, 1, ${commit}, ${now})`;
    }

    const dry = await run({ dir: root, pinsFromGit: true, dryRun: true });
    expect(dry.pins.filter((p) => p.status === 'new')).toHaveLength(2);
    expect(await db`SELECT 1 FROM deck_snapshots`).toHaveLength(0);

    const r = await run({ dir: root, pinsFromGit: true });
    expect(r.pins.map((p) => [p.name, p.status])).toEqual([
      ['pos-other@' + c1.slice(0, 7), 'new'],
      ['pos-pinned@' + c1.slice(0, 7), 'new'],
      ['pos-pinned@' + missing.slice(0, 7), 'error'],
    ]);
    expect(r.counts.error).toBe(1);

    const pins = await db<{ id: string; snap: number | null }[]>`SELECT course_id AS id, pinned_snapshot_id AS snap FROM course_decks ORDER BY course_id`;
    const byCourse = Object.fromEntries(pins.map((p) => [p.id, p.snap]));
    expect(byCourse.c1).not.toBeNull();
    expect(byCourse.c1).toBe(byCourse.c2);
    expect(byCourse.c3).not.toBeNull();
    expect(byCourse.c4).toBeNull();
    expect(byCourse.c5).toBeNull();

    // The snapshot holds the old content, while the deck itself is at HEAD.
    const snap = await store().getSnapshot(Number(byCourse.c1));
    expect(snap?.title).toBe('Old title');
    expect((await store().readSnapshotAsset(Number(byCourse.c1), 'img/a.png', 'pos-pinned'))?.body.toString()).toBe('old-image');
    expect((await store().getDeck('pos-pinned'))?.title).toBe('New title');
    expect((await store().readAsset('pos-pinned', 'img/a.png'))?.body.toString()).toBe('new-image');
    // (pins from git are stored as they were in git: they are not split)

    // Pins that are done are not touched again.
    const again = await run({ dir: root, pinsFromGit: true });
    expect(again.pins.map((p) => p.status)).toEqual(['error']);
  });
});

describe('import owner', () => {
  const ownersOf = async (slug: string) =>
    t.current().db<{ email: string; role: string }[]>`
      SELECT tc.email, m.role FROM deck_members m JOIN decks d ON d.id = m.deck_id JOIN teachers tc ON tc.id = m.teacher_id
      WHERE d.slug = ${slug} ORDER BY m.role DESC, tc.email
    `;

  it('makes the --owner teacher the owner of new decks (case-insensitive email)', async () => {
    const root = tmp();
    put(root, 'own-a/deck.md', deck('A'));
    const r = await run({ dir: root, ownerEmail: ` ${OWNER.toUpperCase()} ` });
    expect(statusOf(r, 'own-a')).toBe('new');
    expect(await ownersOf('own-a')).toEqual([{ email: OWNER, role: 'owner' }]);
  });

  it('keeps the members of an existing deck on re-import, even with another owner given', async () => {
    const db = t.current().db;
    const other = (await addTeacher(db, 'other-owner@example.org', 'Other')).teacher;
    const editor = (await addTeacher(db, 'editor@example.org', 'Editor')).teacher;
    const root = tmp();
    put(root, 'keep/deck.md', deck('Keep'));
    await run({ dir: root });
    const id = (await db<{ id: number }[]>`SELECT id FROM decks WHERE slug = 'keep'`)[0]!.id;
    await db`INSERT INTO deck_members (deck_id, teacher_id, role, added_at) VALUES (${id}, ${editor.id}, 'editor', ${new Date()})`;
    put(root, 'keep/deck.md', deck('Keep', '# One\n\n---\n\n# Two'));
    const r = await run({ dir: root, ownerEmail: other.email });
    expect(statusOf(r, 'keep')).toBe('updated');
    expect(await ownersOf('keep')).toEqual([
      { email: 'editor@example.org', role: 'editor' },
      { email: OWNER, role: 'owner' },
    ]);
  });

  it('reports new decks as errors without a resolvable owner and writes nothing for them', async () => {
    const root = tmp();
    put(root, 'noown/deck.md', deck('NoOwn'));
    const missing = await run({ dir: root, ownerEmail: '' });
    expect(missing.decks).toEqual([expect.objectContaining({ name: 'noown', status: 'error', message: expect.stringMatching(/--owner.*OWNERSHIP_ADMIN_EMAIL/) })]);
    const unknown = await run({ dir: root, ownerEmail: 'nobody@example.org' });
    expect(unknown.decks[0]).toMatchObject({ status: 'error', message: expect.stringMatching(/nobody@example.org.*not a registered teacher/) });
    expect(await store().getSummary('noown')).toBeNull();
    // Without new decks no owner is needed.
    expect((await run({ dir: tmp(), ownerEmail: '' })).counts.error).toBe(0);
  });
});

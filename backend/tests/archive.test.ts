import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { CourseDetailResponse, ReviewResponse } from '../src/lib/api_types.js';
import { DeckRepo, setDeckRepo } from '../src/lib/decks/repo.js';
import { ensureArchived, resetPinningWarning } from '../src/lib/school_years.js';
import { COURSE_A, COURSE_B, COURSE_OLD, TEACHER_EMAIL, assignDeck, studentSession, useCourseRoster, type TestStudentSession } from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { usePilotDeck } from './live_helpers.js';

const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let anna: TestStudentSession;
let root: string;
let repo: DeckRepo;
let v1: string;
let v2: string;

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, stdio: 'pipe' }).toString().trim();
const deckMd = (title: string) => `---\nmarp: true\ntitle: ${title}\n---\n\n# ${title} one\n\n![pic](img.png)\n\n---\n\n# ${title} two\n`;
const write = (rel: string, content: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), content);
};

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'archive-'));
  git('init', '-q');
  write('decks/d1/deck.md', deckMd('Old'));
  write('decks/d1/img.png', 'OLD-BYTES');
  git('add', '.');
  git('commit', '-qm', 'v1');
  v1 = git('rev-parse', 'HEAD');
  repo = new DeckRepo(root);
  setDeckRepo(repo);
  cleanup = await useCourseRoster();
  teacher = await signedInTeacher(t.current().db, TEACHER_EMAIL, 'T');
  anna = await studentSession(t.current().db, 'anna@example.org');
});
afterAll(() => {
  cleanup();
  setDeckRepo(null);
  rmSync(root, { recursive: true, force: true });
});
beforeEach(async () => {
  const db = t.current().db;
  await db`DELETE FROM course_decks`;
  await db`DELETE FROM school_years`;
  await db`DELETE FROM presentations`;
});

const pinnedOf = async (courseId: string, slug = 'd1') =>
  (await t.current().db<{ p: string | null }[]>`SELECT pinned_commit AS p FROM course_decks WHERE course_id = ${courseId} AND deck_slug = ${slug}`)[0]?.p;

describe('ensureArchived', () => {
  it('pins the decks of an archived year only, once', async () => {
    const db = t.current().db;
    await repo.list();
    await assignDeck(db, COURSE_OLD, 'd1', 1, 2);
    await assignDeck(db, COURSE_A, 'd1', 1, 2);

    expect(await ensureArchived(db)).toEqual(['2001/02']);
    expect(await pinnedOf(COURSE_OLD)).toBe(v1);
    expect(await pinnedOf(COURSE_A)).toBeNull();
    const [row] = await db<{ archivedAt: Date | null }[]>`SELECT archived_at AS archivedAt FROM school_years WHERE id = '2001/02'`;
    expect(row?.archivedAt).toBeTruthy();

    // A later commit must not move the pin, and a second run does nothing.
    write('decks/d1/deck.md', deckMd('New'));
    write('decks/d1/img.png', 'NEW-BYTES');
    git('add', '.');
    git('commit', '-qm', 'v2');
    v2 = git('rev-parse', 'HEAD');
    expect(await ensureArchived(db)).toEqual([]);
    expect(await pinnedOf(COURSE_OLD)).toBe(v1);
  });

  it('leaves the pin empty and warns outside a git checkout', async () => {
    const db = t.current().db;
    const plain = mkdtempSync(path.join(tmpdir(), 'plain-'));
    try {
      mkdirSync(path.join(plain, 'decks/d1'), { recursive: true });
      writeFileSync(path.join(plain, 'decks/d1/deck.md'), deckMd('Plain'));
      setDeckRepo(new DeckRepo(plain));
      resetPinningWarning();
      await assignDeck(db, COURSE_OLD, 'd1', 1, 2);
      await ensureArchived(db);
      expect(await pinnedOf(COURSE_OLD)).toBeNull();
      const [y] = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM school_years WHERE id = '2001/02' AND archived_at IS NOT NULL`;
      expect(Number(y?.n)).toBe(1);
      const detail = (await (await teacher.call('GET', `/api/courses/${COURSE_OLD}`)).json()) as CourseDetailResponse;
      expect(detail.pinWarning).toBe(true);
    } finally {
      setDeckRepo(repo);
      rmSync(plain, { recursive: true, force: true });
    }
  });
});

describe('pinned deck in student review', () => {
  beforeEach(async () => {
    const db = t.current().db;
    write('decks/d1/deck.md', deckMd('Old'));
    write('decks/d1/img.png', 'OLD-BYTES');
    // Re-create the v1 state as the pin target without rewriting history: pin by hand to v1.
    await assignDeck(db, COURSE_OLD, 'd1', 1, 2);
    await db`UPDATE course_decks SET pinned_commit = ${v1} WHERE course_id = ${COURSE_OLD}`;
    await assignDeck(db, COURSE_A, 'd1', 1, 2);
    write('decks/d1/deck.md', deckMd('New'));
    write('decks/d1/img.png', 'NEW-BYTES');
    await repo.list();
  });

  it('serves the pinned commit for an archived course and the current deck otherwise', async () => {
    const old = (await (await anna.get(`/api/student/courses/${COURSE_OLD}/decks/d1`)).json()) as ReviewResponse;
    expect(old.title).toBe('Old');
    expect(old.slides[0]!.html).toContain(`/api/decks/d1/at/${v1}/assets/img.png`);
    const cur = (await (await anna.get(`/api/student/courses/${COURSE_A}/decks/d1`)).json()) as ReviewResponse;
    expect(cur.title).toBe('New');
    expect(cur.slides[0]!.html).toContain('/api/decks/d1/assets/img.png');
  });

  it('serves pinned assets from git on the public and the student route', async () => {
    const pub = await app.request(`/api/decks/d1/at/${v1}/assets/img.png`);
    expect(pub.status).toBe(200);
    expect(pub.headers.get('Content-Type')).toBe('image/png');
    expect(await pub.text()).toBe('OLD-BYTES');
    expect(await (await app.request('/api/decks/d1/assets/img.png')).text()).toBe('NEW-BYTES');
    const stu = await anna.get(`/api/student/courses/${COURSE_OLD}/decks/d1/assets/img.png`);
    expect(await stu.text()).toBe('OLD-BYTES');
  });

  it('rejects bad commits, traversal and files that are not assets', async () => {
    const get = async (p: string) => (await app.request(p)).status;
    expect(await get('/api/decks/d1/at/HEAD/assets/img.png')).toBe(400);
    expect(await get(`/api/decks/d1/at/${v1.toUpperCase()}/assets/img.png`)).toBe(400);
    expect(await get(`/api/decks/d1/at/${v1.slice(0, 39)}/assets/img.png`)).toBe(400);
    expect(await get(`/api/decks/d1/at/${'0'.repeat(40)}/assets/img.png`)).toBe(404);
    expect(await get(`/api/decks/d1/at/${v1}/assets/..%2F..%2Fdeck.md`)).toBe(404);
    expect(await get(`/api/decks/d1/at/${v1}/assets/../img.png`)).toBe(404);
    expect(await get(`/api/decks/d1/at/${v1}/assets/%2e%2e/d1/img.png`)).toBe(404);
    expect(await get(`/api/decks/d1/at/${v1}/assets/deck.md`)).toBe(404);
    expect(await get(`/api/decks/d1/at/${v1}/assets/.git/config`)).toBe(404);
    expect(await get(`/api/decks/d1/at/${v1}/assets/missing.png`)).toBe(404);
    expect(await get(`/api/decks/..%2Fx/at/${v1}/assets/img.png`)).toBe(404);
  });

  it('getDeckAt returns null for an unknown commit', async () => {
    expect(await repo.getDeckAt('d1', '0'.repeat(40))).toBeNull();
    expect(await repo.getDeckAt('d1', 'nope')).toBeNull();
    expect((await repo.getDeckAt('d1', v1))?.title).toBe('Old');
    expect(await repo.getDeckAt('d1', v1)).toBe(await repo.getDeckAt('d1', v1)); // cached
  });

  it('falls back to the current deck when the pinned commit is unknown', async () => {
    await t.current().db`UPDATE course_decks SET pinned_commit = ${'0'.repeat(40)} WHERE course_id = ${COURSE_OLD}`;
    const res = (await (await anna.get(`/api/student/courses/${COURSE_OLD}/decks/d1`)).json()) as ReviewResponse;
    expect(res.title).toBe('New');
  });
});

describe('archived courses are read-only for the teacher', () => {
  const OLD = `/api/courses/${COURSE_OLD}`;
  beforeEach(async () => {
    await usePilotDeck();
    await assignDeck(t.current().db, COURSE_OLD, '06-tdd-first', 1, 0);
  });
  afterAll(() => setDeckRepo(repo));

  it('answers 409 ARCHIVED for every change', async () => {
    const code = async (r: Promise<Response>) => ((await (await r).json()) as { error: string }).error;
    expect(await code(teacher.call('POST', `${OLD}/decks`, { slug: '06-tdd-first' }))).toBe('ARCHIVED');
    expect(await code(teacher.call('PUT', `${OLD}/decks/order`, { slugs: ['06-tdd-first'] }))).toBe('ARCHIVED');
    expect(await code(teacher.call('PATCH', `${OLD}/decks/06-tdd-first`, { unlockedTo: 3 }))).toBe('ARCHIVED');
    expect(await code(teacher.call('DELETE', `${OLD}/decks/06-tdd-first`))).toBe('ARCHIVED');
    expect(await code(teacher.call('POST', `${OLD}/presentations`, { slug: '06-tdd-first' }))).toBe('ARCHIVED');
  });

  it('refuses copying into an archived course but allows copying out of it', async () => {
    const into = await teacher.call('POST', `/api/courses/${COURSE_A}/decks/copy`, { slugs: ['06-tdd-first'], targets: [COURSE_OLD] });
    expect(into.status).toBe(400);
    const out = await teacher.call('POST', `${OLD}/decks/copy`, { slugs: ['06-tdd-first'], targets: [COURSE_B] });
    expect(out.status).toBe(200);
  });

  it('still allows code, revoke, restore and participation', async () => {
    expect((await teacher.call('POST', `${OLD}/code`)).status).toBe(200);
    expect((await teacher.call('POST', `${OLD}/students/anna@example.org/revoke`)).status).toBe(204);
    expect((await teacher.call('POST', `${OLD}/students/anna@example.org/restore`)).status).toBe(204);
    expect((await teacher.call('GET', `${OLD}/participation`)).status).toBe(200);
    expect((await teacher.call('GET', `${OLD}/decks`)).status).toBe(200);
  });
});

describe('pinned deck in a nested folder', () => {
  let nested: string;
  let c1: string;
  const ng = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: nested, stdio: 'pipe' }).toString().trim();
  const nwrite = (rel: string, content: string) => {
    mkdirSync(path.dirname(path.join(nested, rel)), { recursive: true });
    writeFileSync(path.join(nested, rel), content);
  };
  const nestedMd = (title: string) => `---\nmarp: true\ntheme: t\ntitle: ${title}\nslug: tdd\n---\n\n# ${title}\n\n![pic](img/pic.png)\n`;

  beforeAll(() => {
    nested = mkdtempSync(path.join(tmpdir(), 'archive-nested-'));
    ng('init', '-q');
    nwrite('POS/3xHIF/06_TDD/deck.md', nestedMd('Old'));
    nwrite('POS/3xHIF/06_TDD/img/pic.png', 'OLD-BYTES');
    nwrite('POS/3xHIF/07_Derived/deck.md', deckMd('Derived'));
    nwrite('resources/slidebuddy-themes/t.css', '/* @theme t */\nsection { color: rgb(9, 8, 7); }');
    ng('add', '.');
    ng('commit', '-qm', 'c1');
    c1 = ng('rev-parse', 'HEAD');
    // The deck is edited and moved afterwards; the pin still finds it by slug.
    mkdirSync(path.join(nested, 'POS/4xHIF'), { recursive: true });
    ng('mv', 'POS/3xHIF/06_TDD', 'POS/4xHIF/06_TDD');
    nwrite('POS/4xHIF/06_TDD/deck.md', nestedMd('New'));
    nwrite('POS/4xHIF/06_TDD/img/pic.png', 'NEW-BYTES');
    ng('add', '-A');
    ng('commit', '-qm', 'c2');
  });
  afterAll(() => rmSync(nested, { recursive: true, force: true }));

  it('renders the deck and its assets as they were at the pinned commit', async () => {
    const r = new DeckRepo(nested, { themesDir: 'resources/slidebuddy-themes' });
    setDeckRepo(r);
    const old = await r.getDeckAt('tdd', c1);
    expect(old?.title).toBe('Old');
    expect(old?.slides[0]!.html).toContain(`/api/decks/tdd/at/${c1}/assets/img/pic.png`);
    expect(old?.css).toContain('rgb(9, 8, 7)');
    expect(await r.getDeckAt('tdd', c1)).toBe(old); // cached
    expect((await r.getDeckAt('pos-3xhif-07-derived', c1))?.title).toBe('Derived');
    expect(await r.getDeckAt('nope', c1)).toBeNull();

    expect((await r.readAssetAt('tdd', c1, 'img/pic.png'))?.body.toString()).toBe('OLD-BYTES');
    expect(await (await app.request(`/api/decks/tdd/at/${c1}/assets/img/pic.png`)).text()).toBe('OLD-BYTES');
    expect(await (await app.request('/api/decks/tdd/assets/img/pic.png')).text()).toBe('NEW-BYTES');
    expect((await app.request(`/api/decks/tdd/at/${c1}/assets/deck.md`)).status).toBe(404);
    expect(await r.currentCommit('tdd')).toBe(ng('rev-parse', 'HEAD'));
  });
});

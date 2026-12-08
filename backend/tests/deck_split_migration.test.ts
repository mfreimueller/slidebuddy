import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { dropTestDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { MIGRATIONS } from '../src/db/migrations/index.js';
import { SQL, type SQLInstance } from '../src/db/sql.js';
import { canonicalAssets, sha256, snapshotHash, themesStamp } from '../src/lib/decks/hash.js';
import { parseDeck } from '../src/lib/decks/parse.js';
import { splitDecksToOneExercisePerSlide } from '../src/lib/decks/split_migration.js';

// The seeded decks have no creator: migration 17 gives them to this teacher.
beforeAll(() => {
  process.env.OWNERSHIP_ADMIN_EMAIL = 't@example.com';
});
afterAll(() => {
  delete process.env.OWNERSHIP_ADMIN_EMAIL;
});

const mc = (q: string) => JSON.stringify({ type: 'mc', title: 'T', question: q, options: ['a', 'b'], correctIndex: 1 });
const fence = (q: string) => '```exercise\n' + mc(q) + '\n```';
const FM = '---\nmarp: true\ntheme: default\n---\n\n';

// authoring slides: 1 plain, 2 with two exercises, 3 plain.
// old rendered: 1 slide, 2 exercise, 3 dashboard, 4 slide. New rendered: 1 slide, 2 ex, 3 dash, 4 ex, 5 dash, 6 slide.
const LEGACY = `${FM}# Intro\n\n---\n\n## Quiz\n\n${fence('q1')}\n\n${fence('q2')}\n\n---\n\n# Outro\n`;

async function freshDbAt(version: number): Promise<{ db: SQLInstance; dbName: string }> {
  const adminUrl = config().testAdminUrl;
  const dbName = `slidebuddy_test_${randomUUID().replace(/-/g, '')}`;
  const admin = SQL(adminUrl);
  await admin.unsafe(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.close();
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  const db = SQL(url.toString());
  await db.unsafe(`CREATE TABLE schema_migrations (version INT PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  for (const m of MIGRATIONS.filter((m) => m.version <= version)) {
    for (const stmt of m.statements) await db.unsafe(stmt);
    await db`INSERT INTO schema_migrations (version) VALUES (${m.version})`;
  }
  return { db, dbName };
}

const T0 = new Date('2026-01-01T10:00:00Z');

async function seedTeacher(db: SQLInstance): Promise<number> {
  return (await db`INSERT INTO teachers (email, display_name, created_at) VALUES ('t@example.com', 'T', ${T0})`).lastInsertRowid;
}

interface SeedDeck {
  slug: string;
  markdown: string;
  good?: string | null;
  revision?: number;
  goodRevision?: number | null;
  parseError?: string | null;
  importedHash?: string | null;
  teacherId: number;
}

async function seedDeck(db: SQLInstance, d: SeedDeck): Promise<number> {
  const good = d.good === undefined ? d.markdown : d.good;
  const res = await db`
    INSERT INTO decks (slug, folder, title, markdown, revision, slide_count, exercise_slide_count, parse_error, good_markdown, good_revision,
                       created_at, updated_at, updated_by, source, imported_hash)
    VALUES (${d.slug}, 'f', ${d.slug}, ${d.markdown}, ${d.revision ?? 3}, 3, 1, ${d.parseError ?? null}, ${good}, ${d.goodRevision === undefined ? (d.revision ?? 3) : d.goodRevision},
            ${T0}, ${T0}, ${d.teacherId}, 'import', ${d.importedHash ?? null})
  `;
  return res.lastInsertRowid;
}

const row = async (db: SQLInstance, slug: string) =>
  (await db<{ markdown: string; good: string | null; revision: number; goodRevision: number | null; slides: number; ex: number; hash: string | null; updatedAt: Date; updatedBy: number | null }[]>`
    SELECT markdown, good_markdown AS good, revision, good_revision AS goodRevision, slide_count AS slides, exercise_slide_count AS ex,
           imported_hash AS hash, updated_at AS updatedAt, updated_by AS updatedBy FROM decks WHERE slug = ${slug}`)[0]!;

const unlocked = async (db: SQLInstance, course: string, slug: string) =>
  Number((await db<{ n: number }[]>`SELECT unlocked_to AS n FROM course_decks WHERE course_id = ${course} AND deck_slug = ${slug}`)[0]!.n);

async function withDb(version: number, fn: (db: SQLInstance) => Promise<void>) {
  const t = await freshDbAt(version);
  try {
    await fn(t.db);
  } finally {
    await dropTestDb(t);
  }
}

describe('migration 0010: one exercise per slide', () => {
  it('splits the deck, keeps metadata, remaps served numbers only, pins open presentations, and is re-runnable', async () => {
    await withDb(9, async (db) => {
      const tid = await seedTeacher(db);
      const oldHash = sha256(LEGACY, canonicalAssets({}));
      const deckId = await seedDeck(db, { slug: 'legacy', markdown: LEGACY, teacherId: tid, importedHash: oldHash });
      await seedDeck(db, { slug: 'edited', markdown: LEGACY, teacherId: tid, importedHash: 'f'.repeat(64) });
      await seedDeck(db, { slug: 'plain', markdown: `${FM}# A\n\n---\n\n${fence('x')}\n`, teacherId: tid });

      // an old snapshot of the legacy content
      const snap = (await db`
        INSERT INTO deck_snapshots (deck_id, revision, hash, markdown, assets, created_at) VALUES (${deckId}, 2, ${'a'.repeat(64)}, ${LEGACY}, '{}', ${T0})
      `).lastInsertRowid;

      // course decks, numbered as the old deck rendered
      const cd = async (course: string, slug: string, n: number, pinned: number | null, commit: string | null = null) =>
        db`INSERT INTO course_decks (course_id, deck_slug, position, unlocked_to, pinned_snapshot_id, pinned_commit, added_at)
           VALUES (${course}, ${slug}, 1, ${n}, ${pinned}, ${commit}, ${T0})`;
      await cd('c-zero', 'legacy', 0, null);
      await cd('c-one', 'legacy', 1, null);
      await cd('c-ex', 'legacy', 2, null);
      await cd('c-dash', 'legacy', 3, null);
      await cd('c-after', 'legacy', 4, null);
      await cd('c-all', 'legacy', 4, null);
      await cd('c-pinned', 'legacy', 4, snap); // served from the snapshot: untouched
      await cd('c-commit', 'legacy', 4, null, 'a'.repeat(40)); // legacy pin never snapshotted: served from the current deck
      await cd('c-plain', 'plain', 2, null);
      await db`INSERT INTO review_codes (teacher_id, deck_slug, code, max_slide, created_at) VALUES (${tid}, 'legacy', 'AAAAAA', 4, ${T0}), (${tid}, 'legacy', 'BBBBBB', 1, ${T0})`;

      const mkPres = async (code: string, snapshot: number | null) =>
        (await db`INSERT INTO presentations (teacher_id, deck_slug, deck_snapshot_id, live_code, current_slide, max_reached, status, started_at, last_activity_at)
                  VALUES (${tid}, 'legacy', ${snapshot}, ${code}, 4, 4, 'live', ${T0}, ${T0})`).lastInsertRowid;
      const presFree = await mkPres('P11111', null);
      const presSnap = await mkPres('P22222', snap);

      await runMigrations(db);

      // the deck
      const after = await row(db, 'legacy');
      expect(after.markdown).toBe(
        `${FM}# Intro\n\n---\n\n## Quiz\n\n${fence('q1')}\n\n---\n\n## Quiz\n\n${fence('q2')}\n\n---\n\n# Outro\n`
      );
      expect(after.good).toBe(after.markdown);
      expect(after.revision).toBe(4);
      expect(after.goodRevision).toBe(4);
      expect([after.slides, after.ex]).toEqual([4, 2]);
      expect(after.hash).toBe(sha256(after.markdown, canonicalAssets({}))); // matched the old content: follows it
      expect(after.updatedAt.toISOString()).toBe(T0.toISOString());
      expect(after.updatedBy).toBe(tid);
      expect((await row(db, 'edited')).hash).toBe('f'.repeat(64)); // edited in the app: left
      const plain = await row(db, 'plain');
      expect([plain.revision, plain.markdown]).toEqual([3, `${FM}# A\n\n---\n\n${fence('x')}\n`]);

      // new rendered: 1 slide, 2 ex, 3 dash, 4 ex, 5 dash, 6 slide
      const newKinds = parseDeck({ slug: 'legacy', markdown: after.markdown, themes: [], assetBase: '/a', version: 'v', maxExercisesPerSlide: 1 }).slides.map((s) => s.kind);
      expect(newKinds).toEqual(['slide', 'exercise', 'dashboard', 'exercise', 'dashboard', 'slide']);

      expect(await unlocked(db, 'c-zero', 'legacy')).toBe(0);
      expect(await unlocked(db, 'c-one', 'legacy')).toBe(1);
      expect(await unlocked(db, 'c-ex', 'legacy')).toBe(5); // old exercise slide -> last successor
      expect(await unlocked(db, 'c-dash', 'legacy')).toBe(5);
      expect(await unlocked(db, 'c-after', 'legacy')).toBe(6);
      expect(await unlocked(db, 'c-all', 'legacy')).toBe(6);
      expect(await unlocked(db, 'c-pinned', 'legacy')).toBe(4);
      expect(await unlocked(db, 'c-commit', 'legacy')).toBe(6);
      expect(await unlocked(db, 'c-plain', 'plain')).toBe(2);
      const codes = await db<{ code: string; n: number }[]>`SELECT code, max_slide AS n FROM review_codes ORDER BY code`;
      expect(codes.map((c) => [c.code, Number(c.n)])).toEqual([['AAAAAA', 6], ['BBBBBB', 1]]);

      // presentations
      const pins = await db<{ id: number; s: number | null }[]>`SELECT id, deck_snapshot_id AS s FROM presentations ORDER BY id`;
      expect(Number(pins[1]!.s)).toBe(snap);
      const pinned = Number(pins[0]!.s);
      expect(pinned).toBeGreaterThan(0);
      expect(pinned).not.toBe(snap);
      const content = (await db<{ markdown: string; hash: string }[]>`SELECT markdown, hash FROM deck_snapshots WHERE id = ${pinned}`)[0]!;
      expect(content.markdown).toBe(LEGACY);
      const stamps = await db<{ name: string; h: string }[]>`SELECT name, SHA2(css, 256) AS h FROM deck_themes ORDER BY name`;
      expect(content.hash).toBe(snapshotHash(LEGACY, {}, themesStamp(stamps)));
      // snapshots themselves are never changed
      expect((await db<{ markdown: string }[]>`SELECT markdown FROM deck_snapshots WHERE id = ${snap}`)[0]!.markdown).toBe(LEGACY);
      void presFree;
      void presSnap;

      // re-run after the fact (e.g. a crash before the version was recorded): nothing moves twice
      await db`DELETE FROM schema_migrations WHERE version = 10`;
      await runMigrations(db);
      expect(await unlocked(db, 'c-after', 'legacy')).toBe(6);
      expect((await row(db, 'legacy')).revision).toBe(4);
      expect(await splitDecksToOneExercisePerSlide(db)).toEqual({ changed: [], failed: [] });
    });
  });

  it('with a broken latest revision: splits the last good version, serves its numbers, leaves the broken draft', async () => {
    await withDb(9, async (db) => {
      const tid = await seedTeacher(db);
      const broken = `${FM}# Intro\n\n---\n\n${fence('q1')}\n\n${fence('q2')}\n\n\`\`\`exercise\n{ nope\n\`\`\`\n`;
      await seedDeck(db, { slug: 'draft', markdown: broken, good: LEGACY, revision: 7, goodRevision: 5, parseError: 'Slide 3: bad', teacherId: tid });
      await db`INSERT INTO course_decks (course_id, deck_slug, position, unlocked_to, added_at) VALUES ('c', 'draft', 1, 4, ${T0})`;
      await runMigrations(db);
      const after = await row(db, 'draft');
      expect(after.markdown).toBe(broken); // cannot be verified: untouched
      expect(after.revision).toBe(7);
      expect(after.good).toContain('## Quiz\n\n```exercise');
      expect(after.good).not.toBe(LEGACY);
      expect(after.goodRevision).toBe(6);
      expect(after.slides).toBe(4);
      expect(await unlocked(db, 'c', 'draft')).toBe(6);
    });
  });

  it('leaves a deck that does not verify as it is and reports it', async () => {
    await withDb(9, async (db) => {
      const tid = await seedTeacher(db);
      // an exercise fence inside a blockquote is not top-level: the splitter cannot separate it from its neighbour
      const nested = `${FM}## Q\n\n> \`\`\`exercise\n> ${mc('n')}\n> \`\`\`\n\n${fence('a')}\n\n${fence('b')}\n`;
      await seedDeck(db, { slug: 'nested', markdown: nested, teacherId: tid });
      await db`INSERT INTO course_decks (course_id, deck_slug, position, unlocked_to, added_at) VALUES ('c', 'nested', 1, 3, ${T0})`;
      const report = await splitDecksToOneExercisePerSlide(db, () => {});
      expect(report.changed).toEqual([]);
      expect(report.failed.map((f) => f.slug)).toEqual(['nested']);
      const after = await row(db, 'nested');
      expect([after.markdown, after.revision]).toEqual([nested, 3]);
      expect(await unlocked(db, 'c', 'nested')).toBe(3);
    });
  });

  it('keeps CRLF decks CRLF and does not create snapshots when no presentation needs one', async () => {
    await withDb(9, async (db) => {
      const tid = await seedTeacher(db);
      const crlf = LEGACY.replace(/\n/g, '\r\n');
      await seedDeck(db, { slug: 'crlf', markdown: crlf, teacherId: tid });
      await runMigrations(db);
      const after = await row(db, 'crlf');
      expect(after.markdown.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
      expect(after.markdown.match(/\r\n---\r\n/g)).toHaveLength(4); // front matter end + 3 separators
      expect((await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM deck_snapshots`)[0]!.n).toBe(0);
    });
  });
});

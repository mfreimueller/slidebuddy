import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { dropTestDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { MIGRATIONS } from '../src/db/migrations/index.js';
import { SQL, type SQLInstance } from '../src/db/sql.js';

// Migration 17 (docs/spec-ownership-public-auth.md §3.1): deck owners and editors from the history, admin for decks without a creator.

afterEach(() => {
  delete process.env.OWNERSHIP_ADMIN_EMAIL;
});

async function dbAt16(): Promise<{ db: SQLInstance; dbName: string }> {
  const adminUrl = config().testAdminUrl;
  const dbName = `slidebuddy_test_${randomUUID().replace(/-/g, '')}`;
  const admin = SQL(adminUrl);
  await admin.unsafe(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.close();
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  const db = SQL(url.toString());
  await db.unsafe(`CREATE TABLE schema_migrations (version INT PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  for (const m of MIGRATIONS.filter((m) => m.version <= 16)) {
    for (const stmt of m.statements) await db.unsafe(stmt);
    await m.run?.(db);
    await db`INSERT INTO schema_migrations (version) VALUES (${m.version})`;
  }
  return { db, dbName };
}

const now = new Date('2026-01-01T10:00:00Z');
const teacher = async (db: SQLInstance, email: string) =>
  (await db`INSERT INTO teachers (email, display_name, created_at) VALUES (${email}, ${email}, ${now})`).lastInsertRowid;
const deck = async (db: SQLInstance, slug: string, createdBy: number | null, updatedBy: number | null, deleted = false) =>
  (
    await db`INSERT INTO decks (slug, folder, title, markdown, created_at, created_by, updated_at, updated_by, source, deleted_at)
             VALUES (${slug}, '', ${slug}, 'md', ${now}, ${createdBy}, ${now}, ${updatedBy}, 'app', ${deleted ? now : null})`
  ).lastInsertRowid;
const version = async (db: SQLInstance, deckId: number, revision: number, savedBy: number | null) =>
  db`INSERT INTO deck_versions (deck_id, revision, title, markdown, assets, saved_at, saved_by, saved_via, created_at)
     VALUES (${deckId}, ${revision}, 't', 'md', '{}', ${now}, ${savedBy}, 'teacher', ${now})`;
const members = async (db: SQLInstance, slug: string) =>
  db<{ email: string; role: string }[]>`
    SELECT t.email, m.role FROM deck_members m JOIN decks d ON d.id = m.deck_id JOIN teachers t ON t.id = m.teacher_id
    WHERE d.slug = ${slug} ORDER BY m.role DESC, t.email`;

describe('migration 0017', () => {
  it('backfills owners and editors, soft-deleted decks included, and gives creator-less decks to the admin', async () => {
    const { db, dbName } = await dbAt16();
    try {
      const a = await teacher(db, 'a@example.org');
      const b = await teacher(db, 'b@example.org');
      const c = await teacher(db, 'c@example.org');
      const gone = await teacher(db, 'gone@example.org');
      await teacher(db, 'admin@example.org');
      await deck(db, 'one', a, b); // a owns, b edited last
      await deck(db, 'same', a, a);
      const deleted = await deck(db, 'deleted', a, null, true);
      await version(db, deleted, 1, c);
      await version(db, deleted, 2, a); // the owner is not an editor too
      await deck(db, 'imported', null, null);
      await deck(db, 'orphaned', gone, b);
      await db`DELETE FROM teachers WHERE id = ${gone}`; // created_by becomes NULL
      process.env.OWNERSHIP_ADMIN_EMAIL = ' Admin@Example.org ';

      await runMigrations(db);

      expect(await members(db, 'one')).toEqual([{ email: 'b@example.org', role: 'editor' }, { email: 'a@example.org', role: 'owner' }]);
      expect(await members(db, 'same')).toEqual([{ email: 'a@example.org', role: 'owner' }]);
      expect(await members(db, 'deleted')).toEqual([{ email: 'c@example.org', role: 'editor' }, { email: 'a@example.org', role: 'owner' }]);
      expect(await members(db, 'imported')).toEqual([{ email: 'admin@example.org', role: 'owner' }]);
      expect(await members(db, 'orphaned')).toEqual([{ email: 'b@example.org', role: 'editor' }, { email: 'admin@example.org', role: 'owner' }]);
      const counts = await db<{ slug: string; owners: number }[]>`
        SELECT d.slug, COUNT(m.teacher_id) AS owners FROM decks d LEFT JOIN deck_members m ON m.deck_id = d.id AND m.role = 'owner' GROUP BY d.id`;
      expect(counts).toHaveLength(5);
      for (const r of counts) expect(Number(r.owners), r.slug).toBe(1);

      // A rerun changes nothing.
      await db`DELETE FROM schema_migrations WHERE version = 17`;
      await runMigrations(db);
      expect(await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM deck_members`).toEqual([{ n: 8 }]);
    } finally {
      await dropTestDb({ db, dbName });
    }
  });

  it('fails naming OWNERSHIP_ADMIN_EMAIL when decks need the admin and it is unset or unknown, then succeeds once fixed', async () => {
    const { db, dbName } = await dbAt16();
    try {
      await teacher(db, 'a@example.org');
      await deck(db, 'imported', null, null);
      await expect(runMigrations(db)).rejects.toThrow(/OWNERSHIP_ADMIN_EMAIL is not set/);
      process.env.OWNERSHIP_ADMIN_EMAIL = 'nobody@example.org';
      await expect(runMigrations(db)).rejects.toThrow(/OWNERSHIP_ADMIN_EMAIL=nobody@example.org is not a registered teacher/);
      expect(await db<{ v: number | null }[]>`SELECT MAX(version) AS v FROM schema_migrations`).toEqual([{ v: 16 }]);
      process.env.OWNERSHIP_ADMIN_EMAIL = 'a@example.org';
      await runMigrations(db);
      expect(await members(db, 'imported')).toEqual([{ email: 'a@example.org', role: 'owner' }]);
    } finally {
      await dropTestDb({ db, dbName });
    }
  });

  it('needs no admin when every deck has a creator, or there are no decks', async () => {
    const { db, dbName } = await dbAt16();
    try {
      const a = await teacher(db, 'a@example.org');
      await deck(db, 'mine', a, null);
      await runMigrations(db);
      expect(await members(db, 'mine')).toEqual([{ email: 'a@example.org', role: 'owner' }]);
    } finally {
      await dropTestDb({ db, dbName });
    }
  });
});

import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { config } from '../src/config.js';
import { dropTestDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { MIGRATIONS } from '../src/db/migrations/index.js';
import { SQL, type SQLInstance } from '../src/db/sql.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();

async function tableNames(db: SQLInstance, dbName: string): Promise<string[]> {
  const rows = await db<{ name: string }[]>`
    SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${dbName}
  `;
  return rows.map((r) => r.name);
}

describe('migration 0006', () => {
  it('adds the course columns and lets many rows share a NULL live_code or student_email', async () => {
    const db = t.current().db;
    const cols = await db<{ name: string; nullable: string }[]>`
      SELECT COLUMN_NAME AS name, IS_NULLABLE AS nullable FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ${t.current().dbName} AND TABLE_NAME IN ('presentations', 'participants')
    `;
    const byName = new Map(cols.map((c) => [c.name, c.nullable]));
    for (const name of ['course_id', 'ended_at', 'student_email', 'joined_at', 'live_code']) {
      expect(byName.get(name), name).toBe('YES');
    }
    const now = new Date();
    await db`INSERT INTO teachers (email, display_name, created_at) VALUES ('m@example.com', 'M', ${now})`;
    const tid = (await db<{ id: number }[]>`SELECT id FROM teachers WHERE email = 'm@example.com'`)[0]!.id;
    for (const slug of ['a', 'b']) {
      await db`INSERT INTO presentations (teacher_id, deck_slug, live_code, status, secret, started_at, last_activity_at)
               VALUES (${tid}, ${slug}, NULL, 'ended', ${slug.repeat(64).slice(0, 64)}, ${now}, ${now})`;
    }
    const pid = (await db<{ id: number }[]>`SELECT id FROM presentations WHERE deck_slug = 'a'`)[0]!.id;
    for (const n of ['x', 'y']) {
      await db`INSERT INTO participants (presentation_id, name, token_hash, last_seen_at)
               VALUES (${pid}, ${n}, ${n.repeat(64)}, ${now})`;
    }
    await db`INSERT INTO participants (presentation_id, name, token_hash, last_seen_at, student_email)
             VALUES (${pid}, 'z', ${'z'.repeat(64)}, ${now}, 's@example.com')`;
    await expect(
      db`INSERT INTO participants (presentation_id, name, token_hash, last_seen_at, student_email)
         VALUES (${pid}, 'z2', ${'w'.repeat(64)}, ${now}, 's@example.com')`
    ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
  });
});

describe('runMigrations', () => {
  it('applies every migration exactly once and is idempotent', async () => {
    const db = t.current().db;
    await runMigrations(db); // already run by useTestDb; must not fail or duplicate

    const rows = await db<{ version: number }[]>`SELECT version FROM schema_migrations ORDER BY version`;
    expect(rows.map((r) => r.version)).toEqual(MIGRATIONS.map((m) => m.version));

    const names = await tableNames(db, t.current().dbName);
    for (const name of [
      'teachers', 'login_tokens', 'teacher_sessions',
      'presentations', 'participants', 'exercise_runs', 'answers', 'review_codes',
      'course_codes', 'course_decks', 'course_blocks', 'student_login_requests', 'student_sessions', 'school_years', 'name_signin_requests',
      'deck_versions', 'agent_tokens',
    ]) {
      expect(names).toContain(name);
    }
    expect(names).not.toContain('name_signin_claims');
    expect(names).not.toContain('name_signin_claims');
    expect(names).not.toContain('exercise_sets');
    expect(names).not.toContain('sessions');
  });

  it('upgrades a database at version 4 that holds old set/session data', async () => {
    const adminUrl = config().testAdminUrl;
    const dbName = `slidebuddy_test_${randomUUID().replace(/-/g, '')}`;
    const admin = SQL(adminUrl);
    await admin.unsafe(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await admin.close();
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const db = SQL(url.toString());
    try {
      // Bring the schema to version 4 by hand, as an already deployed server would be.
      await db.unsafe(
        `CREATE TABLE schema_migrations (version INT PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`
      );
      for (const m of MIGRATIONS.filter((m) => m.version <= 4)) {
        for (const stmt of m.statements) await db.unsafe(stmt);
        await db`INSERT INTO schema_migrations (version) VALUES (${m.version})`;
      }
      const now = new Date();
      await db`INSERT INTO teachers (email, display_name, created_at) VALUES ('t@example.com', 'T', ${now})`;
      await db`INSERT INTO exercise_sets (teacher_id, title, exercises, created_at, updated_at) VALUES (1, 'Old', '[]', ${now}, ${now})`;
      await db`INSERT INTO sessions (set_id, teacher_id, title, name_mode, code, exercises, created_at) VALUES (1, 1, 'Old', 'named', 'ABC234', '[]', ${now})`;
      await db`INSERT INTO participants (session_id, token_hash, label, position, joined_at, last_seen_at) VALUES (1, ${'a'.repeat(64)}, 'Anna', 1, ${now}, ${now})`;
      await db`INSERT INTO exercise_runs (session_id, exercise_id, opened_at) VALUES (1, 'abc', ${now})`;
      await db`INSERT INTO answers (session_id, exercise_id, participant_id, payload, score, submitted_at) VALUES (1, 'abc', 1, '{}', 1, ${now})`;

      await runMigrations(db);

      const names = await tableNames(db, dbName);
      expect(names).not.toContain('exercise_sets');
      expect(names).not.toContain('sessions');
      for (const name of ['presentations', 'participants', 'exercise_runs', 'answers', 'review_codes']) {
        expect(names).toContain(name);
      }
      // Old rows went with their tables; the new ones start empty. Teachers survive.
      const counts = await db<{ p: number; a: number; t: number }[]>`
        SELECT (SELECT COUNT(*) FROM participants) AS p, (SELECT COUNT(*) FROM answers) AS a,
               (SELECT COUNT(*) FROM teachers) AS t
      `;
      expect(Number(counts[0]!.p)).toBe(0);
      expect(Number(counts[0]!.a)).toBe(0);
      expect(Number(counts[0]!.t)).toBe(1);
      const versions = await db<{ version: number }[]>`SELECT version FROM schema_migrations ORDER BY version`;
      expect(versions.map((r) => r.version)).toEqual(MIGRATIONS.map((m) => m.version));
    } finally {
      await dropTestDb({ db, dbName });
    }
  });

  it('0012 gives every existing presentation its own secret and requires one from then on', async () => {
    const adminUrl = config().testAdminUrl;
    const dbName = `slidebuddy_test_${randomUUID().replace(/-/g, '')}`;
    const admin = SQL(adminUrl);
    await admin.unsafe(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await admin.close();
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const db = SQL(url.toString());
    try {
      await db.unsafe(`CREATE TABLE schema_migrations (version INT PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
      for (const m of MIGRATIONS.filter((m) => m.version <= 11)) {
        for (const stmt of m.statements) await db.unsafe(stmt);
        await db`INSERT INTO schema_migrations (version) VALUES (${m.version})`;
      }
      const now = new Date();
      await db`INSERT INTO teachers (email, display_name, created_at) VALUES ('m@example.com', 'M', ${now})`;
      for (const [slug, code] of [['a', 'AAAAAA'], ['b', 'BBBBBB'], ['c', 'CCCCCC']] as const) {
        await db`INSERT INTO presentations (teacher_id, deck_slug, live_code, started_at, last_activity_at) VALUES (1, ${slug}, ${code}, ${now}, ${now})`;
      }

      await runMigrations(db);

      const secrets = (await db<{ secret: string }[]>`SELECT secret FROM presentations ORDER BY id`).map((r) => r.secret);
      expect(secrets).toHaveLength(3);
      for (const s of secrets) expect(s).toMatch(/^[0-9a-f]{64}$/);
      expect(new Set(secrets).size).toBe(3);
      const col = await db<{ nullable: string; def: string | null }[]>`
        SELECT IS_NULLABLE AS nullable, COLUMN_DEFAULT AS def FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ${dbName} AND TABLE_NAME = 'presentations' AND COLUMN_NAME = 'secret'
      `;
      expect(col[0]!.nullable).toBe('NO');
      expect(col[0]!.def).toBeNull();
      await expect(
        db`INSERT INTO presentations (teacher_id, deck_slug, live_code, started_at, last_activity_at) VALUES (1, 'd', 'DDDDDD', ${now}, ${now})`
      ).rejects.toBeDefined();
    } finally {
      await dropTestDb({ db, dbName });
    }
  });

  it('0009 backfills good_markdown/good_revision for decks that render and leaves broken ones NULL', async () => {
    const adminUrl = config().testAdminUrl;
    const dbName = `slidebuddy_test_${randomUUID().replace(/-/g, '')}`;
    const admin = SQL(adminUrl);
    await admin.unsafe(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await admin.close();
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const db = SQL(url.toString());
    try {
      await db.unsafe(`CREATE TABLE schema_migrations (version INT PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
      for (const m of MIGRATIONS.filter((m) => m.version <= 8)) {
        for (const stmt of m.statements) await db.unsafe(stmt);
        await db`INSERT INTO schema_migrations (version) VALUES (${m.version})`;
      }
      const now = new Date();
      process.env.OWNERSHIP_ADMIN_EMAIL = 'admin@example.com';
      await db`INSERT INTO teachers (email, display_name, created_at) VALUES ('admin@example.com', 'Admin', ${now})`;
      for (const [slug, err] of [['ok', null], ['broken', 'Slide 1: bad']] as const) {
        await db`INSERT INTO decks (slug, folder, title, markdown, revision, parse_error, created_at, updated_at, source)
                 VALUES (${slug}, '', ${slug}, ${`md-${slug}`}, 4, ${err}, ${now}, ${now}, 'app')`;
      }
      await runMigrations(db);
      const rows = await db<{ slug: string; g: string | null; r: number | null }[]>`
        SELECT slug, good_markdown AS g, good_revision AS r FROM decks ORDER BY slug`;
      expect(rows).toEqual([
        { slug: 'broken', g: null, r: null },
        { slug: 'ok', g: 'md-ok', r: 4 },
      ]);
    } finally {
      delete process.env.OWNERSHIP_ADMIN_EMAIL;
      await dropTestDb({ db, dbName });
    }
  });
  it('0013 replaces name_signin_claims by name_signin_requests and survives a rerun', async () => {
    const adminUrl = config().testAdminUrl;
    const dbName = `slidebuddy_test_${randomUUID().replace(/-/g, '')}`;
    const admin = SQL(adminUrl);
    await admin.unsafe(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await admin.close();
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const db = SQL(url.toString());
    try {
      await db.unsafe(`CREATE TABLE schema_migrations (version INT PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
      for (const m of MIGRATIONS.filter((m) => m.version <= 12)) {
        for (const stmt of m.statements) await db.unsafe(stmt);
        await m.run?.(db);
        await db`INSERT INTO schema_migrations (version) VALUES (${m.version})`;
      }
      expect(await tableNames(db, dbName)).toContain('name_signin_claims');
      const m13 = MIGRATIONS.find((m) => m.version === 13)!;
      for (const stmt of m13.statements) await db.unsafe(stmt); // partial run: statements done, version not recorded
      await runMigrations(db);
      const names = await tableNames(db, dbName);
      expect(names).toContain('name_signin_requests');
      expect(names).not.toContain('name_signin_claims');
      const cols = await db<{ name: string }[]>`
        SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ${dbName} AND TABLE_NAME = 'name_signin_requests'
      `;
      expect(cols.map((c) => c.name).sort()).toEqual(
        ['confirm_code', 'consumed_at', 'course_id', 'created_at', 'decided_at', 'decided_by', 'email', 'id', 'status', 'token_hash', 'window_until']
      );
    } finally {
      await dropTestDb({ db, dbName });
    }
  });

  it('0014 adds presentations.join_locked, default 0, and survives a rerun', async () => {
    const db = t.current().db;
    const m14 = MIGRATIONS.find((m) => m.version === 14)!;
    for (const stmt of m14.statements) await db.unsafe(stmt); // a rerun after a partial failure
    const cols = await db<{ type: string; dflt: string }[]>`
      SELECT DATA_TYPE AS type, COLUMN_DEFAULT AS dflt FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ${t.current().dbName} AND TABLE_NAME = 'presentations' AND COLUMN_NAME = 'join_locked'
    `;
    expect(cols).toEqual([{ type: 'tinyint', dflt: '0' }]);
  });
});

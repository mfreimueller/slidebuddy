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
    ]) {
      expect(names).toContain(name);
    }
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
      expect(versions.map((r) => r.version)).toEqual([1, 2, 3, 4, 5]);
    } finally {
      await dropTestDb({ db, dbName });
    }
  });
});

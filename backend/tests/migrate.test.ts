import { describe, it, expect } from 'vitest';
import { runMigrations } from '../src/db/migrate.js';
import { MIGRATIONS } from '../src/db/migrations/index.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();

describe('runMigrations', () => {
  it('applies every migration exactly once and is idempotent', async () => {
    const db = t.current().db;
    await runMigrations(db); // already run by useTestDb; must not fail or duplicate

    const rows = await db<{ version: number }[]>`SELECT version FROM schema_migrations ORDER BY version`;
    expect(rows.map((r) => r.version)).toEqual(MIGRATIONS.map((m) => m.version));

    const tables = await db<{ name: string }[]>`
      SELECT TABLE_NAME AS name FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ${t.current().dbName}
    `;
    const names = tables.map((r) => r.name);
    expect(names).toContain('teachers');
    expect(names).toContain('login_tokens');
    expect(names).toContain('teacher_sessions');
    expect(names).toContain('exercise_sets');
    expect(names).toContain('sessions');
    expect(names).toContain('participants');
    expect(names).toContain('exercise_runs');
    expect(names).toContain('answers');
  });
});

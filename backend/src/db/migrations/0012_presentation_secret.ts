import { randomBytes } from 'node:crypto';
import type { Migration } from './index.js';

// Per-presentation secret for the exercise ids, shuffles and deck versions students see
// (docs/spec-security-hardening.md §5). Rows from before get their own random value.
export const MIGRATION_0012_PRESENTATION_SECRET: Migration = {
  version: 12,
  name: 'presentation_secret',
  statements: [`ALTER TABLE presentations ADD COLUMN IF NOT EXISTS secret CHAR(64) NULL`],
  run: async (db) => {
    const rows = await db<{ id: number }[]>`SELECT id FROM presentations WHERE secret IS NULL`;
    for (const r of rows) await db`UPDATE presentations SET secret = ${randomBytes(32).toString('hex')} WHERE id = ${r.id}`;
    await db.unsafe(`ALTER TABLE presentations MODIFY COLUMN secret CHAR(64) NOT NULL`);
  },
};

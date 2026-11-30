import type { Migration } from './index.js';

// Teachers can lock joining of an ad-hoc presentation (docs/spec-security-hardening.md §7). Rerun-safe.
export const MIGRATION_0014_JOIN_LOCK: Migration = {
  version: 14,
  name: 'join_lock',
  statements: [`ALTER TABLE presentations ADD COLUMN IF NOT EXISTS join_locked TINYINT NOT NULL DEFAULT 0`],
};

import type { Migration } from './index.js';

// Per-course switch: do students see the slide the teacher is on in the live view? Off by default
// (docs/spec-self-study-and-live-current.md §2). Rerun-safe.
export const MIGRATION_0020_LIVE_SHOW_CURRENT: Migration = {
  version: 20,
  name: 'live_show_current',
  statements: [`ALTER TABLE course_codes ADD COLUMN IF NOT EXISTS live_show_current TINYINT(1) NOT NULL DEFAULT 0`],
};

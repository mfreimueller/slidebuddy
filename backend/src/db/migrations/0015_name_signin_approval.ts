import type { Migration } from './index.js';

// Per-course switch: must the teacher approve sign-in by name? Off by default (docs/spec-courses.md §5). Rerun-safe.
export const MIGRATION_0015_NAME_SIGNIN_APPROVAL: Migration = {
  version: 15,
  name: 'name_signin_approval',
  statements: [`ALTER TABLE course_codes ADD COLUMN IF NOT EXISTS name_signin_approval TINYINT(1) NOT NULL DEFAULT 0`],
};

import type { Migration } from './index.js';

// Which sign-in provider identities belong to which teacher (docs/spec-ownership-public-auth.md §2.2).
// Rerun-safe: IF NOT EXISTS, and the backfill ignores rows that exist.
export const MIGRATION_0016_TEACHER_IDENTITIES: Migration = {
  version: 16,
  name: 'teacher_identities',
  statements: [
    `CREATE TABLE IF NOT EXISTS teacher_identities (
      provider   VARCHAR(32) NOT NULL,
      subject    VARCHAR(255) NOT NULL,
      teacher_id INT UNSIGNED NOT NULL,
      created_at DATETIME NOT NULL,
      PRIMARY KEY (provider, subject),
      KEY idx_teacher_identities_teacher (teacher_id),
      CONSTRAINT fk_teacher_identities_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `INSERT IGNORE INTO teacher_identities (provider, subject, teacher_id, created_at)
     SELECT 'email', email, id, created_at FROM teachers`,
  ],
};

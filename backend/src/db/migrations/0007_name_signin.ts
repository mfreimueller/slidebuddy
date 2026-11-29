import type { Migration } from './index.js';

// Sign-in by name (docs/spec-courses.md §5): a window the teacher opens, in which students pick
// their name from the course list instead of using the mail.
const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export const MIGRATION_0007_NAME_SIGNIN: Migration = {
  version: 7,
  name: 'name_signin',
  statements: [
    // End of the open window; NULL or in the past = closed.
    `ALTER TABLE course_codes ADD COLUMN name_signin_until DATETIME NULL`,
    `ALTER TABLE student_sessions ADD COLUMN method ENUM('email', 'name') NOT NULL DEFAULT 'email'`,
    // A name can be taken once per window (window_until identifies the window).
    `CREATE TABLE name_signin_claims (
      course_id    CHAR(36) NOT NULL,
      email        VARCHAR(255) NOT NULL,
      window_until DATETIME NOT NULL,
      claimed_at   DATETIME NOT NULL,
      PRIMARY KEY (course_id, email, window_until)
    ) ${TABLE}`,
  ],
};

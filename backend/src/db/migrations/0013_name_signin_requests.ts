import type { Migration } from './index.js';

// Sign-in by name needs the teacher's approval (docs/spec-security-hardening.md §4.1). Every statement
// tolerates a rerun after a partial failure.
const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export const MIGRATION_0013_NAME_SIGNIN_REQUESTS: Migration = {
  version: 13,
  name: 'name_signin_requests',
  statements: [
    `CREATE TABLE IF NOT EXISTS name_signin_requests (
      id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      course_id    CHAR(36) NOT NULL,
      email        VARCHAR(255) NOT NULL,
      window_until DATETIME NOT NULL,
      token_hash   CHAR(64) NOT NULL,
      confirm_code CHAR(2) NOT NULL,
      status       ENUM('pending', 'approved', 'declined') NOT NULL DEFAULT 'pending',
      created_at   DATETIME NOT NULL,
      decided_at   DATETIME NULL,
      decided_by   INT UNSIGNED NULL,
      consumed_at  DATETIME NULL,
      UNIQUE KEY uq_name_signin_requests_token (token_hash),
      KEY idx_name_signin_requests_name (course_id, email, window_until),
      KEY idx_name_signin_requests_email (email),
      CONSTRAINT fk_name_signin_requests_teacher FOREIGN KEY (decided_by) REFERENCES teachers (id) ON DELETE SET NULL
    ) ${TABLE}`,
    `DROP TABLE IF EXISTS name_signin_claims`,
  ],
};

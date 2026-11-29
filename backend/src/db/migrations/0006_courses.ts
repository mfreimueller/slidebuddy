import type { Migration } from './index.js';

// Courses, student access and archived course presentations (docs/spec-courses.md §4).
// Course ids are CHAR(36) UUIDs from the roster, emails are lowercase; neither is a foreign key
// because the roster lives outside the database.
const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export const MIGRATION_0006_COURSES: Migration = {
  version: 6,
  name: 'courses',
  statements: [
    // One long-lived code per course; unique across live, review and course codes (see codeTaken).
    `CREATE TABLE course_codes (
      course_id  CHAR(36) PRIMARY KEY,
      code       CHAR(6) NOT NULL,
      created_at DATETIME NOT NULL,
      UNIQUE KEY uq_course_codes_code (code)
    ) ${TABLE}`,
    // unlocked_to = last slide students may review (0 = assigned, not visible yet).
    // pinned_commit is set when the year is archived.
    `CREATE TABLE course_decks (
      course_id     CHAR(36) NOT NULL,
      deck_slug     VARCHAR(100) NOT NULL,
      position      INT UNSIGNED NOT NULL,
      unlocked_to   INT UNSIGNED NOT NULL DEFAULT 0,
      pinned_commit CHAR(40) NULL,
      added_at      DATETIME NOT NULL,
      PRIMARY KEY (course_id, deck_slug),
      KEY idx_course_decks_order (course_id, position)
    ) ${TABLE}`,
    // A row blocks the student in that course; deleting it restores access.
    `CREATE TABLE course_blocks (
      course_id  CHAR(36) NOT NULL,
      email      VARCHAR(255) NOT NULL,
      blocked_at DATETIME NOT NULL,
      blocked_by INT UNSIGNED NOT NULL,
      PRIMARY KEY (course_id, email)
    ) ${TABLE}`,
    // Link token plus short PIN for "mail opened on another device".
    `CREATE TABLE student_login_requests (
      id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      request_id   CHAR(32) NOT NULL,
      email        VARCHAR(255) NOT NULL,
      course_id    CHAR(36) NOT NULL,
      token_hash   CHAR(64) NOT NULL,
      pin_hash     CHAR(64) NOT NULL,
      pin_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
      expires_at   DATETIME NOT NULL,
      used_at      DATETIME NULL,
      created_at   DATETIME NOT NULL,
      UNIQUE KEY uq_slr_token (token_hash),
      UNIQUE KEY uq_slr_request (request_id),
      KEY idx_slr_email (email, created_at)
    ) ${TABLE}`,
    // A signed-in device. Per email, not per course: course access is checked on every request.
    `CREATE TABLE student_sessions (
      id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      email        VARCHAR(255) NOT NULL,
      token_hash   CHAR(64) NOT NULL,
      created_at   DATETIME NOT NULL,
      last_seen_at DATETIME NOT NULL,
      expires_at   DATETIME NOT NULL,
      UNIQUE KEY uq_student_sessions_hash (token_hash),
      KEY idx_student_sessions_email (email)
    ) ${TABLE}`,
    // Year state that the roster cannot hold.
    `CREATE TABLE school_years (
      id          CHAR(7) PRIMARY KEY,
      archived_at DATETIME NULL,
      deleted_at  DATETIME NULL,
      deleted_by  INT UNSIGNED NULL
    ) ${TABLE}`,
    // presentations: course_id NULL = ad-hoc. A course presentation that ends is kept as
    // status 'ended' and gives its live_code back (NULL; the unique key allows many NULLs).
    `ALTER TABLE presentations ADD COLUMN course_id CHAR(36) NULL AFTER deck_slug`,
    `ALTER TABLE presentations ADD COLUMN ended_at DATETIME NULL`,
    `ALTER TABLE presentations MODIFY live_code CHAR(6) NULL`,
    `ALTER TABLE presentations MODIFY status ENUM('live', 'ended') NOT NULL DEFAULT 'live'`,
    `ALTER TABLE presentations ADD KEY idx_presentations_course (course_id)`,
    // participants: student_email NULL = anonymous ad-hoc participant (many NULLs allowed in the unique key).
    `ALTER TABLE participants ADD COLUMN student_email VARCHAR(255) NULL`,
    `ALTER TABLE participants ADD COLUMN joined_at DATETIME NULL`,
    `ALTER TABLE participants ADD UNIQUE KEY uq_participants_student (presentation_id, student_email)`,
  ],
};

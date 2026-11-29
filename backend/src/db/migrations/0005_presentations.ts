import type { Migration } from './index.js';

// Sets and sessions become decks (kept in a git repo, not in the database) and presentations.
// There is no data worth migrating, so the old tables are dropped, children first.
// Everything except teachers and review_codes is temporary: it cascades from `presentations`
// and disappears when the presentation ends or expires.
const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export const MIGRATION_0005_PRESENTATIONS: Migration = {
  version: 5,
  name: 'presentations',
  statements: [
    `DROP TABLE answers`,
    `DROP TABLE exercise_runs`,
    `DROP TABLE participants`,
    `DROP TABLE sessions`,
    `DROP TABLE exercise_sets`,
    // rev is the ETag of the student-facing state: bumped on goto, run state changes and end.
    // max_reached only ever grows; it is what unlocks slides for students.
    `CREATE TABLE presentations (
      id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      teacher_id       INT UNSIGNED NOT NULL,
      deck_slug        VARCHAR(100) NOT NULL,
      live_code        CHAR(6) NOT NULL,
      current_slide    INT UNSIGNED NOT NULL DEFAULT 1,
      max_reached      INT UNSIGNED NOT NULL DEFAULT 1,
      rev              INT UNSIGNED NOT NULL DEFAULT 1,
      status           ENUM('live') NOT NULL DEFAULT 'live',
      started_at       DATETIME NOT NULL,
      last_activity_at DATETIME NOT NULL,
      UNIQUE KEY uq_presentations_code (live_code),
      KEY idx_presentations_teacher (teacher_id),
      KEY idx_presentations_activity (last_activity_at),
      CONSTRAINT fk_presentations_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
    ) ${TABLE}`,
    `CREATE TABLE participants (
      id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      presentation_id INT UNSIGNED NOT NULL,
      name            VARCHAR(60) NOT NULL,
      token_hash      CHAR(64) NOT NULL,
      kicked          TINYINT(1) NOT NULL DEFAULT 0,
      last_seen_at    DATETIME NOT NULL,
      UNIQUE KEY uq_participants_token (token_hash),
      KEY idx_participants_presentation (presentation_id),
      CONSTRAINT fk_participants_presentation FOREIGN KEY (presentation_id) REFERENCES presentations (id) ON DELETE CASCADE
    ) ${TABLE}`,
    // One run per exercise slide: open -> closed -> revealed, never back.
    `CREATE TABLE exercise_runs (
      id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      presentation_id INT UNSIGNED NOT NULL,
      slide           INT UNSIGNED NOT NULL,
      phase           ENUM('open', 'closed', 'revealed') NOT NULL DEFAULT 'open',
      opened_at       DATETIME NOT NULL,
      UNIQUE KEY uq_runs_slide (presentation_id, slide),
      CONSTRAINT fk_runs_presentation FOREIGN KEY (presentation_id) REFERENCES presentations (id) ON DELETE CASCADE
    ) ${TABLE}`,
    // exercise_id is the parser's id of one exercise on the run's slide; a slide may hold several.
    `CREATE TABLE answers (
      id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      run_id         INT UNSIGNED NOT NULL,
      participant_id INT UNSIGNED NOT NULL,
      exercise_id    VARCHAR(12) NOT NULL,
      payload        JSON NOT NULL,
      score          DOUBLE NOT NULL,
      correct        TINYINT(1) NOT NULL,
      submitted_at   DATETIME NOT NULL,
      UNIQUE KEY uq_answers_once (run_id, participant_id, exercise_id),
      KEY idx_answers_exercise (run_id, exercise_id),
      CONSTRAINT fk_answers_run FOREIGN KEY (run_id) REFERENCES exercise_runs (id) ON DELETE CASCADE,
      CONSTRAINT fk_answers_participant FOREIGN KEY (participant_id) REFERENCES participants (id) ON DELETE CASCADE
    ) ${TABLE}`,
    // Survives the presentation: it only references the deck by slug. Revoking keeps the row.
    `CREATE TABLE review_codes (
      id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      teacher_id INT UNSIGNED NOT NULL,
      deck_slug  VARCHAR(100) NOT NULL,
      code       CHAR(6) NOT NULL,
      max_slide  INT UNSIGNED NOT NULL,
      label      VARCHAR(120) NULL,
      created_at DATETIME NOT NULL,
      revoked_at DATETIME NULL,
      UNIQUE KEY uq_review_codes_code (code),
      KEY idx_review_codes_teacher (teacher_id),
      CONSTRAINT fk_review_codes_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
    ) ${TABLE}`,
  ],
};

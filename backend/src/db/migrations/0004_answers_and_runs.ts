import type { Migration } from './index.js';

// One run per (session, exercise): opened once, closed once. Answers upsert on
// (session, exercise, participant) so re-submission while active keeps the latest.
export const MIGRATION_0004_ANSWERS_AND_RUNS: Migration = {
  version: 4,
  name: 'answers_and_runs',
  statements: [
    `ALTER TABLE sessions ADD COLUMN current_exercise_id VARCHAR(12) NULL AFTER exercises`,
    `CREATE TABLE exercise_runs (
      id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      session_id  INT UNSIGNED NOT NULL,
      exercise_id VARCHAR(12) NOT NULL,
      opened_at   DATETIME NOT NULL,
      closed_at   DATETIME NULL,
      UNIQUE KEY uq_runs_exercise (session_id, exercise_id),
      CONSTRAINT fk_runs_session FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE answers (
      id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      session_id     INT UNSIGNED NOT NULL,
      exercise_id    VARCHAR(12) NOT NULL,
      participant_id INT UNSIGNED NOT NULL,
      payload        JSON NOT NULL,
      score          DOUBLE NOT NULL,
      submitted_at   DATETIME NOT NULL,
      UNIQUE KEY uq_answers_once (session_id, exercise_id, participant_id),
      KEY idx_answers_exercise (session_id, exercise_id),
      CONSTRAINT fk_answers_session FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE,
      CONSTRAINT fk_answers_participant FOREIGN KEY (participant_id) REFERENCES participants (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ],
};

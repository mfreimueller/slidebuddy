import type { Migration } from './index.js';

// A session snapshots the set (title, name mode, exercises) so later set edits
// never touch a running presentation. current_exercise_id arrives in phase 4.
export const MIGRATION_0003_SESSIONS_AND_PARTICIPANTS: Migration = {
  version: 3,
  name: 'sessions_and_participants',
  statements: [
    `CREATE TABLE sessions (
      id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      set_id      INT UNSIGNED NOT NULL,
      teacher_id  INT UNSIGNED NOT NULL,
      title       VARCHAR(120) NOT NULL,
      name_mode   ENUM('named', 'anonymous') NOT NULL,
      code        CHAR(6) NOT NULL,
      status      ENUM('lobby', 'running', 'ended') NOT NULL DEFAULT 'lobby',
      exercises   JSON NOT NULL,
      join_locked TINYINT(1) NOT NULL DEFAULT 0,
      created_at  DATETIME NOT NULL,
      ended_at    DATETIME NULL,
      UNIQUE KEY uq_sessions_code (code),
      KEY idx_sessions_teacher (teacher_id),
      CONSTRAINT fk_sessions_set FOREIGN KEY (set_id) REFERENCES exercise_sets (id) ON DELETE CASCADE,
      CONSTRAINT fk_sessions_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE participants (
      id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      session_id   INT UNSIGNED NOT NULL,
      token_hash   CHAR(64) NOT NULL,
      label        VARCHAR(60) NOT NULL,
      position     INT UNSIGNED NOT NULL,
      kicked       TINYINT(1) NOT NULL DEFAULT 0,
      joined_at    DATETIME NOT NULL,
      last_seen_at DATETIME NOT NULL,
      UNIQUE KEY uq_participants_token (token_hash),
      UNIQUE KEY uq_participants_position (session_id, position),
      KEY idx_participants_session (session_id),
      CONSTRAINT fk_participants_session FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ],
};

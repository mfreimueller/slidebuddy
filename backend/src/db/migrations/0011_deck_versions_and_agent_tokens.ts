import type { Migration } from './index.js';

// Deck history and agent tokens (docs/spec-agent-access.md §2.1, §3.1). A version is the state a deck had
// before an agent wrote over it (or before anything wrote over an agent's content), kept so it can be restored.
const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export const MIGRATION_0011_DECK_VERSIONS_AND_AGENT_TOKENS: Migration = {
  version: 11,
  name: 'deck_versions_and_agent_tokens',
  statements: [
    `ALTER TABLE decks ADD COLUMN updated_via ENUM('teacher', 'agent') NOT NULL DEFAULT 'teacher'`,
    `CREATE TABLE deck_versions (
      id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      deck_id              INT UNSIGNED NOT NULL,
      revision             INT UNSIGNED NOT NULL,
      title                VARCHAR(200) NOT NULL,
      markdown             MEDIUMTEXT NOT NULL,
      assets               JSON NOT NULL,
      slide_count          INT UNSIGNED NOT NULL DEFAULT 0,
      exercise_slide_count INT UNSIGNED NOT NULL DEFAULT 0,
      parse_error          TEXT NULL,
      saved_at             DATETIME NOT NULL,
      saved_by             INT UNSIGNED NULL,
      saved_via            ENUM('teacher', 'agent') NOT NULL,
      created_at           DATETIME NOT NULL,
      UNIQUE KEY uq_deck_versions_revision (deck_id, revision),
      CONSTRAINT fk_deck_versions_deck FOREIGN KEY (deck_id) REFERENCES decks (id) ON DELETE CASCADE,
      CONSTRAINT fk_deck_versions_saved_by FOREIGN KEY (saved_by) REFERENCES teachers (id) ON DELETE SET NULL
    ) ${TABLE}`,
    // Only the hash of a token is stored.
    `CREATE TABLE agent_tokens (
      id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      teacher_id   INT UNSIGNED NOT NULL,
      name         VARCHAR(80) NOT NULL,
      token_hash   CHAR(64) NOT NULL,
      created_at   DATETIME NOT NULL,
      expires_at   DATETIME NOT NULL,
      last_used_at DATETIME NULL,
      revoked_at   DATETIME NULL,
      UNIQUE KEY uq_agent_tokens_hash (token_hash),
      CONSTRAINT fk_agent_tokens_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
    ) ${TABLE}`,
  ],
};

import type { Migration } from './index.js';

// Decks move from the git checkout into the database (docs/spec-deck-editor.md §2).
// Everything else keeps referencing a deck by its slug.
const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export const MIGRATION_0008_DECKS: Migration = {
  version: 8,
  name: 'decks',
  statements: [
    `CREATE TABLE decks (
      id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      slug                 VARCHAR(80) NOT NULL,
      folder               VARCHAR(255) NOT NULL DEFAULT '',
      title                VARCHAR(200) NOT NULL,
      markdown             MEDIUMTEXT NOT NULL,
      revision             INT UNSIGNED NOT NULL DEFAULT 1,
      slide_count          INT UNSIGNED NOT NULL DEFAULT 0,
      exercise_slide_count INT UNSIGNED NOT NULL DEFAULT 0,
      parse_error          TEXT NULL,
      created_at           DATETIME NOT NULL,
      created_by           INT UNSIGNED NULL,
      updated_at           DATETIME NOT NULL,
      updated_by           INT UNSIGNED NULL,
      source               ENUM('import', 'app') NOT NULL,
      imported_hash        CHAR(64) NULL,
      deleted_at           DATETIME NULL,
      UNIQUE KEY uq_decks_slug (slug),
      CONSTRAINT fk_decks_created_by FOREIGN KEY (created_by) REFERENCES teachers (id) ON DELETE SET NULL,
      CONSTRAINT fk_decks_updated_by FOREIGN KEY (updated_by) REFERENCES teachers (id) ON DELETE SET NULL
    ) ${TABLE}`,
    // Content-addressed, shared by all decks and snapshots.
    `CREATE TABLE deck_blobs (
      sha256       CHAR(64) PRIMARY KEY,
      content_type VARCHAR(50) NOT NULL,
      bytes        MEDIUMBLOB NOT NULL,
      created_at   DATETIME NOT NULL
    ) ${TABLE}`,
    // Current asset paths of a deck, as written in the markdown.
    `CREATE TABLE deck_assets (
      deck_id INT UNSIGNED NOT NULL,
      path    VARCHAR(255) NOT NULL,
      sha256  CHAR(64) NOT NULL,
      PRIMARY KEY (deck_id, path),
      KEY idx_deck_assets_blob (sha256),
      CONSTRAINT fk_deck_assets_deck FOREIGN KEY (deck_id) REFERENCES decks (id) ON DELETE CASCADE,
      CONSTRAINT fk_deck_assets_blob FOREIGN KEY (sha256) REFERENCES deck_blobs (sha256)
    ) ${TABLE}`,
    // Immutable versions that a presentation or an archived year points at; deduplicated by hash.
    `CREATE TABLE deck_snapshots (
      id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      deck_id    INT UNSIGNED NOT NULL,
      revision   INT UNSIGNED NOT NULL,
      hash       CHAR(64) NOT NULL,
      markdown   MEDIUMTEXT NOT NULL,
      assets     JSON NOT NULL,
      created_at DATETIME NOT NULL,
      UNIQUE KEY uq_deck_snapshots_hash (deck_id, hash),
      CONSTRAINT fk_deck_snapshots_deck FOREIGN KEY (deck_id) REFERENCES decks (id) ON DELETE CASCADE
    ) ${TABLE}`,
    `CREATE TABLE deck_themes (
      name       VARCHAR(80) PRIMARY KEY,
      css        MEDIUMTEXT NOT NULL,
      updated_at DATETIME NOT NULL
    ) ${TABLE}`,
    `ALTER TABLE presentations ADD COLUMN deck_snapshot_id INT UNSIGNED NULL`,
    `ALTER TABLE presentations ADD CONSTRAINT fk_presentations_snapshot FOREIGN KEY (deck_snapshot_id) REFERENCES deck_snapshots (id)`,
    // pinned_commit stays for now: the import tool (--pins-from-git) reads it to create the snapshots,
    // the application no longer uses it.
    `ALTER TABLE course_decks ADD COLUMN pinned_snapshot_id INT UNSIGNED NULL`,
    `ALTER TABLE course_decks ADD CONSTRAINT fk_course_decks_snapshot FOREIGN KEY (pinned_snapshot_id) REFERENCES deck_snapshots (id)`,
  ],
};

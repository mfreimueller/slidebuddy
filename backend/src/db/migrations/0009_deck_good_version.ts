import type { Migration } from './index.js';

// The last version of a deck that rendered is persisted, so a deck whose latest save is broken can
// still be served (and snapshotted) after a restart, even if it was never presented.
export const MIGRATION_0009_DECK_GOOD_VERSION: Migration = {
  version: 9,
  name: 'deck_good_version',
  statements: [
    `ALTER TABLE decks ADD COLUMN good_markdown MEDIUMTEXT NULL, ADD COLUMN good_revision INT UNSIGNED NULL`,
    `UPDATE decks SET good_markdown = markdown, good_revision = revision WHERE parse_error IS NULL`,
  ],
};

import type { Migration } from './index.js';

// Public decks (docs/spec-ownership-public-auth.md §4.1). A deck is public while `public_since` is set. `public_id`
// (the link) and `public_secret` (keys the exercise ids and Parsons shuffle of the anonymous view, like presentations.secret)
// are kept when the deck goes private again, so the same link comes back. ascii_bin: the id is case-sensitive.
export const MIGRATION_0018_PUBLIC_DECKS: Migration = {
  version: 18,
  name: 'public_decks',
  statements: [
    `ALTER TABLE decks
       ADD COLUMN IF NOT EXISTS public_id CHAR(22) CHARACTER SET ascii COLLATE ascii_bin NULL,
       ADD COLUMN IF NOT EXISTS public_secret CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
       ADD COLUMN IF NOT EXISTS public_since DATETIME NULL,
       ADD UNIQUE KEY IF NOT EXISTS uq_decks_public_id (public_id)`,
  ],
};

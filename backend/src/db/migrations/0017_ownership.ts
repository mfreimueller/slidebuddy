import { config } from '../../config.js';
import type { Migration } from './index.js';

// Deck owners and editors, course co-teachers (docs/spec-ownership-public-auth.md §3.1, §3.3).
// Rerun-safe: IF NOT EXISTS, and the backfill only touches what is not there yet.
const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export const MIGRATION_0017_OWNERSHIP: Migration = {
  version: 17,
  name: 'ownership',
  statements: [
    `CREATE TABLE IF NOT EXISTS deck_members (
      deck_id    INT UNSIGNED NOT NULL,
      teacher_id INT UNSIGNED NOT NULL,
      role       ENUM('owner', 'editor') NOT NULL,
      added_by   INT UNSIGNED NULL,
      added_at   DATETIME NOT NULL,
      PRIMARY KEY (deck_id, teacher_id),
      KEY idx_deck_members_teacher (teacher_id),
      CONSTRAINT fk_deck_members_deck FOREIGN KEY (deck_id) REFERENCES decks (id) ON DELETE CASCADE,
      CONSTRAINT fk_deck_members_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE,
      CONSTRAINT fk_deck_members_added_by FOREIGN KEY (added_by) REFERENCES teachers (id) ON DELETE SET NULL
    ) ${TABLE}`,
    // Keyed by email like the roster. Invited teachers must be registered when invited, but may be removed later.
    `CREATE TABLE IF NOT EXISTS course_teachers (
      course_id     CHAR(36) NOT NULL,
      teacher_email VARCHAR(255) NOT NULL,
      added_by      INT UNSIGNED NULL,
      added_at      DATETIME NOT NULL,
      PRIMARY KEY (course_id, teacher_email),
      CONSTRAINT fk_course_teachers_added_by FOREIGN KEY (added_by) REFERENCES teachers (id) ON DELETE SET NULL
    ) ${TABLE}`,
  ],
  run: async (db) => {
    const now = new Date();
    // Owner = creator. Soft-deleted decks count too.
    await db`
      INSERT IGNORE INTO deck_members (deck_id, teacher_id, role, added_by, added_at)
      SELECT d.id, d.created_by, 'owner', NULL, ${now} FROM decks d
      WHERE d.created_by IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM deck_members m WHERE m.deck_id = d.id AND m.role = 'owner')
    `;
    // Decks without a creator (imports, or a creator that is gone) go to the admin teacher.
    const orphans = await db<{ id: number }[]>`
      SELECT d.id FROM decks d
      WHERE NOT EXISTS (SELECT 1 FROM deck_members m WHERE m.deck_id = d.id AND m.role = 'owner')
    `;
    if (orphans.length > 0) {
      const email = config().ownershipAdminEmail;
      const admin = email ? (await db<{ id: number }[]>`SELECT id FROM teachers WHERE email = ${email}`)[0] : undefined;
      if (!admin) {
        throw new Error(
          `Migration 17: ${orphans.length} deck(s) have no creator and need an owner, but ` +
            (email ? `OWNERSHIP_ADMIN_EMAIL=${email} is not a registered teacher.` : 'OWNERSHIP_ADMIN_EMAIL is not set.') +
            ' Set OWNERSHIP_ADMIN_EMAIL to the email of an existing teacher and start again.'
        );
      }
      await db`
        INSERT IGNORE INTO deck_members (deck_id, teacher_id, role, added_by, added_at)
        SELECT d.id, ${admin.id}, 'owner', NULL, ${now} FROM decks d
        WHERE NOT EXISTS (SELECT 1 FROM deck_members m WHERE m.deck_id = d.id AND m.role = 'owner')
      `;
    }
    // Everybody who worked on a deck keeps it as editor.
    await db`
      INSERT IGNORE INTO deck_members (deck_id, teacher_id, role, added_by, added_at)
      SELECT d.id, d.updated_by, 'editor', NULL, ${now} FROM decks d
      JOIN deck_members o ON o.deck_id = d.id AND o.role = 'owner'
      WHERE d.updated_by IS NOT NULL AND d.updated_by <> o.teacher_id
    `;
    await db`
      INSERT IGNORE INTO deck_members (deck_id, teacher_id, role, added_by, added_at)
      SELECT DISTINCT v.deck_id, v.saved_by, 'editor', NULL, ${now} FROM deck_versions v
      JOIN deck_members o ON o.deck_id = v.deck_id AND o.role = 'owner'
      WHERE v.saved_by IS NOT NULL AND v.saved_by <> o.teacher_id
    `;
  },
};

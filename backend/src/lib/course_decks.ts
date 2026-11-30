import type { SQLInstance, TransactionSQL } from '../db/sql.js';
import { AppError } from '../errors.js';

// Decks assigned to a course (table course_decks). `unlockedTo` is the last slide students may review
// (0 = assigned but not visible yet). Positions are 1..n, kept gapless by reorder; removing a deck may
// leave a gap, which is harmless because only the order matters.

export interface CourseDeckRow {
  deckSlug: string;
  position: number;
  unlockedTo: number;
  /** Snapshot the deck is served at once the year is archived; null = not pinned. */
  pinnedSnapshotId: number | null;
  addedAt: Date;
}

export interface CopyResult {
  courseId: string;
  added: string[];
  skipped: string[];
}

type Db = SQLInstance | TransactionSQL;

const notAssigned = () => new AppError(404, 'NOT_FOUND', 'This deck is not assigned to the course.');

export async function listCourseDecks(db: Db, courseId: string): Promise<CourseDeckRow[]> {
  const rows = await db<CourseDeckRow[]>`
    SELECT deck_slug AS deckSlug, position, unlocked_to AS unlockedTo, pinned_snapshot_id AS pinnedSnapshotId, added_at AS addedAt
    FROM course_decks WHERE course_id = ${courseId} ORDER BY position, deck_slug
  `;
  return rows.map((r) => ({
    ...r,
    position: Number(r.position),
    unlockedTo: Number(r.unlockedTo),
    pinnedSnapshotId: r.pinnedSnapshotId === null ? null : Number(r.pinnedSnapshotId),
  }));
}

async function appendDeck(tx: TransactionSQL, courseId: string, slug: string): Promise<boolean> {
  const rows = await tx<{ maxPos: number | null }[]>`SELECT MAX(position) AS maxPos FROM course_decks WHERE course_id = ${courseId}`;
  const position = Number(rows[0]?.maxPos ?? 0) + 1;
  try {
    await tx`
      INSERT INTO course_decks (course_id, deck_slug, position, unlocked_to, added_at)
      VALUES (${courseId}, ${slug}, ${position}, 0, ${new Date()})
    `;
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_DUP_ENTRY') return false;
    throw err;
  }
}

/** Appends the deck at the end, not yet unlocked. */
export async function addCourseDeck(db: SQLInstance, courseId: string, slug: string): Promise<void> {
  const added = await db.begin((tx) => appendDeck(tx, courseId, slug));
  if (!added) throw new AppError(409, 'ALREADY_ASSIGNED', 'This deck is already assigned to the course.');
}

export async function removeCourseDeck(db: Db, courseId: string, slug: string): Promise<void> {
  const res = await db`DELETE FROM course_decks WHERE course_id = ${courseId} AND deck_slug = ${slug}`;
  if (res.affectedRows === 0) throw notAssigned();
}

/** `slugs` must be exactly the assigned set; positions become 1..n in that order. */
export async function reorderCourseDecks(db: SQLInstance, courseId: string, slugs: string[]): Promise<void> {
  await db.begin(async (tx) => {
    const current = await tx<{ deckSlug: string }[]>`
      SELECT deck_slug AS deckSlug FROM course_decks WHERE course_id = ${courseId} FOR UPDATE
    `;
    const have = new Set(current.map((r) => r.deckSlug));
    const want = new Set(slugs);
    if (want.size !== slugs.length || want.size !== have.size || [...want].some((s) => !have.has(s))) {
      throw new AppError(400, 'VALIDATION', 'slugs: must list every assigned deck exactly once.');
    }
    for (const [i, slug] of slugs.entries()) {
      await tx`UPDATE course_decks SET position = ${i + 1} WHERE course_id = ${courseId} AND deck_slug = ${slug}`;
    }
  });
}

/** Sets the unlock point to 0..totalSlides (the caller knows the deck's slide count, dashboards included). */
export async function setUnlockedTo(db: Db, courseId: string, slug: string, n: number, totalSlides: number): Promise<void> {
  if (!Number.isInteger(n) || n < 0 || n > totalSlides) {
    throw new AppError(400, 'VALIDATION', `unlockedTo: must be a whole number between 0 and ${totalSlides}.`);
  }
  const rows = await db<{ n: number }[]>`SELECT 1 AS n FROM course_decks WHERE course_id = ${courseId} AND deck_slug = ${slug}`;
  if (!rows[0]) throw notAssigned();
  await db`UPDATE course_decks SET unlocked_to = ${n} WHERE course_id = ${courseId} AND deck_slug = ${slug}`;
}

/** Only ever raises (presentation end); a no-op when the deck is not assigned to the course. */
export async function raiseUnlockedTo(db: Db, courseId: string, slug: string, n: number): Promise<void> {
  await db`
    UPDATE course_decks SET unlocked_to = GREATEST(unlocked_to, ${n})
    WHERE course_id = ${courseId} AND deck_slug = ${slug}
  `;
}

/** Appends each slug to each target unless it is already assigned there. */
export async function copyCourseDecks(
  db: SQLInstance,
  _fromCourseId: string,
  slugs: string[],
  targetCourseIds: string[]
): Promise<CopyResult[]> {
  return db.begin(async (tx) => {
    const results: CopyResult[] = [];
    for (const courseId of targetCourseIds) {
      const result: CopyResult = { courseId, added: [], skipped: [] };
      for (const slug of slugs) {
        (await appendDeck(tx, courseId, slug) ? result.added : result.skipped).push(slug);
      }
      results.push(result);
    }
    return results;
  });
}

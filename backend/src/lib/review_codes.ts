import { raw, type SQLInstance } from '../db/sql.js';
import { AppError } from '../errors.js';
import { codeTaken, generateAccessCode } from './access_code.js';

export interface ReviewCode {
  id: number;
  teacherId: number;
  deckSlug: string;
  code: string;
  /** Last slide a review viewer may see (exercise and dashboard slides are hidden regardless). */
  maxSlide: number;
  label: string | null;
  createdAt: string;
  revokedAt: string | null;
}

interface ReviewCodeRow {
  id: number;
  teacherId: number;
  deckSlug: string;
  code: string;
  maxSlide: number;
  label: string | null;
  createdAt: Date;
  revokedAt: Date | null;
}

const SELECT = `
  SELECT id, teacher_id AS teacherId, deck_slug AS deckSlug, code, max_slide AS maxSlide,
         label, created_at AS createdAt, revoked_at AS revokedAt
  FROM review_codes
`;

function toReviewCode(r: ReviewCodeRow): ReviewCode {
  return {
    id: r.id,
    teacherId: r.teacherId,
    deckSlug: r.deckSlug,
    code: r.code,
    maxSlide: Number(r.maxSlide),
    label: r.label,
    createdAt: r.createdAt.toISOString(),
    revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
  };
}

export async function createReviewCode(
  db: SQLInstance,
  teacherId: number,
  deckSlug: string,
  maxSlide: number,
  label: string | null = null
): Promise<ReviewCode> {
  if (!Number.isInteger(maxSlide) || maxSlide < 1) {
    throw new AppError(400, 'VALIDATION', 'maxSlide: must be a positive integer.');
  }
  const cleanLabel = label?.trim() ? label.trim() : null;
  // DATETIME has second precision; truncate so the returned value equals what a later read gives.
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateAccessCode();
    if (await codeTaken(db, code)) continue;
    try {
      const res = await db`
        INSERT INTO review_codes (teacher_id, deck_slug, code, max_slide, label, created_at)
        VALUES (${teacherId}, ${deckSlug}, ${code}, ${maxSlide}, ${cleanLabel}, ${now})
      `;
      return {
        id: res.lastInsertRowid,
        teacherId,
        deckSlug,
        code,
        maxSlide,
        label: cleanLabel,
        createdAt: now.toISOString(),
        revokedAt: null,
      };
    } catch (err) {
      if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
    }
  }
  throw new AppError(500, 'INTERNAL', 'Could not allocate a review code.');
}

/** The code if it exists and has not been revoked; revoked codes look like unknown ones. */
export async function findActiveReviewCode(db: SQLInstance, code: string): Promise<ReviewCode | null> {
  const rows = await db<ReviewCodeRow[]>`${raw(SELECT)} WHERE code = ${code} AND revoked_at IS NULL`;
  return rows[0] ? toReviewCode(rows[0]) : null;
}

/** All of the teacher's codes, newest first, revoked ones included so the list can show them. */
export async function listReviewCodes(db: SQLInstance, teacherId: number): Promise<ReviewCode[]> {
  const rows = await db<ReviewCodeRow[]>`${raw(SELECT)} WHERE teacher_id = ${teacherId} ORDER BY created_at DESC, id DESC`;
  return rows.map(toReviewCode);
}

/** Revokes one of the teacher's codes. Idempotent; false for unknown ids and other teachers' codes. */
export async function revokeReviewCode(db: SQLInstance, teacherId: number, id: number): Promise<boolean> {
  const rows = await db<{ id: number }[]>`SELECT id FROM review_codes WHERE id = ${id} AND teacher_id = ${teacherId}`;
  if (!rows[0]) return false;
  await db`UPDATE review_codes SET revoked_at = ${new Date()} WHERE id = ${id} AND revoked_at IS NULL`;
  return true;
}

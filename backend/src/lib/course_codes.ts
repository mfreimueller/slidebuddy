import type { SQLInstance } from '../db/sql.js';
import { AppError } from '../errors.js';
import { codeTaken, generateAccessCode } from './access_code.js';

async function insertFreshCode(db: SQLInstance, courseId: string, replace: boolean): Promise<string> {
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  // Codes share one namespace with live and review codes; on a collision just draw again.
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateAccessCode();
    if (await codeTaken(db, code)) continue;
    try {
      if (replace) {
        const res = await db`UPDATE course_codes SET code = ${code}, created_at = ${now} WHERE course_id = ${courseId}`;
        // No row yet (rotate before the first view) behaves like a first creation.
        if (res.affectedRows > 0) return code;
      }
      await db`INSERT INTO course_codes (course_id, code, created_at) VALUES (${courseId}, ${code}, ${now})`;
      return code;
    } catch (err) {
      if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
      // Either the code was taken in a race or another request created this course's row first.
      if (!replace) {
        const rows = await db<{ code: string }[]>`SELECT code FROM course_codes WHERE course_id = ${courseId}`;
        if (rows[0]) return rows[0].code;
      }
    }
  }
  throw new AppError(500, 'INTERNAL', 'Could not allocate a course code.');
}

/** The course's code, created on first use. */
export async function getOrCreateCourseCode(db: SQLInstance, courseId: string): Promise<string> {
  const rows = await db<{ code: string }[]>`SELECT code FROM course_codes WHERE course_id = ${courseId}`;
  if (rows[0]) return rows[0].code;
  return insertFreshCode(db, courseId, false);
}

/** Replaces the code; the old one stops working at once. */
export function rotateCourseCode(db: SQLInstance, courseId: string): Promise<string> {
  return insertFreshCode(db, courseId, true);
}

export async function findCourseByCode(db: SQLInstance, code: string): Promise<string | null> {
  const rows = await db<{ courseId: string }[]>`SELECT course_id AS courseId FROM course_codes WHERE code = ${code}`;
  return rows[0]?.courseId ?? null;
}

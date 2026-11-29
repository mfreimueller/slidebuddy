import { randomInt } from 'node:crypto';
import type { SQLInstance } from '../db/sql.js';

// No O/0/I/1: students type these on tablets and read them off a board.
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

export function generateAccessCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/** "k7m-2qx" -> "K7M2QX". Returns null when the input cannot be a code. */
export function normaliseCode(input: string): string | null {
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/**
 * Live, review and course codes share one namespace: a student types any of them into the same
 * field, so a code must never exist in two tables.
 */
export async function codeTaken(db: SQLInstance, code: string): Promise<boolean> {
  const rows = await db<{ n: number }[]>`
    SELECT (SELECT COUNT(*) FROM presentations WHERE live_code = ${code})
         + (SELECT COUNT(*) FROM review_codes WHERE code = ${code})
         + (SELECT COUNT(*) FROM course_codes WHERE code = ${code}) AS n
  `;
  return Number(rows[0]!.n) > 0;
}

/** "K7M2QX" -> "K7M-2QX" */
export function formatCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

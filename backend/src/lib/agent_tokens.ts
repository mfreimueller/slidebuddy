import type { SQLInstance } from '../db/sql.js';
import { hashToken } from './hash.js';
import { generateToken } from './token.js';
import { normaliseEmail, type Teacher } from './teachers.js';

// Agent tokens (docs/spec-agent-access.md §2). Only the hash is stored; the token is shown once on creation.
export const AGENT_TOKEN_PREFIX = 'sbp_';
export const DEFAULT_TOKEN_DAYS = 180;
export const MAX_TOKEN_DAYS = 365;
export const MAX_TOKEN_NAME = 80;
const LAST_USED_INTERVAL_MS = 60 * 1000;

export interface AgentTokenRow {
  id: number;
  teacherEmail: string;
  name: string;
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

/** Days for a new token: 1 to 365, default 180. Throws a message fit for the terminal. */
export function parseDays(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_TOKEN_DAYS;
  const days = /^[0-9]{1,4}$/.test(raw) ? Number(raw) : NaN;
  if (!(days >= 1 && days <= MAX_TOKEN_DAYS)) throw new Error(`--days must be a whole number from 1 to ${MAX_TOKEN_DAYS}.`);
  return days;
}

export async function createAgentToken(
  db: SQLInstance,
  email: string,
  name: string,
  days = DEFAULT_TOKEN_DAYS
): Promise<{ id: number; token: string; expiresAt: Date; teacher: Teacher }> {
  const label = name.trim();
  if (label.length < 1 || label.length > MAX_TOKEN_NAME) throw new Error(`The name must be 1 to ${MAX_TOKEN_NAME} characters.`);
  if (!Number.isInteger(days) || days < 1 || days > MAX_TOKEN_DAYS) throw new Error(`Days must be a whole number from 1 to ${MAX_TOKEN_DAYS}.`);
  const teachers = await db<Teacher[]>`SELECT id, email, display_name AS displayName FROM teachers WHERE email = ${normaliseEmail(email)}`;
  const teacher = teachers[0];
  if (!teacher) throw new Error(`No teacher with the email ${email}. Add them first (teacher:add).`);

  const token = AGENT_TOKEN_PREFIX + generateToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const res = await db`
    INSERT INTO agent_tokens (teacher_id, name, token_hash, created_at, expires_at)
    VALUES (${teacher.id}, ${label}, ${hashToken(token)}, ${now}, ${expiresAt})
  `;
  return { id: res.lastInsertRowid, token, expiresAt, teacher };
}

export async function listAgentTokens(db: SQLInstance): Promise<AgentTokenRow[]> {
  return db<AgentTokenRow[]>`
    SELECT a.id, t.email AS teacherEmail, a.name, a.created_at AS createdAt, a.expires_at AS expiresAt,
           a.last_used_at AS lastUsedAt, a.revoked_at AS revokedAt
    FROM agent_tokens a JOIN teachers t ON t.id = a.teacher_id ORDER BY a.id
  `;
}

/** Revokes a token (it stops working on the next request). False when there is no such token or it was already revoked. */
export async function revokeAgentToken(db: SQLInstance, id: number): Promise<boolean> {
  const res = await db`UPDATE agent_tokens SET revoked_at = ${new Date()} WHERE id = ${id} AND revoked_at IS NULL`;
  return res.affectedRows === 1;
}

/** The teacher a valid (existing, not expired, not revoked) agent token belongs to; null otherwise. */
export async function findAgentTeacher(db: SQLInstance, token: string): Promise<Teacher | null> {
  const now = new Date();
  const rows = await db<(Teacher & { tokenId: number })[]>`
    SELECT t.id, t.email, t.display_name AS displayName, a.id AS tokenId
    FROM agent_tokens a JOIN teachers t ON t.id = a.teacher_id
    WHERE a.token_hash = ${hashToken(token)} AND a.expires_at > ${now} AND a.revoked_at IS NULL
  `;
  const row = rows[0];
  if (!row) return null;
  // At most one write per minute and token.
  await db`
    UPDATE agent_tokens SET last_used_at = ${now}
    WHERE id = ${row.tokenId} AND (last_used_at IS NULL OR last_used_at < ${new Date(now.getTime() - LAST_USED_INTERVAL_MS)})
  `;
  return { id: row.id, email: row.email, displayName: row.displayName };
}

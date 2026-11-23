import { raw, type SQLInstance } from '../db/sql.js';
import { generateToken } from './token.js';
import { hashToken } from './hash.js';
import type { NameMode } from './sets.js';

// A participant counts as online when their state poll was seen within this window.
export const ONLINE_WINDOW_MS = 10_000;

/** "  Anna   HUBER " -> "Anna HUBER" */
export function cleanName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

export interface ParticipantRow {
  id: number;
  sessionId: number;
  label: string;
  position: number;
  kicked: number;
  joinedAt: Date;
  lastSeenAt: Date;
}

export interface ParticipantView {
  id: number;
  label: string;
  position: number;
  kicked: boolean;
  online: boolean;
  joinedAt: string;
  lastSeenAt: string;
}

const SELECT = `
  SELECT id, session_id AS sessionId, label, position, kicked, joined_at AS joinedAt, last_seen_at AS lastSeenAt
  FROM participants
`;

/**
 * Joins a session. Named mode uses the cleaned name; anonymous mode labels by join order.
 * The position is unique per session, so a QR-scan storm retries instead of double-labeling.
 */
export async function joinSession(
  db: SQLInstance,
  sessionId: number,
  nameMode: NameMode,
  name: string | null
): Promise<{ token: string; id: number; label: string; position: number }> {
  const token = generateToken();
  const now = new Date();
  for (let attempt = 0; attempt < 5; attempt++) {
    const rows = await db<{ n: number }[]>`
      SELECT COALESCE(MAX(position), 0) + 1 AS n FROM participants WHERE session_id = ${sessionId}
    `;
    const position = Number(rows[0]!.n);
    const label = nameMode === 'named' ? cleanName(name!) : `Student ${position}`;
    try {
      const res = await db`
        INSERT INTO participants (session_id, token_hash, label, position, kicked, joined_at, last_seen_at)
        VALUES (${sessionId}, ${hashToken(token)}, ${label}, ${position}, 0, ${now}, ${now})
      `;
      return { token, id: res.lastInsertRowid, label, position };
    } catch (err) {
      if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
    }
  }
  throw new Error('Could not allocate a participant position.');
}

export async function findParticipantByToken(db: SQLInstance, token: string): Promise<ParticipantRow | null> {
  const rows = await db<ParticipantRow[]>`${raw(SELECT)} WHERE token_hash = ${hashToken(token)}`;
  return rows[0] ?? null;
}

export async function heartbeat(db: SQLInstance, participantId: number, now = new Date()): Promise<void> {
  await db`UPDATE participants SET last_seen_at = ${now} WHERE id = ${participantId}`;
}

export async function listParticipants(db: SQLInstance, sessionId: number, now = new Date()): Promise<ParticipantView[]> {
  const rows = await db<ParticipantRow[]>`${raw(SELECT)} WHERE session_id = ${sessionId} ORDER BY position`;
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    position: Number(r.position),
    kicked: !!r.kicked,
    online: !r.kicked && now.getTime() - r.lastSeenAt.getTime() < ONLINE_WINDOW_MS,
    joinedAt: r.joinedAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
  }));
}

/** Flags a participant as kicked; their token is rejected from now on. Returns false for unknown ids. */
export async function kickParticipant(db: SQLInstance, sessionId: number, participantId: number): Promise<boolean> {
  const res = await db`UPDATE participants SET kicked = 1 WHERE id = ${participantId} AND session_id = ${sessionId}`;
  return res.affectedRows === 1;
}

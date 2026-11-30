import { AppError } from '../errors.js';
import { raw, type SQLInstance } from '../db/sql.js';
import { generateToken } from './token.js';
import { hashToken } from './hash.js';

// A participant counts as online when their state poll was seen within this window.
export const ONLINE_WINDOW_MS = 10_000;

/** "  Anna   HUBER " -> "Anna HUBER" */
export function cleanName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

/**
 * "Anna Huber" -> "AH", "Max" -> "M". At most two letters. The projector only ever
 * shows these; full names stay in the management view.
 */
export function initials(name: string): string {
  const words = cleanName(name).split(' ').filter(Boolean);
  const letters = words.length > 1 ? [words[0]!, words[words.length - 1]!] : words;
  return letters.map((w) => Array.from(w)[0]!.toUpperCase()).join('');
}

export interface ParticipantRow {
  id: number;
  presentationId: number;
  name: string;
  kicked: number;
  lastSeenAt: Date;
  /** Lowercase school email of a course student; null for anonymous ad-hoc participants. */
  studentEmail: string | null;
  joinedAt: Date | null;
}

export interface ParticipantView {
  id: number;
  name: string;
  initials: string;
  kicked: boolean;
  online: boolean;
  lastSeenAt: string;
}

const SELECT = `
  SELECT id, presentation_id AS presentationId, name, kicked, last_seen_at AS lastSeenAt,
         student_email AS studentEmail, joined_at AS joinedAt
  FROM participants
`;

/** Most participants (kicked ones included) an ad-hoc presentation takes. */
export const MAX_PARTICIPANTS = 300;

/**
 * Joins a presentation under a self-chosen name. Names are not unique (two Alexes happen);
 * identity is the token. The caller validates the name length (1..60 after cleaning).
 */
export async function joinPresentation(
  db: SQLInstance,
  presentationId: number,
  name: string
): Promise<{ token: string; id: number; name: string }> {
  const token = generateToken();
  const cleaned = cleanName(name);
  const now = new Date();
  // Two statements on purpose: an INSERT ... SELECT COUNT(*) locks the rows it counts, and a class joining at
  // once then fails. The cap only stops floods; parallel joins may overshoot it a little.
  const count = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM participants WHERE presentation_id = ${presentationId}`;
  if (Number(count[0]!.n) >= MAX_PARTICIPANTS) throw new AppError(429, 'PRESENTATION_FULL', 'This presentation is full.');
  const res = await db`
    INSERT INTO participants (presentation_id, name, token_hash, kicked, last_seen_at, joined_at)
    VALUES (${presentationId}, ${cleaned}, ${hashToken(token)}, 0, ${now}, ${now})
  `;
  return { token, id: res.lastInsertRowid, name: cleaned };
}

/**
 * Joins (or rejoins) a course presentation as a signed-in student. One row per (presentation, email):
 * a rejoin from another device or after a reload keeps the row, so answers stay with the student, and
 * rotates the token, so the old device stops working. `kicked` is left as it is. The caller passes the
 * roster name and a lowercase email.
 */
export async function joinAsStudent(
  db: SQLInstance,
  presentationId: number,
  email: string,
  name: string
): Promise<{ token: string; id: number; name: string }> {
  const token = generateToken();
  const cleaned = cleanName(name);
  const now = new Date();
  const hash = hashToken(token);
  // The unique key (presentation_id, student_email) makes two parallel joins converge on one row.
  await db`
    INSERT INTO participants (presentation_id, name, token_hash, kicked, last_seen_at, student_email, joined_at)
    VALUES (${presentationId}, ${cleaned}, ${hash}, 0, ${now}, ${email}, ${now})
    ON DUPLICATE KEY UPDATE token_hash = VALUES(token_hash), last_seen_at = VALUES(last_seen_at)
  `;
  const rows = await db<{ id: number; name: string }[]>`
    SELECT id, name FROM participants WHERE presentation_id = ${presentationId} AND student_email = ${email}
  `;
  return { token, id: Number(rows[0]!.id), name: rows[0]!.name };
}

export async function findParticipantByToken(db: SQLInstance, token: string): Promise<ParticipantRow | null> {
  const rows = await db<ParticipantRow[]>`${raw(SELECT)} WHERE token_hash = ${hashToken(token)}`;
  return rows[0] ?? null;
}

export async function heartbeat(db: SQLInstance, participantId: number, now = new Date()): Promise<void> {
  await db`UPDATE participants SET last_seen_at = ${now} WHERE id = ${participantId}`;
}

/** Everyone who joined, in join order, kicked ones included (the management view shows them). */
export async function listParticipants(db: SQLInstance, presentationId: number, now = new Date()): Promise<ParticipantView[]> {
  const rows = await db<ParticipantRow[]>`${raw(SELECT)} WHERE presentation_id = ${presentationId} ORDER BY id`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    initials: initials(r.name),
    kicked: !!r.kicked,
    online: !r.kicked && now.getTime() - r.lastSeenAt.getTime() < ONLINE_WINDOW_MS,
    lastSeenAt: r.lastSeenAt.toISOString(),
  }));
}

/** Flags a participant as kicked; their token is rejected from now on. Returns false for unknown ids. */
export async function kickParticipant(db: SQLInstance, presentationId: number, participantId: number): Promise<boolean> {
  const res = await db`UPDATE participants SET kicked = 1 WHERE id = ${participantId} AND presentation_id = ${presentationId}`;
  return res.affectedRows === 1;
}

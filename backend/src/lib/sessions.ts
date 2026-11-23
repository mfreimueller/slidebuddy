import { raw, type SQLInstance } from '../db/sql.js';
import { AppError } from '../errors.js';
import { generateAccessCode } from './access_code.js';
import type { Exercise } from './exercises.js';
import type { ExerciseSet, NameMode } from './sets.js';

export type SessionStatus = 'lobby' | 'running' | 'ended';

export interface Session {
  id: number;
  setId: number;
  title: string;
  nameMode: NameMode;
  code: string;
  status: SessionStatus;
  joinLocked: boolean;
  exercises: Exercise[];
  createdAt: string;
  endedAt: string | null;
}

export interface SessionSummary {
  id: number;
  title: string;
  code: string;
  status: SessionStatus;
  nameMode: NameMode;
  participantCount: number;
  createdAt: string;
  endedAt: string | null;
}

interface SessionRow {
  id: number;
  setId: number;
  title: string;
  nameMode: NameMode;
  code: string;
  status: SessionStatus;
  // mysql2 parses JSON columns itself; depending on driver/server version a string may arrive.
  exercises: string | Exercise[];
  joinLocked: number;
  createdAt: Date;
  endedAt: Date | null;
}

const SELECT = `
  SELECT id, set_id AS setId, title, name_mode AS nameMode, code, status, exercises,
         join_locked AS joinLocked, created_at AS createdAt, ended_at AS endedAt
  FROM sessions
`;

function rawSelect() {
  return raw(SELECT);
}

function toSession(r: SessionRow): Session {
  return {
    id: r.id,
    setId: r.setId,
    title: r.title,
    nameMode: r.nameMode,
    code: r.code,
    status: r.status,
    joinLocked: !!r.joinLocked,
    exercises: typeof r.exercises === 'string' ? (JSON.parse(r.exercises) as Exercise[]) : r.exercises,
    createdAt: r.createdAt.toISOString(),
    endedAt: r.endedAt ? r.endedAt.toISOString() : null,
  };
}

/** Instantiates a set: snapshots title, name mode and exercises under a fresh code. */
export async function createSession(
  db: SQLInstance,
  teacherId: number,
  set: ExerciseSet,
  nameMode: NameMode
): Promise<Session> {
  const now = new Date();
  const exercises = JSON.stringify(set.exercises);
  // Codes are unique; on the rare collision just draw again.
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateAccessCode();
    try {
      const res = await db`
        INSERT INTO sessions (set_id, teacher_id, title, name_mode, code, status, exercises, join_locked, created_at)
        VALUES (${set.id}, ${teacherId}, ${set.title}, ${nameMode}, ${code}, 'lobby', ${exercises}, 0, ${now})
      `;
      return {
        id: res.lastInsertRowid,
        setId: set.id,
        title: set.title,
        nameMode,
        code,
        status: 'lobby',
        joinLocked: false,
        exercises: set.exercises,
        createdAt: now.toISOString(),
        endedAt: null,
      };
    } catch (err) {
      if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
    }
  }
  throw new AppError(500, 'INTERNAL', 'Could not allocate a session code.');
}

export async function listSessions(db: SQLInstance, teacherId: number): Promise<SessionSummary[]> {
  const rows = await db<(Omit<SessionSummary, 'participantCount'> & { participantCount: number })[]>`
    SELECT s.id, s.title, s.code, s.status, s.name_mode AS nameMode,
           (SELECT COUNT(*) FROM participants p WHERE p.session_id = s.id) AS participantCount,
           s.created_at AS createdAt, s.ended_at AS endedAt
    FROM sessions s WHERE s.teacher_id = ${teacherId}
    ORDER BY s.created_at DESC, s.id DESC
  `;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    code: r.code,
    status: r.status,
    nameMode: r.nameMode,
    participantCount: Number(r.participantCount),
    createdAt: new Date(r.createdAt).toISOString(),
    endedAt: r.endedAt ? new Date(r.endedAt).toISOString() : null,
  }));
}

export async function findSessionById(db: SQLInstance, sessionId: number): Promise<Session | null> {
  const rows = await db<SessionRow[]>`${rawSelect()} WHERE id = ${sessionId}`;
  return rows[0] ? toSession(rows[0]) : null;
}

export async function findSessionByCode(db: SQLInstance, code: string): Promise<Session | null> {
  const rows = await db<SessionRow[]>`${rawSelect()} WHERE code = ${code}`;
  return rows[0] ? toSession(rows[0]) : null;
}

/** Loads a session and checks it belongs to the teacher. Outsiders get 404. */
export async function requireSessionAccess(db: SQLInstance, teacherId: number, sessionId: number): Promise<Session> {
  const rows = await db<SessionRow[]>`${rawSelect()} WHERE id = ${sessionId} AND teacher_id = ${teacherId}`;
  const row = rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Session not found.');
  return toSession(row);
}

export async function setStatus(db: SQLInstance, sessionId: number, status: SessionStatus): Promise<void> {
  const endedAt = status === 'ended' ? new Date() : null;
  await db`UPDATE sessions SET status = ${status}, ended_at = ${endedAt} WHERE id = ${sessionId}`;
}

export async function setJoinLocked(db: SQLInstance, sessionId: number, locked: boolean): Promise<void> {
  await db`UPDATE sessions SET join_locked = ${locked ? 1 : 0} WHERE id = ${sessionId}`;
}

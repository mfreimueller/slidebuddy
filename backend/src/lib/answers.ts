import type { SQLInstance } from '../db/sql.js';
import type { AnswerPayload } from './grading.js';

export interface AnswerRow {
  participantId: number;
  label: string;
  payload: AnswerPayload;
  score: number;
  submittedAt: Date;
}

interface RawAnswerRow {
  participantId: number;
  label: string;
  // mysql2 parses JSON columns itself; depending on driver/server version a string may arrive.
  payload: string | AnswerPayload;
  score: number;
  submittedAt: Date;
}

const parse = (p: string | AnswerPayload): AnswerPayload => (typeof p === 'string' ? JSON.parse(p) : p);

/** Latest answer wins: re-submission while the exercise is active replaces the previous one. */
export async function upsertAnswer(
  db: SQLInstance,
  sessionId: number,
  exerciseId: string,
  participantId: number,
  payload: AnswerPayload,
  score: number
): Promise<Date> {
  const now = new Date();
  await db`
    INSERT INTO answers (session_id, exercise_id, participant_id, payload, score, submitted_at)
    VALUES (${sessionId}, ${exerciseId}, ${participantId}, ${JSON.stringify(payload)}, ${score}, ${now})
    ON DUPLICATE KEY UPDATE payload = ${JSON.stringify(payload)}, score = ${score}, submitted_at = ${now}
  `;
  return now;
}

export async function answersForExercise(db: SQLInstance, sessionId: number, exerciseId: string): Promise<AnswerRow[]> {
  const rows = await db<RawAnswerRow[]>`
    SELECT a.participant_id AS participantId, p.label, a.payload, a.score, a.submitted_at AS submittedAt
    FROM answers a JOIN participants p ON p.id = a.participant_id
    WHERE a.session_id = ${sessionId} AND a.exercise_id = ${exerciseId}
    ORDER BY a.submitted_at, a.id
  `;
  return rows.map((r) => ({
    participantId: r.participantId,
    label: r.label,
    payload: parse(r.payload),
    score: Number(r.score),
    submittedAt: r.submittedAt,
  }));
}

export async function ownAnswer(
  db: SQLInstance,
  sessionId: number,
  exerciseId: string,
  participantId: number
): Promise<{ score: number; submittedAt: Date } | null> {
  const rows = await db<{ score: number; submittedAt: Date }[]>`
    SELECT score, submitted_at AS submittedAt FROM answers
    WHERE session_id = ${sessionId} AND exercise_id = ${exerciseId} AND participant_id = ${participantId}
  `;
  const row = rows[0];
  return row ? { score: Number(row.score), submittedAt: row.submittedAt } : null;
}

/** Answered counts per exercise for the teacher's exercise list. */
export async function answerCounts(db: SQLInstance, sessionId: number): Promise<Map<string, number>> {
  const rows = await db<{ exerciseId: string; n: number }[]>`
    SELECT exercise_id AS exerciseId, COUNT(*) AS n FROM answers
    WHERE session_id = ${sessionId} GROUP BY exercise_id
  `;
  return new Map(rows.map((r) => [r.exerciseId, Number(r.n)]));
}

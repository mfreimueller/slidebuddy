import type { SQLInstance } from '../db/sql.js';
import { AppError } from '../errors.js';
import { isCorrect, type AnswerPayload } from './grading.js';
import { bumpRev } from './presentations.js';

// Exercise runs and their answers. A run belongs to one exercise slide of a presentation and
// walks open -> closed -> revealed (the existing delayed-verdict flow). Every phase change
// bumps presentations.rev because students see it (forced switch, verdict, solution).
//
// Answer submissions deliberately do NOT bump rev: the student state does not change when
// someone answers (the verdict stays hidden until close), and aggregates are teacher-side
// data that the teacher poll reads fresh anyway. Bumping would also make every submission
// from a full class invalidate every other student's ETag.

export type RunPhase = 'open' | 'closed' | 'revealed';

export interface ExerciseRun {
  id: number;
  presentationId: number;
  slide: number;
  phase: RunPhase;
  openedAt: Date;
}

function toRun(r: ExerciseRun): ExerciseRun {
  return { ...r, slide: Number(r.slide) };
}

export async function runsForPresentation(db: SQLInstance, presentationId: number): Promise<ExerciseRun[]> {
  const rows = await db<ExerciseRun[]>`
    SELECT id, presentation_id AS presentationId, slide, phase, opened_at AS openedAt
    FROM exercise_runs WHERE presentation_id = ${presentationId} ORDER BY slide
  `;
  return rows.map(toRun);
}

export async function findRun(db: SQLInstance, presentationId: number, slide: number): Promise<ExerciseRun | null> {
  const rows = await db<ExerciseRun[]>`
    SELECT id, presentation_id AS presentationId, slide, phase, opened_at AS openedAt
    FROM exercise_runs WHERE presentation_id = ${presentationId} AND slide = ${slide}
  `;
  return rows[0] ? toRun(rows[0]) : null;
}

/** The run that currently accepts answers (at most one per presentation), if any. */
export async function findOpenRun(db: SQLInstance, presentationId: number): Promise<ExerciseRun | null> {
  const rows = await db<ExerciseRun[]>`
    SELECT id, presentation_id AS presentationId, slide, phase, opened_at AS openedAt
    FROM exercise_runs WHERE presentation_id = ${presentationId} AND phase = 'open'
  `;
  return rows[0] ? toRun(rows[0]) : null;
}

/**
 * Starts an exercise slide. Only one run may be open at a time (students are pulled onto
 * it), and a slide is started at most once, so a closed slide cannot be reopened.
 * The presentation row is locked so two teacher tabs cannot both open a run.
 */
export async function startRun(db: SQLInstance, presentationId: number, slide: number): Promise<ExerciseRun> {
  return db.begin(async (tx) => {
    const locked = await tx<{ id: number }[]>`SELECT id FROM presentations WHERE id = ${presentationId} FOR UPDATE`;
    if (!locked[0]) throw new AppError(404, 'NOT_FOUND', 'Presentation not found.');
    const open = await tx<{ slide: number }[]>`
      SELECT slide FROM exercise_runs WHERE presentation_id = ${presentationId} AND phase = 'open'
    `;
    if (open[0]) throw new AppError(409, 'RUN_ACTIVE', 'Another exercise is still open. Close it first.');
    const existing = await tx<{ id: number }[]>`
      SELECT id FROM exercise_runs WHERE presentation_id = ${presentationId} AND slide = ${slide}
    `;
    if (existing[0]) throw new AppError(409, 'RUN_EXISTS', 'This exercise slide was already started.');
    const openedAt = new Date();
    const res = await tx`
      INSERT INTO exercise_runs (presentation_id, slide, phase, opened_at)
      VALUES (${presentationId}, ${slide}, 'open', ${openedAt})
    `;
    await bumpRev(tx, presentationId);
    return { id: res.lastInsertRowid, presentationId, slide, phase: 'open' as const, openedAt };
  });
}

async function transition(
  db: SQLInstance,
  presentationId: number,
  slide: number,
  from: RunPhase,
  to: RunPhase
): Promise<ExerciseRun> {
  return db.begin(async (tx) => {
    const res = await tx`
      UPDATE exercise_runs SET phase = ${to}
      WHERE presentation_id = ${presentationId} AND slide = ${slide} AND phase = ${from}
    `;
    if (res.affectedRows !== 1) {
      throw new AppError(409, 'BAD_RUN_STATE', `This exercise is not ${from === 'open' ? 'open' : 'closed'}.`);
    }
    await bumpRev(tx, presentationId);
    const rows = await tx<ExerciseRun[]>`
      SELECT id, presentation_id AS presentationId, slide, phase, opened_at AS openedAt
      FROM exercise_runs WHERE presentation_id = ${presentationId} AND slide = ${slide}
    `;
    return toRun(rows[0]!);
  });
}

/** open -> closed: no more answers; verdicts become visible to students. */
export function closeRun(db: SQLInstance, presentationId: number, slide: number): Promise<ExerciseRun> {
  return transition(db, presentationId, slide, 'open', 'closed');
}

/** closed -> revealed: the solution is shown. */
export function revealRun(db: SQLInstance, presentationId: number, slide: number): Promise<ExerciseRun> {
  return transition(db, presentationId, slide, 'closed', 'revealed');
}

export interface AnswerRow {
  participantId: number;
  name: string;
  exerciseId: string;
  payload: AnswerPayload;
  score: number;
  correct: boolean;
  submittedAt: Date;
}

export interface OwnAnswer {
  payload: AnswerPayload;
  score: number;
  correct: boolean;
  submittedAt: Date;
}

interface RawAnswerRow {
  participantId: number;
  name: string;
  exerciseId: string;
  // mysql2 parses JSON columns itself; depending on driver/server version a string may arrive.
  payload: string | AnswerPayload;
  score: number;
  correct: number;
  submittedAt: Date;
}

const parse = (p: string | AnswerPayload): AnswerPayload => (typeof p === 'string' ? JSON.parse(p) : p);

/**
 * Latest answer wins: re-submission while the run is open replaces the previous one.
 * The caller has checked that the run is open and belongs to the participant's presentation.
 */
export async function upsertAnswer(
  db: SQLInstance,
  runId: number,
  participantId: number,
  exerciseId: string,
  payload: AnswerPayload,
  score: number
): Promise<Date> {
  const now = new Date();
  const json = JSON.stringify(payload);
  const correct = isCorrect(score) ? 1 : 0;
  await db`
    INSERT INTO answers (run_id, participant_id, exercise_id, payload, score, correct, submitted_at)
    VALUES (${runId}, ${participantId}, ${exerciseId}, ${json}, ${score}, ${correct}, ${now})
    ON DUPLICATE KEY UPDATE payload = ${json}, score = ${score}, correct = ${correct}, submitted_at = ${now}
  `;
  return now;
}

/**
 * Stores all answers of one submission atomically. The run row is locked and re-checked, so an
 * answer racing the teacher's "close" is either stored before the close or rejected, never lost
 * silently after it.
 */
export async function upsertAnswers(
  db: SQLInstance,
  runId: number,
  participantId: number,
  items: { exerciseId: string; payload: AnswerPayload; score: number }[]
): Promise<Date> {
  const now = new Date();
  await db.begin(async (tx) => {
    const run = await tx<{ phase: RunPhase }[]>`SELECT phase FROM exercise_runs WHERE id = ${runId} FOR UPDATE`;
    if (run[0]?.phase !== 'open') throw new AppError(409, 'NOT_OPEN', 'This exercise is not open for answers.');
    for (const it of items) {
      const json = JSON.stringify(it.payload);
      const correct = isCorrect(it.score) ? 1 : 0;
      await tx`
        INSERT INTO answers (run_id, participant_id, exercise_id, payload, score, correct, submitted_at)
        VALUES (${runId}, ${participantId}, ${it.exerciseId}, ${json}, ${it.score}, ${correct}, ${now})
        ON DUPLICATE KEY UPDATE payload = ${json}, score = ${it.score}, correct = ${correct}, submitted_at = ${now}
      `;
    }
  });
  return now;
}

/** Teacher side: every answer to one exercise of a run, with names (never send these to a projector view). */
export async function answersForExercise(db: SQLInstance, runId: number, exerciseId: string): Promise<AnswerRow[]> {
  const rows = await db<RawAnswerRow[]>`
    SELECT a.participant_id AS participantId, p.name, a.exercise_id AS exerciseId, a.payload, a.score,
           a.correct, a.submitted_at AS submittedAt
    FROM answers a JOIN participants p ON p.id = a.participant_id
    WHERE a.run_id = ${runId} AND a.exercise_id = ${exerciseId}
    ORDER BY a.submitted_at, a.id
  `;
  return rows.map((r) => ({
    participantId: r.participantId,
    name: r.name,
    exerciseId: r.exerciseId,
    payload: parse(r.payload),
    score: Number(r.score),
    correct: !!r.correct,
    submittedAt: r.submittedAt,
  }));
}

/** A student's own answers on a run, by exercise id: shown read-only until the presentation ends. */
export async function ownAnswers(db: SQLInstance, runId: number, participantId: number): Promise<Map<string, OwnAnswer>> {
  const rows = await db<Omit<RawAnswerRow, 'participantId' | 'name'>[]>`
    SELECT exercise_id AS exerciseId, payload, score, correct, submitted_at AS submittedAt
    FROM answers WHERE run_id = ${runId} AND participant_id = ${participantId}
  `;
  return new Map(
    rows.map((r) => [
      r.exerciseId,
      { payload: parse(r.payload), score: Number(r.score), correct: !!r.correct, submittedAt: r.submittedAt },
    ])
  );
}

/** Answered counts per exercise id of one run, for the dashboard slide and the teacher's progress. */
export async function answerCounts(db: SQLInstance, runId: number): Promise<Map<string, number>> {
  const rows = await db<{ exerciseId: string; n: number }[]>`
    SELECT exercise_id AS exerciseId, COUNT(*) AS n FROM answers WHERE run_id = ${runId} GROUP BY exercise_id
  `;
  return new Map(rows.map((r) => [r.exerciseId, Number(r.n)]));
}

/** Distinct participants who answered anything in this run. */
export async function answeredByCount(db: SQLInstance, runId: number): Promise<number> {
  const rows = await db<{ n: number }[]>`SELECT COUNT(DISTINCT participant_id) AS n FROM answers WHERE run_id = ${runId}`;
  return Number(rows[0]!.n);
}

/** How many answers a participant has stored in this presentation; part of their state ETag. */
export async function ownAnswerCount(db: SQLInstance, presentationId: number, participantId: number): Promise<number> {
  const rows = await db<{ n: number }[]>`
    SELECT COUNT(*) AS n FROM answers a JOIN exercise_runs r ON r.id = a.run_id
    WHERE r.presentation_id = ${presentationId} AND a.participant_id = ${participantId}
  `;
  return Number(rows[0]!.n);
}

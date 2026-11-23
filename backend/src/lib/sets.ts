import { sql, type SQLInstance } from '../db/sql.js';
import { AppError } from '../errors.js';
import { MAX_EXERCISES, type Exercise } from './exercises.js';

export type NameMode = 'named' | 'anonymous';

export interface SetSummary {
  id: number;
  title: string;
  nameMode: NameMode;
  exerciseCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExerciseSet {
  id: number;
  title: string;
  nameMode: NameMode;
  exercises: Exercise[];
  createdAt: string;
  updatedAt: string;
}

interface SetRow {
  id: number;
  title: string;
  nameMode: NameMode;
  // mysql2 parses JSON columns itself; depending on driver/server version a string may arrive.
  exercises: string | Exercise[];
  createdAt: Date;
  updatedAt: Date;
}

function toSet(r: SetRow): ExerciseSet {
  return {
    id: r.id,
    title: r.title,
    nameMode: r.nameMode,
    exercises: typeof r.exercises === 'string' ? (JSON.parse(r.exercises) as Exercise[]) : r.exercises,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listSets(db: SQLInstance, teacherId: number): Promise<SetSummary[]> {
  const rows = await db<(Omit<SetSummary, 'exerciseCount'> & { exerciseCount: number })[]>`
    SELECT id, title, name_mode AS nameMode, JSON_LENGTH(exercises) AS exerciseCount,
           created_at AS createdAt, updated_at AS updatedAt
    FROM exercise_sets WHERE teacher_id = ${teacherId}
    ORDER BY updated_at DESC, id DESC
  `;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    nameMode: r.nameMode,
    exerciseCount: Number(r.exerciseCount),
    createdAt: new Date(r.createdAt).toISOString(),
    updatedAt: new Date(r.updatedAt).toISOString(),
  }));
}

export async function getSet(db: SQLInstance, setId: number): Promise<ExerciseSet | null> {
  const rows = await db<SetRow[]>`
    SELECT id, title, name_mode AS nameMode, exercises, created_at AS createdAt, updated_at AS updatedAt
    FROM exercise_sets WHERE id = ${setId}
  `;
  const row = rows[0];
  return row ? toSet(row) : null;
}

/** Loads a set and checks it belongs to the teacher. Outsiders get 404 so ids cannot be probed. */
export async function requireSetAccess(db: SQLInstance, teacherId: number, setId: number): Promise<ExerciseSet> {
  const rows = await db<SetRow[]>`
    SELECT id, title, name_mode AS nameMode, exercises, created_at AS createdAt, updated_at AS updatedAt
    FROM exercise_sets WHERE id = ${setId} AND teacher_id = ${teacherId}
  `;
  const row = rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Exercise set not found.');
  return toSet(row);
}

export async function createSet(db: SQLInstance, teacherId: number, title: string, nameMode: NameMode): Promise<ExerciseSet> {
  const now = new Date();
  const res = await db`
    INSERT INTO exercise_sets (teacher_id, title, name_mode, exercises, created_at, updated_at)
    VALUES (${teacherId}, ${title}, ${nameMode}, ${'[]'}, ${now}, ${now})
  `;
  return { id: res.lastInsertRowid, title, nameMode, exercises: [], createdAt: now.toISOString(), updatedAt: now.toISOString() };
}

export async function updateSetMeta(db: SQLInstance, setId: number, fields: { title?: string; nameMode?: NameMode }): Promise<void> {
  const values: Record<string, unknown> = { updated_at: new Date() };
  if (fields.title !== undefined) values['title'] = fields.title;
  if (fields.nameMode !== undefined) values['name_mode'] = fields.nameMode;
  await db`UPDATE exercise_sets SET ${sql(values)} WHERE id = ${setId}`;
}

export async function deleteSet(db: SQLInstance, setId: number): Promise<void> {
  await db`DELETE FROM exercise_sets WHERE id = ${setId}`;
}

export async function writeExercises(db: SQLInstance, setId: number, exercises: Exercise[]): Promise<void> {
  if (exercises.length > MAX_EXERCISES) {
    throw new AppError(400, 'VALIDATION', `A set holds at most ${MAX_EXERCISES} exercises.`);
  }
  await db`UPDATE exercise_sets SET exercises = ${JSON.stringify(exercises)}, updated_at = ${new Date()} WHERE id = ${setId}`;
}

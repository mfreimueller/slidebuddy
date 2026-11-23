import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { answerCounts, answersForExercise } from '../lib/answers.js';
import { aggregate } from '../lib/grading.js';
import { parseJson, parseId } from '../lib/http.js';
import { kickParticipant, listParticipants } from '../lib/participants.js';
import { requireSetAccess } from '../lib/sets.js';
import {
  closeExercise,
  createSession,
  listSessions,
  openExercise,
  requireSessionAccess,
  runsForSession,
  setJoinLocked,
  setStatus,
} from '../lib/sessions.js';
import { teacherAuth, type TeacherVariables } from '../middleware/teacher_auth.js';

export const sessions = new Hono<{ Variables: TeacherVariables }>();
sessions.use('*', teacherAuth);

const createSchema = z.object({
  setId: z.number().int().positive(),
  nameMode: z.enum(['named', 'anonymous']).optional(),
});

sessions.post('/', async (c) => {
  const db = getDb();
  const teacherId = c.get('teacher').id;
  const { setId, nameMode } = await parseJson(c, createSchema);
  const set = await requireSetAccess(db, teacherId, setId);
  const session = await createSession(db, teacherId, set, nameMode ?? set.nameMode);
  return c.json({ session }, 201);
});

sessions.get('/', async (c) => {
  return c.json({ sessions: await listSessions(getDb(), c.get('teacher').id) });
});

// The dashboard polling endpoint: session state, who is here, exercise progress,
// and — once closed — the aggregate for the plenary. perStudent is teacher-only;
// the UI hides it behind a toggle (aggregate-only by default).
sessions.get('/:id', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  const session = await requireSessionAccess(db, c.get('teacher').id, id);
  const runs = await runsForSession(db, id);
  const counts = await answerCounts(db, id);

  const exercises = session.exercises.map((e) => {
    const run = runs.get(e.id);
    return {
      id: e.id,
      type: e.type,
      title: e.title,
      state: !run ? 'pending' : run.closedAt ? 'closed' : 'active',
      answeredCount: counts.get(e.id) ?? 0,
    };
  });

  let current = null;
  if (session.currentExerciseId) {
    const exercise = session.exercises.find((e) => e.id === session.currentExerciseId)!;
    const run = runs.get(exercise.id)!;
    const answers = await answersForExercise(db, id, exercise.id);
    const phase = run.closedAt ? 'closed' : 'active';
    current = {
      exerciseId: exercise.id,
      type: exercise.type,
      title: exercise.title,
      phase,
      answeredCount: answers.length,
      // No distribution while active: students must not see a bandwagon forming.
      distribution: phase === 'closed' ? aggregate(exercise, answers) : null,
      perStudent: answers.map((a) => ({
        participantId: a.participantId,
        label: a.label,
        payload: a.payload,
        score: a.score,
        submittedAt: a.submittedAt.toISOString(),
      })),
    };
  }

  return c.json({ session, participants: await listParticipants(db, id), exercises, current });
});

sessions.post('/:id/start', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  const session = await requireSessionAccess(db, c.get('teacher').id, id);
  if (session.status !== 'lobby') {
    throw new AppError(409, 'INVALID_STATE', 'Only a session in the lobby can be started.');
  }
  await setStatus(db, id, 'running');
  return c.json({ ok: true, status: 'running' });
});

// Ending is idempotent: a double click or a retry must not fail.
sessions.post('/:id/end', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  const session = await requireSessionAccess(db, c.get('teacher').id, id);
  if (session.status !== 'ended') await setStatus(db, id, 'ended');
  return c.json({ ok: true, status: 'ended' });
});

const lockSchema = z.object({ locked: z.boolean() });

sessions.post('/:id/lock', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  await requireSessionAccess(db, c.get('teacher').id, id);
  const { locked } = await parseJson(c, lockSchema);
  await setJoinLocked(db, id, locked);
  return c.json({ ok: true, joinLocked: locked });
});

sessions.post('/:id/participants/:participantId/kick', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  await requireSessionAccess(db, c.get('teacher').id, id);
  const participantId = parseId(c.req.param('participantId'));
  if (!(await kickParticipant(db, id, participantId))) {
    throw new AppError(404, 'NOT_FOUND', 'Participant not found.');
  }
  return c.json({ ok: true });
});

const openSchema = z.object({ exerciseId: z.string().min(1).max(12) });

// Opens an exercise for answers. Each exercise opens once; the previous one must
// be closed first so the plenary reflection happens before the next task.
sessions.post('/:id/open', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  const session = await requireSessionAccess(db, c.get('teacher').id, id);
  const { exerciseId } = await parseJson(c, openSchema);
  if (session.status !== 'running') {
    throw new AppError(409, 'INVALID_STATE', 'Start the session before opening exercises.');
  }
  if (!session.exercises.some((e) => e.id === exerciseId)) {
    throw new AppError(404, 'NOT_FOUND', 'Exercise not found in this session.');
  }
  const runs = await runsForSession(db, id);
  if (runs.has(exerciseId)) {
    throw new AppError(409, 'ALREADY_OPENED', 'This exercise was already opened.');
  }
  const currentRun = session.currentExerciseId ? runs.get(session.currentExerciseId) : undefined;
  if (currentRun && !currentRun.closedAt) {
    throw new AppError(409, 'EXERCISE_ACTIVE', 'Close the current exercise before opening the next one.');
  }
  await openExercise(db, id, exerciseId);
  return c.json({ ok: true, currentExerciseId: exerciseId });
});

sessions.post('/:id/close', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  const session = await requireSessionAccess(db, c.get('teacher').id, id);
  const runs = await runsForSession(db, id);
  const currentRun = session.currentExerciseId ? runs.get(session.currentExerciseId) : undefined;
  if (!currentRun || currentRun.closedAt) {
    throw new AppError(409, 'NOTHING_ACTIVE', 'There is no open exercise to close.');
  }
  await closeExercise(db, id, session.currentExerciseId!);
  return c.json({ ok: true });
});

import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { normaliseCode } from '../lib/access_code.js';
import { ownAnswer, upsertAnswer } from '../lib/answers.js';
import { answerSchema, exerciseSeed, grade, isCorrect, publicView } from '../lib/grading.js';
import { clientIp, parseJson } from '../lib/http.js';
import { cleanName, heartbeat, joinSession } from '../lib/participants.js';
import { recordFailure, tooManyFailures } from '../lib/rate_limit.js';
import { findSessionByCode, runsForSession, type Session } from '../lib/sessions.js';
import { studentAuth, type StudentVariables } from '../middleware/student_auth.js';

export const student = new Hono<{ Variables: StudentVariables }>();

const lookupSchema = z.object({ code: z.string().max(40) });
const joinSchema = z.object({ code: z.string().max(40), name: z.string().max(100).optional() });

// Wrong codes are counted per client address; 300 in ten minutes is far beyond any typo storm
// in a classroom but makes guessing codes pointless. Successful requests are never limited:
// a whole class shares one school IP.
const GUESS_LIMIT = 300;
const GUESS_WINDOW_MS = 10 * 60_000;

// Finds the session behind a code and says why it cannot be joined right now.
async function joinableSession(c: Context, code: string): Promise<Session> {
  const db = getDb();
  const key = `guess:${clientIp(c)}`;
  if (tooManyFailures(key, GUESS_LIMIT, GUESS_WINDOW_MS)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many wrong codes. Please wait a few minutes.');
  }
  const normalised = normaliseCode(code);
  const session = normalised ? await findSessionByCode(db, normalised) : null;
  if (!session) {
    recordFailure(key);
    throw new AppError(404, 'CODE_NOT_FOUND', 'We couldn’t find a session with this code.');
  }
  if (session.status === 'ended') {
    throw new AppError(410, 'SESSION_ENDED', 'This session has ended.', { sessionTitle: session.title });
  }
  return session;
}

// Step 1 of joining: "is this code good?" The student UI shows the session card
// and asks for a name only when the session is named.
student.post('/lookup', async (c) => {
  const { code } = await parseJson(c, lookupSchema);
  const session = await joinableSession(c, code);
  return c.json({
    title: session.title,
    nameMode: session.nameMode,
    status: session.status,
    joinLocked: session.joinLocked,
  });
});

student.post('/join', async (c) => {
  const body = await parseJson(c, joinSchema);
  const session = await joinableSession(c, body.code);
  if (session.joinLocked) {
    throw new AppError(403, 'JOIN_LOCKED', 'The teacher has locked this session. Ask them to let you in.');
  }
  let name: string | null = null;
  if (session.nameMode === 'named') {
    name = cleanName(body.name ?? '');
    if (name.length < 1 || name.length > 60) {
      throw new AppError(400, 'VALIDATION', 'name: please enter your name (max 60 characters).');
    }
  }
  const joined = await joinSession(getDb(), session.id, session.nameMode, name);
  return c.json(
    {
      token: joined.token,
      label: joined.label,
      session: { title: session.title, nameMode: session.nameMode, status: session.status },
    },
    201
  );
});

// The waiting-room poll, doubling as the presence heartbeat. While an exercise is
// active the student gets its public view (never solutions); the verdict on their
// own answer appears only once the teacher has closed it.
student.get('/sessions/:code/state', studentAuth, async (c) => {
  const db = getDb();
  const participant = c.get('participant');
  const session = await sessionForParticipant(c);
  await heartbeat(db, participant.id);

  let exercise = null;
  let answer = null;
  if (session.status === 'running' && session.currentExerciseId) {
    const ex = session.exercises.find((e) => e.id === session.currentExerciseId)!;
    const run = (await runsForSession(db, session.id)).get(ex.id)!;
    const phase = run.closedAt ? 'closed' : 'active';
    exercise = { ...publicView(ex, exerciseSeed(session.id, ex.id)), phase };
    const own = await ownAnswer(db, session.id, ex.id, participant.id);
    if (own) {
      answer = {
        submittedAt: own.submittedAt.toISOString(),
        ...(phase === 'closed' ? { score: own.score, correct: isCorrect(own.score) } : {}),
      };
    }
  }

  return c.json({
    session: {
      title: session.title,
      status: session.status,
      nameMode: session.nameMode,
      joinLocked: session.joinLocked,
    },
    participant: { label: participant.label },
    exercise,
    answer,
  });
});

const answerBody = z.object({
  exerciseId: z.string().min(1).max(12),
  payload: answerSchema,
});

// Answers are accepted only for the currently open exercise; re-submission until
// close replaces the previous answer. The response carries no verdict.
student.post('/sessions/:code/answer', studentAuth, async (c) => {
  const db = getDb();
  const participant = c.get('participant');
  const session = await sessionForParticipant(c);
  const { exerciseId, payload } = await parseJson(c, answerBody);

  if (session.status !== 'running' || session.currentExerciseId !== exerciseId) {
    throw new AppError(409, 'NOT_CURRENT', 'This exercise is not open for answers.');
  }
  const run = (await runsForSession(db, session.id)).get(exerciseId);
  if (!run || run.closedAt) {
    throw new AppError(409, 'NOT_CURRENT', 'This exercise is not open for answers.');
  }
  const exercise = session.exercises.find((e) => e.id === exerciseId)!;
  const score = grade(exercise, payload, exerciseSeed(session.id, exerciseId));
  const submittedAt = await upsertAnswer(db, session.id, exerciseId, participant.id, payload, score);
  return c.json({ ok: true, submittedAt: submittedAt.toISOString() });
});

// Resolves the session from the URL code and checks the token belongs to it.
async function sessionForParticipant(c: Context<{ Variables: StudentVariables }>): Promise<Session> {
  const participant = c.get('participant');
  const normalised = normaliseCode(c.req.param('code') ?? '');
  const session = normalised ? await findSessionByCode(getDb(), normalised) : null;
  if (!session || session.id !== participant.sessionId) {
    throw new AppError(404, 'CODE_NOT_FOUND', 'We couldn’t find a session with this code.');
  }
  return session;
}

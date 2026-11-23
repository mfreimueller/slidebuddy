import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { normaliseCode } from '../lib/access_code.js';
import { clientIp, parseJson } from '../lib/http.js';
import { cleanName, heartbeat, joinSession } from '../lib/participants.js';
import { recordFailure, tooManyFailures } from '../lib/rate_limit.js';
import { findSessionByCode, type Session } from '../lib/sessions.js';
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

// The waiting-room poll, doubling as the presence heartbeat. Phase 4 adds the
// active exercise (public payload, no solutions) to this response.
student.get('/sessions/:code/state', studentAuth, async (c) => {
  const db = getDb();
  const participant = c.get('participant');
  const normalised = normaliseCode(c.req.param('code') ?? '');
  const session = normalised ? await findSessionByCode(db, normalised) : null;
  // A token only works for the session it was issued for.
  if (!session || session.id !== participant.sessionId) {
    throw new AppError(404, 'CODE_NOT_FOUND', 'We couldn’t find a session with this code.');
  }
  await heartbeat(db, participant.id);
  return c.json({
    session: {
      title: session.title,
      status: session.status,
      nameMode: session.nameMode,
      joinLocked: session.joinLocked,
    },
    participant: { label: participant.label },
    exercise: null,
  });
});

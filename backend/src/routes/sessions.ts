import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { parseJson, parseId } from '../lib/http.js';
import { kickParticipant, listParticipants } from '../lib/participants.js';
import { requireSetAccess } from '../lib/sets.js';
import {
  createSession,
  listSessions,
  requireSessionAccess,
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

// The dashboard polling endpoint: session state plus who is here right now.
sessions.get('/:id', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  const session = await requireSessionAccess(db, c.get('teacher').id, id);
  return c.json({ session, participants: await listParticipants(db, id) });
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

import type { Context, Next } from 'hono';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { findParticipantByToken, type ParticipantRow } from '../lib/participants.js';
import { bearerToken } from './teacher_auth.js';

export interface StudentVariables {
  participant: ParticipantRow;
}

export async function studentAuth(c: Context, next: Next) {
  const token = bearerToken(c);
  if (!token) throw new AppError(401, 'UNAUTHORIZED', 'Please join the presentation again.');
  const participant = await findParticipantByToken(getDb(), token);
  if (!participant) throw new AppError(401, 'UNAUTHORIZED', 'Please join the presentation again.');
  if (participant.kicked) throw new AppError(403, 'KICKED', 'You were removed from this presentation.');
  c.set('participant', participant);
  await next();
}

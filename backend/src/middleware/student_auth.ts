import type { Context, Next } from 'hono';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { findParticipantByToken, type ParticipantRow } from '../lib/participants.js';
import { REVOKED_MESSAGE } from '../lib/student_auth.js';
import { bearerToken } from './teacher_auth.js';

export interface StudentVariables {
  participant: ParticipantRow;
}

export async function studentAuth(c: Context, next: Next) {
  const token = bearerToken(c);
  if (!token) throw new AppError(401, 'UNAUTHORIZED', 'Please join the presentation again.');
  const participant = await findParticipantByToken(getDb(), token);
  // Participant rows cascade away when a presentation ends or expires, and tokens are random,
  // so a well-formed token that matches nobody means the presentation is over.
  if (!participant) throw new AppError(410, 'PRESENTATION_ENDED', 'This presentation has ended.');
  if (participant.kicked) throw new AppError(403, 'KICKED', 'You were removed from this presentation.');
  if (participant.studentEmail) {
    // Revoking a student must cut them off within one poll: one indexed lookup, no roster reload.
    const blocked = await getDb()<{ email: string }[]>`
      SELECT b.email FROM course_blocks b JOIN presentations p ON p.course_id = b.course_id
      WHERE p.id = ${participant.presentationId} AND b.email = ${participant.studentEmail}
    `;
    if (blocked.length > 0) throw new AppError(403, 'REVOKED', REVOKED_MESSAGE);
  }
  c.set('participant', participant);
  await next();
}

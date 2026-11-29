import type { Context, Next } from 'hono';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { findStudentSession } from '../lib/student_auth.js';
import { bearerToken } from './teacher_auth.js';

export interface StudentSessionVariables {
  student: { sessionId: number; email: string };
}

/** Course-independent student sign-in (course-scoped checks use requireCourseAccess). */
export async function studentSessionAuth(c: Context, next: Next) {
  const token = bearerToken(c);
  const session = token ? await findStudentSession(getDb(), token) : null;
  if (!token || !session) throw new AppError(401, 'SIGNED_OUT', 'Please sign in again.');
  c.set('student', session);
  await next();
}

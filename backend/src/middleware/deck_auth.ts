import type { Context, Next } from 'hono';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { AGENT_TOKEN_PREFIX, findAgentTeacher } from '../lib/agent_tokens.js';
import type { DeckVia } from '../lib/decks/store.js';
import type { Teacher } from '../lib/teachers.js';
import { bearerToken, teacherAuth } from './teacher_auth.js';

export interface DeckVariables {
  teacher: Teacher;
  via: DeckVia;
}

const BASE = '/api/teacher/decks';
const SLUG = '[a-z0-9-]+';

// Default deny (docs/spec-agent-access.md §2.2): exactly these, matched on the raw path and method. Encoded
// characters, trailing slashes, HEAD and everything else are refused.
const AGENT_ALLOWED: { method: string; path: RegExp }[] = [
  { method: 'GET', path: new RegExp(`^${BASE}$`) },
  { method: 'GET', path: new RegExp(`^${BASE}/${SLUG}/source$`) },
  { method: 'POST', path: new RegExp(`^${BASE}$`) },
  { method: 'POST', path: new RegExp(`^${BASE}/${SLUG}/render$`) },
  { method: 'POST', path: new RegExp(`^${BASE}/${SLUG}/assets$`) },
  { method: 'PUT', path: new RegExp(`^${BASE}/${SLUG}/source$`) },
];

export const agentMayCall = (method: string, path: string): boolean => AGENT_ALLOWED.some((a) => a.method === method && a.path.test(path));

/** Agent tokens (`sbp_…`) get only the routes above; every other token is a teacher session. */
export async function deckAuth(c: Context, next: Next) {
  const token = bearerToken(c);
  if (token?.startsWith(AGENT_TOKEN_PREFIX)) {
    const teacher = await findAgentTeacher(getDb(), token);
    if (!teacher) throw new AppError(401, 'UNAUTHORIZED', 'This agent token is invalid, expired or revoked.');
    if (!agentMayCall(c.req.method, c.req.path)) throw new AppError(403, 'AGENT_FORBIDDEN', 'Agent tokens cannot do this.');
    c.set('teacher', teacher);
    c.set('via', 'agent');
    return next();
  }
  c.set('via', 'teacher');
  return teacherAuth(c, next);
}

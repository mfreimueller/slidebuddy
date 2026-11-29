import path from 'node:path';
import { app } from '../src/app.js';
import { DeckRepo } from '../src/lib/decks/repo.js';
import type { RenderedDeck } from '../src/lib/decks/parse.js';
import { setDeckRepo } from '../src/lib/decks/repo.js';
import type { Exercise } from '../src/lib/exercises.js';
import type { AnswerPayload, PublicExercise } from '../src/lib/grading.js';
import type { SQLInstance } from '../src/db/sql.js';
import { signedInTeacher, type TestTeacher } from './helpers.js';

export const PILOT = '06-tdd-first';

/** Points the deck singleton at fixtures/decks and returns the pilot deck. */
export async function usePilotDeck(): Promise<RenderedDeck> {
  const repo = new DeckRepo(path.resolve(import.meta.dirname, '../fixtures/decks'));
  setDeckRepo(repo);
  const deck = await repo.getDeck(PILOT);
  if (!deck) throw new Error('pilot deck missing');
  return deck;
}

export interface TestStudent {
  token: string;
  code: string;
  call: (method: string, p: string, body?: unknown, headers?: Record<string, string>) => Promise<Response>;
  get: (p: string, headers?: Record<string, string>) => Promise<Response>;
}

export function studentFor(code: string, token: string): TestStudent {
  const call: TestStudent['call'] = async (method, p, body, headers = {}) =>
    app.request(`/api/student/p/${code}${p}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { token, code, call, get: (p, headers) => call('GET', p, undefined, headers) };
}

export async function joinAs(code: string, name: string): Promise<TestStudent> {
  const res = await app.request('/api/student/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, name }),
  });
  if (res.status !== 201) throw new Error(`join failed: ${res.status} ${await res.text()}`);
  const { token } = (await res.json()) as { token: string };
  return studentFor(code, token);
}

export async function startPresentation(teacher: TestTeacher): Promise<{ id: number; liveCode: string }> {
  const res = await teacher.call('POST', '/api/teacher/presentations', { deck: PILOT });
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { id: number; liveCode: string };
}

export const newTeacher = (db: SQLInstance, email: string) => signedInTeacher(db, email, email);

/** A payload that grades as correct, built from the teacher's exercise and the student's public view. */
export function correctPayload(ex: Exercise, pub: PublicExercise): AnswerPayload {
  switch (ex.type) {
    case 'mc':
      return { type: 'mc', choice: ex.correctIndex };
    case 'text':
      return { type: 'text', answer: ex.accepted[0]! };
    case 'parsons': {
      if (pub.type !== 'parsons') throw new Error('type mismatch');
      const used = new Set<string>();
      const order = ex.solution.map((want) => {
        const hit = pub.lines.find((l) => !used.has(l.id) && l.code === want.code && l.indent === want.indent)!;
        used.add(hit.id);
        return hit.id;
      });
      return { type: 'parsons', order };
    }
    case 'open':
      return ex.input === 'text' ? { type: 'open', text: 'my answer' } : { type: 'open', done: true };
  }
}

/** A payload of the right type that is wrong. */
export function wrongPayload(ex: Exercise): AnswerPayload {
  switch (ex.type) {
    case 'mc':
      return { type: 'mc', choice: (ex.correctIndex + 1) % ex.options.length };
    case 'text':
      return { type: 'text', answer: 'definitely not it' };
    case 'parsons':
      return { type: 'parsons', order: ['0'] };
    case 'open':
      return ex.input === 'text' ? { type: 'open', text: 'my answer' } : { type: 'open', done: true };
  }
}

/** All object keys anywhere in a JSON value. */
export function allKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => allKeys(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      allKeys(v, out);
    }
  }
  return out;
}

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app } from '../src/app.js';
import type { SQLInstance } from '../src/db/sql.js';
import { hashToken } from '../src/lib/hash.js';
import { JsonRosterSource, setRoster } from '../src/lib/roster/index.js';
import { generateToken } from '../src/lib/token.js';

// Roster and student sessions shared by the student course and course presentation tests.

export const COURSE_A = '0b6f2c1e-6d0a-4c43-9b5e-3f1a2d8e7c10';
/** Same year as A, sorts before it by name. */
export const COURSE_B = '2e7a5b10-1c3d-4e5f-8a6b-7c8d9e0f1a2b';
/** Archived year. */
export const COURSE_OLD = 'c1d2e3f4-0000-4000-8000-000000000001';
/** Students: ben only; teacher: someone else. */
export const COURSE_FOREIGN = '5d1e9a42-8c37-4f0b-a6d2-91e4b7c3f8a5';

export const TEACHER_EMAIL = 'teacher@example.org';

const YEAR = { id: '2099/00', startsOn: '2099-09-01', endsOn: '2100-07-01' };
const OLD_YEAR = { id: '2001/02', startsOn: '2001-09-01', endsOn: '2002-07-01' };

function course(id: string, name: string, teachers: string[], students: string[], year = YEAR) {
  return {
    id,
    schoolYear: year,
    class: '3EHIF',
    subject: 'POS',
    name,
    teachers,
    students: students.map((email) => ({ email, name: email.startsWith('anna') ? 'Anna Aigner' : 'Ben Bauer' })),
  };
}

/** Loads the four test courses into a temp roster folder; call the returned function to clean up. */
export async function useCourseRoster(): Promise<() => void> {
  const dir = mkdtempSync(path.join(tmpdir(), 'course-fixtures-'));
  mkdirSync(dir, { recursive: true });
  const put = (file: string, content: unknown) => writeFileSync(path.join(dir, file), JSON.stringify(content));
  put('a.json', course(COURSE_A, 'POS 3EHIF', [TEACHER_EMAIL], ['anna@example.org', 'ben@example.org']));
  put('b.json', course(COURSE_B, 'AAA 3EHIF', [TEACHER_EMAIL], ['anna@example.org']));
  put('old.json', course(COURSE_OLD, 'Old POS', [TEACHER_EMAIL], ['anna@example.org'], OLD_YEAR));
  put('f.json', course(COURSE_FOREIGN, 'Foreign', ['other@example.org'], ['ben@example.org']));
  const roster = new JsonRosterSource(dir);
  await roster.reload();
  setRoster(roster);
  return () => {
    setRoster(undefined);
    rmSync(dir, { recursive: true, force: true });
  };
}

export interface TestStudentSession {
  email: string;
  token: string;
  call: (method: string, path: string, body?: unknown) => Promise<Response>;
  get: (path: string) => Promise<Response>;
}

/** A signed-in student device (a row in student_sessions). */
export async function studentSession(db: SQLInstance, email: string): Promise<TestStudentSession> {
  const token = generateToken();
  const now = new Date();
  await db`
    INSERT INTO student_sessions (email, token_hash, created_at, last_seen_at, expires_at)
    VALUES (${email}, ${hashToken(token)}, ${now}, ${now}, ${new Date(now.getTime() + 86_400_000)})
  `;
  const call: TestStudentSession['call'] = async (method, p, body) =>
    app.request(p, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { email, token, call, get: (p) => call('GET', p) };
}

export async function assignDeck(db: SQLInstance, courseId: string, slug: string, position: number, unlockedTo: number) {
  await db`
    INSERT INTO course_decks (course_id, deck_slug, position, unlocked_to, added_at)
    VALUES (${courseId}, ${slug}, ${position}, ${unlockedTo}, ${new Date()})
  `;
}

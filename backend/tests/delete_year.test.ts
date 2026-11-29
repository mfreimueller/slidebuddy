import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app } from '../src/app.js';
import { raw } from '../src/db/sql.js';
import type { CourseListResponse } from '../src/lib/api_types.js';
import { JsonRosterSource, setDeletedYears, setRoster } from '../src/lib/roster/index.js';
import { setDeckRepo } from '../src/lib/decks/repo.js';
import { createPresentation } from '../src/lib/presentations.js';
import { getOrCreateCourseCode } from '../src/lib/course_codes.js';
import { COURSE_A, COURSE_OLD, TEACHER_EMAIL, assignDeck, studentSession, useCourseRoster, type TestStudentSession } from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { usePilotDeck } from './live_helpers.js';

const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let other: TestTeacher;
let anna: TestStudentSession;
let ben: TestStudentSession;

beforeAll(async () => {
  await usePilotDeck();
  cleanup = await useCourseRoster();
  teacher = await signedInTeacher(t.current().db, TEACHER_EMAIL, 'T');
  other = await signedInTeacher(t.current().db, 'other@example.org', 'O');
});
afterAll(() => {
  cleanup();
  setDeletedYears([]);
  setDeckRepo(null);
});
beforeEach(async () => {
  const db = t.current().db;
  setDeletedYears([]);
  await db`DELETE FROM school_years`;
  await db`DELETE FROM student_sessions`;
  await db`DELETE FROM course_decks`;
  await db`DELETE FROM course_blocks`;
  await db`DELETE FROM course_codes`;
  await db`DELETE FROM student_login_requests`;
  await db`DELETE FROM presentations`;
  anna = await studentSession(db, 'anna@example.org'); // also in a current course
  // A student who only belongs to the old year: add by a second roster-less email is not possible, so use anna/ben below.
  ben = await studentSession(db, 'ben@example.org');
});

const del = (who: TestTeacher, body: unknown) => who.call('POST', '/api/courses/years/delete', body);
// table and where are test constants.
const count = async (table: string, where: string) =>
  Number((await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM ${raw(table)} WHERE ${raw(where)}`)[0]?.n);

describe('POST /api/courses/years/delete', () => {
  it('validates confirm, membership and archived state', async () => {
    expect((await del(teacher, { yearId: '2001/02', confirm: '2001' })).status).toBe(400);
    expect((await del(teacher, { yearId: '2001/02' })).status).toBe(400);
    expect((await del(other, { yearId: '2001/02', confirm: '2001/02' })).status).toBe(404);
    expect((await del(teacher, { yearId: '1999/00', confirm: '1999/00' })).status).toBe(404);
    const cur = await del(teacher, { yearId: '2099/00', confirm: '2099/00' });
    expect(cur.status).toBe(409);
    expect(((await cur.json()) as { error: string }).error).toBe('NOT_ARCHIVED');
    expect((await app.request('/api/courses/years/delete', { method: 'POST' })).status).toBe(401);
  });

  it('removes all course data of the year and hides it everywhere', async () => {
    const db = t.current().db;
    await assignDeck(db, COURSE_OLD, '06-tdd-first', 1, 3);
    await assignDeck(db, COURSE_A, '06-tdd-first', 1, 3);
    await getOrCreateCourseCode(db, COURSE_OLD);
    const codeA = await getOrCreateCourseCode(db, COURSE_A);
    await db`INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by) VALUES (${COURSE_OLD}, 'anna@example.org', ${new Date()}, ${teacher.id})`;
    await db`
      INSERT INTO student_login_requests (request_id, email, course_id, token_hash, pin_hash, expires_at, created_at)
      VALUES ('r1', 'anna@example.org', ${COURSE_OLD}, 'h1', 'p1', ${new Date()}, ${new Date()})
    `;
    const old = await createPresentation(db, teacher.id, '06-tdd-first', COURSE_OLD);
    await db`INSERT INTO participants (presentation_id, token_hash, name, initials, student_email, joined_at) VALUES (${old.id}, 'x', 'Anna', 'A', 'anna@example.org', ${new Date()})`.catch(() => undefined);
    const keep = await createPresentation(db, teacher.id, '06-tdd-first', COURSE_A);

    const res = await del(teacher, { yearId: '2001/02', confirm: '2001/02' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ yearId: '2001/02', deletedCourses: 1, rosterFiles: ['old.json'] });

    expect(await count('course_decks', `course_id = '${COURSE_OLD}'`)).toBe(0);
    expect(await count('course_codes', `course_id = '${COURSE_OLD}'`)).toBe(0);
    expect(await count('course_blocks', `course_id = '${COURSE_OLD}'`)).toBe(0);
    expect(await count('student_login_requests', `course_id = '${COURSE_OLD}'`)).toBe(0);
    expect(await count('presentations', `course_id = '${COURSE_OLD}'`)).toBe(0);
    expect(await count('participants', `presentation_id = ${old.id}`)).toBe(0);
    // The current year is untouched.
    expect(await count('course_decks', `course_id = '${COURSE_A}'`)).toBe(1);
    expect(await count('course_codes', `course_id = '${COURSE_A}'`)).toBe(1);
    expect(await count('presentations', `id = ${keep.id}`)).toBe(1);
    expect(codeA).toBeTruthy();
    const [y] = await db<{ deletedAt: Date | null; deletedBy: number | null }[]>`SELECT deleted_at AS deletedAt, deleted_by AS deletedBy FROM school_years WHERE id = '2001/02'`;
    expect(y?.deletedAt).toBeTruthy();
    expect(y?.deletedBy).toBe(teacher.id);

    // Gone for teachers and students, though old.json is still on disk.
    const list = (await (await teacher.call('GET', '/api/courses')).json()) as CourseListResponse;
    expect(list.courses.map((c) => c.id)).not.toContain(COURSE_OLD);
    expect(list.years.map((y) => y.id)).toEqual(['2099/00']);
    expect((await teacher.call('GET', `/api/courses/${COURSE_OLD}`)).status).toBe(404);
    expect((await anna.get(`/api/student/courses/${COURSE_OLD}`)).status).toBe(404);
    const me = (await (await anna.get('/api/student/me')).json()) as { courses: { id: string }[] };
    expect(me.courses.map((c) => c.id)).not.toContain(COURSE_OLD);
    // Second delete: the year no longer exists.
    expect((await del(teacher, { yearId: '2001/02', confirm: '2001/02' })).status).toBe(404);
  });

  it('removes sessions only needed by the year and keeps the others', async () => {
    const db = t.current().db;
    const dir = mkdtempSync(path.join(tmpdir(), 'delete-year-'));
    const course = (id: string, year: { id: string; startsOn: string; endsOn: string }, students: string[]) => ({
      id, schoolYear: year, class: '3EHIF', subject: 'POS', name: id, teachers: [TEACHER_EMAIL],
      students: students.map((email) => ({ email, name: 'S' })),
    });
    writeFileSync(path.join(dir, 'old1.json'), JSON.stringify(course('c1d2e3f4-0000-4000-8000-0000000000a1', { id: '2001/02', startsOn: '2001-09-01', endsOn: '2002-07-01' }, ['gone@example.org', 'anna@example.org'])));
    writeFileSync(path.join(dir, 'old2.json'), JSON.stringify(course('c1d2e3f4-0000-4000-8000-0000000000a2', { id: '2001/02', startsOn: '2001-09-01', endsOn: '2002-07-01' }, ['gone2@example.org'])));
    writeFileSync(path.join(dir, 'cur.json'), JSON.stringify(course('c1d2e3f4-0000-4000-8000-0000000000b1', { id: '2099/00', startsOn: '2099-09-01', endsOn: '2100-07-01' }, ['anna@example.org'])));
    try {
      const roster = new JsonRosterSource(dir);
      await roster.reload();
      setRoster(roster);
      await studentSession(db, 'gone@example.org');
      await studentSession(db, 'gone2@example.org');
      const res = await del(teacher, { yearId: '2001/02', confirm: '2001/02' });
      expect(await res.json()).toEqual({ yearId: '2001/02', deletedCourses: 2, rosterFiles: ['old1.json', 'old2.json'] });
      expect(await count('student_sessions', `email IN ('gone@example.org', 'gone2@example.org')`)).toBe(0);
      expect(await count('student_sessions', `email = 'anna@example.org'`)).toBe(1); // still in the current course
      expect(await count('student_sessions', `email = 'ben@example.org'`)).toBe(1); // not in the year at all
    } finally {
      setRoster(undefined);
      rmSync(dir, { recursive: true, force: true });
      // restore the shared fixture roster for later tests in this file
    }
  });
});

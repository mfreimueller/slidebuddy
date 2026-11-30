import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CourseDetailResponse, CourseJoinResponse, ParticipationResponse } from '../src/lib/api_types.js';
import { participationCsv } from '../src/lib/participation.js';
import { createPresentation } from '../src/lib/presentations.js';
import {
  COURSE_A,
  COURSE_B,
  COURSE_FOREIGN,
  COURSE_OLD,
  TEACHER_EMAIL,
  assignDeck,
  studentSession,
  useCourseRoster,
  type TestStudentSession,
} from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { PILOT, studentFor, usePilotDeck } from './live_helpers.js';
import type { SQLInstance } from '../src/db/sql.js';

const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let other: TestTeacher;
let anna: TestStudentSession;
let ben: TestStudentSession;

beforeAll(async () => {
  await usePilotDeck();
  cleanup = await useCourseRoster();
  const db = t.current().db;
  teacher = await signedInTeacher(db, TEACHER_EMAIL, 'T');
  other = await signedInTeacher(db, 'other@example.org', 'O');
  anna = await studentSession(db, 'anna@example.org');
  ben = await studentSession(db, 'ben@example.org');
});
afterAll(() => {
  cleanup();
});
beforeEach(async () => {
  const db = t.current().db;
  await db`DELETE FROM presentations`;
  await db`DELETE FROM course_decks`;
  await db`DELETE FROM course_blocks`;
  await db`DELETE FROM student_sessions`;
  anna = await studentSession(db, 'anna@example.org');
  ben = await studentSession(db, 'ben@example.org');
  await assignDeck(db, COURSE_A, PILOT, 1, 0);
});

const revoke = (email = 'anna@example.org', courseId = COURSE_A, who = teacher) =>
  who.call('POST', `/api/courses/${courseId}/students/${encodeURIComponent(email)}/revoke`);
const restore = (email = 'anna@example.org', courseId = COURSE_A, who = teacher) =>
  who.call('POST', `/api/courses/${courseId}/students/${encodeURIComponent(email)}/restore`);
const blockCount = async () => Number((await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM course_blocks`)[0]!.n);
const detail = async (courseId = COURSE_A) =>
  (await (await teacher.call('GET', `/api/courses/${courseId}`)).json()) as CourseDetailResponse;
const participation = async () =>
  (await (await teacher.call('GET', `/api/courses/${COURSE_A}/participation`)).json()) as ParticipationResponse;

async function startAndJoin(s: TestStudentSession) {
  const started = await teacher.call('POST', `/api/courses/${COURSE_A}/presentations`, { slug: PILOT });
  expect(started.status).toBe(201);
  const res = await s.call('POST', `/api/student/courses/${COURSE_A}/live/join`);
  expect(res.status).toBe(201);
  const body = (await res.json()) as CourseJoinResponse;
  return studentFor(body.code, body.token);
}

describe('revoke and restore', () => {
  it('blocks idempotently, normalises the email and restores idempotently', async () => {
    expect((await revoke('Anna@Example.org')).status).toBe(204);
    expect((await revoke()).status).toBe(204);
    expect(await blockCount()).toBe(1);
    const row = (await t.current().db<{ blockedBy: number }[]>`SELECT blocked_by AS blockedBy FROM course_blocks`)[0]!;
    expect(Number(row.blockedBy)).toBe(teacher.id);
    expect((await detail()).students.map((s) => [s.email, s.blocked])).toEqual([
      ['anna@example.org', true],
      ['ben@example.org', false],
    ]);

    expect((await restore()).status).toBe(204);
    expect((await restore()).status).toBe(204);
    expect(await blockCount()).toBe(0);
  });

  it('404s for non-roster emails, foreign courses and foreign teachers', async () => {
    expect((await revoke('nobody@example.org')).status).toBe(404);
    expect((await restore('nobody@example.org')).status).toBe(404);
    expect((await revoke('ben@example.org', COURSE_B)).status).toBe(404); // ben is not in B
    expect((await revoke('ben@example.org', COURSE_FOREIGN)).status).toBe(404);
    expect((await revoke('anna@example.org', COURSE_A, other)).status).toBe(404);
    expect(await blockCount()).toBe(0);
  });

  it('works for archived courses', async () => {
    expect((await revoke('anna@example.org', COURSE_OLD)).status).toBe(204);
    expect(await blockCount()).toBe(1);
    expect((await restore('anna@example.org', COURSE_OLD)).status).toBe(204);
    expect(await blockCount()).toBe(0);
  });

  it('cuts a running live participant off at the next request and restore lets them back in', async () => {
    const live = await startAndJoin(anna);
    expect((await live.get('/state')).status).toBe(200);

    await revoke();
    for (const res of [
      await live.get('/state'),
      await live.get('/slides/1'),
      await live.call('POST', '/answers', { slide: 11, answers: [{ exerciseId: 'x', payload: { type: 'mc', choice: 0 } }] }),
    ]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: 'REVOKED' });
    }
    expect((await anna.get(`/api/student/courses/${COURSE_A}`)).status).toBe(401); // revoke signs the student out

    await restore();
    expect((await live.get('/state')).status).toBe(200);
    expect((await anna.get(`/api/student/courses/${COURSE_A}`)).status).toBe(401); // restore brings no session back
    const again = await studentSession(t.current().db, 'anna@example.org');
    expect((await again.get(`/api/student/courses/${COURSE_A}`)).status).toBe(200);
  });

  it('does not affect other students; sessions are course-independent, so the revoked student signs in again for other courses', async () => {
    const live = await startAndJoin(ben);
    await revoke('anna@example.org');
    expect((await live.get('/state')).status).toBe(200);
    expect((await ben.get(`/api/student/courses/${COURSE_A}`)).status).toBe(200);
    expect((await anna.get(`/api/student/courses/${COURSE_B}`)).status).toBe(401);
    const again = await studentSession(t.current().db, 'anna@example.org');
    expect((await again.get(`/api/student/courses/${COURSE_B}`)).status).toBe(200);
  });
});

/** An ended course presentation with a few runs; answers are inserted by hand. */
async function endedLesson(db: SQLInstance, startedAt: string, runs: number): Promise<{ id: number; runIds: number[] }> {
  const p = await createPresentation(db, teacher.id, PILOT, COURSE_A);
  await db`UPDATE presentations SET status = 'ended', ended_at = ${new Date()}, live_code = NULL, started_at = ${new Date(startedAt)} WHERE id = ${p.id}`;
  const runIds: number[] = [];
  for (let i = 0; i < runs; i++) {
    const res = await db`INSERT INTO exercise_runs (presentation_id, slide, phase, opened_at) VALUES (${p.id}, ${i + 3}, 'closed', ${new Date()})`;
    runIds.push(res.lastInsertRowid);
  }
  return { id: p.id, runIds };
}

async function participant(db: SQLInstance, presentationId: number, email: string): Promise<number> {
  const res = await db`
    INSERT INTO participants (presentation_id, name, token_hash, kicked, last_seen_at, student_email, joined_at)
    VALUES (${presentationId}, ${email}, ${`h-${presentationId}-${email}`.padEnd(64, '0')}, 0, ${new Date()}, ${email}, ${new Date()})
  `;
  return res.lastInsertRowid;
}

async function answer(db: SQLInstance, runId: number, participantId: number, exerciseId: string) {
  await db`
    INSERT INTO answers (run_id, participant_id, exercise_id, payload, score, correct, submitted_at)
    VALUES (${runId}, ${participantId}, ${exerciseId}, ${JSON.stringify({ type: 'mc', choice: 0 })}, 1, 1, ${new Date()})
  `;
}

describe('participation', () => {
  async function seed() {
    const db = t.current().db;
    const old = await endedLesson(db, '2030-03-01T08:00:00Z', 3);
    const newer = await endedLesson(db, '2030-03-08T08:00:00Z', 1);
    const annaOld = await participant(db, old.id, 'anna@example.org');
    // Two exercises on one slide count as one answered run; a second run counts again; the third stays open.
    await answer(db, old.runIds[0]!, annaOld, 'e1');
    await answer(db, old.runIds[0]!, annaOld, 'e2');
    await answer(db, old.runIds[1]!, annaOld, 'e1');
    const benNew = await participant(db, newer.id, 'ben@example.org');
    await participant(db, newer.id, 'anna@example.org');
    await answer(db, newer.runIds[0]!, benNew, 'e1');
    return { old, newer };
  }

  it('builds the matrix: lessons newest first, students in roster order', async () => {
    const { old, newer } = await seed();
    await revoke('ben@example.org', COURSE_A);
    const p = await participation();
    expect(p.lessons.map((l) => [l.presentationId, l.runsOpened, l.deckSlug])).toEqual([
      [newer.id, 1, PILOT],
      [old.id, 3, PILOT],
    ]);
    expect(p.lessons[0]!.title).not.toBe('');
    expect(p.lessons[0]!.endedAt).not.toBeNull();
    expect(p.students).toEqual([
      {
        email: 'anna@example.org',
        name: 'Anna Aigner',
        blocked: false,
        attended: 2,
        cells: [
          { present: true, answered: 0 },
          { present: true, answered: 2 },
        ],
      },
      {
        email: 'ben@example.org',
        name: 'Ben Bauer',
        blocked: true,
        attended: 1,
        cells: [
          { present: true, answered: 1 },
          { present: false, answered: 0 },
        ],
      },
    ]);
  });

  it('includes the running lesson and an empty course gives empty lists', async () => {
    expect(await participation()).toMatchObject({ lessons: [], students: [{ cells: [], attended: 0 }, { cells: [] }] });
    await startAndJoin(anna);
    const p = await participation();
    expect(p.lessons).toHaveLength(1);
    expect(p.lessons[0]).toMatchObject({ endedAt: null, runsOpened: 0 });
    expect(p.students[0]!.cells).toEqual([{ present: true, answered: 0 }]);
  });

  it('404s for foreign teachers and courses', async () => {
    expect((await other.call('GET', `/api/courses/${COURSE_A}/participation`)).status).toBe(404);
    expect((await teacher.call('GET', `/api/courses/${COURSE_FOREIGN}/participation.csv`)).status).toBe(404);
  });

  it('adds attended and lessonCount to the course detail', async () => {
    await seed();
    const d = await detail();
    expect(d.lessonCount).toBe(2);
    expect(d.students.map((s) => [s.email, s.attended])).toEqual([
      ['anna@example.org', 2],
      ['ben@example.org', 1],
    ]);
    expect((await detail(COURSE_B)).lessonCount).toBe(0);
  });

  it('exports CSV with BOM, attachment headers and cells', async () => {
    await seed();
    const res = await teacher.call('GET', `/api/courses/${COURSE_A}/participation.csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="POS 3EHIF participation.csv"');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder('utf-8', { ignoreBOM: false }).decode(bytes).trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Name,Email,"?2030-03-08 .+,"?2030-03-01 .+,Attended$/);
    expect(lines[1]).toMatch(/^Anna Aigner,anna@example.org,present 0\/1,present 2\/3,2$/);
    expect(lines[2]).toMatch(/^Ben Bauer,ben@example.org,present 1\/1,absent,1$/);
  });
});

describe('participationCsv', () => {
  it('quotes commas and quotes, uses the Vienna date and keeps umlauts', () => {
    const csv = participationCsv({
      lessons: [{ presentationId: 1, startedAt: '2030-03-05T23:30:00.000Z', endedAt: null, deckSlug: 'x', title: 'Say "Hi", Größe', runsOpened: 2, openAnswers: 0 }],
      students: [{ email: 'a@x.at', name: 'Müller, Anna', blocked: false, attended: 1, cells: [{ present: true, answered: 1 }] }],
    });
    expect(csv).toBe(
      '﻿Name,Email,"2030-03-06 Say ""Hi"", Größe",Attended\r\n"Müller, Anna",a@x.at,present 1/2,1\r\n'
    );
  });
});

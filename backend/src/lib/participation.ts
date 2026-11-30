import { sql, type SQLInstance } from '../db/sql.js';
import { signOutStudent } from './student_auth.js';
import type { ParticipationResponse } from './api_types.js';
import { getDeckStore } from './decks/store.js';
import type { Course } from './roster/index.js';

/**
 * Blocks a student in a course and signs them out (sessions, name requests). Idempotent: the first block keeps
 * its time and teacher. Participant tokens stay intact: the block check answers 403 REVOKED within one poll.
 * Sessions do not belong to a course, so the student is signed out of their other courses too.
 */
export async function blockStudent(db: SQLInstance, courseId: string, email: string, teacherId: number): Promise<void> {
  await db`
    INSERT INTO course_blocks (course_id, email, blocked_at, blocked_by)
    VALUES (${courseId}, ${email}, ${new Date()}, ${teacherId})
    ON DUPLICATE KEY UPDATE course_id = course_id
  `;
  await signOutStudent(db, email, { keepParticipants: true });
}

export async function unblockStudent(db: SQLInstance, courseId: string, email: string): Promise<void> {
  await db`DELETE FROM course_blocks WHERE course_id = ${courseId} AND email = ${email}`;
}

/** Number of course presentations, and per student email the number of them they joined. */
export async function attendanceOf(
  db: SQLInstance,
  courseId: string
): Promise<{ lessonCount: number; attended: Map<string, number> }> {
  const [count] = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM presentations WHERE course_id = ${courseId}`;
  const rows = await db<{ email: string; n: number }[]>`
    SELECT pa.student_email AS email, COUNT(DISTINCT pa.presentation_id) AS n
    FROM participants pa JOIN presentations p ON p.id = pa.presentation_id
    WHERE p.course_id = ${courseId} AND pa.student_email IS NOT NULL
    GROUP BY pa.student_email
  `;
  return { lessonCount: Number(count?.n ?? 0), attended: new Map(rows.map((r) => [r.email, Number(r.n)])) };
}

const cellKey = (presentationId: number, email: string) => `${presentationId}|${email}`;

/** Lessons (course presentations, newest first) by students (roster order), in a handful of queries. */
export async function courseParticipation(db: SQLInstance, course: Course): Promise<ParticipationResponse> {
  const lessonRows = await db<{ id: number; startedAt: Date; endedAt: Date | null; deckSlug: string }[]>`
    SELECT id, started_at AS startedAt, ended_at AS endedAt, deck_slug AS deckSlug
    FROM presentations WHERE course_id = ${course.id} ORDER BY started_at DESC, id DESC
  `;
  const ids = lessonRows.map((l) => Number(l.id));

  const runsOpened = new Map<number, number>();
  const present = new Set<string>();
  const answered = new Map<string, number>();
  const openAnswers = new Map<number, number>();
  if (ids.length > 0) {
    const runs = await db<{ id: number; n: number }[]>`
      SELECT presentation_id AS id, COUNT(*) AS n FROM exercise_runs WHERE presentation_id IN ${sql(ids)} GROUP BY presentation_id
    `;
    for (const r of runs) runsOpened.set(Number(r.id), Number(r.n));
    const joined = await db<{ id: number; email: string }[]>`
      SELECT presentation_id AS id, student_email AS email FROM participants
      WHERE presentation_id IN ${sql(ids)} AND student_email IS NOT NULL
    `;
    for (const j of joined) present.add(cellKey(Number(j.id), j.email));
    const answers = await db<{ id: number; email: string; n: number }[]>`
      SELECT pa.presentation_id AS id, pa.student_email AS email, COUNT(DISTINCT a.run_id) AS n
      FROM answers a JOIN participants pa ON pa.id = a.participant_id
      WHERE pa.presentation_id IN ${sql(ids)} AND pa.student_email IS NOT NULL
      GROUP BY pa.presentation_id, pa.student_email
    `;
    for (const a of answers) answered.set(cellKey(Number(a.id), a.email), Number(a.n));
    const open = await db<{ id: number; n: number }[]>`
      SELECT pa.presentation_id AS id, COUNT(*) AS n
      FROM answers a JOIN participants pa ON pa.id = a.participant_id
      WHERE pa.presentation_id IN ${sql(ids)} AND JSON_UNQUOTE(JSON_EXTRACT(a.payload, '$.type')) = 'open'
      GROUP BY pa.presentation_id
    `;
    for (const o of open) openAnswers.set(Number(o.id), Number(o.n));
  }

  const blockRows = await db<{ email: string }[]>`SELECT email FROM course_blocks WHERE course_id = ${course.id}`;
  const blocked = new Set(blockRows.map((b) => b.email));

  const titles = new Map((await getDeckStore().list()).decks.map((d) => [d.slug, d.title]));
  const lessons = lessonRows.map((l) => ({
    presentationId: Number(l.id),
    startedAt: new Date(l.startedAt).toISOString(),
    endedAt: l.endedAt ? new Date(l.endedAt).toISOString() : null,
    deckSlug: l.deckSlug,
    title: titles.get(l.deckSlug) ?? l.deckSlug,
    runsOpened: runsOpened.get(Number(l.id)) ?? 0,
    openAnswers: openAnswers.get(Number(l.id)) ?? 0,
  }));

  const students = course.students.map((s) => {
    const cells = lessons.map((l) => {
      const key = cellKey(l.presentationId, s.email);
      return { present: present.has(key), answered: answered.get(key) ?? 0 };
    });
    return {
      email: s.email,
      name: s.name,
      blocked: blocked.has(s.email),
      attended: cells.filter((c) => c.present).length,
      cells,
    };
  });
  return { lessons, students };
}

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

const viennaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Vienna',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const BOM = '﻿';

/** Excel-friendly CSV (UTF-8 BOM, CRLF) of the participation matrix. */
export function participationCsv(p: ParticipationResponse): string {
  const header = ['Name', 'Email', ...p.lessons.map((l) => `${viennaDate.format(new Date(l.startedAt))} ${l.title}`), 'Attended'];
  const lines = [header.map(csvCell).join(',')];
  for (const s of p.students) {
    const cells = s.cells.map((c, i) => (c.present ? `present ${c.answered}/${p.lessons[i]!.runsOpened}` : 'absent'));
    lines.push([s.name, s.email, ...cells, String(s.attended)].map(csvCell).join(','));
  }
  return BOM + lines.join('\r\n') + '\r\n';
}

import { randomBytes } from 'node:crypto';
import { raw, sql, type SQLInstance, type TransactionSQL } from '../db/sql.js';
import { AppError } from '../errors.js';
import { codeTaken, generateAccessCode } from './access_code.js';
import { raiseUnlockedTo } from './course_decks.js';

// A presentation with no teacher activity for this long is deleted by expireStale.
export const IDLE_EXPIRY_MS = 12 * 60 * 60_000;

export interface Presentation {
  id: number;
  teacherId: number;
  deckSlug: string;
  /** Version of the deck the presentation runs on; null for one that started before snapshots existed. */
  deckSnapshotId: number | null;
  /** Null once a course presentation has ended: the code is free again. */
  liveCode: string | null;
  /** Course the presentation belongs to; null = ad-hoc. */
  courseId: string | null;
  currentSlide: number;
  /** Highest slide the teacher has been on. Never decreases; it is what unlocks slides. */
  maxReached: number;
  /** Monotonic ETag of the student-facing state. Bumped on goto, run state change and end. */
  rev: number;
  status: 'live' | 'ended';
  /** Keys the exercise ids, shuffles and deck versions students see. Never part of a response or a log. */
  secret: string;
  /** Ad-hoc only: no new participant may join. Those already in are unaffected. */
  joinLocked: boolean;
  startedAt: string;
  lastActivityAt: string;
  endedAt: string | null;
}

interface PresentationRow {
  id: number;
  teacherId: number;
  deckSlug: string;
  deckSnapshotId: number | null;
  liveCode: string | null;
  courseId: string | null;
  currentSlide: number;
  maxReached: number;
  rev: number;
  status: 'live' | 'ended';
  secret: string;
  joinLocked: number;
  startedAt: Date;
  lastActivityAt: Date;
  endedAt: Date | null;
}

const SELECT = `
  SELECT id, teacher_id AS teacherId, deck_slug AS deckSlug, deck_snapshot_id AS deckSnapshotId, live_code AS liveCode,
         course_id AS courseId, current_slide AS currentSlide, max_reached AS maxReached, rev, status, secret, join_locked AS joinLocked,
         started_at AS startedAt, last_activity_at AS lastActivityAt,
         ended_at AS endedAt
  FROM presentations
`;

function toPresentation(r: PresentationRow): Presentation {
  return {
    id: r.id,
    teacherId: r.teacherId,
    deckSlug: r.deckSlug,
    deckSnapshotId: r.deckSnapshotId === null ? null : Number(r.deckSnapshotId),
    liveCode: r.liveCode,
    courseId: r.courseId,
    currentSlide: Number(r.currentSlide),
    maxReached: Number(r.maxReached),
    rev: Number(r.rev),
    status: r.status,
    secret: r.secret,
    joinLocked: !!r.joinLocked,
    startedAt: r.startedAt.toISOString(),
    lastActivityAt: r.lastActivityAt.toISOString(),
    endedAt: r.endedAt ? r.endedAt.toISOString() : null,
  };
}

/** The live code of a presentation that is still running; ended ones have none. */
export function requireLiveCode(p: Presentation): string {
  if (p.liveCode === null) throw new AppError(500, 'INTERNAL', 'Presentation has no live code.');
  return p.liveCode;
}

/** Starts a presentation on slide 1 under a fresh live code, running on the given deck snapshot. courseId null = ad-hoc. */
export async function createPresentation(
  db: SQLInstance,
  teacherId: number,
  deckSlug: string,
  courseId: string | null = null,
  deckSnapshotId: number | null = null
): Promise<Presentation> {
  // DATETIME has second precision; truncate so the returned value equals what a later read gives.
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const secret = randomBytes(32).toString('hex');
  // Codes are unique across live and review codes; on a collision just draw again.
  for (let attempt = 0; attempt < 10; attempt++) {
    const liveCode = generateAccessCode();
    if (await codeTaken(db, liveCode)) continue;
    try {
      const res = await db`
        INSERT INTO presentations (teacher_id, deck_slug, deck_snapshot_id, course_id, live_code, current_slide, max_reached, rev, status, secret, started_at, last_activity_at)
        VALUES (${teacherId}, ${deckSlug}, ${deckSnapshotId}, ${courseId}, ${liveCode}, 1, 1, 1, 'live', ${secret}, ${now}, ${now})
      `;
      return {
        id: res.lastInsertRowid,
        teacherId,
        deckSlug,
        deckSnapshotId,
        liveCode,
        courseId,
        currentSlide: 1,
        maxReached: 1,
        rev: 1,
        status: 'live',
        secret,
        joinLocked: false,
        startedAt: now.toISOString(),
        lastActivityAt: now.toISOString(),
        endedAt: null,
      };
    } catch (err) {
      if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
    }
  }
  throw new AppError(500, 'INTERNAL', 'Could not allocate a presentation code.');
}

export async function findPresentationById(db: SQLInstance, id: number): Promise<Presentation | null> {
  const rows = await db<PresentationRow[]>`${raw(SELECT)} WHERE id = ${id}`;
  return rows[0] ? toPresentation(rows[0]) : null;
}

export async function findByLiveCode(db: SQLInstance, code: string): Promise<Presentation | null> {
  const rows = await db<PresentationRow[]>`${raw(SELECT)} WHERE live_code = ${code} AND status = 'live'`;
  return rows[0] ? toPresentation(rows[0]) : null;
}

/** The running presentation of a course, or null. */
export async function findLiveForCourse(db: SQLInstance, courseId: string): Promise<Presentation | null> {
  const rows = await db<PresentationRow[]>`${raw(SELECT)} WHERE course_id = ${courseId} AND status = 'live' ORDER BY id DESC LIMIT 1`;
  return rows[0] ? toPresentation(rows[0]) : null;
}

/** Ids of the running presentations of the given courses, by course id. */
export async function liveIdsForCourses(db: SQLInstance, courseIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (courseIds.length === 0) return out;
  const rows = await db<{ id: number; courseId: string }[]>`
    SELECT id, course_id AS courseId FROM presentations
    WHERE status = 'live' AND course_id IN ${sql(courseIds)} ORDER BY id
  `;
  for (const r of rows) out.set(r.courseId, Number(r.id));
  return out;
}

/**
 * The teacher's own running presentation, or null. Ended course presentations are gone for the teacher
 * routes, like a deleted ad-hoc one. Outsiders get null too, so ids cannot be probed.
 */
export async function findForTeacher(db: SQLInstance, teacherId: number, id: number): Promise<Presentation | null> {
  const rows = await db<PresentationRow[]>`${raw(SELECT)} WHERE id = ${id} AND teacher_id = ${teacherId} AND status = 'live'`;
  return rows[0] ? toPresentation(rows[0]) : null;
}

/** Like findForTeacher, but answers 404 for routes. */
export async function requireForTeacher(db: SQLInstance, teacherId: number, id: number): Promise<Presentation> {
  const presentation = await findForTeacher(db, teacherId, id);
  if (!presentation) throw new AppError(404, 'NOT_FOUND', 'Presentation not found.');
  return presentation;
}

export async function listForTeacher(db: SQLInstance, teacherId: number): Promise<Presentation[]> {
  const rows = await db<PresentationRow[]>`${raw(SELECT)} WHERE teacher_id = ${teacherId} AND status = 'live' ORDER BY started_at DESC, id DESC`;
  return rows.map(toPresentation);
}

/**
 * Moves the teacher to a slide. max_reached only grows (going back keeps earlier slides
 * unlocked); rev always bumps so students re-poll. The caller checks the slide against
 * the deck's slide count. Returns the updated presentation, or null when it no longer exists.
 */
export async function goto(db: SQLInstance, id: number, slide: number): Promise<Presentation | null> {
  if (!Number.isInteger(slide) || slide < 1) {
    throw new AppError(400, 'VALIDATION', 'slide: must be a positive integer.');
  }
  const res = await db`
    UPDATE presentations
    SET current_slide = ${slide}, max_reached = GREATEST(max_reached, ${slide}),
        rev = rev + 1, last_activity_at = ${new Date()}
    WHERE id = ${id}
  `;
  return res.affectedRows === 1 ? findPresentationById(db, id) : null;
}

/** Locks or unlocks joining. Returns false when the presentation no longer exists. Participants already in are untouched. */
export async function setJoinLocked(db: SQLInstance, id: number, locked: boolean): Promise<boolean> {
  const res = await db`UPDATE presentations SET join_locked = ${locked ? 1 : 0}, last_activity_at = ${new Date()} WHERE id = ${id}`;
  return res.affectedRows === 1;
}

/** Bumps rev inside a caller's transaction (run state changes) and counts as teacher activity. */
export async function bumpRev(tx: TransactionSQL, id: number): Promise<void> {
  await tx`UPDATE presentations SET rev = rev + 1, last_activity_at = ${new Date()} WHERE id = ${id}`;
}

/** Marks teacher activity without touching rev, so the 12 h expiry clock restarts. */
export async function touch(db: SQLInstance, id: number, now = new Date()): Promise<void> {
  await db`UPDATE presentations SET last_activity_at = ${now} WHERE id = ${id}`;
}

/**
 * Ends the presentation. Ad-hoc: the row goes and participants, runs and answers cascade with it.
 * Course: the row stays as 'ended' with all its data, gives its code back and raises the deck's
 * unlocked_to to max_reached, all in one transaction.
 * Returns false when it was already gone or ended.
 */
export async function endPresentation(db: SQLInstance, id: number): Promise<boolean> {
  const now = new Date();
  const kept = await db.begin(async (tx) => {
    const rows = await tx<{ courseId: string; deckSlug: string; maxReached: number }[]>`
      SELECT course_id AS courseId, deck_slug AS deckSlug, max_reached AS maxReached FROM presentations
      WHERE id = ${id} AND course_id IS NOT NULL AND status = 'live' FOR UPDATE
    `;
    const p = rows[0];
    if (!p) return false;
    await tx`UPDATE presentations SET status = 'ended', ended_at = ${now}, live_code = NULL, rev = rev + 1 WHERE id = ${id}`;
    await raiseUnlockedTo(tx, p.courseId, p.deckSlug, Number(p.maxReached));
    return true;
  });
  if (kept) return true;
  const res = await db`DELETE FROM presentations WHERE id = ${id} AND course_id IS NULL`;
  return res.affectedRows === 1;
}

/**
 * Ends presentations idle for longer than maxIdleMs: ad-hoc ones are deleted, course ones are
 * kept as ended (raising unlocked_to like endPresentation). Returns how many were handled.
 */
export async function expireStale(db: SQLInstance, now = new Date(), maxIdleMs = IDLE_EXPIRY_MS): Promise<number> {
  const cutoff = new Date(now.getTime() - maxIdleMs);
  const ended = await db.begin(async (tx) => {
    const stale = await tx<{ id: number; courseId: string; deckSlug: string; maxReached: number }[]>`
      SELECT id, course_id AS courseId, deck_slug AS deckSlug, max_reached AS maxReached FROM presentations
      WHERE course_id IS NOT NULL AND status = 'live' AND last_activity_at < ${cutoff} FOR UPDATE
    `;
    for (const p of stale) {
      await tx`UPDATE presentations SET status = 'ended', ended_at = ${now}, live_code = NULL, rev = rev + 1 WHERE id = ${p.id}`;
      await raiseUnlockedTo(tx, p.courseId, p.deckSlug, Number(p.maxReached));
    }
    return stale.length;
  });
  const deleted = await db`DELETE FROM presentations WHERE course_id IS NULL AND last_activity_at < ${cutoff}`;
  return ended + deleted.affectedRows;
}

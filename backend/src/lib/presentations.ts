import { raw, type SQLInstance, type TransactionSQL } from '../db/sql.js';
import { AppError } from '../errors.js';
import { codeTaken, generateAccessCode } from './access_code.js';

// A presentation with no teacher activity for this long is deleted by expireStale.
export const IDLE_EXPIRY_MS = 12 * 60 * 60_000;

export interface Presentation {
  id: number;
  teacherId: number;
  deckSlug: string;
  liveCode: string;
  currentSlide: number;
  /** Highest slide the teacher has been on. Never decreases; it is what unlocks slides. */
  maxReached: number;
  /** Monotonic ETag of the student-facing state. Bumped on goto, run state change and end. */
  rev: number;
  status: 'live';
  startedAt: string;
  lastActivityAt: string;
}

interface PresentationRow {
  id: number;
  teacherId: number;
  deckSlug: string;
  liveCode: string;
  currentSlide: number;
  maxReached: number;
  rev: number;
  status: 'live';
  startedAt: Date;
  lastActivityAt: Date;
}

const SELECT = `
  SELECT id, teacher_id AS teacherId, deck_slug AS deckSlug, live_code AS liveCode,
         current_slide AS currentSlide, max_reached AS maxReached, rev, status,
         started_at AS startedAt, last_activity_at AS lastActivityAt
  FROM presentations
`;

function toPresentation(r: PresentationRow): Presentation {
  return {
    id: r.id,
    teacherId: r.teacherId,
    deckSlug: r.deckSlug,
    liveCode: r.liveCode,
    currentSlide: Number(r.currentSlide),
    maxReached: Number(r.maxReached),
    rev: Number(r.rev),
    status: r.status,
    startedAt: r.startedAt.toISOString(),
    lastActivityAt: r.lastActivityAt.toISOString(),
  };
}

/** Starts a presentation on slide 1 under a fresh live code. */
export async function createPresentation(db: SQLInstance, teacherId: number, deckSlug: string): Promise<Presentation> {
  // DATETIME has second precision; truncate so the returned value equals what a later read gives.
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  // Codes are unique across live and review codes; on a collision just draw again.
  for (let attempt = 0; attempt < 10; attempt++) {
    const liveCode = generateAccessCode();
    if (await codeTaken(db, liveCode)) continue;
    try {
      const res = await db`
        INSERT INTO presentations (teacher_id, deck_slug, live_code, current_slide, max_reached, rev, status, started_at, last_activity_at)
        VALUES (${teacherId}, ${deckSlug}, ${liveCode}, 1, 1, 1, 'live', ${now}, ${now})
      `;
      return {
        id: res.lastInsertRowid,
        teacherId,
        deckSlug,
        liveCode,
        currentSlide: 1,
        maxReached: 1,
        rev: 1,
        status: 'live',
        startedAt: now.toISOString(),
        lastActivityAt: now.toISOString(),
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
  const rows = await db<PresentationRow[]>`${raw(SELECT)} WHERE live_code = ${code}`;
  return rows[0] ? toPresentation(rows[0]) : null;
}

/** The teacher's own presentation, or null. Outsiders get null too, so ids cannot be probed. */
export async function findForTeacher(db: SQLInstance, teacherId: number, id: number): Promise<Presentation | null> {
  const rows = await db<PresentationRow[]>`${raw(SELECT)} WHERE id = ${id} AND teacher_id = ${teacherId}`;
  return rows[0] ? toPresentation(rows[0]) : null;
}

/** Like findForTeacher, but answers 404 for routes. */
export async function requireForTeacher(db: SQLInstance, teacherId: number, id: number): Promise<Presentation> {
  const presentation = await findForTeacher(db, teacherId, id);
  if (!presentation) throw new AppError(404, 'NOT_FOUND', 'Presentation not found.');
  return presentation;
}

export async function listForTeacher(db: SQLInstance, teacherId: number): Promise<Presentation[]> {
  const rows = await db<PresentationRow[]>`${raw(SELECT)} WHERE teacher_id = ${teacherId} ORDER BY started_at DESC, id DESC`;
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

/** Bumps rev inside a caller's transaction (run state changes) and counts as teacher activity. */
export async function bumpRev(tx: TransactionSQL, id: number): Promise<void> {
  await tx`UPDATE presentations SET rev = rev + 1, last_activity_at = ${new Date()} WHERE id = ${id}`;
}

/** Marks teacher activity without touching rev, so the 12 h expiry clock restarts. */
export async function touch(db: SQLInstance, id: number, now = new Date()): Promise<void> {
  await db`UPDATE presentations SET last_activity_at = ${now} WHERE id = ${id}`;
}

/**
 * Ends the presentation: the row goes, and participants, runs and answers cascade with it.
 * Returns false when it was already gone.
 */
export async function endPresentation(db: SQLInstance, id: number): Promise<boolean> {
  const res = await db`DELETE FROM presentations WHERE id = ${id}`;
  return res.affectedRows === 1;
}

/** Deletes presentations idle for longer than maxIdleMs. Returns how many were removed. */
export async function expireStale(db: SQLInstance, now = new Date(), maxIdleMs = IDLE_EXPIRY_MS): Promise<number> {
  const cutoff = new Date(now.getTime() - maxIdleMs);
  const res = await db`DELETE FROM presentations WHERE last_activity_at < ${cutoff}`;
  return res.affectedRows;
}

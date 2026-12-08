import type { SQLInstance } from '../db/sql.js';
import { sql } from '../db/sql.js';
import { AppError } from '../errors.js';
import { coursesOfTeacherWithInvites } from './course_teachers.js';
import { isArchived } from './courses.js';
import { getRoster } from './roster/index.js';

// Who may do what with a deck (docs/spec-ownership-public-auth.md §3.2). One pure function decides from facts;
// the helpers below collect the facts with a fixed number of queries.

/** `owner` > `edit` > `use`. Absence of access is `null`, never a level. */
export type DeckAccess = 'owner' | 'edit' | 'use';

const RANK: Record<DeckAccess, number> = { use: 1, edit: 2, owner: 3 };

export const atLeast = (have: DeckAccess | null, need: DeckAccess): boolean => have !== null && RANK[have] >= RANK[need];

export interface AccessFacts {
  /** The teacher's row in deck_members, if any. */
  role: 'owner' | 'editor' | null;
  /** The deck is assigned to a non-archived course the teacher teaches (roster or invited). */
  viaCourse: boolean;
  /** A public deck (`decks.public_since` set) can be used by every teacher. */
  isPublic: boolean;
}

/**
 * A deck without any deck_members row (only possible through `upsertDeckFromFiles` without an owner) fails
 * closed: nobody is owner or editor, only the course route and public give `use`.
 */
export function accessLevel(f: AccessFacts): DeckAccess | null {
  if (f.role === 'owner') return 'owner';
  if (f.role === 'editor') return 'edit';
  if (f.viaCourse || f.isPublic) return 'use';
  return null;
}

/** Assigning a deck to a course: `edit` on it or the deck is public (and the caller teaches the course, checked by the caller). */
export const mayAssign = (access: DeckAccess | null, isPublic: boolean): boolean => atLeast(access, 'edit') || (isPublic && atLeast(access, 'use'));

export interface DeckAccessInfo {
  access: DeckAccess;
  isPublic: boolean;
}

/** Ids of the non-archived courses the teacher teaches (roster or invited). */
export async function liveCourseIdsOf(db: SQLInstance, teacherEmail: string): Promise<string[]> {
  const years = new Map((getRoster()?.listing().years ?? []).map((y) => [y.id, y]));
  const courses = await coursesOfTeacherWithInvites(db, teacherEmail);
  return courses.filter((c) => {
    const year = years.get(c.schoolYearId);
    return !!year && !isArchived(year);
  }).map((c) => c.id);
}

const isPublicDeck = (row: { publicSince: Date | null }): boolean => row.publicSince !== null;

/** The teacher's access to one deck (null = none, or unknown/deleted deck) and whether it is public. Two to three queries. */
export async function deckAccessInfo(db: SQLInstance, teacherId: number, teacherEmail: string, slug: string): Promise<DeckAccessInfo | null> {
  const rows = await db<{ id: number; role: 'owner' | 'editor' | null; publicSince: Date | null }[]>`
    SELECT d.id, m.role, d.public_since AS publicSince FROM decks d LEFT JOIN deck_members m ON m.deck_id = d.id AND m.teacher_id = ${teacherId}
    WHERE d.slug = ${slug} AND d.deleted_at IS NULL
  `;
  const row = rows[0];
  if (!row) return null;
  const isPublic = isPublicDeck(row);
  let viaCourse = false;
  if (row.role === null && !isPublic) {
    const courseIds = await liveCourseIdsOf(db, teacherEmail);
    if (courseIds.length > 0) {
      const hit = await db<{ n: number }[]>`SELECT 1 AS n FROM course_decks WHERE deck_slug = ${slug} AND course_id IN ${sql(courseIds)} LIMIT 1`;
      viaCourse = hit.length > 0;
    }
  }
  const access = accessLevel({ role: row.role, viaCourse, isPublic });
  return access ? { access, isPublic } : null;
}

export async function deckAccess(db: SQLInstance, teacherId: number, teacherEmail: string, slug: string): Promise<DeckAccess | null> {
  return (await deckAccessInfo(db, teacherId, teacherEmail, slug))?.access ?? null;
}

/** Every deck the teacher has any access to, by slug: one query each for memberships, public decks and course decks. */
export async function deckAccessMap(db: SQLInstance, teacherId: number, teacherEmail: string): Promise<Map<string, DeckAccess>> {
  const map = new Map<string, DeckAccess>();
  const set = (slug: string, access: DeckAccess) => {
    const have = map.get(slug) ?? null;
    if (!atLeast(have, access)) map.set(slug, access);
  };
  const members = await db<{ slug: string; role: 'owner' | 'editor' }[]>`
    SELECT d.slug, m.role FROM deck_members m JOIN decks d ON d.id = m.deck_id WHERE m.teacher_id = ${teacherId} AND d.deleted_at IS NULL
  `;
  for (const m of members) set(m.slug, accessLevel({ role: m.role, viaCourse: false, isPublic: false })!);
  const publicDecks = await db<{ slug: string }[]>`SELECT slug FROM decks WHERE public_since IS NOT NULL AND deleted_at IS NULL`;
  for (const d of publicDecks) set(d.slug, accessLevel({ role: null, viaCourse: false, isPublic: true })!);
  const courseIds = await liveCourseIdsOf(db, teacherEmail);
  if (courseIds.length > 0) {
    const decks = await db<{ slug: string }[]>`
      SELECT DISTINCT cd.deck_slug AS slug FROM course_decks cd JOIN decks d ON d.slug = cd.deck_slug
      WHERE cd.course_id IN ${sql(courseIds)} AND d.deleted_at IS NULL
    `;
    for (const d of decks) set(d.slug, accessLevel({ role: null, viaCourse: true, isPublic: false })!);
  }
  return map;
}

/**
 * The access the route needs, or the matching error: 404 `DECK_NOT_FOUND` without any access (so slugs do not leak),
 * 403 `DECK_FORBIDDEN` for someone who may see the deck but not do this.
 */
export async function requireDeckAccess(db: SQLInstance, teacher: { id: number; email: string }, slug: string, need: DeckAccess): Promise<DeckAccessInfo> {
  const info = await deckAccessInfo(db, teacher.id, teacher.email, slug);
  if (!info) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
  if (!atLeast(info.access, need)) throw new AppError(403, 'DECK_FORBIDDEN', need === 'owner' ? 'Only the owner of the deck may do this.' : 'You may not change this deck.');
  return info;
}

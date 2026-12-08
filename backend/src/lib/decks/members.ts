import type { SQLInstance, TransactionSQL } from '../../db/sql.js';
import { AppError } from '../../errors.js';
import { normaliseEmail } from '../teachers.js';

// Deck members: exactly one owner plus any number of editors (docs/spec-ownership-public-auth.md §3.1).
// Callers pass the transaction that creates the deck, so a deck never exists without its owner.

/** Makes the teacher the owner of a deck that has none. Throws if the deck already has an owner. */
export async function addOwner(tx: TransactionSQL, deckId: number, teacherId: number): Promise<void> {
  const existing = await tx<{ teacherId: number }[]>`SELECT teacher_id AS teacherId FROM deck_members WHERE deck_id = ${deckId} AND role = 'owner' FOR UPDATE`;
  if (existing.length > 0) throw new Error(`Deck ${deckId} already has an owner.`);
  await tx`INSERT INTO deck_members (deck_id, teacher_id, role, added_by, added_at) VALUES (${deckId}, ${teacherId}, 'owner', NULL, ${new Date()})`;
}

export type DeckRole = 'owner' | 'editor';

export interface DeckMember {
  teacherId: number;
  email: string;
  name: string;
  role: DeckRole;
}

type Db = SQLInstance | TransactionSQL;

/** Members of a deck, the owner first, then the editors in the order they were added. */
export async function listMembers(db: Db, slug: string): Promise<DeckMember[]> {
  const rows = await db<DeckMember[]>`
    SELECT t.id AS teacherId, t.email, t.display_name AS name, m.role
    FROM deck_members m JOIN decks d ON d.id = m.deck_id JOIN teachers t ON t.id = m.teacher_id
    WHERE d.slug = ${slug} ORDER BY m.role = 'owner' DESC, m.added_at, t.id
  `;
  return rows.map((r) => ({ ...r, teacherId: Number(r.teacherId) }));
}

async function deckId(db: Db, slug: string): Promise<number> {
  const rows = await db<{ id: number }[]>`SELECT id FROM decks WHERE slug = ${slug} AND deleted_at IS NULL FOR UPDATE`;
  if (!rows[0]) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
  return Number(rows[0].id);
}

/** Adds a registered teacher as editor. 404 TEACHER_NOT_FOUND, 409 ALREADY_MEMBER (owner or editor). */
export async function addEditor(db: SQLInstance, slug: string, rawEmail: string, addedBy: number): Promise<DeckMember> {
  const email = normaliseEmail(rawEmail);
  return db.begin(async (tx) => {
    const id = await deckId(tx, slug);
    const teacher = (await tx<{ id: number; name: string }[]>`SELECT id, display_name AS name FROM teachers WHERE email = ${email}`)[0];
    if (!teacher) throw new AppError(404, 'TEACHER_NOT_FOUND', 'No teacher is registered with this email.');
    const have = await tx<{ n: number }[]>`SELECT 1 AS n FROM deck_members WHERE deck_id = ${id} AND teacher_id = ${teacher.id}`;
    if (have.length > 0) throw new AppError(409, 'ALREADY_MEMBER', 'This teacher is already a member of the deck.');
    await tx`INSERT INTO deck_members (deck_id, teacher_id, role, added_by, added_at) VALUES (${id}, ${teacher.id}, 'editor', ${addedBy}, ${new Date()})`;
    return { teacherId: Number(teacher.id), email, name: teacher.name, role: 'editor' as const };
  });
}

/** Removes an editor. 409 OWNER_CANNOT_LEAVE for the owner, 404 MEMBER_NOT_FOUND for a teacher who is not a member. */
export async function removeMember(db: SQLInstance, slug: string, teacherId: number): Promise<void> {
  await db.begin(async (tx) => {
    const id = await deckId(tx, slug);
    const row = (await tx<{ role: DeckRole }[]>`SELECT role FROM deck_members WHERE deck_id = ${id} AND teacher_id = ${teacherId}`)[0];
    if (!row) throw new AppError(404, 'MEMBER_NOT_FOUND', 'This teacher is not a member of the deck.');
    if (row.role === 'owner') throw new AppError(409, 'OWNER_CANNOT_LEAVE', 'The owner cannot be removed; transfer the deck first.');
    await tx`DELETE FROM deck_members WHERE deck_id = ${id} AND teacher_id = ${teacherId}`;
  });
}

/**
 * Makes an existing teacher the owner (added as member if needed); the old owner becomes editor. One transaction on the
 * locked deck row, so exactly one owner exists afterwards. `fromTeacherId` must still be the owner (else 404).
 */
export async function transferOwnership(db: SQLInstance, slug: string, fromTeacherId: number, toTeacherId: number): Promise<DeckMember[]> {
  await db.begin(async (tx) => {
    const id = await deckId(tx, slug);
    const current = (await tx<{ teacherId: number }[]>`SELECT teacher_id AS teacherId FROM deck_members WHERE deck_id = ${id} AND role = 'owner' FOR UPDATE`)[0];
    if (!current || Number(current.teacherId) !== fromTeacherId) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
    if (fromTeacherId === toTeacherId) throw new AppError(409, 'ALREADY_OWNER', 'You already own this deck.');
    const target = await tx<{ n: number }[]>`SELECT 1 AS n FROM teachers WHERE id = ${toTeacherId}`;
    if (target.length === 0) throw new AppError(404, 'TEACHER_NOT_FOUND', 'No such teacher.');
    await tx`UPDATE deck_members SET role = 'editor' WHERE deck_id = ${id} AND teacher_id = ${fromTeacherId}`;
    const existing = await tx<{ n: number }[]>`SELECT 1 AS n FROM deck_members WHERE deck_id = ${id} AND teacher_id = ${toTeacherId}`;
    if (existing.length > 0) await tx`UPDATE deck_members SET role = 'owner' WHERE deck_id = ${id} AND teacher_id = ${toTeacherId}`;
    else await tx`INSERT INTO deck_members (deck_id, teacher_id, role, added_by, added_at) VALUES (${id}, ${toTeacherId}, 'owner', ${fromTeacherId}, ${new Date()})`;
  });
  return listMembers(db, slug);
}

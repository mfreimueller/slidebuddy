import type { TransactionSQL } from '../../db/sql.js';

// Deck members: exactly one owner plus any number of editors (docs/spec-ownership-public-auth.md §3.1).
// Callers pass the transaction that creates the deck, so a deck never exists without its owner.

/** Makes the teacher the owner of a deck that has none. Throws if the deck already has an owner. */
export async function addOwner(tx: TransactionSQL, deckId: number, teacherId: number): Promise<void> {
  const existing = await tx<{ teacherId: number }[]>`SELECT teacher_id AS teacherId FROM deck_members WHERE deck_id = ${deckId} AND role = 'owner' FOR UPDATE`;
  if (existing.length > 0) throw new Error(`Deck ${deckId} already has an owner.`);
  await tx`INSERT INTO deck_members (deck_id, teacher_id, role, added_by, added_at) VALUES (${deckId}, ${teacherId}, 'owner', NULL, ${new Date()})`;
}

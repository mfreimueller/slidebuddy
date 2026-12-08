import { describe, expect, it } from 'vitest';
import { getDeckStore } from '../src/lib/decks/store.js';
import { addOwner } from '../src/lib/decks/members.js';
import { addTeacher } from '../src/lib/teachers.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();
const store = () => getDeckStore();

const membersOf = async (slug: string) =>
  t.current().db<{ id: number; role: string }[]>`
    SELECT m.teacher_id AS id, m.role FROM deck_members m JOIN decks d ON d.id = m.deck_id WHERE d.slug = ${slug}`;

describe('deck owners', () => {
  it('createDeck makes the caller the one owner', async () => {
    const { teacher } = await addTeacher(t.current().db, 'creator@example.org', 'Creator');
    const deck = await store().createDeck({ title: 'Owned', folder: 'F', teacherId: teacher.id, via: 'teacher' });
    expect(await membersOf(deck.slug)).toEqual([{ id: teacher.id, role: 'owner' }]);
  });

  it('duplicateDeck makes the caller, not the original owner, the owner of the copy', async () => {
    const db = t.current().db;
    const { teacher: a } = await addTeacher(db, 'dup-a@example.org', 'A');
    const { teacher: b } = await addTeacher(db, 'dup-b@example.org', 'B');
    const original = await store().createDeck({ title: 'Original', folder: 'F', teacherId: a.id, via: 'teacher' });
    const copy = (await store().duplicateDeck(original.slug, b.id))!;
    expect(await membersOf(copy.slug)).toEqual([{ id: b.id, role: 'owner' }]);
    expect(await membersOf(original.slug)).toEqual([{ id: a.id, role: 'owner' }]);
  });

  it('a deck can have only one owner, and members vanish with the deck', async () => {
    const db = t.current().db;
    const { teacher: a } = await addTeacher(db, 'one-a@example.org', 'A');
    const { teacher: b } = await addTeacher(db, 'one-b@example.org', 'B');
    const deck = await store().createDeck({ title: 'Single', folder: 'F', teacherId: a.id, via: 'teacher' });
    const id = (await db<{ id: number }[]>`SELECT id FROM decks WHERE slug = ${deck.slug}`)[0]!.id;
    await expect(db.begin((tx) => addOwner(tx, id, b.id))).rejects.toThrow(/already has an owner/);
    expect(await membersOf(deck.slug)).toHaveLength(1);
    await db`DELETE FROM decks WHERE id = ${id}`;
    expect(await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM deck_members WHERE deck_id = ${id}`).toEqual([{ n: 0 }]);
  });

  it('upsertDeckFromFiles with an ownerId creates the owner row only for new decks', async () => {
    const db = t.current().db;
    const { teacher: a } = await addTeacher(db, 'up-a@example.org', 'A');
    const { teacher: b } = await addTeacher(db, 'up-b@example.org', 'B');
    const md = '---\nmarp: true\n---\n\n# One\n';
    await store().upsertDeckFromFiles({ slug: 'up-deck', folder: '', markdown: md, assets: [], source: 'import', ownerId: a.id });
    await store().upsertDeckFromFiles({ slug: 'up-deck', folder: '', markdown: `${md}\n---\n\n# Two\n`, assets: [], source: 'import', ownerId: b.id });
    expect(await membersOf('up-deck')).toEqual([{ id: a.id, role: 'owner' }]);
  });
});


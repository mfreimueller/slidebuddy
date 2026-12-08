import { beforeAll, describe, expect, it } from 'vitest';
import { seedDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';

// Deck members routes (docs/spec-ownership-public-auth.md §3.4). Agent tokens are refused in deck_access.test.ts.

const t = useTestDb();
const BASE = '/api/teacher/decks';
const md = '---\nmarp: true\ntitle: T\n---\n\n# T\n';
const json = async (res: Response) => (await res.json()) as any;
let owner: TestTeacher;
let editor: TestTeacher;
let other: TestTeacher;
let n = 0;

beforeAll(async () => {
  owner = await signedInTeacher(t.current().db, 'm-owner@example.org', 'Olga Owner');
  editor = await signedInTeacher(t.current().db, 'm-editor@example.org', 'Edi Editor');
  other = await signedInTeacher(t.current().db, 'm-other@example.org', 'Otto Other');
});

async function deck(): Promise<string> {
  const slug = `mem-${++n}`;
  await seedDeck(slug, md, [], slug, owner.id);
  return slug;
}
const members = async (who: TestTeacher, slug: string) => json(await who.call('GET', `${BASE}/${slug}/members`));
const add = (slug: string, email: string, who = owner) => who.call('POST', `${BASE}/${slug}/members`, { email, role: 'editor' });
const owners = async (slug: string) =>
  t.current().db<{ id: number }[]>`SELECT m.teacher_id AS id FROM deck_members m JOIN decks d ON d.id = m.deck_id WHERE d.slug = ${slug} AND m.role = 'owner'`;

describe('members', () => {
  it('lists the owner first, then editors', async () => {
    const slug = await deck();
    expect((await add(slug, 'm-editor@example.org')).status).toBe(201);
    expect(await members(owner, slug)).toEqual([
      { teacherId: owner.id, email: 'm-owner@example.org', name: 'Olga Owner', role: 'owner' },
      { teacherId: editor.id, email: 'm-editor@example.org', name: 'Edi Editor', role: 'editor' },
    ]);
    // An editor may read the list; somebody without access gets 404.
    expect((await editor.call('GET', `${BASE}/${slug}/members`)).status).toBe(200);
    expect((await other.call('GET', `${BASE}/${slug}/members`)).status).toBe(404);
  });

  it('adds by email (any case), makes the new editor able to edit, and refuses unknown and double members', async () => {
    const slug = await deck();
    const res = await add(slug, '  M-Editor@Example.org ');
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ teacherId: editor.id, email: 'm-editor@example.org', name: 'Edi Editor', role: 'editor' });
    expect((await editor.call('PUT', `${BASE}/${slug}/source`, { markdown: md + '\nx\n', revision: 1 })).status).toBe(200);
    const unknown = await add(slug, 'nobody@example.org');
    expect([unknown.status, (await json(unknown)).error]).toEqual([404, 'TEACHER_NOT_FOUND']);
    const twice = await add(slug, 'm-editor@example.org');
    expect([twice.status, (await json(twice)).error]).toEqual([409, 'ALREADY_MEMBER']);
    const self = await add(slug, 'm-owner@example.org');
    expect([self.status, (await json(self)).error]).toEqual([409, 'ALREADY_MEMBER']);
  });

  it('validates the body', async () => {
    const slug = await deck();
    for (const body of [{ email: 'm-editor@example.org' }, { email: 'm-editor@example.org', role: 'owner' }, { role: 'editor' }, {}]) {
      expect((await owner.call('POST', `${BASE}/${slug}/members`, body)).status).toBe(400);
    }
  });

  it('only the owner adds members', async () => {
    const slug = await deck();
    await add(slug, 'm-editor@example.org');
    const res = await add(slug, 'm-other@example.org', editor);
    expect([res.status, (await json(res)).error]).toEqual([403, 'DECK_FORBIDDEN']);
  });

  it('the owner removes an editor, who loses access', async () => {
    const slug = await deck();
    await add(slug, 'm-editor@example.org');
    expect((await owner.call('DELETE', `${BASE}/${slug}/members/${editor.id}`)).status).toBe(204);
    expect((await editor.call('GET', `${BASE}/${slug}/source`)).status).toBe(404);
    const again = await owner.call('DELETE', `${BASE}/${slug}/members/${editor.id}`);
    expect([again.status, (await json(again)).error]).toEqual([404, 'MEMBER_NOT_FOUND']);
  });

  it('an editor may remove themselves but nobody else', async () => {
    const slug = await deck();
    await add(slug, 'm-editor@example.org');
    await add(slug, 'm-other@example.org');
    const foreign = await editor.call('DELETE', `${BASE}/${slug}/members/${other.id}`);
    expect([foreign.status, (await json(foreign)).error]).toEqual([403, 'DECK_FORBIDDEN']);
    expect((await editor.call('DELETE', `${BASE}/${slug}/members/${editor.id}`)).status).toBe(204);
    expect((await editor.call('GET', `${BASE}/${slug}/source`)).status).toBe(404);
    expect((await members(owner, slug)).map((m: { role: string }) => m.role)).toEqual(['owner', 'editor']);
  });

  it('the owner cannot be removed, not even by themselves', async () => {
    const slug = await deck();
    const res = await owner.call('DELETE', `${BASE}/${slug}/members/${owner.id}`);
    expect([res.status, (await json(res)).error]).toEqual([409, 'OWNER_CANNOT_LEAVE']);
    expect((await owners(slug)).map((o) => o.id)).toEqual([owner.id]);
    expect((await owner.call('DELETE', `${BASE}/${slug}/members/abc`)).status).toBe(404);
  });
});

describe('transfer', () => {
  it('makes an editor the owner and the old owner an editor, with exactly one owner', async () => {
    const slug = await deck();
    await add(slug, 'm-editor@example.org');
    const res = await owner.call('POST', `${BASE}/${slug}/members/transfer`, { teacherId: editor.id });
    expect(res.status).toBe(200);
    expect((await json(res)).map((m: { teacherId: number; role: string }) => [m.teacherId, m.role])).toEqual([[editor.id, 'owner'], [owner.id, 'editor']]);
    expect((await owners(slug)).map((o) => o.id)).toEqual([editor.id]);
    // The roles follow: the old owner can no longer delete, the new one can.
    expect((await owner.call('DELETE', `${BASE}/${slug}`)).status).toBe(403);
    expect((await editor.call('DELETE', `${BASE}/${slug}`)).status).toBe(204);
  });

  it('adds a teacher who is not a member yet as the new owner', async () => {
    const slug = await deck();
    expect((await owner.call('POST', `${BASE}/${slug}/members/transfer`, { teacherId: other.id })).status).toBe(200);
    expect((await members(other, slug)).map((m: { email: string; role: string }) => [m.email, m.role])).toEqual([
      ['m-other@example.org', 'owner'],
      ['m-owner@example.org', 'editor'],
    ]);
    expect((await owners(slug)).map((o) => o.id)).toEqual([other.id]);
  });

  it('refuses an unknown teacher, yourself, a non-owner caller, and a bad body; nothing changes', async () => {
    const slug = await deck();
    await add(slug, 'm-editor@example.org');
    const unknown = await owner.call('POST', `${BASE}/${slug}/members/transfer`, { teacherId: 999999 });
    expect([unknown.status, (await json(unknown)).error]).toEqual([404, 'TEACHER_NOT_FOUND']);
    const self = await owner.call('POST', `${BASE}/${slug}/members/transfer`, { teacherId: owner.id });
    expect([self.status, (await json(self)).error]).toEqual([409, 'ALREADY_OWNER']);
    const byEditor = await editor.call('POST', `${BASE}/${slug}/members/transfer`, { teacherId: editor.id });
    expect([byEditor.status, (await json(byEditor)).error]).toEqual([403, 'DECK_FORBIDDEN']);
    expect((await owner.call('POST', `${BASE}/${slug}/members/transfer`, { teacherId: 'x' })).status).toBe(400);
    expect((await owners(slug)).map((o) => o.id)).toEqual([owner.id]);
  });

  it('two concurrent transfers leave exactly one owner', async () => {
    const slug = await deck();
    await add(slug, 'm-editor@example.org');
    await Promise.all([
      owner.call('POST', `${BASE}/${slug}/members/transfer`, { teacherId: editor.id }),
      owner.call('POST', `${BASE}/${slug}/members/transfer`, { teacherId: other.id }),
    ]);
    expect(await owners(slug)).toHaveLength(1);
  });
});

import { describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { getDeckStore, type DeckVia } from '../src/lib/decks/store.js';
import { sha256 } from '../src/lib/decks/hash.js';
import { ownDecks, seedDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb } from './helpers.js';

const t = useTestDb();
const BASE = '/api/teacher/decks';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pngdata')]);
const PNG2 = Buffer.concat([PNG, Buffer.from('more')]);
const deckMd = (body: string) => `---\nmarp: true\ntitle: Hist\n---\n\n${body}\n`;
const json = async (res: Response) => (await res.json()) as any;
const store = () => getDeckStore();

let n = 0;
async function teacher(name = 'Tina Teacher') {
  n++;
  const tc = await signedInTeacher(t.current().db, `hv${n}@example.org`, name);
  await ownDecks(tc, { takeOver: true });
  return tc;
}
const rev = async (slug: string) => (await store().getSource(slug))!.revision;
const save = async (slug: string, md: string, tc: { id: number }, via: DeckVia) => store().saveSource(slug, md, await rev(slug), tc.id, via);
const versions = async (slug: string) => (await store().listVersions(slug))!;
const assetsOf = async (slug: string) =>
  Object.fromEntries((await t.current().db<{ path: string; sha256: string }[]>`SELECT a.path, a.sha256 FROM deck_assets a JOIN decks d ON d.id = a.deck_id WHERE d.slug = ${slug}`).map((r) => [r.path, r.sha256]));

describe('migration 0011', () => {
  it('creates the history and token tables and defaults updated_via to teacher', async () => {
    const db = t.current().db;
    await seedDeck('mig-d', deckMd('# A'));
    expect((await db<{ v: string }[]>`SELECT updated_via AS v FROM decks WHERE slug = 'mig-d'`)[0]!.v).toBe('teacher');
    await db`SELECT * FROM deck_versions LIMIT 1`;
    await db`SELECT * FROM agent_tokens LIMIT 1`;
  });
});

describe('when a version is kept', () => {
  it('stores nothing for teacher saves over teacher content', async () => {
    const tc = await teacher();
    await seedDeck('k-tt', deckMd('# A'));
    await save('k-tt', deckMd('# B'), tc, 'teacher');
    await save('k-tt', deckMd('# C'), tc, 'teacher');
    expect(await versions('k-tt')).toEqual([]);
    expect((await store().getSource('k-tt'))!.updatedVia).toBe('teacher');
  });

  it('stores the old state when an agent saves, and again when a teacher saves over the agent', async () => {
    const tc = await teacher('Ann A');
    await seedDeck('k-at', deckMd('# A'), [{ path: 'img/a.png', bytes: PNG }]);
    await save('k-at', deckMd('# B'), tc, 'agent'); // rev 2, keeps rev 1 (teacher)
    expect((await store().getSource('k-at'))!.updatedVia).toBe('agent');
    await save('k-at', deckMd('# C'), tc, 'teacher'); // rev 3, keeps rev 2 (agent)
    const list = await versions('k-at');
    expect(list.map((v) => [v.revision, v.savedVia])).toEqual([[2, 'agent'], [1, 'teacher']]);
    expect(list[0]).toMatchObject({ title: 'Hist', slideCount: 1, savedBy: 'Ann A' });
    expect(list[1]!.savedBy).toBeNull();
    expect((await store().getVersion('k-at', list[1]!.id))!.markdown).toBe(deckMd('# A'));
    const stored = await t.current().db<{ assets: unknown }[]>`SELECT assets FROM deck_versions WHERE id = ${list[1]!.id}`;
    const assets = typeof stored[0]!.assets === 'string' ? JSON.parse(stored[0]!.assets) : stored[0]!.assets;
    expect(assets).toEqual({ 'img/a.png': sha256(PNG) });
    // A teacher save over teacher content afterwards stores nothing more.
    await save('k-at', deckMd('# D'), tc, 'teacher');
    expect(await versions('k-at')).toHaveLength(2);
  });

  it('stores nothing when the write changes nothing', async () => {
    const tc = await teacher();
    await seedDeck('k-same', deckMd('# A'));
    const res = await save('k-same', deckMd('# A'), tc, 'agent');
    expect(res.revision).toBe(1);
    expect(await versions('k-same')).toEqual([]);
  });

  it('describes the stored row: a rejected save keeps title and counts of the last good state', async () => {
    const tc = await teacher();
    await seedDeck('k-bad', deckMd('# A'));
    await save('k-bad', '---\nmarp: true\ntitle: Hist\n---\n\n```exercise\n{ not json\n```\n', tc, 'teacher'); // rev 2 broken, teacher
    await save('k-bad', deckMd('# B\n\n---\n\n# C'), tc, 'agent'); // an agent write keeps the broken rev 2
    const v = (await versions('k-bad'))[0]!;
    expect(v.revision).toBe(2);
    expect(v).toMatchObject({ title: 'Hist', slideCount: 1 });
  });

  it('keeps the old state on an import that updates an agent-written deck, not a teacher-written one', async () => {
    const tc = await teacher();
    await seedDeck('k-imp', deckMd('# A'));
    await seedDeck('k-imp', deckMd('# A2')); // import over teacher: nothing
    expect(await versions('k-imp')).toEqual([]);
    await save('k-imp', deckMd('# Agent'), tc, 'agent');
    await seedDeck('k-imp', deckMd('# Imported'));
    expect((await versions('k-imp')).map((v) => [v.revision, v.savedVia])).toEqual([[3, 'agent'], [2, 'teacher']]);
    expect((await store().getSource('k-imp'))!.updatedVia).toBe('teacher');
  });

  it('keeps the old state when a rename replaces agent content, and when an agent renames', async () => {
    const tc = await teacher();
    await seedDeck('k-ren', deckMd('# A'));
    await store().updateDeckMeta('k-ren', { title: 'T1' }, tc.id, 'teacher');
    expect(await versions('k-ren')).toEqual([]);
    await save('k-ren', deckMd('# Agent'), tc, 'agent');
    const before = (await versions('k-ren')).length;
    await store().updateDeckMeta('k-ren', { title: 'T2' }, tc.id, 'teacher');
    const list = await versions('k-ren');
    expect(list).toHaveLength(before + 1);
    expect(list[0]).toMatchObject({ revision: 3, savedVia: 'agent' });

    await seedDeck('k-ren2', deckMd('# A'));
    await store().updateDeckMeta('k-ren2', { title: 'By agent' }, tc.id, 'agent');
    expect((await store().getSource('k-ren2'))!.updatedVia).toBe('agent');
    expect((await versions('k-ren2')).map((v) => v.savedVia)).toEqual(['teacher']);
  });

  it('a folder-only move keeps updated_via and stores nothing', async () => {
    const tc = await teacher();
    await seedDeck('k-mv', deckMd('# A'));
    await save('k-mv', deckMd('# Agent'), tc, 'agent');
    const before = await versions('k-mv');
    await store().updateDeckMeta('k-mv', { folder: 'Elsewhere' }, tc.id, 'teacher');
    expect((await store().getSource('k-mv'))!.updatedVia).toBe('agent');
    expect(await versions('k-mv')).toEqual(before);
    // The next teacher save still keeps the agent's state.
    await save('k-mv', deckMd('# Teacher'), tc, 'teacher');
    expect((await versions('k-mv'))[0]).toMatchObject({ revision: 2, savedVia: 'agent' });
  });

  it('createDeck records who wrote it', async () => {
    const tc = await teacher();
    const created = await store().createDeck({ title: 'By agent', folder: 'F', teacherId: tc.id, via: 'agent' });
    expect(created.updatedVia).toBe('agent');
    expect((await store().createDeck({ title: 'By teacher', folder: 'F', teacherId: tc.id, via: 'teacher' })).updatedVia).toBe('teacher');
  });

  it('keeps the newest 50 versions per deck and the newest teacher-written one', async () => {
    const tc = await teacher();
    await seedDeck('k-prune', deckMd('# 0'));
    await seedDeck('k-other', deckMd('# 0'));
    await save('k-other', deckMd('# 1'), tc, 'agent');
    for (let i = 1; i <= 55; i++) await save('k-prune', deckMd(`# ${i}`), tc, 'agent');
    const list = await versions('k-prune');
    expect(list).toHaveLength(51);
    expect(list[0]!.revision).toBe(55);
    expect(list[49]!.revision).toBe(6);
    expect(list[50]).toMatchObject({ revision: 1, savedVia: 'teacher' });
    // Another deck is not affected.
    expect((await versions('k-other')).map((v) => v.revision)).toEqual([1]);
    // The protected version restores byte-identically.
    const res = await store().restoreVersion('k-prune', list[50]!.id, await rev('k-prune'), tc.id);
    expect((await store().getSource('k-prune'))!.markdown).toBe(deckMd('# 0'));
    expect(res.revision).toBe(57);
  }, 30_000);

  it('protects a newer teacher version instead of the older one, and adds no row when it is among the newest 50', async () => {
    const tc = await teacher();
    await seedDeck('k-prot', deckMd('# 0'));
    await save('k-prot', deckMd('# a1'), tc, 'agent'); // rev 2, keeps 1 (teacher)
    await save('k-prot', deckMd('# t'), tc, 'teacher'); // rev 3, keeps 2 (agent)
    for (let i = 0; i < 55; i++) await save('k-prot', deckMd(`# b${i}`), tc, 'agent'); // keeps 3 (teacher), then agent states
    const list = await versions('k-prot');
    expect(list).toHaveLength(51);
    expect(list.filter((v) => v.savedVia === 'teacher').map((v) => v.revision)).toEqual([3]);
    expect(list[50]!.revision).toBe(3);
    expect((await store().getVersion('k-prot', list[50]!.id))!.markdown).toBe(deckMd('# t'));

    await seedDeck('k-inside', deckMd('# 0'));
    for (let i = 1; i <= 55; i++) await save('k-inside', deckMd(`# ${i}`), tc, 'agent');
    await save('k-inside', deckMd('# t'), tc, 'teacher'); // keeps the agent state; the teacher state is rev 57
    for (let i = 0; i < 3; i++) await save('k-inside', deckMd(`# c${i}`), tc, 'agent');
    const inside = await versions('k-inside');
    expect(inside).toHaveLength(50);
    expect(inside.some((v) => v.savedVia === 'teacher')).toBe(true);
  }, 60_000);
});

describe('restore', () => {
  it('gives back byte-identical markdown after an agent save, lists the agent version, and can be undone', async () => {
    const tc = await teacher('Rita Restorer');
    const original = deckMd('# Mine\n\n---\n\nSome  trailing spaces  \n');
    await seedDeck('r-a', original);
    await save('r-a', deckMd('# Agent'), tc, 'agent'); // rev 2
    const first = (await versions('r-a'))[0]!;
    expect(first).toMatchObject({ revision: 1, savedVia: 'teacher' });

    const res = await store().restoreVersion('r-a', first.id, 2, tc.id);
    expect(res.revision).toBe(3);
    const src = (await store().getSource('r-a'))!;
    expect(src.markdown).toBe(original);
    expect(src).toMatchObject({ revision: 3, updatedBy: 'Rita Restorer', updatedVia: 'teacher' });
    // The agent's version is listed and restoring it is a restore of a restore.
    const list = await versions('r-a');
    expect(list.map((v) => [v.revision, v.savedVia])).toEqual([[2, 'agent'], [1, 'teacher']]);
    const again = await store().restoreVersion('r-a', list[0]!.id, 3, tc.id);
    expect(again.revision).toBe(4);
    expect((await store().getSource('r-a'))!.markdown).toBe(deckMd('# Agent'));
    // The restored-over state (the original, revision 3) is kept too.
    expect((await versions('r-a')).map((v) => v.revision)).toEqual([3, 2, 1]);
  });

  it('restoring over teacher content keeps the replaced state', async () => {
    const tc = await teacher();
    await seedDeck('r-t', deckMd('# A'));
    await save('r-t', deckMd('# B'), tc, 'teacher');
    await save('r-t', deckMd('# C'), tc, 'agent'); // keeps rev 2
    const v2 = (await versions('r-t'))[0]!;
    await store().restoreVersion('r-t', v2.id, 3, tc.id); // keeps rev 3 (agent)
    expect((await versions('r-t')).map((v) => v.revision)).toEqual([3, 2]);
  });

  it('maps missing images again and leaves existing paths alone', async () => {
    const tc = await teacher();
    await seedDeck('r-img', deckMd('![](img/a.png)'), [{ path: 'img/a.png', bytes: PNG }]);
    await save('r-img', deckMd('# No image'), tc, 'agent');
    const v = (await versions('r-img'))[0]!;
    expect(await store().removeAsset('r-img', 'img/a.png')).toBe(true);
    expect(await assetsOf('r-img')).toEqual({});
    await store().restoreVersion('r-img', v.id, 2, tc.id);
    expect(await assetsOf('r-img')).toEqual({ 'img/a.png': sha256(PNG) });

    // A path the deck has again with other bytes is not touched.
    await save('r-img', deckMd('# Again'), tc, 'agent');
    const v3 = (await versions('r-img'))[0]!;
    await store().removeAsset('r-img', 'img/a.png');
    await store().addAsset('r-img', { filename: 'a.png', path: 'img/a.png', bytes: PNG2 });
    await store().restoreVersion('r-img', v3.id, 4, tc.id);
    expect(await assetsOf('r-img')).toEqual({ 'img/a.png': sha256(PNG2) });
  });

  it('writes no revision when the markdown is identical, but still maps images', async () => {
    const tc = await teacher();
    await seedDeck('r-same', deckMd('# A'), [{ path: 'img/a.png', bytes: PNG }]);
    await save('r-same', deckMd('# B'), tc, 'agent');
    const v1 = (await versions('r-same'))[0]!; // markdown # A, with a.png
    await save('r-same', deckMd('# A'), tc, 'teacher'); // rev 3, same markdown as v1
    await store().removeAsset('r-same', 'img/a.png');
    const before = (await versions('r-same')).length;
    const res = await store().restoreVersion('r-same', v1.id, 3, tc.id);
    expect(res.revision).toBe(3);
    expect(await rev('r-same')).toBe(3);
    expect(await assetsOf('r-same')).toEqual({ 'img/a.png': sha256(PNG) });
    expect(await versions('r-same')).toHaveLength(before);
  });

  it('is a 409 with the conflict data for a stale revision, and writes nothing', async () => {
    const tc = await teacher('Cora C');
    await seedDeck('r-409', deckMd('# A'));
    await save('r-409', deckMd('# B'), tc, 'agent');
    const v = (await versions('r-409'))[0]!;
    const res = await tc.call('POST', `${BASE}/r-409/versions/${v.id}/restore`, { revision: 1 });
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: 'REVISION_CONFLICT', revision: 2, updatedBy: 'Cora C', updatedVia: 'agent' });
    expect(await rev('r-409')).toBe(2);
  });

  it('renders strictly only when the version had a parse error', async () => {
    const tc = await teacher();
    const two = deckMd('```exercise\n{"type":"mc","title":"Q","question":"?","options":["a","b"],"correctIndex":0}\n```\n\n```exercise\n{"type":"mc","title":"Q2","question":"?","options":["a","b"],"correctIndex":0}\n```');
    await seedDeck('r-strict', deckMd('# A'));
    await save('r-strict', two, tc, 'teacher'); // stored with an error (strict save)
    expect((await store().getSource('r-strict'))!.error).toBeDefined();
    await save('r-strict', deckMd('# C'), tc, 'agent'); // keeps the rejected rev 2, parse_error set
    const rejected = (await versions('r-strict')).find((v) => v.revision === 2)!;
    const res = await store().restoreVersion('r-strict', rejected.id, 3, tc.id);
    expect(res.error).toBeDefined();
    expect(res.revision).toBe(4);

    // The same content as an untouched legacy deck (no parse_error) stays valid.
    await seedDeck('r-lenient', deckMd('# A')); // the fixture loader would split `two`
    await t.current().db`UPDATE decks SET markdown = ${two}, good_markdown = ${two} WHERE slug = 'r-lenient'`;
    await save('r-lenient', deckMd('# C'), tc, 'agent');
    const legacy = (await versions('r-lenient'))[0]!;
    expect((await store().restoreVersion('r-lenient', legacy.id, 2, tc.id)).error).toBeUndefined();
    const src = (await store().getSource('r-lenient'))!;
    expect(src.markdown).toBe(two);
    expect(src.error).toBeUndefined();
  });
});

describe('routes', () => {
  it('lists, reads and restores versions, answers 404 for foreign, unknown and deleted', async () => {
    const tc = await teacher('Vera V');
    await seedDeck('rt-a', deckMd('# A'));
    await seedDeck('rt-b', deckMd('# B'));
    await save('rt-a', deckMd('# A2'), tc, 'agent');
    await save('rt-b', deckMd('# B2'), tc, 'agent');
    const [va] = await versions('rt-a');
    const [vb] = await versions('rt-b');

    const list = await json(await tc.call('GET', `${BASE}/rt-a/versions`));
    expect(list).toEqual([{ id: va!.id, revision: 1, title: 'Hist', slideCount: 1, savedAt: expect.any(String), savedBy: null, savedVia: 'teacher' }]);
    const one = await json(await tc.call('GET', `${BASE}/rt-a/versions/${va!.id}`));
    expect(one).toEqual({ ...list[0], markdown: deckMd('# A') });

    expect((await tc.call('GET', `${BASE}/rt-a/versions/${vb!.id}`)).status).toBe(404);
    expect((await tc.call('POST', `${BASE}/rt-a/versions/${vb!.id}/restore`, { revision: 2 })).status).toBe(404);
    expect((await tc.call('GET', `${BASE}/rt-a/versions/99999`)).status).toBe(404);
    expect((await tc.call('GET', `${BASE}/rt-a/versions/abc`)).status).toBe(404);
    expect((await tc.call('POST', `${BASE}/rt-a/versions/0/restore`, { revision: 2 })).status).toBe(404);
    expect((await tc.call('GET', `${BASE}/nope/versions`)).status).toBe(404);
    expect((await tc.call('POST', `${BASE}/rt-a/versions/${va!.id}/restore`, {})).status).toBe(400);

    const res = await tc.call('POST', `${BASE}/rt-a/versions/${va!.id}/restore`, { revision: 2 });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ revision: 3, title: 'Hist', slideCount: 1 });
    expect((await json(await tc.call('GET', `${BASE}/rt-a/source`))).updatedVia).toBe('teacher');

    expect((await tc.call('DELETE', `${BASE}/rt-a`)).status).toBe(204);
    expect((await tc.call('GET', `${BASE}/rt-a/versions`)).status).toBe(404);
    expect((await tc.call('GET', `${BASE}/rt-a/versions/${va!.id}`)).status).toBe(404);
    expect((await tc.call('POST', `${BASE}/rt-a/versions/${va!.id}/restore`, { revision: 3 })).status).toBe(404);
  });

  it('needs a teacher session', async () => {
    for (const [method, p] of [['GET', '/x/versions'], ['GET', '/x/versions/1'], ['POST', '/x/versions/1/restore']] as const) {
      const res = await app.request(BASE + p, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
      expect(res.status, `${method} ${p}`).toBe(401);
    }
  });

  it('puts updatedVia on the list and the source', async () => {
    const tc = await teacher();
    await seedDeck('rt-via', deckMd('# A'));
    const listed = (await json(await tc.call('GET', BASE))).decks.find((d: any) => d.slug === 'rt-via');
    expect(listed.updatedVia).toBe('teacher');
    expect((await json(await tc.call('GET', `${BASE}/rt-via/source`))).updatedVia).toBe('teacher');
  });
});

import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { createAgentToken } from '../src/lib/agent_tokens.js';
import { accessLevel, atLeast, deckAccess, deckAccessMap, mayAssign, type AccessFacts, type DeckAccess } from '../src/lib/deck_access.js';
import type { DeckSummary } from '../src/lib/api_types.js';
import { COURSE_A, COURSE_B, COURSE_OLD, TEACHER_EMAIL, assignDeck, useCourseRoster } from './course_fixtures.js';
import { seedDeck, shareDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';

// Deck access (docs/spec-ownership-public-auth.md §3.2, criteria 5 and 6).

const t = useTestDb();
const BASE = '/api/teacher/decks';
const md = (title = 'T') => `---\nmarp: true\ntitle: ${title}\n---\n\n# ${title}\n\n---\n\n# Two\n`;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pngdata')]);
const json = async (res: Response) => (await res.json()) as any;
const db = () => t.current().db;

describe('accessLevel (pure)', () => {
  const cases: [string, AccessFacts, DeckAccess | null][] = [
    ['owner', { role: 'owner', viaCourse: false, isPublic: false }, 'owner'],
    ['owner who also teaches a course with it', { role: 'owner', viaCourse: true, isPublic: false }, 'owner'],
    ['editor', { role: 'editor', viaCourse: false, isPublic: false }, 'edit'],
    ['editor via a course stays editor', { role: 'editor', viaCourse: true, isPublic: false }, 'edit'],
    ['course teacher', { role: null, viaCourse: true, isPublic: false }, 'use'],
    ['anybody on a public deck', { role: null, viaCourse: false, isPublic: true }, 'use'],
    ['public does not lower a role', { role: 'owner', viaCourse: false, isPublic: true }, 'owner'],
    ['nothing', { role: null, viaCourse: false, isPublic: false }, null],
  ];
  it.each(cases)('%s', (_name, facts, want) => expect(accessLevel(facts)).toBe(want));

  it('orders the levels and decides assigning', () => {
    expect(atLeast('owner', 'edit')).toBe(true);
    expect(atLeast('edit', 'owner')).toBe(false);
    expect(atLeast('use', 'edit')).toBe(false);
    expect(atLeast(null, 'use')).toBe(false);
    expect(mayAssign('owner', false)).toBe(true);
    expect(mayAssign('edit', false)).toBe(true);
    expect(mayAssign('use', false)).toBe(false);
    expect(mayAssign('use', true)).toBe(true);
    expect(mayAssign(null, true)).toBe(false);
  });
});

let cleanup: () => void;
let owner: TestTeacher;
let editor: TestTeacher;
let stranger: TestTeacher;
let roster: TestTeacher; // teaches COURSE_A, COURSE_B and the archived COURSE_OLD by the roster
let invited: TestTeacher; // invited to COURSE_A

beforeAll(async () => {
  cleanup = await useCourseRoster();
  owner = await signedInTeacher(db(), 'owner@example.org', 'Olga Owner');
  editor = await signedInTeacher(db(), 'editor@example.org', 'Edi Editor');
  stranger = await signedInTeacher(db(), 'stranger@example.org', 'Sven Stranger');
  roster = await signedInTeacher(db(), TEACHER_EMAIL, 'Rita Roster');
  invited = await signedInTeacher(db(), 'invited@example.org', 'Ines Invited');
});
afterAll(() => cleanup());
beforeEach(async () => {
  await db()`DELETE FROM presentations`;
  await db()`DELETE FROM course_decks`;
  await db()`DELETE FROM course_teachers`;
  await db()`INSERT INTO course_teachers (course_id, teacher_email, added_by, added_at) VALUES (${COURSE_A}, 'invited@example.org', NULL, ${new Date()})`;
});

/** A private deck of `owner`, with `editor` as editor; optionally assigned to COURSE_A. */
async function privateDeck(slug: string, opts: { assignedTo?: string; ownerOf?: TestTeacher | null } = {}) {
  await seedDeck(slug, md(slug), [{ path: 'p.png', bytes: PNG }], `F/${slug}`, opts.ownerOf === null ? null : (opts.ownerOf ?? owner).id);
  if (opts.ownerOf !== null) await shareDeck(slug, editor);
  if (opts.assignedTo) await assignDeck(db(), opts.assignedTo, slug, 1, 0);
}

const upload = (who: TestTeacher, slug: string) => {
  const form = new FormData();
  form.set('file', new File([PNG], 'x.png', { type: 'image/png' }));
  return app.request(`${BASE}/${slug}/assets`, { method: 'POST', headers: { Authorization: `Bearer ${who.token}` }, body: form });
};

type Req = [string, string, unknown?];
/** Every deck route that takes a slug, with a body that would be valid for someone with access. */
const routes = (slug: string): Req[] => [
  ['GET', `${BASE}/${slug}/source`],
  ['PUT', `${BASE}/${slug}/source`, { markdown: md('X'), revision: 1 }],
  ['GET', `${BASE}/${slug}/versions`],
  ['GET', `${BASE}/${slug}/versions/1`],
  ['POST', `${BASE}/${slug}/versions/1/restore`, { revision: 1 }],
  ['PATCH', `${BASE}/${slug}`, { title: 'New' }],
  ['DELETE', `${BASE}/${slug}`],
  ['POST', `${BASE}/${slug}/duplicate`],
  ['POST', `${BASE}/${slug}/render`, { markdown: md('X'), slide: 1 }],
  ['DELETE', `${BASE}/${slug}/assets/p.png`],
  ['GET', `${BASE}/${slug}/download.md`],
  ['GET', `${BASE}/${slug}/download.zip`],
  ['GET', `${BASE}/${slug}/print`],
  ['GET', `${BASE}/${slug}/members`],
  ['POST', `${BASE}/${slug}/members`, { email: 'editor@example.org', role: 'editor' }],
  ['DELETE', `${BASE}/${slug}/members/${editor.id}`],
  ['POST', `${BASE}/${slug}/members/transfer`, { teacherId: editor.id }],
];

describe('a teacher without access', () => {
  it('gets 404 DECK_NOT_FOUND on every deck route, exactly like an unknown deck', async () => {
    await privateDeck('pv-a');
    for (const [method, path, body] of routes('pv-a')) {
      const res = await stranger.call(method, path, body);
      expect([res.status, (await json(res)).error], `${method} ${path}`).toEqual([404, 'DECK_NOT_FOUND']);
    }
    const up = await upload(stranger, 'pv-a');
    expect([up.status, (await json(up)).error]).toEqual([404, 'DECK_NOT_FOUND']);
    // The deck is untouched.
    expect((await owner.call('GET', `${BASE}/pv-a/source`)).status).toBe(200);
    // Same answer for a slug that does not exist: nothing leaks.
    const unknown = await stranger.call('GET', `${BASE}/no-such/source`);
    expect([unknown.status, (await json(unknown)).error]).toEqual([404, 'DECK_NOT_FOUND']);
  });

  it('cannot assign, start a presentation on, or list the deck', async () => {
    await privateDeck('pv-b');
    // roster teaches COURSE_A but has no access to the deck
    const assign = await roster.call('POST', `/api/courses/${COURSE_A}/decks`, { slug: 'pv-b' });
    expect([assign.status, (await json(assign)).error]).toEqual([404, 'DECK_NOT_FOUND']);
    const adHoc = await stranger.call('POST', '/api/teacher/presentations', { deck: 'pv-b' });
    expect([adHoc.status, (await json(adHoc)).error]).toEqual([404, 'DECK_NOT_FOUND']);
    const listed = (await json(await stranger.call('GET', BASE))).decks.map((d: DeckSummary) => d.slug);
    expect(listed).not.toContain('pv-b');
  });
});

describe('owner and editor', () => {
  it('the owner may do everything, including delete', async () => {
    await privateDeck('own-a');
    const read = await owner.call('GET', `${BASE}/own-a/source`);
    expect(((await read.json()) as { access: string }).access).toBe('owner');
    expect((await owner.call('PUT', `${BASE}/own-a/source`, { markdown: md('Own'), revision: 1 })).status).toBe(200);
    expect((await owner.call('PATCH', `${BASE}/own-a`, { folder: 'G' })).status).toBe(200);
    expect((await upload(owner, 'own-a')).status).toBe(201);
    expect((await owner.call('DELETE', `${BASE}/own-a`)).status).toBe(204);
  });

  it('an editor can read, save, restore, patch and manage assets, but not delete or change members', async () => {
    await privateDeck('ed-a');
    const read = await editor.call('GET', `${BASE}/ed-a/source`);
    expect(read.status).toBe(200);
    expect(((await read.json()) as { access: string }).access).toBe('edit');
    expect((await editor.call('PUT', `${BASE}/ed-a/source`, { markdown: md('Edited'), revision: 1 })).status).toBe(200);
    expect((await editor.call('PATCH', `${BASE}/ed-a`, { folder: 'G' })).status).toBe(200);
    expect((await upload(editor, 'ed-a')).status).toBe(201);
    expect((await editor.call('DELETE', `${BASE}/ed-a/assets/p.png`)).status).toBe(204);
    expect((await editor.call('GET', `${BASE}/ed-a/versions`)).status).toBe(200);
    expect((await editor.call('GET', `${BASE}/ed-a/download.zip`)).status).toBe(200);
    for (const [method, path, body] of [
      ['DELETE', `${BASE}/ed-a`],
      ['POST', `${BASE}/ed-a/members`, { email: 'stranger@example.org', role: 'editor' }],
      ['POST', `${BASE}/ed-a/members/transfer`, { teacherId: editor.id }],
      ['DELETE', `${BASE}/ed-a/members/${owner.id}`],
    ] as Req[]) {
      const res = await editor.call(method, path, body);
      expect([res.status, (await json(res)).error], `${method} ${path}`).toEqual([403, 'DECK_FORBIDDEN']);
    }
  });
});

describe.each([
  ['a roster course teacher', () => roster],
  ['an invited course teacher', () => invited],
])('%s with the deck assigned to a live course', (_name, who) => {
  it('may read, render, print, download, present and duplicate, but not change the deck', async () => {
    await privateDeck('uc-a', { assignedTo: COURSE_A });
    const tc = who();
    expect(((await (await tc.call('GET', `${BASE}/uc-a/source`)).json()) as { access: string }).access).toBe('use');
    for (const [method, path, body] of [
      ['GET', `${BASE}/uc-a/source`],
      ['GET', `${BASE}/uc-a/print`],
      ['GET', `${BASE}/uc-a/download.md`],
      ['GET', `${BASE}/uc-a/download.zip`],
      ['GET', `${BASE}/uc-a/versions`],
      ['GET', `${BASE}/uc-a/members`],
      ['POST', `${BASE}/uc-a/render`, { markdown: md('X'), slide: 1 }],
    ] as Req[]) {
      expect((await tc.call(method, path, body)).status, `${method} ${path}`).toBe(200);
    }
    expect((await tc.call('POST', '/api/teacher/presentations', { deck: 'uc-a' })).status).toBe(201);
    for (const [method, path, body] of [
      ['PUT', `${BASE}/uc-a/source`, { markdown: md('X'), revision: 1 }],
      ['POST', `${BASE}/uc-a/versions/1/restore`, { revision: 1 }],
      ['PATCH', `${BASE}/uc-a`, { title: 'X' }],
      ['DELETE', `${BASE}/uc-a`],
      ['DELETE', `${BASE}/uc-a/assets/p.png`],
      ['POST', `${BASE}/uc-a/members`, { email: 'stranger@example.org', role: 'editor' }],
    ] as Req[]) {
      const res = await tc.call(method, path, body);
      expect([res.status, (await json(res)).error], `${method} ${path}`).toEqual([403, 'DECK_FORBIDDEN']);
    }
    expect((await upload(tc, 'uc-a')).status).toBe(403);
    // Duplicating makes the caller the owner of the copy.
    const dup = await tc.call('POST', `${BASE}/uc-a/duplicate`);
    expect(dup.status).toBe(201);
    const copy = await json(dup);
    expect(copy).toMatchObject({ access: 'owner', owner: tc.id === roster.id ? 'Rita Roster' : 'Ines Invited' });
    expect((await tc.call('PUT', `${BASE}/${copy.slug}/source`, { markdown: md('Mine'), revision: 1 })).status).toBe(200);
  });

  it('starts a course presentation', async () => {
    await privateDeck('uc-b', { assignedTo: COURSE_A });
    expect((await who().call('POST', `/api/courses/${COURSE_A}/presentations`, { slug: 'uc-b' })).status).toBe(201);
  });

  it('may unassign the deck from the course but not assign it (here or elsewhere)', async () => {
    await privateDeck('uc-c', { assignedTo: COURSE_A });
    const tc = who();
    const elsewhere = await tc.call('POST', `/api/courses/${COURSE_A}/decks`, { slug: 'uc-c' });
    expect([elsewhere.status, (await json(elsewhere)).error]).toEqual([403, 'DECK_FORBIDDEN']);
    expect((await tc.call('GET', `/api/courses/${COURSE_A}/decks`).then(json)).decks.map((d: { slug: string }) => d.slug)).toEqual(['uc-c']);
    expect((await tc.call('DELETE', `/api/courses/${COURSE_A}/decks/uc-c`)).status).toBe(204);
    // Gone from the course: no access any more.
    expect((await tc.call('GET', `${BASE}/uc-c/source`)).status).toBe(404);
  });
});

describe('course based access', () => {
  it('an archived course gives nothing', async () => {
    await privateDeck('old-a');
    await assignDeck(db(), COURSE_OLD, 'old-a', 1, 0);
    expect((await roster.call('GET', `${BASE}/old-a/source`)).status).toBe(404);
    expect((await roster.call('POST', '/api/teacher/presentations', { deck: 'old-a' })).status).toBe(404);
    expect((await json(await roster.call('GET', BASE))).decks.map((d: DeckSummary) => d.slug)).not.toContain('old-a');
  });

  it('a course the teacher does not teach gives nothing', async () => {
    await privateDeck('far-a', { assignedTo: COURSE_A });
    expect((await stranger.call('GET', `${BASE}/far-a/source`)).status).toBe(404);
  });

  it('assigning needs edit on the deck: an editor who teaches the course may, a use-only teacher may not', async () => {
    await privateDeck('as-a');
    await shareDeck('as-a', roster, 'editor');
    expect((await roster.call('POST', `/api/courses/${COURSE_B}/decks`, { slug: 'as-a' })).status).toBe(201);
    // The course detail list of a course teacher keeps showing every assigned deck.
    await privateDeck('as-b', { assignedTo: COURSE_B });
    const slugs = (await json(await roster.call('GET', `/api/courses/${COURSE_B}/decks`))).decks.map((d: { slug: string }) => d.slug);
    expect(slugs.sort()).toEqual(['as-a', 'as-b']);
    // Copying decks into another course is assigning too.
    const copy = await roster.call('POST', `/api/courses/${COURSE_B}/decks/copy`, { slugs: ['as-b'], targets: [COURSE_A] });
    expect([copy.status, (await json(copy)).error]).toEqual([403, 'DECK_FORBIDDEN']);
  });

  it('a deck without an owner fails closed: only course teachers get use, nobody gets edit or owner', async () => {
    await privateDeck('nobody', { ownerOf: null, assignedTo: COURSE_A });
    expect(await deckAccess(db(), owner.id, owner.email, 'nobody')).toBeNull();
    expect(await deckAccess(db(), roster.id, roster.email, 'nobody')).toBe('use');
    expect((await owner.call('GET', `${BASE}/nobody/source`)).status).toBe(404);
    expect((await roster.call('GET', `${BASE}/nobody/source`)).status).toBe(200);
    expect((await roster.call('PUT', `${BASE}/nobody/source`, { markdown: md('X'), revision: 1 })).status).toBe(403);
    expect((await roster.call('DELETE', `${BASE}/nobody`)).status).toBe(403);
    const mine = (await json(await roster.call('GET', BASE))).decks.find((d: DeckSummary) => d.slug === 'nobody');
    expect(mine).toMatchObject({ access: 'use', owner: null });
  });
});

describe('listing and downloads', () => {
  it('lists only decks with access, with access and owner name', async () => {
    await privateDeck('li-priv');
    await privateDeck('li-course', { assignedTo: COURSE_A });
    await privateDeck('li-mine', { ownerOf: roster });
    const list = async (who: TestTeacher) => {
      const body = await json(await who.call('GET', BASE));
      expect(typeof body.syncedAt).toBe('string');
      return Object.fromEntries(body.decks.filter((d: DeckSummary) => d.slug.startsWith('li-')).map((d: DeckSummary) => [d.slug, [d.access, d.owner]]));
    };
    expect(await list(owner)).toEqual({ 'li-priv': ['owner', 'Olga Owner'], 'li-course': ['owner', 'Olga Owner'] });
    expect(await list(editor)).toEqual({ 'li-priv': ['edit', 'Olga Owner'], 'li-course': ['edit', 'Olga Owner'], 'li-mine': ['edit', 'Rita Roster'] });
    expect(await list(stranger)).toEqual({});
    expect(await list(roster)).toEqual({ 'li-course': ['use', 'Olga Owner'], 'li-mine': ['owner', 'Rita Roster'] });
    expect(await list(invited)).toEqual({ 'li-course': ['use', 'Olga Owner'] });
  });

  it('deckAccessMap agrees with deckAccess', async () => {
    await privateDeck('mp-a', { assignedTo: COURSE_A });
    await privateDeck('mp-b');
    for (const who of [owner, editor, stranger, roster, invited]) {
      const map = await deckAccessMap(db(), who.id, who.email);
      for (const slug of ['mp-a', 'mp-b']) expect(map.get(slug) ?? null, `${who.email} ${slug}`).toBe(await deckAccess(db(), who.id, who.email, slug));
    }
  });

  it('download-all.zip holds only the decks the teacher may edit', async () => {
    await privateDeck('za-priv');
    await privateDeck('za-course', { assignedTo: COURSE_A });
    await privateDeck('za-mine', { ownerOf: roster });
    const slugsIn = async (who: TestTeacher) => {
      const res = await who.call('GET', `${BASE}/download-all.zip`);
      expect(res.status).toBe(200);
      const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
      return Object.keys(files).filter((n) => n.endsWith('/deck.md') && /\/za-/.test(n)).map((n) => /(za-[a-z]+)\/deck\.md$/.exec(n)![1]!).sort();
    };
    expect(await slugsIn(roster)).toEqual(['za-mine']);
    expect(await slugsIn(stranger)).toEqual([]);
    expect(await slugsIn(editor)).toEqual(['za-course', 'za-mine', 'za-priv']);
    expect(await slugsIn(owner)).toEqual(['za-course', 'za-priv']);
    const sample = unzipSync(new Uint8Array(await (await owner.call('GET', `${BASE}/download-all.zip`)).arrayBuffer()));
    expect(strFromU8(sample['F/za-priv/za-priv/deck.md']!)).toContain('title: za-priv');
  });
});

describe('agent tokens act as their teacher', () => {
  const agentOf = async (who: TestTeacher) => {
    const { token } = await createAgentToken(db(), who.email, 'Laptop');
    return (method: string, path: string, body?: unknown) =>
      app.request(path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
  };

  it('sees only the decks of its teacher and gets 404 for the others', async () => {
    await privateDeck('ag-priv');
    await privateDeck('ag-mine', { ownerOf: stranger });
    const asStranger = await agentOf(stranger);
    const list = (await json(await asStranger('GET', BASE))).decks.map((d: DeckSummary) => d.slug).filter((s: string) => s.startsWith('ag-'));
    expect(list).toEqual(['ag-mine']);
    expect((await asStranger('GET', `${BASE}/ag-mine/source`)).status).toBe(200);
    for (const [method, path, body] of [
      ['GET', `${BASE}/ag-priv/source`],
      ['PUT', `${BASE}/ag-priv/source`, { markdown: md('X'), revision: 1 }],
      ['POST', `${BASE}/ag-priv/render`, { markdown: md('X'), slide: 1 }],
    ] as Req[]) {
      const res = await asStranger(method, path, body);
      expect([res.status, (await json(res)).error], `${method} ${path}`).toEqual([404, 'DECK_NOT_FOUND']);
    }
    expect((await upload(stranger, 'ag-priv')).status).toBe(404);
    const asEditor = await agentOf(editor);
    expect((await asEditor('PUT', `${BASE}/ag-priv/source`, { markdown: md('Agent'), revision: 1 })).status).toBe(200);
  });

  it('never reaches a members route', async () => {
    await privateDeck('ag-mem');
    const asOwner = await agentOf(owner);
    for (const [method, path, body] of [
      ['GET', `${BASE}/ag-mem/members`],
      ['POST', `${BASE}/ag-mem/members`, { email: 'stranger@example.org', role: 'editor' }],
      ['DELETE', `${BASE}/ag-mem/members/${editor.id}`],
      ['POST', `${BASE}/ag-mem/members/transfer`, { teacherId: editor.id }],
    ] as Req[]) {
      const res = await asOwner(method, path, body);
      expect([res.status, (await json(res)).error], `${method} ${path}`).toEqual([403, 'AGENT_FORBIDDEN']);
    }
  });
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { listCourseDecks, raiseUnlockedTo } from '../src/lib/course_decks.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { visibleSlides } from '../src/lib/visibility.js';
import { JsonRosterSource, setRoster } from '../src/lib/roster/index.js';
import { ownDecks, seedDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';

const A = '0b6f2c1e-6d0a-4c43-9b5e-3f1a2d8e7c10';
const A2 = '2e7a5b10-1c3d-4e5f-8a6b-7c8d9e0f1a2b';
const FOREIGN = '5d1e9a42-8c37-4f0b-a6d2-91e4b7c3f8a5';
const OLD = 'c1d2e3f4-0000-4000-8000-000000000001';

const rosterDir = mkdtempSync(path.join(tmpdir(), 'course-decks-roster-'));
const t = useTestDb();
let teacher: TestTeacher;

const slides = (n: number) =>
  `---\nmarp: true\ntitle: Deck of ${n}\n---\n\n` + Array.from({ length: n }, (_, i) => `# S${i + 1}`).join('\n\n---\n\n') + '\n';

function course(id: string, teachers: string[], year = { id: '2099/00', startsOn: '2099-09-01', endsOn: '2100-07-01' }) {
  return { id, schoolYear: year, class: '3EHIF', subject: 'POS', name: `C ${id.slice(0, 4)}`, teachers, students: [] };
}

function put(file: string, content: unknown) {
  writeFileSync(path.join(rosterDir, file), JSON.stringify(content));
}

const base = `/api/courses/${A}/decks`;
const slugsOf = async (id = A) => (await listCourseDecks(t.current().db, id)).map((d) => d.deckSlug);

beforeAll(async () => {
  teacher = await signedInTeacher(t.current().db, 'teacher@example.org', 'T');
  await ownDecks(teacher);
  await seedDeck('one', slides(3));
  await seedDeck('two', slides(5));
  await seedDeck('three', slides(2));
  put('a.json', course(A, ['teacher@example.org']));
  put('a2.json', course(A2, ['teacher@example.org']));
  put('f.json', course(FOREIGN, ['other@example.org']));
  put('old.json', course(OLD, ['teacher@example.org'], { id: '2001/02', startsOn: '2001-09-01', endsOn: '2002-07-01' }));
  const roster = new JsonRosterSource(rosterDir);
  setRoster(roster);
  await roster.reload();
});

afterAll(() => {
  setRoster(undefined);
  rmSync(rosterDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await t.current().db`DELETE FROM course_decks`;
});

const add = (slug: string, url = base) => teacher.call('POST', url, { slug });

describe('assign and list', () => {
  it('appends decks in order with unlockedTo 0 and reports deck info', async () => {
    expect((await add('two')).status).toBe(201);
    expect((await add('one')).status).toBe(201);
    const body = await (await teacher.call('GET', base)).json();
    expect(body.decks).toEqual([
      { slug: 'two', title: 'Deck of 5', slideCount: 5, exerciseSlideCount: 0, totalSlides: 5, unlockedTo: 0, position: 1, missing: false },
      { slug: 'one', title: 'Deck of 3', slideCount: 3, exerciseSlideCount: 0, totalSlides: 3, unlockedTo: 0, position: 2, missing: false },
    ]);
  });

  it('409s on a duplicate and 404s on an unknown deck', async () => {
    await add('one');
    const dup = await add('one');
    expect(dup.status).toBe(409);
    expect(JSON.stringify(await dup.json())).toContain('ALREADY_ASSIGNED');
    const unknown = await add('nope');
    expect(unknown.status).toBe(404);
    expect(JSON.stringify(await unknown.json())).toContain('DECK_NOT_FOUND');
    expect(await slugsOf()).toEqual(['one']);
  });

  it('validates the body', async () => {
    expect((await teacher.call('POST', base, {})).status).toBe(400);
  });

  it('shows a deck that left the repo as missing', async () => {
    await t.current().db`INSERT INTO course_decks (course_id, deck_slug, position, added_at) VALUES (${A}, 'gone', 1, ${new Date()})`;
    const { decks } = await (await teacher.call('GET', base)).json();
    expect(decks[0]).toMatchObject({ slug: 'gone', title: 'gone', slideCount: 0, missing: true });
  });

  it('404s for a foreign or unknown course on every route', async () => {
    const f = `/api/courses/${FOREIGN}/decks`;
    expect((await teacher.call('GET', f)).status).toBe(404);
    expect((await add('one', f)).status).toBe(404);
    expect((await teacher.call('PUT', `${f}/order`, { slugs: [] })).status).toBe(404);
    expect((await teacher.call('PATCH', `${f}/one`, { unlockedTo: 1 })).status).toBe(404);
    expect((await teacher.call('DELETE', `${f}/one`)).status).toBe(404);
    expect((await teacher.call('POST', `${f}/copy`, { slugs: ['one'], targets: [A2] })).status).toBe(404);
    expect((await teacher.call('GET', '/api/courses/nope/decks')).status).toBe(404);
  });
});

describe('reorder', () => {
  beforeEach(async () => {
    for (const s of ['one', 'two', 'three']) await add(s);
  });

  it('sets positions 1..n', async () => {
    const res = await teacher.call('PUT', `${base}/order`, { slugs: ['three', 'one', 'two'] });
    expect(res.status).toBe(204);
    const rows = await listCourseDecks(t.current().db, A);
    expect(rows.map((r) => [r.deckSlug, r.position])).toEqual([['three', 1], ['one', 2], ['two', 3]]);
  });

  it('rejects a missing, extra, unknown or duplicate slug', async () => {
    for (const slugs of [['one', 'two'], ['one', 'two', 'three', 'four'], ['one', 'two', 'x'], ['one', 'one', 'two']]) {
      expect((await teacher.call('PUT', `${base}/order`, { slugs })).status).toBe(400);
    }
    expect(await slugsOf()).toEqual(['one', 'two', 'three']);
  });
});

describe('unlockedTo', () => {
  beforeEach(async () => {
    await add('one');
  });

  it('sets the value within 0..slideCount', async () => {
    expect((await teacher.call('PATCH', `${base}/one`, { unlockedTo: 3 })).status).toBe(200);
    expect((await listCourseDecks(t.current().db, A))[0]!.unlockedTo).toBe(3);
    expect((await teacher.call('PATCH', `${base}/one`, { unlockedTo: 0 })).status).toBe(200);
    expect((await listCourseDecks(t.current().db, A))[0]!.unlockedTo).toBe(0);
  });

  it('rejects out-of-range and non-integer values', async () => {
    for (const unlockedTo of [4, -1, 1.5, '2']) {
      expect((await teacher.call('PATCH', `${base}/one`, { unlockedTo })).status).toBe(400);
    }
  });

  it('404s for a deck that is not assigned', async () => {
    expect((await teacher.call('PATCH', `${base}/two`, { unlockedTo: 1 })).status).toBe(404);
  });
});

// unlocked_to counts slides like the presentation does: with the dashboard after every exercise slide.
describe('unlockedTo of a deck with exercises', () => {
  const ex = (n: number) => `# E${n}\n\n\`\`\`exercise\n{"type":"open","title":"E${n}","prompt":"?"}\n\`\`\``;
  const parts = ['# S1', ex(1), '# S3', ex(2), '# S5'];

  it('can be unlocked up to the last slide, and the list reports that total', async () => {
    await seedDeck('withex', `---\nmarp: true\ntitle: Ex\n---\n\n${parts.join('\n\n---\n\n')}\n`);
    const deck = (await getDeckStore().getDeck('withex'))!;
    expect(deck.slides.length).toBe(7); // 5 authored, 2 dashboards
    await add('withex');
    const item = async () => (await (await teacher.call('GET', base)).json()).decks[0];
    expect(await item()).toMatchObject({ slideCount: 5, exerciseSlideCount: 2, totalSlides: 7 });
    expect((await teacher.call('PATCH', `${base}/withex`, { unlockedTo: 8 })).status).toBe(400);
    expect((await teacher.call('PATCH', `${base}/withex`, { unlockedTo: 7 })).status).toBe(200);
    // Everything that review shows at all (exercises and dashboards stay hidden).
    const visible = visibleSlides(deck.slides.map((s) => s.kind), { mode: 'review', maxSlide: (await item()).unlockedTo });
    expect(visible).toEqual([1, 4, 7]);
    // Presenting to the end leads to the same number, never to more than the total.
    await raiseUnlockedTo(t.current().db, A, 'withex', deck.slides.length);
    expect((await item()).unlockedTo).toBe((await item()).totalSlides);
  });
});

describe('remove', () => {
  it('removes an assigned deck and 404s the second time', async () => {
    await add('one');
    expect((await teacher.call('DELETE', `${base}/one`)).status).toBe(204);
    expect(await slugsOf()).toEqual([]);
    expect((await teacher.call('DELETE', `${base}/one`)).status).toBe(404);
  });

  it('appends after the highest position once a deck was removed', async () => {
    await add('one');
    await add('two');
    await teacher.call('DELETE', `${base}/one`);
    await add('three');
    const rows = await listCourseDecks(t.current().db, A);
    expect(rows.map((r) => [r.deckSlug, r.position])).toEqual([['two', 2], ['three', 3]]);
  });
});

describe('copy', () => {
  const copy = (body: unknown) => teacher.call('POST', `${base}/copy`, body);

  beforeEach(async () => {
    await add('one');
    await add('two');
    await t.current().db`UPDATE course_decks SET unlocked_to = 2 WHERE course_id = ${A}`;
  });

  it('appends missing decks to the target, skipping existing ones, with unlockedTo 0', async () => {
    expect((await add('two', `/api/courses/${A2}/decks`)).status).toBe(201);
    const res = await copy({ slugs: ['one', 'two'], targets: [A2] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ results: [{ courseId: A2, added: ['one'], skipped: ['two'] }] });
    const rows = await listCourseDecks(t.current().db, A2);
    expect(rows.map((r) => [r.deckSlug, r.position, r.unlockedTo])).toEqual([['two', 1, 0], ['one', 2, 0]]);
  });

  it('validates the body, slugs and targets', async () => {
    expect((await copy({ slugs: [], targets: [A2] })).status).toBe(400);
    expect((await copy({ slugs: ['one'], targets: [] })).status).toBe(400);
    expect((await copy({ slugs: ['three'], targets: [A2] })).status).toBe(400);
  });

  it('rejects foreign, unknown and archived targets, naming them, and copies nothing', async () => {
    for (const bad of [FOREIGN, 'nope', OLD]) {
      const res = await copy({ slugs: ['one'], targets: [A2, bad] });
      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).toContain(bad);
    }
    expect(await slugsOf(A2)).toEqual([]);
  });

  it('allows copying from an archived course into a current one', async () => {
    await t.current().db`INSERT INTO course_decks (course_id, deck_slug, position, added_at) VALUES (${OLD}, 'three', 1, ${new Date()})`;
    const res = await teacher.call('POST', `/api/courses/${OLD}/decks/copy`, { slugs: ['three'], targets: [A] });
    expect(res.status).toBe(200);
    expect((await res.json()).results[0]).toEqual({ courseId: A, added: ['three'], skipped: [] });
  });
});

describe('archived course', () => {
  const old = `/api/courses/${OLD}/decks`;

  beforeEach(async () => {
    await t.current().db`INSERT INTO course_decks (course_id, deck_slug, position, added_at) VALUES (${OLD}, 'one', 1, ${new Date()})`;
  });

  it('can be read but not changed', async () => {
    expect((await teacher.call('GET', old)).status).toBe(200);
    const calls = [
      teacher.call('POST', old, { slug: 'two' }),
      teacher.call('PUT', `${old}/order`, { slugs: ['one'] }),
      teacher.call('PATCH', `${old}/one`, { unlockedTo: 1 }),
      teacher.call('DELETE', `${old}/one`),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(409);
      expect(JSON.stringify(await res.json())).toContain('ARCHIVED');
    }
    expect(await slugsOf(OLD)).toEqual(['one']);
  });
});

describe('raiseUnlockedTo', () => {
  it('raises but never lowers, and ignores unassigned decks', async () => {
    const db = t.current().db;
    await add('one');
    await raiseUnlockedTo(db, A, 'one', 2);
    expect((await listCourseDecks(db, A))[0]!.unlockedTo).toBe(2);
    await raiseUnlockedTo(db, A, 'one', 1);
    expect((await listCourseDecks(db, A))[0]!.unlockedTo).toBe(2);
    await db.begin((tx) => raiseUnlockedTo(tx, A, 'one', 3));
    expect((await listCourseDecks(db, A))[0]!.unlockedTo).toBe(3);
    await raiseUnlockedTo(db, A, 'two', 3);
    expect(await slugsOf()).toEqual(['one']);
  });
});

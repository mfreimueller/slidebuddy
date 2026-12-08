import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { MAX_ASSET_BYTES, getDeckStore, referencesAsset, slugFor, sniffImage, withTitle } from '../src/lib/decks/store.js';
import { COURSE_A, COURSE_OLD, useCourseRoster } from './course_fixtures.js';
import { ownDecks, seedDeck, seedLegacyDeck, shareDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb } from './helpers.js';

const t = useTestDb();
const BASE = '/api/teacher/decks';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pngdata')]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpgdata')]);
const GIF = Buffer.from('GIF89a-data');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]);
const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

const MC = '```exercise\n' + JSON.stringify({ type: 'mc', title: 'Q', question: 'Which?', options: ['a', 'b'], correctIndex: 1 }) + '\n```';
const BAD_EX = '```exercise\n{ not json\n```';
const deckMd = (...slides: string[]) => `---\nmarp: true\ntitle: Edit me\n---\n\n${slides.join('\n\n---\n\n')}\n`;

let n = 0;
async function teacher(name = 'Tina Teacher') {
  n++;
  const tc = await signedInTeacher(t.current().db, `ed${n}@example.org`, name);
  await ownDecks(tc, { takeOver: true });
  return tc;
}
const json = async (res: Response) => (await res.json()) as any;
const upload = (tc: { token: string }, slug: string, bytes: Buffer, name: string, path?: string) => {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], name));
  if (path !== undefined) form.append('path', path);
  return app.request(`${BASE}/${slug}/assets`, { method: 'POST', headers: { Authorization: `Bearer ${tc.token}` }, body: form });
};

describe('auth', () => {
  it('rejects every editing endpoint without a teacher session', async () => {
    await seedDeck('auth-d', deckMd('# A'));
    const calls: [string, string][] = [
      ['GET', '/auth-d/source'], ['PUT', '/auth-d/source'], ['POST', ''], ['PATCH', '/auth-d'], ['DELETE', '/auth-d'],
      ['POST', '/auth-d/duplicate'], ['POST', '/auth-d/render'], ['POST', '/auth-d/assets'], ['DELETE', '/auth-d/assets/x.png'],
    ];
    for (const [method, p] of calls) {
      const res = await app.request(BASE + p, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' || method === 'DELETE' ? undefined : '{}' });
      expect(res.status, `${method} ${p}`).toBe(401);
    }
  });
});

describe('list and source', () => {
  it('lists with updatedAt, updatedBy, source and folder', async () => {
    const tc = await teacher('Lia Lister');
    await seedDeck('ls-d', deckMd('# A'), [], 'POS/x');
    const created = await json(await tc.call('POST', BASE, { title: 'Listed', folder: 'POS' }));
    const list = (await json(await tc.call('GET', BASE))).decks;
    expect(list.find((d: any) => d.slug === 'ls-d')).toMatchObject({ folder: 'POS/x', source: 'import', updatedBy: null });
    expect(list.find((d: any) => d.slug === created.slug)).toMatchObject({ source: 'app', updatedBy: 'Lia Lister', folder: 'POS' });
  });

  it('returns the source with assets and 404s for an unknown or deleted deck', async () => {
    const tc = await teacher();
    await seedDeck('src-d', deckMd('# A'), [{ path: 'p.png', bytes: PNG }], 'F/src');
    const body = await json(await tc.call('GET', `${BASE}/src-d/source`));
    expect(body).toMatchObject({
      slug: 'src-d', folder: 'F/src', title: 'Edit me', revision: 1, updatedBy: null,
      assets: [{ path: 'p.png', contentType: 'image/png', size: PNG.length }],
    });
    expect(body.markdown).toBe(deckMd('# A'));
    expect(typeof body.updatedAt).toBe('string');
    expect((await tc.call('GET', `${BASE}/nope/source`)).status).toBe(404);
    expect((await tc.call('GET', `${BASE}/BAD_slug/source`)).status).toBe(404);
  });
});

describe('save source', () => {
  it('saves, bumps the revision, updates title and counts, and records the teacher', async () => {
    const tc = await teacher('Sam Saver');
    await seedDeck('sv-d', deckMd('# A'));
    const md = deckMd('# A', MC, '# C').replace('Edit me', 'New title');
    const res = await tc.call('PUT', `${BASE}/sv-d/source`, { markdown: md, revision: 1 });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ revision: 2, title: 'New title', slideCount: 3, exerciseSlideCount: 1 });
    const src = await json(await tc.call('GET', `${BASE}/sv-d/source`));
    expect(src).toMatchObject({ revision: 2, markdown: md, updatedBy: 'Sam Saver', title: 'New title' });
    // Unchanged markdown: no new revision.
    expect(await json(await tc.call('PUT', `${BASE}/sv-d/source`, { markdown: md, revision: 2 }))).toMatchObject({ revision: 2 });
  });

  it('answers 409 REVISION_CONFLICT with the current revision and who changed it', async () => {
    const a = await teacher('Ann A');
    const b = await teacher('Ben B');
    await seedDeck('cf-d', deckMd('# A'));
    await shareDeck('cf-d', a); // both may edit
    expect((await a.call('PUT', `${BASE}/cf-d/source`, { markdown: deckMd('# A1'), revision: 1 })).status).toBe(200);
    const res = await b.call('PUT', `${BASE}/cf-d/source`, { markdown: deckMd('# B1'), revision: 1 });
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: 'REVISION_CONFLICT', revision: 2, updatedBy: 'Ann A' });
    expect((await json(await b.call('GET', `${BASE}/cf-d/source`))).markdown).toBe(deckMd('# A1'));
  });

  it('stores markdown that does not render and reports the error with the slide', async () => {
    const tc = await teacher();
    await seedDeck('pe-d', deckMd('# A'));
    await getDeckStore().getDeck('pe-d'); // rendered once: the last good version stays in memory
    const bad = deckMd('# A', '# B', BAD_EX);
    const res = await tc.call('PUT', `${BASE}/pe-d/source`, { markdown: bad, revision: 1 });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ revision: 2, title: 'Edit me', slideCount: 1, error: { slide: 3 } });
    expect(body.error.message).toContain('invalid JSON');
    const src = await json(await tc.call('GET', `${BASE}/pe-d/source`));
    expect(src.markdown).toBe(bad);
    expect(src.error).toBeTruthy();
    const listed = (await json(await tc.call('GET', BASE))).decks.find((d: any) => d.slug === 'pe-d');
    expect(listed.error).toBeTruthy();
    // The deck is still served at its last good state, and a fix clears the error.
    expect((await getDeckStore().getDeck('pe-d'))?.slides).toHaveLength(1);
    const fixed = await json(await tc.call('PUT', `${BASE}/pe-d/source`, { markdown: deckMd('# A', '# B'), revision: 2 }));
    expect(fixed).toEqual({ revision: 3, title: 'Edit me', slideCount: 2, exerciseSlideCount: 0 });
    expect((await json(await tc.call('GET', BASE))).decks.find((d: any) => d.slug === 'pe-d').error).toBeUndefined();
  });

  it('validates the body and enforces the 1 MB limit', async () => {
    const tc = await teacher();
    await seedDeck('lim-d', deckMd('# A'));
    expect((await tc.call('PUT', `${BASE}/lim-d/source`, { markdown: 'x' })).status).toBe(400);
    expect((await tc.call('PUT', `${BASE}/lim-d/source`, { markdown: 'x', revision: 'one' })).status).toBe(400);
    const big = deckMd('# A') + 'x'.repeat(1024 * 1024);
    const res = await tc.call('PUT', `${BASE}/lim-d/source`, { markdown: big, revision: 1 });
    expect(res.status).toBe(413);
    expect((await json(res)).error).toBe('PAYLOAD_TOO_LARGE');
    expect((await tc.call('PUT', `${BASE}/missing/source`, { markdown: 'x', revision: 1 })).status).toBe(404);
  });
});

describe('create, patch, delete, duplicate', () => {
  it('creates from the template with a slug from folder and title, unique on collisions', async () => {
    const tc = await teacher('Cleo Creator');
    const res = await tc.call('POST', BASE, { title: 'Einführung Größe', folder: 'POS/3xHIF' });
    expect(res.status).toBe(201);
    const deck = await json(res);
    expect(deck).toMatchObject({
      slug: 'pos-3xhif-einfuehrung-groesse', folder: 'POS/3xHIF', title: 'Einführung Größe',
      slideCount: 2, exerciseSlideCount: 0, revision: 1, source: 'app', updatedBy: 'Cleo Creator',
    });
    const src = await json(await tc.call('GET', `${BASE}/${deck.slug}/source`));
    expect(src.markdown).toContain('Erster Punkt');
    expect(src.markdown).toContain('<!-- _class: lead -->');
    expect((await getDeckStore().getDeck(deck.slug))?.slides).toHaveLength(2);
    const again = await json(await tc.call('POST', BASE, { title: 'Einführung Größe', folder: 'POS/3xHIF' }));
    expect(again.slug).toBe('pos-3xhif-einfuehrung-groesse-2');
    const third = await json(await tc.call('POST', BASE, { title: 'Einführung Größe', folder: 'POS/3xHIF' }));
    expect(third.slug).toBe('pos-3xhif-einfuehrung-groesse-3');
  });

  it('keeps a deleted deck\'s slug reserved, handles odd titles and validates input', async () => {
    const tc = await teacher();
    const first = await json(await tc.call('POST', BASE, { title: 'Reserved', folder: '' }));
    expect(first.slug).toBe('reserved');
    expect((await tc.call('DELETE', `${BASE}/reserved`)).status).toBe(204);
    expect((await json(await tc.call('POST', BASE, { title: 'Reserved', folder: '' }))).slug).toBe('reserved-2');
    const quoted = await json(await tc.call('POST', BASE, { title: 'Say "hi": a # b', folder: '/x/' }));
    expect(quoted).toMatchObject({ title: 'Say ”hi”: a # b', folder: 'x', slideCount: 2 });
    const emoji = await json(await tc.call('POST', BASE, { title: '日本語', folder: '' }));
    expect(emoji.slug).toBe('deck');
    expect((await tc.call('POST', BASE, { title: '   ', folder: '' })).status).toBe(400);
    expect((await tc.call('POST', BASE, { title: 'a\nb', folder: '' })).status).toBe(400);
    expect((await tc.call('POST', BASE, { title: 'x', folder: '../etc' })).status).toBe(400);
    expect((await tc.call('POST', BASE, {})).status).toBe(400);
  });

  it('patches the folder without a revision and the title with one (slug stays)', async () => {
    const tc = await teacher('Pat Patcher');
    await seedDeck('pt-d', deckMd('# A'), [], 'old');
    let res = await tc.call('PATCH', `${BASE}/pt-d`, { folder: 'new/place' });
    expect(await json(res)).toMatchObject({ slug: 'pt-d', folder: 'new/place', revision: 1, updatedBy: 'Pat Patcher' });
    res = await tc.call('PATCH', `${BASE}/pt-d`, { title: 'Renamed' });
    expect(await json(res)).toMatchObject({ slug: 'pt-d', title: 'Renamed', revision: 2, folder: 'new/place', slideCount: 1 });
    expect((await json(await tc.call('GET', `${BASE}/pt-d/source`))).markdown).toContain('title: "Renamed"');
    expect((await tc.call('PATCH', `${BASE}/pt-d`, {})).status).toBe(400);
    expect((await tc.call('PATCH', `${BASE}/nope`, { title: 'x' })).status).toBe(404);
  });

  it('soft deletes: gone from list and routes, but the row stays', async () => {
    const tc = await teacher();
    await seedDeck('del-d', deckMd('# A'));
    expect((await tc.call('DELETE', `${BASE}/del-d`)).status).toBe(204);
    expect((await json(await tc.call('GET', BASE))).decks.map((d: any) => d.slug)).not.toContain('del-d');
    expect((await tc.call('GET', `${BASE}/del-d/source`)).status).toBe(404);
    expect((await tc.call('DELETE', `${BASE}/del-d`)).status).toBe(404);
    const rows = await t.current().db<{ deletedAt: Date | null }[]>`SELECT deleted_at AS deletedAt FROM decks WHERE slug = 'del-d'`;
    expect(rows[0]!.deletedAt).not.toBeNull();
  });

  it('duplicates with assets as "Kopie von …"', async () => {
    const tc = await teacher('Dora Dup');
    await seedDeck('dup-d', deckMd('# A', '# B'), [{ path: 'images/p.png', bytes: PNG }], 'Fold');
    const res = await tc.call('POST', `${BASE}/dup-d/duplicate`);
    expect(res.status).toBe(201);
    const copy = await json(res);
    expect(copy).toMatchObject({ slug: 'dup-d-kopie', title: 'Kopie von Edit me', folder: 'Fold', slideCount: 2, source: 'app', revision: 1, updatedBy: 'Dora Dup' });
    const src = await json(await tc.call('GET', `${BASE}/dup-d-kopie/source`));
    expect(src.assets).toEqual([{ path: 'images/p.png', contentType: 'image/png', size: PNG.length }]);
    expect(src.markdown).toContain('title: "Kopie von Edit me"');
    expect((await json(await tc.call('POST', `${BASE}/dup-d/duplicate`))).slug).toBe('dup-d-kopie-2');
    expect((await tc.call('POST', `${BASE}/nope/duplicate`)).status).toBe(404);
  });
});

describe('delete while in use', () => {
  const cleanup: (() => void)[] = [];
  afterAll(() => cleanup.forEach((f) => f()));

  it('is refused (409 DECK_IN_USE) for a current course, allowed for an archived one', async () => {
    cleanup.push(await useCourseRoster());
    const tc = await teacher();
    const db = t.current().db;
    await seedDeck('use-now', deckMd('# A'));
    await seedDeck('use-old', deckMd('# A'));
    await db`INSERT INTO course_decks (course_id, deck_slug, position, added_at) VALUES (${COURSE_A}, 'use-now', 1, ${new Date()})`;
    await db`INSERT INTO course_decks (course_id, deck_slug, position, added_at) VALUES (${COURSE_OLD}, 'use-old', 1, ${new Date()})`;
    const res = await tc.call('DELETE', `${BASE}/use-now`);
    expect(res.status).toBe(409);
    expect((await json(res)).error).toBe('DECK_IN_USE');
    expect((await json(await tc.call('GET', `${BASE}/use-now/source`))).slug).toBe('use-now');
    expect((await tc.call('DELETE', `${BASE}/use-old`)).status).toBe(204);
    await db`DELETE FROM course_decks WHERE deck_slug = 'use-now'`;
    expect((await tc.call('DELETE', `${BASE}/use-now`)).status).toBe(204);
  });
});

describe('render one slide', () => {
  const render = (tc: { call: (m: string, p: string, b?: unknown) => Promise<Response> }, markdown: string, slide: number) =>
    tc.call('POST', `${BASE}/rd-d/render`, { markdown, slide });

  it('renders an authoring slide, mapping around the inserted dashboards', async () => {
    const tc = await teacher();
    await seedDeck('rd-d', deckMd('# A'));
    const md = deckMd('# One', MC, '# Three\n\n![x](images/p.png)');
    const first = await json(await render(tc, md, 1));
    expect(first).toMatchObject({ kind: 'slide', exercises: [], errors: [] });
    expect(first.html).toContain('One');
    expect(first.css).toContain('section');
    const ex = await json(await render(tc, md, 2));
    expect(ex.kind).toBe('exercise');
    expect(ex.exercises).toMatchObject([{ type: 'mc', correctIndex: 1, question: 'Which?' }]);
    expect(ex.exercises[0].id).toMatch(/^[0-9a-f]{12}$/);
    // Authoring slide 3 follows the (inserted) dashboard slide.
    const third = await json(await render(tc, md, 3));
    expect(third.kind).toBe('slide');
    expect(third.html).toContain('Three');
    expect(third.html).toContain('/api/decks/rd-d/assets/images/p.png');
  });

  it('applies front matter and does not write anything', async () => {
    const tc = await teacher();
    await seedDeck('rd-d', deckMd('# A'));
    const before = await json(await tc.call('GET', `${BASE}/rd-d/source`));
    const md = '---\nmarp: true\nclass: lead\n---\n\n# Hi\n';
    expect((await json(await render(tc, md, 1))).html).toContain('class="lead"');
    expect(await json(await tc.call('GET', `${BASE}/rd-d/source`))).toEqual(before);
  });

  it('maps exercise errors to their authoring slide and still renders the others', async () => {
    const tc = await teacher();
    await seedDeck('rd-d', deckMd('# A'));
    const bad2 = '```exercise\n' + JSON.stringify({ type: 'mc', title: 'Q', question: 'x', options: ['a'], correctIndex: 5 }) + '\n```';
    const md = deckMd('# One', BAD_EX, '# Three', bad2);
    const three = await json(await render(tc, md, 3));
    expect(three.html).toContain('Three');
    expect(three.errors.map((e: any) => e.slide)).toEqual([2, 4]);
    expect(three.errors[0].message).toContain('invalid JSON');
    const broken = await json(await render(tc, md, 2));
    expect(broken).toMatchObject({ html: '', kind: 'slide', exercises: [] });
    expect(broken.errors).toHaveLength(2);
  });

  it('ignores separators inside code fences and validates the request', async () => {
    const tc = await teacher();
    await seedDeck('rd-d', deckMd('# A'));
    const md = deckMd('# One\n\n```md\n---\n```', BAD_EX);
    const res = await json(await render(tc, md, 1));
    expect(res.html).toContain('One');
    expect(res.errors.map((e: any) => e.slide)).toEqual([2]);
    expect((await render(tc, deckMd('# A'), 5)).status).toBe(400);
    expect((await render(tc, deckMd('# A'), 0)).status).toBe(400);
    expect((await tc.call('POST', `${BASE}/nope/render`, { markdown: 'x', slide: 1 })).status).toBe(404);
  });
});

describe('assets', () => {
  it('uploads with a default path, sniffs the type and suffixes collisions', async () => {
    const tc = await teacher();
    await seedDeck('as-d', deckMd('# A'));
    const first = await upload(tc, 'as-d', PNG, 'Mein Bild (1).PNG');
    expect(first.status).toBe(201);
    expect(await json(first)).toEqual({ path: 'images/Mein-Bild-1.png', contentType: 'image/png', size: PNG.length });
    expect(await json(await upload(tc, 'as-d', PNG, 'Mein Bild (1).PNG'))).toMatchObject({ path: 'images/Mein-Bild-1-2.png' });
    expect(await json(await upload(tc, 'as-d', JPG, 'photo.png'))).toMatchObject({ path: 'images/photo.jpg', contentType: 'image/jpeg' });
    expect(await json(await upload(tc, 'as-d', GIF, 'a.gif'))).toMatchObject({ contentType: 'image/gif' });
    expect(await json(await upload(tc, 'as-d', WEBP, 'a.webp'))).toMatchObject({ contentType: 'image/webp' });
    expect(await json(await upload(tc, 'as-d', SVG, 'ä ö.svg'))).toMatchObject({ path: 'images/ae-oe.svg', contentType: 'image/svg+xml' });
    const served = await app.request('/api/decks/as-d/assets/images/Mein-Bild-1.png');
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/png');
    expect(served.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(served.headers.get('Content-Security-Policy')).toBeNull();
    const src = await json(await tc.call('GET', `${BASE}/as-d/source`));
    expect(src.assets.map((a: any) => a.path)).toContain('images/photo.jpg');
  });

  it('serves svg sandboxed', async () => {
    const tc = await teacher();
    await seedDeck('svg-d', deckMd('# A'));
    await upload(tc, 'svg-d', SVG, 'logo.svg');
    const res = await app.request('/api/decks/svg-d/assets/images/logo.svg');
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(res.headers.get('Content-Security-Policy')).toBe('sandbox');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const snap = await getDeckStore().snapshot('svg-d');
    const s = await app.request(`/api/decks/svg-d/s/${snap}/assets/images/logo.svg`);
    expect(s.headers.get('Content-Security-Policy')).toBe('sandbox');
  });

  it('honours an explicit path, rejects a type/extension mismatch and odd paths', async () => {
    const tc = await teacher();
    await seedDeck('ap-d', deckMd('# A'));
    expect(await json(await upload(tc, 'ap-d', PNG, 'x.png', 'puml/person.png'))).toMatchObject({ path: 'puml/person.png' });
    expect(await json(await upload(tc, 'ap-d', PNG, 'x.png', './puml/person.png'))).toMatchObject({ path: 'puml/person-2.png' });
    const mismatch = await upload(tc, 'ap-d', PNG, 'x.jpg', 'a.jpg');
    expect(mismatch.status).toBe(400);
    expect((await json(mismatch)).error).toBe('ASSET_TYPE_MISMATCH');
    for (const p of ['../a.png', '.hidden/a.png', 'a.pdf', '/abs.png', 'a//b.png', 'deck.md']) {
      expect((await upload(tc, 'ap-d', PNG, 'x.png', p)).status, p).toBe(400);
    }
  });

  it('rejects non-images, empty files, missing files, too large files and unknown decks', async () => {
    const tc = await teacher();
    await seedDeck('lm-d', deckMd('# A'));
    const text = await upload(tc, 'lm-d', Buffer.from('hello world'), 'a.png');
    expect(text.status).toBe(415);
    expect((await json(text)).error).toBe('UNSUPPORTED_ASSET');
    expect((await upload(tc, 'lm-d', Buffer.from('<html><svg></svg></html>'), 'a.svg')).status).toBe(415);
    expect((await upload(tc, 'lm-d', Buffer.alloc(0), 'a.png')).status).toBe(400);
    expect((await app.request(`${BASE}/lm-d/assets`, { method: 'POST', headers: { Authorization: `Bearer ${tc.token}` }, body: new FormData() })).status).toBe(400);
    const big = Buffer.concat([PNG, Buffer.alloc(MAX_ASSET_BYTES)]);
    const res = await upload(tc, 'lm-d', big, 'big.png');
    expect(res.status).toBe(413);
    expect((await json(res)).error).toBe('ASSET_TOO_LARGE');
    const exact = Buffer.concat([PNG, Buffer.alloc(MAX_ASSET_BYTES - PNG.length)]);
    expect((await upload(tc, 'lm-d', exact, 'exact.png')).status).toBe(201);
    expect((await upload(tc, 'nope', PNG, 'a.png')).status).toBe(404);
  });

  it('deletes an asset unless the markdown still references it', async () => {
    const tc = await teacher();
    await seedDeck('rm-d', deckMd('# A\n\n![x](images/used.png)'));
    await upload(tc, 'rm-d', PNG, 'used.png');
    await upload(tc, 'rm-d', PNG, 'unused.png');
    const blocked = await tc.call('DELETE', `${BASE}/rm-d/assets/images/used.png`);
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error).toBe('ASSET_IN_USE');
    expect((await tc.call('DELETE', `${BASE}/rm-d/assets/images/unused.png`)).status).toBe(204);
    expect((await app.request('/api/decks/rm-d/assets/images/unused.png')).status).toBe(404);
    expect((await app.request('/api/decks/rm-d/assets/images/used.png')).status).toBe(200);
    expect((await tc.call('DELETE', `${BASE}/rm-d/assets/images/unused.png`)).status).toBe(404);
    expect((await tc.call('DELETE', `${BASE}/nope/assets/images/used.png`)).status).toBe(404);
    // Once the markdown drops the reference, the image can go.
    await tc.call('PUT', `${BASE}/rm-d/source`, { markdown: deckMd('# A'), revision: 1 });
    expect((await tc.call('DELETE', `${BASE}/rm-d/assets/images/used.png`)).status).toBe(204);
  });
});

describe('pure helpers', () => {
  it('slugFor', () => {
    expect(slugFor('POS/3xHIF', 'Übung 1: SQL & Co.')).toBe('pos-3xhif-uebung-1-sql-co');
    expect(slugFor('', '!!!')).toBe('deck');
    expect(slugFor('a'.repeat(100), 'b').length).toBeLessThanOrEqual(74);
    expect(slugFor('café', 'x')).toBe('cafe-x');
  });

  it('sniffImage', () => {
    expect(sniffImage(PNG)?.contentType).toBe('image/png');
    expect(sniffImage(Buffer.from('﻿  <svg viewBox="0 0 1 1"/>'))?.contentType).toBe('image/svg+xml');
    expect(sniffImage(Buffer.from('<!-- c --><svg/>'))?.contentType).toBe('image/svg+xml');
    // Graphviz writes its comments after the DOCTYPE
    const graphviz = [
      '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"',
      ' "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
      '<!-- Generated by graphviz version 15.1.0 (20260618.0150)',
      ' -->',
      '<!-- Title: g Pages: 1 -->',
      '<svg width="62pt" height="44pt">',
    ].join('\n');
    expect(sniffImage(Buffer.from(graphviz))?.contentType).toBe('image/svg+xml');
    // DOCTYPE with an internal subset (e.g. Illustrator entities)
    expect(sniffImage(Buffer.from('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x" [<!ENTITY ns "y">]><svg/>'))?.contentType).toBe('image/svg+xml');
    expect(sniffImage(Buffer.from('<!DOCTYPE html><!-- c --><html><svg/></html>'))).toBeNull();
    expect(sniffImage(Buffer.from('MZ binary'))).toBeNull();
    expect(sniffImage(Buffer.alloc(0))).toBeNull();
  });

  it('referencesAsset matches whole paths only', () => {
    expect(referencesAsset('![a](images/a.png)', 'images/a.png')).toBe(true);
    expect(referencesAsset('![a](./a.png)', 'a.png')).toBe(true);
    expect(referencesAsset('![bg](my%20pic.png)', 'my pic.png')).toBe(true);
    expect(referencesAsset('![a](images/a.png.bak)', 'images/a.png')).toBe(false);
    expect(referencesAsset('![a](x/images/a.png)', 'images/a.png')).toBe(false);
    expect(referencesAsset('![a](images/a.png2)', 'images/a.png')).toBe(false);
  });

  it('withTitle replaces, adds or creates the front matter title', () => {
    expect(withTitle('---\nmarp: true\ntitle: Old\n---\n\n# H\n', 'New')).toBe('---\nmarp: true\ntitle: "New"\n---\n\n# H\n');
    expect(withTitle('---\nmarp: true\n---\n\n# H\n', 'New')).toBe('---\nmarp: true\ntitle: "New"\n---\n\n# H\n');
    expect(withTitle('# H\n', 'N$&')).toBe('---\nmarp: true\ntitle: "N$&"\n---\n\n# H\n');
  });
});

describe('deck list course usage', () => {
  const cleanup: (() => void)[] = [];
  afterAll(() => cleanup.forEach((f) => f()));

  it('counts only courses of non-archived school years', async () => {
    cleanup.push(await useCourseRoster());
    const tc = await teacher();
    const db = t.current().db;
    await seedDeck('cnt-now', deckMd('# A'));
    await seedDeck('cnt-old', deckMd('# A'));
    await seedDeck('cnt-none', deckMd('# A'));
    await db`INSERT INTO course_decks (course_id, deck_slug, position, added_at) VALUES (${COURSE_A}, 'cnt-now', 1, ${new Date()})`;
    await db`INSERT INTO course_decks (course_id, deck_slug, position, added_at) VALUES (${COURSE_OLD}, 'cnt-old', 1, ${new Date()})`;
    const { decks } = await json(await tc.call('GET', BASE));
    const courses = (slug: string) => decks.find((d: { slug: string }) => d.slug === slug).courses;
    expect(courses('cnt-now')).toBe(1);
    expect(courses('cnt-old')).toBe(0);
    expect(courses('cnt-none')).toBe(0);
    await db`DELETE FROM course_decks WHERE deck_slug IN ('cnt-now', 'cnt-old')`;
  });
});

describe('one exercise per slide', () => {
  const MC2 = '```exercise\n' + JSON.stringify({ type: 'mc', title: 'Q2', question: 'Which two?', options: ['a', 'b'], correctIndex: 0 }) + '\n```';

  it('saving stores a slide with two exercises but reports the error on that slide', async () => {
    const tc = await teacher();
    await seedDeck('oe-save', deckMd('# A'));
    const md = deckMd('# A', `## Quiz\n\n${MC}\n\n${MC2}`);
    const body = await json(await tc.call('PUT', `${BASE}/oe-save/source`, { markdown: md, revision: 1 }));
    expect(body).toMatchObject({ revision: 2, slideCount: 1, error: { slide: 2, message: 'Slide 2: only one exercise per slide (found 2).' } });
    expect((await json(await tc.call('GET', `${BASE}/oe-save/source`))).markdown).toBe(md);
    expect((await getDeckStore().getSummary('oe-save'))?.error).toBe('Slide 2: only one exercise per slide (found 2).');
    // the last good version keeps being served, in review (getDeck) as well as when presenting (snapshot)
    const served = async () => (await getDeckStore().getDeck('oe-save'))?.slides.map((s) => s.kind);
    expect(await served()).toEqual(['slide']);
    const snapshot = await getDeckStore().getSnapshot(await getDeckStore().snapshot('oe-save'));
    expect(snapshot?.slides.map((s) => s.kind)).toEqual(['slide']);
    // neither renaming nor duplicating clears the error
    const renamed = await json(await tc.call('PATCH', `${BASE}/oe-save`, { title: 'Renamed' }));
    expect(renamed.error).toContain('only one exercise per slide');
    expect(await served()).toEqual(['slide']);
    const copy = await json(await tc.call('POST', `${BASE}/oe-save/duplicate`));
    expect(copy.error).toContain('only one exercise per slide');
  });

  it('the editor preview reports it, blanks that slide and renders the others', async () => {
    const tc = await teacher();
    await seedDeck('oe-prev', deckMd('# A'));
    const md = deckMd('# One', `${MC}\n\n${MC2}`, '# Three');
    const three = await json(await tc.call('POST', `${BASE}/oe-prev/render`, { markdown: md, slide: 3 }));
    expect(three.html).toContain('Three');
    expect(three.errors).toEqual([{ slide: 2, message: 'Slide 2: only one exercise per slide (found 2).' }]);
    const two = await json(await tc.call('POST', `${BASE}/oe-prev/render`, { markdown: md, slide: 2 }));
    expect(two).toMatchObject({ html: '', kind: 'slide', exercises: [] });
  });

  it('renaming or duplicating an untouched legacy deck keeps it valid', async () => {
    const tc = await teacher();
    const legacy = deckMd('# A', `## Quiz\n\n${MC}\n\n${MC2}`);
    await seedLegacyDeck('oe-legacy', legacy);
    expect((await getDeckStore().getSummary('oe-legacy'))?.error).toBeUndefined();
    const copy = await json(await tc.call('POST', `${BASE}/oe-legacy/duplicate`));
    expect(copy.error).toBeUndefined();
    expect(copy).toMatchObject({ slideCount: 2, exerciseSlideCount: 1 });
    const renamed = await json(await tc.call('PATCH', `${BASE}/oe-legacy`, { title: 'Renamed' }));
    expect(renamed.error).toBeUndefined();
    expect(renamed.title).toBe('Renamed');
    expect((await getDeckStore().getDeck('oe-legacy'))?.slides.find((s) => s.kind === 'exercise')?.exercises).toHaveLength(2);
  });

  it('a snapshot with several exercises on a slide still renders (reading stays lenient)', async () => {
    await seedDeck('oe-snap', deckMd('# A'));
    const id = await getDeckStore().createSnapshotFromFiles('oe-snap', deckMd('# A', `${MC}\n\n${MC2}`), []);
    const deck = await getDeckStore().getSnapshot(id);
    expect(deck?.slides.map((s) => s.kind)).toEqual(['slide', 'exercise', 'dashboard']);
    expect(deck?.slides[1]!.exercises).toHaveLength(2);
  });
});

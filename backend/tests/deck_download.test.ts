import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { markdownForPath } from '../src/lib/decks/download.js';
import { readFolder } from '../src/lib/decks/import.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { ownDecks, seedDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb } from './helpers.js';

const t = useTestDb();
const BASE = '/api/teacher/decks';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pngdata')]);
const md = (title: string, extra = '') => `---\nmarp: true\ntitle: ${title}\n${extra}---\n\n# ${title}\n\n---\n\n![x](images/p.png)\n`;
const THEME = '/* @theme dl-theme */\nsection { color: red; }\n';

async function teacher() {
  const tc = await signedInTeacher(t.current().db, 'dl@example.org', 'Dora Download');
  await ownDecks(tc, { takeOver: true });
  return tc;
}
const unzip = async (res: Response) => unzipSync(new Uint8Array(await res.arrayBuffer()));

describe('deck downloads', () => {
  it('require a teacher session', async () => {
    await seedDeck('dl-auth', md('A'));
    for (const p of ['/dl-auth/download.md', '/dl-auth/download.zip', '/download-all.zip']) {
      expect((await app.request(BASE + p)).status, p).toBe(401);
    }
  });

  it('downloads the current markdown as an attachment', async () => {
    const tc = await teacher();
    await seedDeck('dl-md', md('Plain'));
    const res = await tc.call('GET', `${BASE}/dl-md/download.md`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="dl-md.md"');
    expect(res.headers.get('Content-Type')).toContain('text/markdown');
    expect(await res.text()).toBe(md('Plain'));
    expect((await tc.call('GET', `${BASE}/nope/download.md`)).status).toBe(404);
    expect((await tc.call('GET', `${BASE}/nope/download.zip`)).status).toBe(404);
  });

  it('downloads a deck zip with deck.md and the assets', async () => {
    const tc = await teacher();
    await seedDeck('dl-zip', md('Zipped'), [{ path: 'images/p.png', bytes: PNG }, { path: 'top.png', bytes: PNG }], 'POS/x');
    const res = await tc.call('GET', `${BASE}/dl-zip/download.zip`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="dl-zip.zip"');
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    const files = await unzip(res);
    expect(Object.keys(files).sort()).toEqual(['dl-zip/deck.md', 'dl-zip/images/p.png', 'dl-zip/top.png']);
    expect(strFromU8(files['dl-zip/deck.md']!)).toBe(md('Zipped'));
    expect(Buffer.from(files['dl-zip/images/p.png']!).equals(PNG)).toBe(true);
  });

  it('downloads all non-deleted decks with themes and re-imports to the same slugs', async () => {
    const tc = await teacher();
    await getDeckStore().upsertTheme('dl-theme', THEME);
    await seedDeck('all-a', md('Alpha'), [{ path: 'images/p.png', bytes: PNG }], 'POS/3x');
    await seedDeck('all-b', md('Beta', 'slug: all-b\n'), [], '');
    await seedDeck('all-gone', md('Gone'), [], 'POS/3x');
    await getDeckStore().softDeleteDeck('all-gone');
    const res = await tc.call('GET', `${BASE}/download-all.zip`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="slidebuddy-decks-\d{4}-\d{2}-\d{2}\.zip"$/);
    const files = await unzip(res);
    const names = Object.keys(files);
    expect(names).toContain('themes/dl-theme.css');
    expect(names).toContain('POS/3x/all-a/deck.md');
    expect(names).toContain('POS/3x/all-a/images/p.png');
    expect(names).toContain('all-b/deck.md');
    expect(names.some((n) => n.includes('all-gone'))).toBe(false);
    expect(strFromU8(files['themes/dl-theme.css']!)).toBe(THEME);
    expect(Buffer.from(files['POS/3x/all-a/images/p.png']!).equals(PNG)).toBe(true);

    // Unpacked, the import tool reads the same slugs back.
    const dir = mkdtempSync(path.join(tmpdir(), 'dl-roundtrip-'));
    for (const [name, bytes] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), bytes);
    }
    const found = readFolder(dir);
    expect(found.errors).toEqual([]);
    expect(found.themes.map((x) => x.name)).toContain('dl-theme');
    expect(found.decks.map((d) => d.slug)).toEqual(expect.arrayContaining(['all-a', 'all-b']));
    expect(found.decks.filter((d) => d.slug.startsWith('all-')).map((d) => [d.slug, d.folder]).sort()).toEqual([['all-a', 'POS/3x'], ['all-b', '']]);
    expect(found.decks.find((d) => d.slug === 'all-a')!.assets.map((a) => a.path)).toEqual(['images/p.png']);
  });
});

describe('markdownForPath', () => {
  it('keeps the markdown when the path gives the slug', () => {
    expect(markdownForPath('a-b', 'a-b', md('X'))).toBe(md('X'));
    expect(markdownForPath('a', 'z/q', md('X', 'slug: a\n'))).toBe(md('X', 'slug: a\n'));
  });
  it('adds or replaces the slug line otherwise', () => {
    expect(markdownForPath('a', 'z/a', md('X'))).toBe(md('X').replace('marp: true\n', 'slug: a\nmarp: true\n'));
    expect(markdownForPath('a', 'z/a', md('X', 'slug: other\n'))).toBe(md('X', 'slug: a\n'));
    expect(markdownForPath('a', 'z/a', '# No front matter\n')).toBe('---\nslug: a\n---\n\n# No front matter\n');
  });
});

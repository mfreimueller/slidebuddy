import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { assetContentType } from '../src/lib/decks/assets.js';
import { DECK_FILE, assignSlugs, frontMatterSlug, skippedDir } from '../src/lib/decks/discover.js';
import { parentFolder } from '../src/lib/decks/import.js';
import { splitExerciseSlides } from '../src/lib/decks/split_exercises.js';
import { getDb } from '../src/db/connection.js';
import { getDeckStore, type DeckAssetInput } from '../src/lib/decks/store.js';

// DB fixture loader for the tests: reads a deck folder (the layout of the decks repository) and writes
// it through the store's write API, the way the import tool does.

export const FIXTURE_DECKS = path.resolve(import.meta.dirname, '../fixtures/decks');

/** Folders below `root` (relative, `/`-separated) that hold a deck.md. */
function deckFolders(root: string, rel = ''): string[] {
  const entries = readdirSync(path.join(root, rel), { withFileTypes: true });
  const found = entries.some((e) => e.isFile() && e.name === DECK_FILE) ? [rel] : [];
  for (const e of entries) if (e.isDirectory() && !skippedDir(e.name)) found.push(...deckFolders(root, rel ? `${rel}/${e.name}` : e.name));
  return found.sort();
}

/** Servable files of a deck folder, not descending into folders that are decks of their own. */
function assetsOf(root: string, folder: string, rel = ''): DeckAssetInput[] {
  const out: DeckAssetInput[] = [];
  const dir = path.join(root, folder, rel);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!skippedDir(e.name) && !statSafe(path.join(dir, e.name, DECK_FILE))) out.push(...assetsOf(root, folder, p));
    } else if (e.isFile() && assetContentType(p)) {
      out.push({ path: p, bytes: readFileSync(path.join(dir, e.name)) });
    }
  }
  return out;
}

const statSafe = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Imports every theme (`<root>/<themesDir>/*.css`) and deck (any folder with a deck.md) below `root`. Returns the slugs. */
export async function loadDeckFolder(root: string, themesDir = 'themes'): Promise<string[]> {
  const store = getDeckStore();
  const themesPath = path.join(root, themesDir);
  if (statSync(themesPath, { throwIfNoEntry: false })?.isDirectory()) {
    for (const f of readdirSync(themesPath).filter((n) => n.endsWith('.css')).sort()) {
      const css = readFileSync(path.join(themesPath, f), 'utf8');
      await store.upsertTheme(/@theme\s+(\S+)/.exec(css)?.[1] ?? f.replace(/\.css$/, ''), css);
    }
  }
  const folders = deckFolders(root);
  const sources = folders.map((folder) => ({ folder, markdown: readFileSync(path.join(root, folder, DECK_FILE), 'utf8') }));
  const slugs: string[] = [];
  for (const [i, a] of assignSlugs(sources.map((s) => ({ path: s.folder, fmSlug: frontMatterSlug(s.markdown) }))).entries()) {
    if (a.error) continue;
    const { folder } = sources[i]!;
    // Like the import tool: one exercise per slide.
    const markdown = splitExerciseSlides(sources[i]!.markdown).markdown;
    await store.upsertDeckFromFiles({ slug: a.slug, folder: parentFolder(folder), markdown, assets: assetsOf(root, folder), source: 'import' });
    slugs.push(a.slug);
  }
  return slugs;
}

/** Stores one deck written inline (a slide with several exercises is split like an import does; use seedLegacyDeck for old content). */
export async function seedDeck(slug: string, markdown: string, assets: DeckAssetInput[] = [], folder = `decks/${slug}`) {
  return getDeckStore().upsertDeckFromFiles({ slug, folder, markdown: splitExerciseSlides(markdown).markdown, assets, source: 'import' });
}

/**
 * Stores a deck exactly as written, also with several exercises on a slide: the old content that
 * snapshots and presentations from before "one exercise per slide" still have. Writes bypass the strict
 * check (reading stays lenient), so this is how tests cover k > 1.
 */
export async function seedLegacyDeck(slug: string, markdown: string, assets: DeckAssetInput[] = [], folder = `decks/${slug}`) {
  const res = await getDeckStore().upsertDeckFromFiles({ slug, folder, markdown: splitExerciseSlides(markdown).markdown, assets, source: 'import' });
  await getDb()`UPDATE decks SET markdown = ${markdown}, good_markdown = ${markdown} WHERE slug = ${slug}`;
  return res;
}

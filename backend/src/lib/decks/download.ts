import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { deriveSlug, frontMatterSlug } from './discover.js';
import type { DeckExport, DeckStore } from './store.js';

// Downloads of decks as a safety net (docs/spec-deck-editor.md §7). A zip has the layout the import tool
// reads (`<folder>/<slug>/deck.md`, assets next to it, `themes/<name>.css`), so it can be unpacked into a
// git checkout and re-imported.

type Entry = { path: string; bytes: Uint8Array; store: boolean };

const ALREADY_COMPRESSED = /\.(png|jpe?g|gif|webp)$/i;
const MAX_NAME = 120;

/** A file name for `Content-Disposition`: the slug only holds a-z, 0-9 and -. */
export const safeFileName = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, MAX_NAME);

/**
 * The markdown as it goes into a zip at `dirPath`. The import tool derives a slug from the folder path unless the
 * front matter has `slug:`; where that would give another slug than the deck has, the zip's copy states it.
 */
export function markdownForPath(slug: string, dirPath: string, markdown: string): string {
  if ((frontMatterSlug(markdown) ?? deriveSlug(dirPath)) === slug) return markdown;
  const line = `slug: ${slug}`;
  const fm = /^(﻿?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/.exec(markdown);
  if (!fm) return `---\n${line}\n---\n\n${markdown}`;
  const body = /^slug:[ \t]*.*$/m.test(fm[2]!) ? fm[2]!.replace(/^slug:[ \t]*.*$/m, line) : `${line}\n${fm[2]}`;
  return fm[1] + body + fm[3] + markdown.slice(fm[0].length);
}

const deckEntries = (deck: DeckExport, dir: string): Entry[] => [
  { path: `${dir}/deck.md`, bytes: Buffer.from(markdownForPath(deck.slug, dir, deck.markdown)), store: false },
  ...deck.assets.map((a) => ({ path: `${dir}/${a.path}`, bytes: a.bytes, store: ALREADY_COMPRESSED.test(a.path) })),
];

/** Pushes entries into a streaming zip; `next` yields the entries of one deck at a time so memory stays bounded. */
function zipStream(produce: (add: (e: Entry) => void) => Promise<void>): ReadableStream<Uint8Array> {
  let zip: Zip;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      zip = new Zip((err, chunk, final) => {
        if (err) return controller.error(err);
        controller.enqueue(chunk);
        if (final) controller.close();
      });
      try {
        await produce((e) => {
          const file = e.store ? new ZipPassThrough(e.path) : new ZipDeflate(e.path, { level: 6 });
          zip.add(file);
          file.push(e.bytes, true);
        });
        zip.end();
      } catch (err) {
        controller.error(err);
      }
    },
    cancel() {
      zip?.terminate();
    },
  });
}

/** One deck as `<slug>/deck.md` plus its assets. */
export function deckZip(deck: DeckExport): ReadableStream<Uint8Array> {
  return zipStream(async (add) => deckEntries(deck, deck.slug).forEach(add));
}

/** Every non-deleted deck (only `onlySlugs` when given) as `<folder>/<slug>/deck.md` plus assets, and the themes as `themes/<name>.css`. */
export function allDecksZip(store: DeckStore, onlySlugs?: ReadonlySet<string>): ReadableStream<Uint8Array> {
  return zipStream(async (add) => {
    for (const t of await store.exportThemes()) add({ path: `themes/${safeFileName(t.name)}.css`, bytes: Buffer.from(t.css), store: false });
    for (const slug of await store.listSlugs()) {
      if (onlySlugs && !onlySlugs.has(slug)) continue;
      const deck = await store.exportDeck(slug);
      if (!deck) continue; // deleted meanwhile
      const dir = deck.folder ? `${deck.folder}/${slug}` : slug;
      deckEntries(deck, dir).forEach(add);
    }
  });
}

import { realpath, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

// Serves files from decks/<slug>/ only. Every check is on the resolved real path, so
// `..`, encoded dots and symlinks that point elsewhere all end up as "not found".

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

export const SLUG_PATTERN = /^[a-z0-9-]+$/;

function inside(root: string, file: string): boolean {
  return file.startsWith(root + path.sep);
}

/** Content type of a servable asset path, or null for anything that must never be served (syntax checks only, no disk access). */
export function assetContentType(slug: string, rel: string): string | null {
  if (!SLUG_PATTERN.test(slug) || rel.includes('\0') || rel.includes('\\') || path.isAbsolute(rel)) return null;
  const segments = rel.split('/');
  // Dotfiles and dot-directories (.git, .env, ...) are never served; this also covers `.` and `..`.
  if (segments.some((s) => s === '' || s.startsWith('.'))) return null;
  if (rel === 'deck.md') return null;
  return TYPES[path.extname(rel).toLowerCase()] ?? null;
}

export interface DeckAsset {
  body: Buffer;
  contentType: string;
}

/** `rel` is the already URL-decoded path below the deck folder. Returns null for anything not servable. */
export async function readDeckAsset(decksDir: string, slug: string, rel: string): Promise<DeckAsset | null> {
  const contentType = assetContentType(slug, rel);
  if (!contentType) return null;

  try {
    const decksRoot = await realpath(path.resolve(decksDir, 'decks'));
    const deckRoot = await realpath(path.join(decksRoot, slug));
    if (!inside(decksRoot, deckRoot)) return null;
    const file = await realpath(path.resolve(deckRoot, rel));
    if (!inside(deckRoot, file)) return null;
    if (!(await stat(file)).isFile()) return null;
    return { body: await readFile(file), contentType };
  } catch {
    return null;
  }
}

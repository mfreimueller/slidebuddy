import { realpath, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

// Serves files from one deck folder only. Every check is on the resolved real path, so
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
export function assetContentType(rel: string): string | null {
  if (rel.includes('\0') || rel.includes('\\') || path.isAbsolute(rel)) return null;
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

/** `folder` is the deck's folder relative to `decksDir`; `rel` the already URL-decoded path below it. Returns null for anything not servable. */
export async function readDeckAsset(decksDir: string, folder: string, rel: string): Promise<DeckAsset | null> {
  const contentType = assetContentType(rel);
  if (!contentType) return null;

  try {
    const decksRoot = await realpath(path.resolve(decksDir));
    const deckRoot = await realpath(path.join(decksRoot, folder));
    if (!inside(decksRoot, deckRoot)) return null;
    const file = await realpath(path.resolve(deckRoot, rel));
    if (!inside(deckRoot, file)) return null;
    if (!(await stat(file)).isFile()) return null;
    return { body: await readFile(file), contentType };
  } catch {
    return null;
  }
}

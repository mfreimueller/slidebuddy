import path from 'node:path';

// Path rules for deck assets: what may be served, and as which content type. The bytes live in the
// database (deck_blobs), so `..` and symlinks cannot reach anything; the syntax checks keep odd paths out anyway.

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

export const SLUG_PATTERN = /^[a-z0-9-]+$/;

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
  /** sha256 of the bytes (hex); the asset routes use it as the ETag. */
  sha256: string;
}

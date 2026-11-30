import { createHash } from 'node:crypto';

// Hashing shared by the deck store and the split migration (docs/spec-student-followup.md §2): a snapshot
// is identified by `(deck, hash)`, so both must compute the very same value.

export const sha256 = (...parts: (string | Buffer)[]): string => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p).update('\0');
  return h.digest('hex');
};

export const canonicalAssets = (assets: Record<string, string>): string =>
  JSON.stringify(Object.keys(assets).sort().map((k) => [k, assets[k]]));

/** Names with the hash of each CSS (ordered by name): a cheap way to see whether any theme changed. */
export const themesStamp = (rows: { name: string; h: string }[]): string => sha256(...rows.flatMap((s) => [s.name, s.h]));

/** The hash a snapshot is stored under. */
export const snapshotHash = (markdown: string, assets: Record<string, string>, stamp: string): string =>
  sha256(markdown, canonicalAssets(assets), stamp);

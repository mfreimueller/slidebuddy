import { SLUG_PATTERN } from './assets.js';

// Pure helpers for the nested deck layout: which folders are decks, and which slug each one gets.
// A deck is any folder with a `deck.md`. The slug comes from `slug:` in the front matter, or from the folder path.

export const DECK_FILE = 'deck.md';

/** Folders that never hold decks: hidden ones (.git, .claude, ...) and dependencies. */
export function skippedDir(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules';
}

/** The folder of a repo-relative file path (as `git ls-tree` prints it) if it is a deck.md outside skipped folders, else null. */
export function deckFolderOf(file: string): string | null {
  const parts = file.split('/');
  if (parts.pop() !== DECK_FILE) return null;
  if (parts.some(skippedDir)) return null;
  return parts.join('/');
}

/** The `slug:` value of the front matter, or undefined when absent or empty. Not validated. */
export function frontMatterSlug(markdown: string): string | undefined {
  const fm = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown);
  if (!fm) return undefined;
  const line = /^slug:[ \t]*(.*?)[ \t]*$/m.exec(fm[1]!);
  let value = line?.[1] ?? '';
  const quoted = /^(['"])(.*)\1/.exec(value);
  value = quoted ? quoted[2]! : value.replace(/[ \t]+#.*$/, '');
  return value.trim() || undefined;
}

/** Slug from the folder path: `decks/` prefix dropped (legacy layout), lowercase, `_`/spaces/separators to `-`, the rest outside a-z0-9- removed. */
export function deriveSlug(folder: string): string {
  const rel = folder.startsWith('decks/') ? folder.slice('decks/'.length) : folder;
  return rel
    .toLowerCase()
    .replace(/[_\s/]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
}

export interface SlugInput {
  /** Folder relative to the repo root, `/`-separated. */
  path: string;
  /** Value of `slug:` in the front matter, if any. */
  fmSlug?: string;
}

export interface SlugAssignment {
  path: string;
  slug: string;
  /** Set when the deck must not be served: invalid or duplicate slug. */
  error?: string;
}

/** Gives every deck its slug and flags invalid and duplicate ones (all duplicates, none is preferred). */
export function assignSlugs(inputs: SlugInput[]): SlugAssignment[] {
  const out: SlugAssignment[] = inputs.map(({ path, fmSlug }) => {
    const derived = deriveSlug(path);
    if (fmSlug !== undefined) {
      if (!SLUG_PATTERN.test(fmSlug)) {
        return { path, slug: derived || path, error: `Invalid slug "${fmSlug}" in the front matter (allowed: a-z, 0-9 and -).` };
      }
      return { path, slug: fmSlug };
    }
    if (!SLUG_PATTERN.test(derived)) {
      return { path, slug: path || DECK_FILE, error: 'No slug can be derived from the folder name. Add `slug:` to the front matter.' };
    }
    return { path, slug: derived };
  });
  const bySlug = new Map<string, SlugAssignment[]>();
  for (const a of out) if (!a.error) bySlug.set(a.slug, [...(bySlug.get(a.slug) ?? []), a]);
  for (const group of bySlug.values()) {
    if (group.length < 2) continue;
    for (const a of group) {
      const others = group.filter((o) => o !== a).map((o) => o.path || '.');
      a.error = `slug ${a.slug} also used by ${others.join(', ')}. Give one of them a different slug: in its front matter.`;
    }
  }
  return out;
}

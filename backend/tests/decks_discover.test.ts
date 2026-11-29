import { describe, expect, it } from 'vitest';
import { assignSlugs, deckFolderOf, deriveSlug, frontMatterSlug, skippedDir } from '../src/lib/decks/discover.js';

// The pure discovery rules the import tool uses (docs/spec-deck-editor.md §6).

describe('discovery helpers', () => {
  it('finds deck.md at any depth and skips hidden and dependency folders', () => {
    expect(deckFolderOf('POS/3xHIF/06_TDD/deck.md')).toBe('POS/3xHIF/06_TDD');
    expect(deckFolderOf('deck.md')).toBe('');
    expect(deckFolderOf('POS/notes.md')).toBeNull();
    expect(deckFolderOf('.claude/x/deck.md')).toBeNull();
    expect(deckFolderOf('node_modules/x/deck.md')).toBeNull();
    expect(skippedDir('.git')).toBe(true);
    expect(skippedDir('POS')).toBe(false);
  });

  it('derives the slug from the folder path, dropping the legacy decks/ prefix', () => {
    expect(deriveSlug('decks/06-tdd-first')).toBe('06-tdd-first');
    expect(deriveSlug('POS/3xHIF/06_TDD_FIRST')).toBe('pos-3xhif-06-tdd-first');
  });

  it('prefers a front-matter slug and flags an invalid one', () => {
    expect(frontMatterSlug('---\nslug: "my-deck" # note\n---\n# x')).toBe('my-deck');
    expect(frontMatterSlug('# no front matter')).toBeUndefined();
    const [ok, bad] = assignSlugs([
      { path: 'a/b', fmSlug: 'custom' },
      { path: 'c', fmSlug: 'Bad Slug' },
    ]);
    expect(ok).toMatchObject({ slug: 'custom' });
    expect(ok!.error).toBeUndefined();
    expect(bad!.error).toContain('Invalid slug');
  });

  it('flags every duplicate slug', () => {
    const out = assignSlugs([{ path: 'a/x' }, { path: 'b/x', fmSlug: 'a-x' }, { path: 'c' }]);
    expect(out[0]!.error).toContain('also used by b/x');
    expect(out[1]!.error).toContain('also used by a/x');
    expect(out[2]!.error).toBeUndefined();
  });
});

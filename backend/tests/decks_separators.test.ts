import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDeck } from '../src/lib/decks/parse.js';
import { slideRanges } from '../src/lib/decks/separators.js';

const count = (s: string) => slideRanges(s.split('\n')).length;

describe('slideRanges: setext underline vs separator (Marp rules)', () => {
  it('does not split on --- directly under a paragraph line', () => {
    expect(count('text\n---\nB')).toBe(1);
    expect(count('a\nb\n---\nB')).toBe(1);
    expect(count('![a](b.png)\n---\nB')).toBe(1);
    expect(count('a\n--- \nB')).toBe(1);
  });

  it('splits on --- under blocks that are not paragraphs', () => {
    expect(count('## H\n---\nB')).toBe(2);
    expect(count('- a\n---\nB')).toBe(2);
    expect(count('1. a\n---\nB')).toBe(2);
    expect(count('- a\n  b\n---\nB')).toBe(2);
    expect(count('> a\n---\nB')).toBe(2);
    expect(count('```\ncode\n```\n---\nB')).toBe(2);
    expect(count('<!-- c -->\n---\nB')).toBe(2);
    expect(count('<!--\nc\n-->\n---\nB')).toBe(2);
    expect(count('| a | b |\n|---|---|\n| 1 | 2 |\n---\nB')).toBe(2);
    expect(count('    code\n---\nB')).toBe(2);
    expect(count('Title\n=====\n---\nB')).toBe(2);
    expect(count('a\n\n---\nB')).toBe(2);
    expect(count('---\nB')).toBe(2);
  });

  it('splits on *** and ___ and spaced rules even right under a paragraph', () => {
    expect(count('a\n***\nB')).toBe(2);
    expect(count('a\n___\nB')).toBe(2);
    expect(count('a\n- - -\nB')).toBe(2);
    expect(count('***\n---\nB')).toBe(3);
  });

  it('does not split inside an HTML block', () => {
    expect(count('<div>\nx\n</div>\n---\nB')).toBe(1);
    expect(count('<div>\nx\n\n---\n\n</div>')).toBe(2);
  });

  it('treats an indented --- under a paragraph as text', () => {
    expect(count('a\n    ---\nB')).toBe(1);
  });

  it('skips front matter and ignores separators inside code fences', () => {
    expect(slideRanges('---\nmarp: true\n---\n# A\n\n---\n\n# B'.split('\n'))).toEqual([[3, 5], [6, 8]]);
    expect(count('# A\n\n```md\n\n---\n\n```\n\n---\n\n# B')).toBe(2);
  });
});

describe('slideRanges agrees with Marp (parseDeck)', () => {
  const FM = '---\nmarp: true\ntheme: default\n---\n\n';
  const render = (md: string) =>
    parseDeck({ slug: 'demo', markdown: md, themes: [], assetBase: '/a', version: 'v1' }).slides.filter((s) => s.kind !== 'dashboard').length;

  const inline = [
    '# A\n\n---\n\n# B',
    'text\n---\nB',
    '## H\n---\nB',
    '- a\n---\nB\n\n***\n\nC',
    '1. a\n---\nB',
    '> a\n---\nB',
    '```\ncode\n```\n---\nB',
    '```\n---\n```\n\n# B',
    '<!-- c -->\n---\nB',
    '<!--\nc\n-->\n---\nB',
    '| a | b |\n|---|---|\n| 1 | 2 |\n---\nB',
    'Title\n=====\n---\nB',
    'a\n***\nB\n___\nC\n- - -\nD',
    '<div>\nx\n</div>\n---\nB',
    '<div>\nx\n\n---\n\n</div>',
    'a\n    ---\nB',
    '# A\n\n---\n\n---\n\n# C',
  ];

  it.each(inline.map((m, i) => [i, m] as const))('inline deck %i', (_i, md) => {
    expect(slideRanges((FM + md).split('\n')).length).toBe(render(FM + md));
  });

  it('every fixture deck', () => {
    const root = resolve(import.meta.dirname, '../fixtures/decks');
    const files = readdirRec(root).filter((f) => f.endsWith('deck.md'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const md = readFileSync(f, 'utf8');
      const themes = readdirRec(root).filter((t) => t.endsWith('.css')).map((t) => readFileSync(t, 'utf8'));
      const n = parseDeck({ slug: 'demo', markdown: md, themes, assetBase: '/a', version: 'v1' }).slides.filter((s) => s.kind !== 'dashboard').length;
      expect(slideRanges(md.split('\n')).length, f).toBe(n);
    }
  });
});

function readdirRec(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = resolve(dir, n);
    return statSync(p).isDirectory() ? readdirRec(p) : [p];
  });
}

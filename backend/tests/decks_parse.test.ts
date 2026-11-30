import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DeckError, parseDeck } from '../src/lib/decks/parse.js';

const FIXTURES = resolve(import.meta.dirname, '../fixtures/decks');
const THEME = '/* @theme tiny */\n@import "default";\nsection { color: rgb(1, 2, 3); }';

const mc = (q = 'Pick one') =>
  JSON.stringify({ type: 'mc', title: 'T', question: q, options: ['a', 'b'], correctIndex: 1 });

function deck(markdown: string, extra: { themes?: string[] } = {}) {
  return parseDeck({
    slug: 'demo',
    markdown,
    themes: extra.themes ?? [THEME],
    assetBase: '/api/decks/demo/assets',
    version: 'v1',
  });
}

const fenced = (json: string) => '```exercise\n' + json + '\n```';

describe('parseDeck', () => {
  it('splits slides and numbers them from 1', () => {
    const d = deck('---\nmarp: true\ntheme: tiny\n---\n\n# One\n\n---\n\n# Two\n\n---\n\n# Three');
    expect(d.slides.map((s) => [s.index, s.kind])).toEqual([
      [1, 'slide'],
      [2, 'slide'],
      [3, 'slide'],
    ]);
    expect(d.slides[1]!.html).toContain('Two');
    expect(d.slides[1]!.html).not.toContain('Three');
    expect(d.version).toBe('v1');
  });

  it('takes the title from front matter, else from the first heading, else the slug', () => {
    expect(deck('---\ntitle: "From FM"\n---\n\n# Heading').title).toBe('From FM');
    expect(deck('Intro text\n\n---\n\n## Real *title*').title).toBe('Real title');
    expect(deck('no heading at all').title).toBe('demo');
  });

  it('applies the registered theme to the css', () => {
    const d = deck('---\ntheme: tiny\n---\n\n# Hi');
    expect(d.css).toContain('rgb(1, 2, 3)');
  });

  it('rejects a broken theme', () => {
    expect(() => deck('# Hi', { themes: ['section { }'] })).toThrow(DeckError);
  });

  it('turns exercise fences into mount points and inserts a dashboard slide after them', () => {
    const d = deck(`# A\n\n---\n\n## Quick\n\n${fenced(mc('q1'))}\n\n${fenced(mc('q2'))}\n\n---\n\n# After`);
    expect(d.slides.map((s) => s.kind)).toEqual(['slide', 'exercise', 'dashboard', 'slide']);
    expect(d.slides.map((s) => s.index)).toEqual([1, 2, 3, 4]);
    const ex = d.slides[1]!;
    expect(ex.html).toContain('<div data-exercise="0"></div>');
    expect(ex.html).toContain('<div data-exercise="1"></div>');
    expect(ex.html).not.toContain('Pick one');
    expect(ex.exercises.map((e) => (e.type === 'mc' ? e.question : ''))).toEqual(['q1', 'q2']);
    expect(d.slides[2]).toMatchObject({ html: '', exercises: [] });
  });

  it('leaves other code fences alone', () => {
    const d = deck('# A\n\n```java\nint x = 1;\n```');
    expect(d.slides[0]!.kind).toBe('slide');
    expect(d.slides[0]!.html).toContain('int');
    expect(d.slides[0]!.html).not.toContain('data-exercise');
  });

  it('gives exercises deterministic ids that change with the content', () => {
    const md = `# A\n\n---\n\n${fenced(mc('q1'))}`;
    const a = deck(md).slides[1]!.exercises[0]!;
    const b = deck(md).slides[1]!.exercises[0]!;
    expect(a.id).toMatch(/^[0-9a-f]{12}$/);
    expect(b.id).toBe(a.id);
    expect(deck(md.replace('q1', 'q2')).slides[1]!.exercises[0]!.id).not.toBe(a.id);
    // Key order in the JSON must not matter.
    const reordered = JSON.stringify({ correctIndex: 1, options: ['a', 'b'], question: 'q1', title: 'T', type: 'mc' });
    expect(deck(`# A\n\n---\n\n${fenced(reordered)}`).slides[1]!.exercises[0]!.id).toBe(a.id);
  });

  it('fills schema defaults into the exercise', () => {
    const d = deck(fenced(JSON.stringify({ type: 'text', title: 'T', prompt: 'p', accepted: ['x'] })));
    expect(d.slides[0]!.exercises[0]).toMatchObject({ type: 'text', caseSensitive: false });
  });

  it('rejects invalid JSON, naming the slide', () => {
    const err = catchError(() => deck(`# A\n\n---\n\n# B\n\n---\n\n${fenced('{ nope')}`));
    expect(err).toBeInstanceOf(DeckError);
    expect(err.message).toMatch(/^Slide 3, exercise 1: invalid JSON/);
    expect((err as DeckError).slide).toBe(3);
  });

  it('rejects a schema violation, naming slide and field', () => {
    const bad = JSON.stringify({ type: 'mc', title: 'T', question: 'q', options: ['a', 'b'], correctIndex: 5 });
    const err = catchError(() => deck(`# A\n\n---\n\n${fenced(mc())}\n\n${fenced(bad)}`));
    expect(err.message).toMatch(/^Slide 2, exercise 2: correctIndex/);
  });

  describe('maxExercisesPerSlide (strict mode for writes)', () => {
    const strict = (markdown: string) =>
      parseDeck({ slug: 'demo', markdown, themes: [THEME], assetBase: '/a', version: 'v1', maxExercisesPerSlide: 1 });
    const two = `# A\n\n---\n\n${fenced(mc('q1'))}\n\n${fenced(mc('q2'))}\n\n${fenced(mc('q3'))}`;

    it('rejects a slide with several exercises, naming the slide and the count', () => {
      const err = catchError(() => strict(two));
      expect(err).toBeInstanceOf(DeckError);
      expect(err.message).toBe('Slide 2: only one exercise per slide (found 3).');
      expect((err as DeckError).slide).toBe(2);
    });

    it('reports the count before an invalid block is looked at', () => {
      const err = catchError(() => strict(`${fenced('{ nope')}\n\n${fenced(mc())}`));
      expect(err.message).toBe('Slide 1: only one exercise per slide (found 2).');
    });

    it('accepts one exercise per slide, however many slides', () => {
      const d = strict(`${fenced(mc('a'))}\n\n---\n\n${fenced(mc('b'))}`);
      expect(d.slides.map((s) => s.kind)).toEqual(['exercise', 'dashboard', 'exercise', 'dashboard']);
    });

    it('stays lenient without the option: several exercises still render', () => {
      expect(deck(two).slides[1]!.exercises).toHaveLength(3);
    });
  });

  it('rewrites relative image sources and css urls, but not absolute ones', () => {
    const d = deck(
      '![](images/x.png)\n\n![](./y.png)\n\n![](https://example.com/z.png)\n\n![](/abs.png)\n\n![](data:image/png;base64,AAAA)\n\n---\n\n![bg](bg.jpg)'
    );
    const html = d.slides.map((s) => s.html).join('\n');
    expect(html).toContain('src="/api/decks/demo/assets/images/x.png"');
    expect(html).toContain('src="/api/decks/demo/assets/y.png"');
    expect(html).toContain('src="https://example.com/z.png"');
    expect(html).toContain('src="/abs.png"');
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).toContain('/api/decks/demo/assets/bg.jpg');
    expect(html).not.toMatch(/["(;]bg\.jpg/);
  });

});

describe('pilot fixture', () => {
  const read = (p: string) => readFileSync(resolve(FIXTURES, p), 'utf8');
  const d = parseDeck({
    slug: '06-tdd-first',
    markdown: read('decks/06-tdd-first/deck.md'),
    themes: [read('themes/spengergasse.css')],
    assetBase: '/api/decks/06-tdd-first/assets',
    version: 'fixture',
  });

  it('parses with the Spengergasse theme', () => {
    expect(d.title).toBe('06 - TDD, FIRST');
    expect(d.css).toContain('--spg-red');
    expect(d.slides.at(-1)!.kind).toBe('slide');
  });

  it('has two exercise slides, each followed by a dashboard', () => {
    const kinds = d.slides.map((s) => s.kind);
    expect(kinds.filter((k) => k === 'exercise')).toHaveLength(2);
    d.slides.forEach((s, i) => {
      if (s.kind === 'exercise') expect(d.slides[i + 1]!.kind).toBe('dashboard');
    });
    const types = d.slides.filter((s) => s.kind === 'exercise').map((s) => s.exercises.map((e) => e.type));
    expect(types).toEqual([
      ['mc', 'parsons'],
      ['mc', 'text'],
    ]);
  });

  it('points the meme at the asset route', () => {
    expect(d.slides.map((s) => s.html).join('')).toContain('/api/decks/06-tdd-first/assets/meme.jpg');
  });
});

function catchError(fn: () => unknown): Error {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected an error');
}

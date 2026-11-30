import { describe, expect, it } from 'vitest';
import { parseDeck, type SlideKind } from '../src/lib/decks/parse.js';
import { slideNumberMapper, splitExerciseSlides } from '../src/lib/decks/split_exercises.js';

const mc = (q: string) => JSON.stringify({ type: 'mc', title: 'T', question: q, options: ['a', 'b'], correctIndex: 1 });
const fence = (q: string, ticks = '```') => `${ticks}exercise\n${mc(q)}\n${ticks}`;
const FM = '---\nmarp: true\ntheme: default\n---\n\n';

function render(markdown: string) {
  return parseDeck({ slug: 'd', markdown, themes: [], assetBase: '/a', version: 'v' });
}

describe('splitExerciseSlides', () => {
  it('returns the very same markdown when no slide has more than one exercise', () => {
    const md = `${FM}# A\n\n${fence('one')}\n\n---\n\n# B\n\ntext\n`;
    const r = splitExerciseSlides(md);
    expect(r.markdown).toBe(md);
    expect(r.slidesSplit).toBe(0);
    expect(r.parts).toEqual([1, 1]);
  });

  it('splits k exercises into k slides and repeats the first heading and the slide-local directives', () => {
    const md = `${FM}<!-- _class: lead -->\n\n## Quiz\n\n<!-- speaker note -->\n\n${fence('q1')}\n\nbetween\n\n${fence('q2')}\n\n${fence('q3')}\n\nafter\n`;
    const r = splitExerciseSlides(md);
    expect(r.slidesSplit).toBe(1);
    expect(r.parts).toEqual([3]);
    expect(r.markdown).toBe(
      `${FM}<!-- _class: lead -->\n\n## Quiz\n\n<!-- speaker note -->\n\n${fence('q1')}\n\n---\n\n` +
        `<!-- _class: lead -->\n\n## Quiz\n\nbetween\n\n${fence('q2')}\n\n---\n\n` +
        `<!-- _class: lead -->\n\n## Quiz\n\n${fence('q3')}\n\nafter\n`
    );
    const deck = render(r.markdown);
    expect(deck.slides.map((s) => s.kind)).toEqual(['exercise', 'dashboard', 'exercise', 'dashboard', 'exercise', 'dashboard']);
    expect(deck.slides.filter((s) => s.kind === 'exercise').every((s) => s.exercises.length === 1)).toBe(true);
  });

  it('is idempotent', () => {
    const md = `${FM}## Quiz\n\n${fence('q1')}\n\n${fence('q2')}\n`;
    const once = splitExerciseSlides(md);
    const twice = splitExerciseSlides(once.markdown);
    expect(twice.markdown).toBe(once.markdown);
    expect(twice.slidesSplit).toBe(0);
  });

  it('leaves other slides and the front matter byte-identical', () => {
    const before = `${FM}# Intro\n\ntext   \n\n---\n\n`;
    const after = `\n---\n\n# Last\n`;
    const md = `${before}## Q\n\n${fence('a')}\n\n${fence('b')}\n${after}`;
    const out = splitExerciseSlides(md).markdown;
    expect(out.startsWith(before)).toBe(true);
    expect(out.endsWith(after)).toBe(true);
  });

  it('splits only top-level fences: tilde and longer fences count, nested and indented ones do not', () => {
    const tilde = `~~~exercise\n${mc('t')}\n~~~`;
    const long = fence('l', '````');
    expect(splitExerciseSlides(`## A\n\n${tilde}\n\n${long}\n`).parts).toEqual([2]);
    // an exercise fence inside a longer outer fence is just text
    const outer = '````md\n' + fence('inner') + '\n````';
    expect(splitExerciseSlides(`## A\n\n${outer}\n\n${fence('real')}\n`).parts).toEqual([1]);
    // indented four spaces: code block, not a fence
    expect(splitExerciseSlides(`## A\n\n    \`\`\`exercise\n\n${fence('x')}\n`).parts).toEqual([1]);
    // other info strings are no exercises; the info string is trimmed
    expect(splitExerciseSlides(`## A\n\n\`\`\`js\ncode\n\`\`\`\n\n\`\`\`exercise extra\n{}\n\`\`\`\n\n${fence('x')}\n`).parts).toEqual([1]);
    expect(splitExerciseSlides(`## A\n\n\`\`\`exercise  \n${mc('p')}\n\`\`\`\n\n${fence('x')}\n`).parts).toEqual([2]);
  });

  it('keeps non-exercise code fences with the content around them', () => {
    const md = `## A\n\n${fence('a')}\n\n\`\`\`js\nconst x = 1;\n---\n\`\`\`\n\n${fence('b')}\n`;
    const r = splitExerciseSlides(md);
    expect(r.parts).toEqual([2]);
    expect(r.markdown).toContain('## A\n\n```js\nconst x = 1;\n---\n```\n\n```exercise');
  });

  it('does not repeat a heading that comes after the first exercise, nor mixed note/directive comments', () => {
    const md = `<!--\n_class: lead\nnote to self\n-->\n\n${fence('a')}\n\n## Late\n\n${fence('b')}\n`;
    const r = splitExerciseSlides(md);
    expect(r.parts).toEqual([2]);
    expect(r.markdown.match(/## Late/g)).toHaveLength(1);
    expect(r.markdown.match(/note to self/g)).toHaveLength(1);
  });

  it('keeps CRLF line endings, also in the lines it adds', () => {
    const md = `${FM}## Quiz\n\n${fence('a')}\n\n${fence('b')}\n`.replace(/\n/g, '\r\n');
    const out = splitExerciseSlides(md).markdown;
    expect(out.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(out).toContain('\r\n---\r\n\r\n## Quiz\r\n');
    expect(splitExerciseSlides(out).markdown).toBe(out);
    expect(render(out).slides.filter((s) => s.kind === 'exercise')).toHaveLength(2);
  });

  it('splits a slide without a heading', () => {
    const r = splitExerciseSlides(`${fence('a')}\n\n${fence('b')}\n`);
    expect(r.parts).toEqual([2]);
    expect(render(r.markdown).slides.filter((s) => s.kind === 'exercise')).toHaveLength(2);
  });

  it('works on several slides of one deck and reports the number of slides split', () => {
    const md = `# T\n\n---\n\n## A\n\n${fence('a1')}\n\n${fence('a2')}\n\n---\n\n## B\n\n${fence('b')}\n\n---\n\n## C\n\n${fence('c1')}\n\n${fence('c2')}\n`;
    const r = splitExerciseSlides(md);
    expect(r.slidesSplit).toBe(2);
    expect(r.parts).toEqual([1, 2, 1, 2]);
    const kinds = render(r.markdown).slides.map((s) => s.kind);
    expect(kinds).toEqual(['slide', 'exercise', 'dashboard', 'exercise', 'dashboard', 'exercise', 'dashboard', 'exercise', 'dashboard', 'exercise', 'dashboard']);
  });
});

describe('slideNumberMapper', () => {
  const oldKinds: SlideKind[] = ['slide', 'exercise', 'dashboard', 'exercise', 'dashboard', 'slide'];

  it('maps old rendered slide numbers to new ones; a split exercise or its dashboard maps to the last successor', () => {
    // authoring slides: plain, exercise split in 3, exercise (kept), plain
    const map = slideNumberMapper(oldKinds, [1, 3, 1, 1]);
    expect(map(0)).toBe(0);
    expect(map(1)).toBe(1);
    expect(map(2)).toBe(7); // exercise slide -> its last successor (the 3rd dashboard)
    expect(map(3)).toBe(7);
    expect(map(4)).toBe(8);
    expect(map(5)).toBe(9);
    expect(map(6)).toBe(10);
  });

  it('is the identity when nothing was split, and shifts numbers past the end', () => {
    const id = slideNumberMapper(oldKinds, [1, 1, 1, 1]);
    for (let i = 0; i <= 6; i++) expect(id(i)).toBe(i);
    expect(slideNumberMapper(oldKinds, [1, 3, 1, 1])(8)).toBe(12);
  });

  it('throws when the authoring slides do not match', () => {
    expect(() => slideNumberMapper(oldKinds, [1, 1])).toThrow();
  });
});

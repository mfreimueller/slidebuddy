import type { Exercise } from '../exercises.js';
import { DeckError, parseDeck, type SlideKind } from './parse.js';

// Preview of one authoring slide for the editor (docs/spec-deck-editor.md §4.5). The whole deck goes
// through parseDeck (front matter, directives and exercise validation apply); a slide that does not
// validate is blanked and rendering is retried, so one broken slide neither hides the others nor
// shifts any slide number.

export interface SlideError {
  /** Authoring slide number (1-based); null for a problem with the deck as a whole. */
  slide: number | null;
  message: string;
}

export interface SlidePreview {
  html: string;
  css: string;
  kind: SlideKind;
  /** Full exercises including solutions (teacher side). */
  exercises: Exercise[];
  errors: SlideError[];
}

const SEPARATOR_STAR_UNDERSCORE = /^ {0,3}([*_])(?:\s*\1){2,}\s*$/;
const SEPARATOR_DASH = /^ {0,3}-{3,}\s*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Line ranges `[start, end)` of the authoring slides (Marp rules: `---` outside code fences, front matter is no separator). */
export function slideRanges(lines: string[]): [number, number][] {
  let i = 0;
  if (lines[0] !== undefined && /^---\s*$/.test(lines[0])) {
    const close = lines.findIndex((l, n) => n > 0 && /^---\s*$/.test(l));
    if (close > 0) i = close + 1;
  }
  const ranges: [number, number][] = [];
  let start = i;
  let fence: string | null = null;
  for (; i < lines.length; i++) {
    const line = lines[i]!;
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null;
      continue;
    }
    if (f) {
      fence = f[1]!;
      continue;
    }
    // A `---` right under a paragraph line is a setext heading, not a separator.
    const prevBlank = i === start || lines[i - 1]!.trim() === '';
    if (SEPARATOR_STAR_UNDERSCORE.test(line) || (SEPARATOR_DASH.test(line) && prevBlank)) {
      ranges.push([start, i]);
      start = i + 1;
    }
  }
  ranges.push([start, lines.length]);
  return ranges;
}

export interface PreviewInput {
  slug: string;
  markdown: string;
  themes: string[];
  assetBase: string;
  /** 1-based authoring slide. */
  slide: number;
}

/** Null when the deck renders but has no such slide. */
export function renderSlidePreview(input: PreviewInput): SlidePreview | null {
  const lines = input.markdown.split('\n');
  const ranges = slideRanges(lines);
  const errors: SlideError[] = [];
  const blanked = new Set<number>();
  let markdown = input.markdown;
  for (let attempt = 0; attempt <= ranges.length; attempt++) {
    try {
      const deck = parseDeck({ slug: input.slug, markdown, themes: input.themes, assetBase: input.assetBase, version: 'preview' });
      const authoring = deck.slides.filter((s) => s.kind !== 'dashboard');
      const slide = authoring[input.slide - 1];
      if (!slide) return errors.length > 0 ? { html: '', css: deck.css, kind: 'slide', exercises: [], errors } : null;
      return { html: blanked.has(input.slide) ? '' : slide.html, css: deck.css, kind: slide.kind, exercises: slide.exercises, errors };
    } catch (err) {
      if (!(err instanceof DeckError)) throw err;
      errors.push({ slide: err.slide ?? null, message: err.message });
      const n = err.slide;
      // Deck-level problems (theme, render), or a slide number our splitter does not know: give up.
      if (n === undefined || blanked.has(n) || n > ranges.length) return { html: '', css: '', kind: 'slide', exercises: [], errors };
      blanked.add(n);
      const copy = lines.slice();
      for (const k of blanked) {
        const [s, e] = ranges[k - 1]!;
        for (let j = s; j < e; j++) copy[j] = '';
      }
      markdown = copy.join('\n');
    }
  }
  return { html: '', css: '', kind: 'slide', exercises: [], errors };
}

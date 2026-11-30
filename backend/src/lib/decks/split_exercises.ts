import type { SlideKind } from './parse.js';
import { Tracker, slideRanges } from './separators.js';

// One exercise per slide (docs/spec-student-followup.md §2). Pure functions on the Marp markdown:
// `splitExerciseSlides` turns every authoring slide with k > 1 top-level exercise fences into k slides;
// `slideNumberMapper` maps old rendered slide numbers (authoring slides plus the dashboard after each
// exercise slide) to the numbers after the split.

export interface SplitResult {
  markdown: string;
  /** Number of authoring slides that were split. */
  slidesSplit: number;
  /** Per authoring slide of the input: the number of slides it became (1 = unchanged). */
  parts: number[];
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const DASH_RULE = /^ {0,3}-{3,}\s*$/;
const ATX = /^ {0,3}#{1,6}(\s|$)/;
const LOCAL_DIRECTIVE = /^\s*_[\w-]+\s*:/;

interface Block {
  /** First and last line (inclusive). */
  start: number;
  end: number;
}

interface SlideScan {
  exercises: Block[];
  /** Comments made only of local directives (`<!-- _class: lead -->`). */
  directives: Block[];
  /** First ATX heading outside fences, comments and HTML blocks. */
  heading: number | null;
}

/** Walks the lines `[start, end)` of one authoring slide with the same fence rules as `slideRanges`. */
function scanSlide(lines: string[], start: number, end: number): SlideScan {
  const out: SlideScan = { exercises: [], directives: [], heading: null };
  const tracker = new Tracker();
  let fence: { char: string; len: number; start: number; exercise: boolean } | null = null;
  let comment: number | null = null;
  for (let i = start; i < end; i++) {
    const s = lines[i]!.replace(/\r$/, '');
    if (fence) {
      const close = FENCE_CLOSE.exec(s);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.len) {
        if (fence.exercise) out.exercises.push({ start: fence.start, end: i });
        fence = null;
        tracker.reset();
      }
      continue;
    }
    const open = FENCE_OPEN.exec(s);
    if (open && !tracker.inHtml()) {
      fence = { char: open[1]![0]!, len: open[1]!.length, start: i, exercise: open[2]!.trim() === 'exercise' };
      continue;
    }
    if (comment === null && !tracker.inHtml() && s.trimStart().startsWith('<!--')) comment = i;
    if (comment !== null) {
      if (s.includes('-->')) {
        const text = lines.slice(comment, i + 1).join('\n').replace(/\r/g, '').replace(/^\s*<!--/, '');
        const body = text.slice(0, text.lastIndexOf('-->')).split('\n').filter((l) => l.trim() !== '');
        const after = text.slice(text.lastIndexOf('-->') + 3).trim();
        if (after === '' && body.length > 0 && body.every((l) => LOCAL_DIRECTIVE.test(l))) out.directives.push({ start: comment, end: i });
        comment = null;
      }
    } else if (out.heading === null && !tracker.inHtml() && ATX.test(s)) {
      out.heading = i;
    }
    if (DASH_RULE.test(s) && tracker.swallowsDashes() && !tracker.inHtml()) tracker.reset();
    else tracker.feed(s);
  }
  // An unclosed fence runs to the end of the slide.
  if (fence?.exercise) out.exercises.push({ start: fence.start, end: end - 1 });
  return out;
}

const blank = (l: string) => l.trim() === '';

/** The k slides one slide with k > 1 exercises becomes (as lists of lines, without separators). */
function splitSlide(lines: string[], start: number, end: number, scan: SlideScan, eol: string): string[][] {
  const ex = scan.exercises;
  const first = ex[0]!;
  // Source span of each piece: the content before a fence stays with that fence, the rest of the slide with the last.
  const spans: [number, number][] = ex.map((f, i) => [i === 0 ? start : ex[i - 1]!.end + 1, i === ex.length - 1 ? end - 1 : f.end]);
  const heading = scan.heading !== null && scan.heading < first.start ? lines[scan.heading]! : null;
  return spans.map(([a, b], i) => {
    const lone = scan.directives.filter((d) => !(d.start >= a && d.end <= b));
    const header: string[] = [];
    for (const d of lone) header.push(...lines.slice(d.start, d.end + 1));
    if (i > 0 && heading !== null) {
      if (header.length > 0) header.push(eol);
      header.push(heading);
    }
    const piece: string[] = [];
    if (header.length > 0) piece.push(...header, eol);
    if (i === 0) {
      piece.push(...lines.slice(a, b + 1));
      return piece;
    }
    const between = lines.slice(a, ex[i]!.start);
    while (between.length > 0 && blank(between[0]!)) between.shift();
    if (between.length > 0) piece.push(...between, ...(blank(between[between.length - 1]!) ? [] : [eol]));
    piece.push(...lines.slice(ex[i]!.start, b + 1));
    return piece;
  });
}

/** Splits every slide with several top-level exercise fences into one slide per exercise. See the spec for the rules. */
export function splitExerciseSlides(markdown: string): SplitResult {
  const lines = markdown.split('\n');
  const ranges = slideRanges(lines);
  const parts: number[] = [];
  const out: string[] = [];
  let cursor = 0;
  let slidesSplit = 0;
  for (const [start, end] of ranges) {
    const scan = scanSlide(lines, start, end);
    if (scan.exercises.length <= 1) {
      parts.push(1);
      continue;
    }
    const eol = lines[scan.exercises[0]!.start]!.endsWith('\r') ? '\r' : '';
    const pieces = splitSlide(lines, start, end, scan, eol);
    out.push(...lines.slice(cursor, start));
    pieces.forEach((piece, i) => {
      if (i > 0) out.push(eol, `---${eol}`, eol);
      out.push(...piece);
    });
    cursor = end;
    parts.push(pieces.length);
    slidesSplit++;
  }
  if (slidesSplit === 0) return { markdown, slidesSplit, parts };
  out.push(...lines.slice(cursor));
  return { markdown: out.join('\n'), slidesSplit, parts };
}

/**
 * Maps an old rendered slide number to the new one. `oldKinds` is the old rendered sequence (an exercise
 * slide is followed by its dashboard), `parts` the per-authoring-slide result of `splitExerciseSlides`.
 * An exercise or dashboard slide of a split slide maps to the last of its successors; 0 stays 0 and
 * numbers past the end keep their distance from it. Throws when the two do not describe the same deck.
 */
export function slideNumberMapper(oldKinds: readonly SlideKind[], parts: readonly number[]): (n: number) => number {
  const map: number[] = [];
  let next = 0;
  let old = 0;
  for (const p of parts) {
    const kind = oldKinds[old];
    if (kind === undefined || kind === 'dashboard') throw new Error('Slides do not match the split.');
    const width = kind === 'exercise' ? 2 : 1;
    if (kind === 'exercise' && oldKinds[old + 1] !== 'dashboard') throw new Error('Slides do not match the split.');
    if (p > 1 && kind !== 'exercise') throw new Error('Slides do not match the split.');
    if (p > 1) {
      next += 2 * p;
      for (let w = 0; w < width; w++) map.push(next);
    } else {
      for (let w = 0; w < width; w++) map.push(++next);
    }
    old += width;
  }
  if (old !== oldKinds.length) throw new Error('Slides do not match the split.');
  const delta = next - oldKinds.length;
  return (n) => (n <= 0 ? 0 : n > map.length ? n + delta : map[n - 1]!);
}

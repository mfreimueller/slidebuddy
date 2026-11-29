// Slide separator rules of Marp, shared by the deck preview. Mirrors teacher/src/lib/editor/split.ts
// (class Tracker) and .claude/skills/create-deck-exercises/validate.mjs: a line of 3+ `-`, `*` or `_`
// (optionally space separated) outside fenced code blocks; a leading front matter block is no
// separator. markdown-it reads `---` directly under a paragraph line as a setext underline and inside an
// HTML block it is just HTML, so there it does not start a new slide.

const SEPARATOR = /^ {0,3}([-*_])( ?\1){2,}\s*$/;
const DASH_RULE = /^ {0,3}-{3,}\s*$/;
const ATX = /^ {0,3}#{1,6}(\s|$)/;
const LIST_ITEM = /^ {0,3}([-*+]|\d{1,9}[.)])(\s|$)/;
const QUOTE = /^ {0,3}>/;
const TABLE_ROW = /^ {0,3}\|/;
const INDENTED = /^(?: {4}|\t)/;
const HTML_START = /^ {0,3}<(?:\/?[a-zA-Z][\w-]*|!--)/;
const SETEXT_EQ = /^ {0,3}=+\s*$/;

/**
 * Tracks just enough of the Markdown block structure to know whether the previous line is a
 * paragraph line (a `---` under it is a setext underline) or inside an HTML block (the `---` is
 * HTML). Verified against Marp's markdown-it; unusual constructs fall back to "paragraph".
 */
export class Tracker {
  private state: 'none' | 'para' | 'html' | 'htmlComment' | 'other' = 'none';

  reset(): void {
    this.state = 'none';
  }

  /** True when a line of dashes here would not start a new slide. */
  swallowsDashes(): boolean {
    return this.state === 'para' || this.state === 'html' || this.state === 'htmlComment';
  }

  /** True when any rule line here would be swallowed (inside an HTML block). */
  inHtml(): boolean {
    return this.state === 'html' || this.state === 'htmlComment';
  }

  /** Feeds a line (not a separator, not inside a code fence). */
  feed(line: string): void {
    const blank = line.trim() === '';
    if (this.state === 'htmlComment') {
      if (line.includes('-->')) this.state = 'none';
      return;
    }
    if (this.state === 'html') {
      if (blank) this.state = 'none';
      return;
    }
    if (blank) {
      this.state = 'none';
      return;
    }
    if (this.state === 'para') {
      if (SETEXT_EQ.test(line) || ATX.test(line)) this.state = 'none';
      else if (LIST_ITEM.test(line) || QUOTE.test(line)) this.state = 'other';
      return;
    }
    if (this.state === 'other') return;
    if (ATX.test(line)) return void (this.state = 'none');
    if (HTML_START.test(line)) {
      this.state = line.trimStart().startsWith('<!--') ? (line.includes('-->') ? 'none' : 'htmlComment') : 'html';
      return;
    }
    if (LIST_ITEM.test(line) || QUOTE.test(line) || TABLE_ROW.test(line) || INDENTED.test(line)) {
      this.state = 'other';
      return;
    }
    this.state = 'para';
  }
}

const FRONT_MATTER_OPEN = /^---\s*$/;
const FRONT_MATTER_CLOSE = /^(---|\.\.\.)\s*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

/** Line ranges `[start, end)` of the authoring slides (separator lines excluded, front matter skipped). */
export function slideRanges(lines: string[]): [number, number][] {
  let i = 0;
  if (lines.length > 0 && FRONT_MATTER_OPEN.test(lines[0]!)) {
    let end = 1;
    while (end < lines.length && !FRONT_MATTER_CLOSE.test(lines[end]!)) end++;
    if (end < lines.length) i = end + 1;
  }
  const ranges: [number, number][] = [];
  let start = i;
  let fence: { char: string; len: number } | null = null;
  const tracker = new Tracker();
  for (; i < lines.length; i++) {
    const s = lines[i]!.replace(/\r$/, '');
    if (fence) {
      const close = FENCE_CLOSE.exec(s);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.len) {
        fence = null;
        tracker.reset();
      }
      continue;
    }
    const open = FENCE_OPEN.exec(s);
    if (open && !tracker.inHtml()) {
      fence = { char: open[1]![0]!, len: open[1]!.length };
      continue;
    }
    if (SEPARATOR.test(s) && !(DASH_RULE.test(s) ? tracker.swallowsDashes() : tracker.inHtml())) {
      ranges.push([start, i]);
      start = i + 1;
      tracker.reset();
      continue;
    }
    if (DASH_RULE.test(s) && tracker.swallowsDashes() && !tracker.inHtml()) tracker.reset();
    else tracker.feed(s);
  }
  ranges.push([start, lines.length]);
  return ranges;
}

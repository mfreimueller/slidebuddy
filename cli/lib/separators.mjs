// Slide separators the way the server finds them (mirrors backend/src/lib/decks/separators.ts): a line of
// 3+ `-`, `*` or `_` outside fenced code, not in the front matter, not under a paragraph line (setext
// underline) and not inside an HTML block or comment.

const SEPARATOR = /^ {0,3}([-*_])( ?\1){2,}\s*$/;
const DASH_RULE = /^ {0,3}-{3,}\s*$/;
const ATX = /^ {0,3}#{1,6}(\s|$)/;
const LIST_ITEM = /^ {0,3}([-*+]|\d{1,9}[.)])(\s|$)/;
const QUOTE = /^ {0,3}>/;
const TABLE_ROW = /^ {0,3}\|/;
const INDENTED = /^(?: {4}|\t)/;
const HTML_START = /^ {0,3}<(?:\/?[a-zA-Z][\w-]*|!--)/;
const SETEXT_EQ = /^ {0,3}=+\s*$/;
const FRONT_OPEN = /^---\s*$/;
const FRONT_CLOSE = /^(---|\.\.\.)\s*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

class Tracker {
  state = 'none';
  reset() {
    this.state = 'none';
  }
  swallowsDashes() {
    return this.state === 'para' || this.state === 'html' || this.state === 'htmlComment';
  }
  inHtml() {
    return this.state === 'html' || this.state === 'htmlComment';
  }
  feed(line) {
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
    if (ATX.test(line)) {
      this.state = 'none';
      return;
    }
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

/** The authoring slides of a deck: `[{ start, end, kind }]` (line range, `kind` is `exercise` when the slide has an `exercise` fence, else `slide`). */
export function splitSlides(markdown) {
  const lines = markdown.split('\n');
  let i = 0;
  if (lines.length > 0 && FRONT_OPEN.test(lines[0].replace(/\r$/, ''))) {
    let end = 1;
    while (end < lines.length && !FRONT_CLOSE.test(lines[end].replace(/\r$/, ''))) end++;
    if (end < lines.length) i = end + 1;
  }
  const slides = [];
  let cur = { start: i, end: lines.length, kind: 'slide' };
  let fence = null;
  const tracker = new Tracker();
  for (; i < lines.length; i++) {
    const s = lines[i].replace(/\r$/, '');
    if (fence) {
      const close = FENCE_CLOSE.exec(s);
      if (close && close[1][0] === fence.char && close[1].length >= fence.len) {
        fence = null;
        tracker.reset();
      }
      continue;
    }
    const open = FENCE_OPEN.exec(s);
    if (open && !tracker.inHtml()) {
      fence = { char: open[1][0], len: open[1].length };
      if (open[2] === 'exercise') cur.kind = 'exercise';
      continue;
    }
    if (SEPARATOR.test(s) && !(DASH_RULE.test(s) ? tracker.swallowsDashes() : tracker.inHtml())) {
      cur.end = i;
      slides.push(cur);
      cur = { start: i + 1, end: lines.length, kind: 'slide' };
      tracker.reset();
      continue;
    }
    if (DASH_RULE.test(s) && tracker.swallowsDashes() && !tracker.inHtml()) tracker.reset();
    else tracker.feed(s);
  }
  slides.push(cur);
  return slides;
}

export const slideKinds = (markdown) => splitSlides(markdown).map((s) => s.kind);

const slideTexts = (markdown) => {
  const lines = markdown.split('\n');
  return splitSlides(markdown).map((s) => lines.slice(s.start, s.end).map((l) => l.trimEnd()).join('\n').trim());
};

/**
 * Why the slide numbers of a deck shift, or `null`: `count` (number of slides), `kind` (plain or exercise at a position)
 * or `moved` (a slide text that occurs once before and once after, at another index; empty and repeated texts are
 * ignored, a slide that was moved and edited is not recognised).
 */
export function structureChange(before, after) {
  const a = slideKinds(before);
  const b = slideKinds(after);
  if (a.length !== b.length) return 'count';
  if (a.some((k, i) => k !== b[i])) return 'kind';
  const ta = slideTexts(before);
  const tb = slideTexts(after);
  const once = (texts) => {
    const seen = new Map();
    texts.forEach((t, i) => seen.set(t, seen.has(t) ? -1 : i));
    return seen;
  };
  const ia = once(ta);
  const ib = once(tb);
  for (const [t, i] of ia) if (t !== '' && i >= 0 && ib.has(t) && ib.get(t) >= 0 && ib.get(t) !== i) return 'moved';
  return null;
}

/** True when slides were added, removed, changed kind (plain or exercise) or moved. */
export const structureChanged = (before, after) => structureChange(before, after) !== null;

#!/usr/bin/env node
// Checks the ```exercise blocks of a Marp deck against the same rules as the server
// (backend/src/lib/exercises.ts, used by backend/src/lib/decks/parse.ts — keep in sync).
// Usage: node validate.mjs <deck.md>
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node validate.mjs <deck.md>');
  process.exit(2);
}

const problems = [];
const warnings = [];
let where = '';
const at = (path, msg) => `${where}: ${path ? `${path}: ` : ''}${msg}`;
const bad = (path, msg) => problems.push(at(path, msg));
const warn = (path, msg) => warnings.push(at(path, msg));
const sub = (path, name) => (path ? `${path}.${name}` : name);

let markdown;
try {
  markdown = readFileSync(file, 'utf8');
} catch (err) {
  console.error(`Cannot read ${file}: ${err.message}`);
  process.exit(2);
}

// Marp splits slides at horizontal rules (---, ***, ___ on their own line) outside code fences.
// A leading front matter block is not a separator. Like markdown-it, a `---` directly under a
// paragraph line is a setext heading underline (and inside an HTML block just HTML), not a separator.
// (Same rules as teacher/src/lib/editor/split.ts.)
const DASH_RULE = /^ {0,3}-{3,}\s*$/;
const ATX = /^ {0,3}#{1,6}(\s|$)/;
const LIST_ITEM = /^ {0,3}([-*+]|\d{1,9}[.)])(\s|$)/;
const QUOTE = /^ {0,3}>/;
const TABLE_ROW = /^ {0,3}\|/;
const INDENTED = /^(?: {4}|\t)/;
const HTML_START = /^ {0,3}<(?:\/?[a-zA-Z][\w-]*|!--)/;
const SETEXT_EQ = /^ {0,3}=+\s*$/;

function makeTracker() {
  let state = 'none'; // none | para | html | htmlComment | other
  return {
    reset: () => (state = 'none'),
    inHtml: () => state === 'html' || state === 'htmlComment',
    underlines: () => state === 'para',
    feed(line) {
      const blank = line.trim() === '';
      if (state === 'htmlComment') {
        if (line.includes('-->')) state = 'none';
      } else if (state === 'html') {
        if (blank) state = 'none';
      } else if (blank) {
        state = 'none';
      } else if (state === 'para') {
        if (SETEXT_EQ.test(line) || ATX.test(line)) state = 'none';
        else if (LIST_ITEM.test(line) || QUOTE.test(line)) state = 'other';
      } else if (state === 'other') {
        // stays until a blank line
      } else if (ATX.test(line)) {
        state = 'none';
      } else if (HTML_START.test(line)) {
        state = line.trimStart().startsWith('<!--') ? (line.includes('-->') ? 'none' : 'htmlComment') : 'html';
      } else if (LIST_ITEM.test(line) || QUOTE.test(line) || TABLE_ROW.test(line) || INDENTED.test(line)) {
        state = 'other';
      } else {
        state = 'para';
      }
    },
  };
}

function extractSlides(text) {
  const lines = text.split(/\r?\n/);
  let i = 0;
  if (/^---\s*$/.test(lines[0] ?? '')) {
    let end = 1;
    while (end < lines.length && !/^(---|\.\.\.)\s*$/.test(lines[end])) end++;
    if (end < lines.length) i = end + 1;
  }
  const slides = [{ exercises: [] }];
  let fence = null; // { char, len, lines: string[] | null } — lines only for ```exercise
  const tracker = makeTracker();
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.len) {
        if (fence.lines) slides.at(-1).exercises.push(fence.lines.join('\n'));
        fence = null;
        tracker.reset();
      } else if (fence.lines) {
        fence.lines.push(line);
      }
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/.exec(line);
    if (open && !tracker.inHtml()) {
      fence = { char: open[1][0], len: open[1].length, lines: open[2] === 'exercise' ? [] : null };
      continue;
    }
    if (/^ {0,3}([-*_])( ?\1){2,}\s*$/.test(line)) {
      const dash = DASH_RULE.test(line);
      if (dash ? tracker.underlines() : false) tracker.reset(); // setext underline: ends the heading
      else if (!tracker.inHtml()) {
        slides.push({ exercises: [] });
        tracker.reset();
      }
      continue;
    }
    tracker.feed(line);
  }
  if (fence?.lines) slides.at(-1).exercises.push(fence.lines.join('\n'));
  return slides;
}

const isString = (v) => typeof v === 'string';

function checkString(path, v, { min = 1, max }) {
  if (!isString(v)) return bad(path, 'must be a string'), false;
  const len = v.trim().length;
  if (len < min) return bad(path, min ? 'must not be empty' : 'must be a string'), false;
  if (len > max) return bad(path, `max ${max} characters (has ${len})`), false;
  return true;
}

function checkTitle(path, ex) {
  checkString(sub(path, 'title'), ex.title, { max: 120 });
}

function checkLine(path, line) {
  if (!line || typeof line !== 'object') return bad(path, 'must be an object with "code"'), false;
  if (!isString(line.code)) return bad(sub(path, 'code'), 'must be a string'), false;
  const code = line.code.replace(/\s+$/, '');
  if (code.length < 1) bad(sub(path, 'code'), 'must not be empty');
  if (code.length > 200) bad(sub(path, 'code'), `max 200 characters (has ${code.length})`);
  if (/[\r\n]/.test(code)) bad(sub(path, 'code'), 'must be a single line');
  if (code !== code.trimStart()) bad(sub(path, 'code'), 'use the indent field instead of leading spaces');
  if (line.indent !== undefined) {
    if (!Number.isInteger(line.indent) || line.indent < 0 || line.indent > 6) {
      bad(sub(path, 'indent'), 'must be an integer 0 to 6');
    }
  }
  return true;
}

function checkMc(path, ex) {
  checkTitle(path, ex);
  checkString(sub(path, 'question'), ex.question, { max: 2000 });
  if (!Array.isArray(ex.options) || ex.options.length < 2 || ex.options.length > 8) {
    const n = Array.isArray(ex.options) ? ex.options.length : 0;
    bad(sub(path, 'options'), n < 2 ? 'options needs at least 2 entries' : 'options allows at most 8 entries');
    return;
  }
  ex.options.forEach((o, i) => checkString(`${sub(path, 'options')}[${i}]`, o, { max: 300 }));
  const seen = new Set();
  ex.options.forEach((o, i) => {
    if (!isString(o)) return;
    const key = o.trim();
    if (seen.has(key)) bad(`${sub(path, 'options')}[${i}]`, 'options must be distinct');
    seen.add(key);
  });
  if (!Number.isInteger(ex.correctIndex) || ex.correctIndex < 0 || ex.correctIndex >= ex.options.length) {
    bad(sub(path, 'correctIndex'), 'must be an integer pointing at one of the options');
  }
}

function checkText(path, ex) {
  checkTitle(path, ex);
  checkString(sub(path, 'prompt'), ex.prompt, { max: 2000 });
  if (ex.caseSensitive !== undefined && typeof ex.caseSensitive !== 'boolean') {
    bad(sub(path, 'caseSensitive'), 'must be a boolean');
  }
  if (!Array.isArray(ex.accepted) || ex.accepted.length < 1 || ex.accepted.length > 20) {
    bad(sub(path, 'accepted'), 'must be an array of 1 to 20 strings');
    return;
  }
  ex.accepted.forEach((a, i) => checkString(`${sub(path, 'accepted')}[${i}]`, a, { max: 300 }));
  const norm = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const seen = new Set();
  ex.accepted.forEach((a, i) => {
    if (!isString(a)) return;
    const key = ex.caseSensitive ? a.trim().replace(/\s+/g, ' ') : norm(a);
    if (seen.has(key)) warn(`${sub(path, 'accepted')}[${i}]`, 'duplicate after normalization — one entry is enough');
    seen.add(key);
  });
}

function checkParsons(path, ex) {
  checkTitle(path, ex);
  if (ex.description !== undefined) checkString(sub(path, 'description'), ex.description, { min: 0, max: 2000 });
  if (!Array.isArray(ex.solution) || ex.solution.length < 2 || ex.solution.length > 30) {
    bad(sub(path, 'solution'), 'must be an array of 2 to 30 lines');
    return;
  }
  ex.solution.forEach((l, i) => checkLine(`${sub(path, 'solution')}[${i}]`, l));
  if (ex.redHerrings !== undefined) {
    if (!Array.isArray(ex.redHerrings) || ex.redHerrings.length > 10) {
      bad(sub(path, 'redHerrings'), 'must be an array of at most 10 lines');
    } else {
      ex.redHerrings.forEach((l, i) => checkLine(`${sub(path, 'redHerrings')}[${i}]`, l));
      const key = (l) => `${l.indent ?? 0}|${isString(l.code) ? l.code.replace(/\s+$/, '') : ''}`;
      const solutionKeys = new Set(ex.solution.filter(Boolean).map(key));
      ex.redHerrings.forEach((l, i) => {
        if (l && solutionKeys.has(key(l))) {
          warn(`${sub(path, 'redHerrings')}[${i}]`, 'identical to a solution line — a red herring must never be valid');
        }
      });
    }
  }
  for (let i = 1; i < ex.solution.length; i++) {
    const a = ex.solution[i - 1], b = ex.solution[i];
    if (a && b && a.code === b.code && (a.indent ?? 0) === (b.indent ?? 0)) {
      warn(`${sub(path, 'solution')}[${i}]`, 'identical to the previous line — order may be ambiguous for grading');
    }
  }
}

function checkOpen(path, ex) {
  checkTitle(path, ex);
  checkString(sub(path, 'prompt'), ex.prompt, { max: 2000 });
  if (ex.input !== undefined && ex.input !== 'text' && ex.input !== 'none') {
    bad(sub(path, 'input'), 'must be "text" or "none"');
  }
  if (ex.placeholder !== undefined) {
    checkString(sub(path, 'placeholder'), ex.placeholder, { max: 120 });
    if (ex.input === 'none') bad(sub(path, 'placeholder'), 'only allowed with input "text"');
  }
}

const checkers = { mc: checkMc, text: checkText, parsons: checkParsons, open: checkOpen };
const slides = extractSlides(markdown);
let total = 0;
slides.forEach((slide, s) => {
  if (slide.exercises.length > 1) {
    where = `Slide ${s + 1}`;
    bad('', `only one exercise per slide (found ${slide.exercises.length}).`);
  }
  slide.exercises.forEach((raw, k) => {
    total++;
    where = `Slide ${s + 1}, exercise ${k + 1}`;
    let ex;
    try {
      ex = JSON.parse(raw);
    } catch (err) {
      return bad('', `invalid JSON (${err.message})`);
    }
    if (!ex || typeof ex !== 'object' || Array.isArray(ex)) return bad('', 'must be a JSON object');
    if (ex.id !== undefined) warn('', 'remove "id" — ids are generated from the deck');
    const check = checkers[ex.type];
    if (!check) return bad('type', 'must be "mc", "text", "parsons" or "open"');
    check('', ex);
  });
});

console.log(`${slides.length} slide(s), ${total} exercise(s)`);
slides.forEach((slide, s) => {
  if (slide.exercises.length) console.log(`  Slide ${s + 1}: exercise slide, ${slide.exercises.length} exercise(s)`);
});
if (total === 0) {
  where = 'Deck';
  bad('', 'no ```exercise blocks found');
}

for (const w of warnings) console.warn(`warning: ${w}`);
if (problems.length) {
  for (const p of problems) console.error(`error: ${p}`);
  console.error(`\n${problems.length} problem(s) found.`);
  process.exit(1);
}
const exerciseSlides = slides.filter((s) => s.exercises.length).length;
console.log(`OK (${total} exercise(s) on ${exerciseSlides} exercise slide(s)${warnings.length ? `, ${warnings.length} warning(s)` : ''})`);

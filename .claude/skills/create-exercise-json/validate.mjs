#!/usr/bin/env node
// Checks a SlideBuddy exercise import file against the same rules as the server
// (backend/src/lib/exercises.ts — keep in sync).
// Usage: node validate.mjs <file.json>
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node validate.mjs <file.json>');
  process.exit(2);
}

const problems = [];
const warnings = [];
const bad = (path, msg) => problems.push(`${path}: ${msg}`);
const warn = (path, msg) => warnings.push(`${path}: ${msg}`);

let data;
try {
  data = JSON.parse(readFileSync(file, 'utf8'));
} catch (err) {
  console.error(`Not valid JSON: ${err.message}`);
  process.exit(1);
}

const isString = (v) => typeof v === 'string';
const trimmedLen = (v) => (isString(v) ? v.trim().length : -1);

function checkString(path, v, { min = 1, max }) {
  if (!isString(v)) return bad(path, 'must be a string'), false;
  const len = v.trim().length;
  if (len < min) return bad(path, min ? 'must not be empty' : 'must be a string'), false;
  if (len > max) return bad(path, `max ${max} characters (has ${len})`), false;
  return true;
}

function checkTitle(path, ex) {
  checkString(`${path}.title`, ex.title, { max: 120 });
}

function checkLine(path, line) {
  if (!line || typeof line !== 'object') return bad(path, 'must be an object with "code"'), false;
  if (!isString(line.code)) return bad(`${path}.code`, 'must be a string'), false;
  const code = line.code.replace(/\s+$/, '');
  if (code.length < 1) bad(`${path}.code`, 'must not be empty');
  if (code.length > 200) bad(`${path}.code`, `max 200 characters (has ${code.length})`);
  if (/[\r\n]/.test(code)) bad(`${path}.code`, 'must be a single line');
  if (code !== code.trimStart()) bad(`${path}.code`, 'use the indent field instead of leading spaces');
  if (line.indent !== undefined) {
    if (!Number.isInteger(line.indent) || line.indent < 0 || line.indent > 6) {
      bad(`${path}.indent`, 'must be an integer 0 to 6');
    }
  }
  return true;
}

function checkMc(path, ex) {
  checkTitle(path, ex);
  checkString(`${path}.question`, ex.question, { max: 2000 });
  if (!Array.isArray(ex.options) || ex.options.length < 2 || ex.options.length > 8) {
    bad(`${path}.options`, 'must be an array of 2 to 8 strings');
    return;
  }
  ex.options.forEach((o, i) => checkString(`${path}.options[${i}]`, o, { max: 300 }));
  const seen = new Set();
  ex.options.forEach((o, i) => {
    if (!isString(o)) return;
    const key = o.trim();
    if (seen.has(key)) bad(`${path}.options[${i}]`, 'options must be distinct');
    seen.add(key);
  });
  if (!Number.isInteger(ex.correctIndex) || ex.correctIndex < 0 || ex.correctIndex >= ex.options.length) {
    bad(`${path}.correctIndex`, 'must be an integer pointing at one of the options');
  }
}

function checkText(path, ex) {
  checkTitle(path, ex);
  checkString(`${path}.prompt`, ex.prompt, { max: 2000 });
  if (ex.caseSensitive !== undefined && typeof ex.caseSensitive !== 'boolean') {
    bad(`${path}.caseSensitive`, 'must be a boolean');
  }
  if (!Array.isArray(ex.accepted) || ex.accepted.length < 1 || ex.accepted.length > 20) {
    bad(`${path}.accepted`, 'must be an array of 1 to 20 strings');
    return;
  }
  ex.accepted.forEach((a, i) => checkString(`${path}.accepted[${i}]`, a, { max: 300 }));
  const norm = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const seen = new Set();
  ex.accepted.forEach((a, i) => {
    if (!isString(a)) return;
    const key = ex.caseSensitive ? a.trim().replace(/\s+/g, ' ') : norm(a);
    if (seen.has(key)) warn(`${path}.accepted[${i}]`, 'duplicate after normalization — one entry is enough');
    seen.add(key);
  });
}

function checkParsons(path, ex) {
  checkTitle(path, ex);
  if (ex.description !== undefined) checkString(`${path}.description`, ex.description, { min: 0, max: 2000 });
  if (!Array.isArray(ex.solution) || ex.solution.length < 2 || ex.solution.length > 30) {
    bad(`${path}.solution`, 'must be an array of 2 to 30 lines');
    return;
  }
  ex.solution.forEach((l, i) => checkLine(`${path}.solution[${i}]`, l));
  if (ex.redHerrings !== undefined) {
    if (!Array.isArray(ex.redHerrings) || ex.redHerrings.length > 10) {
      bad(`${path}.redHerrings`, 'must be an array of at most 10 lines');
    } else {
      ex.redHerrings.forEach((l, i) => checkLine(`${path}.redHerrings[${i}]`, l));
      const key = (l) => `${l.indent ?? 0}|${isString(l.code) ? l.code.replace(/\s+$/, '') : ''}`;
      const solutionKeys = new Set(ex.solution.map(key));
      ex.redHerrings.forEach((l, i) => {
        if (l && solutionKeys.has(key(l))) warn(`${path}.redHerrings[${i}]`, 'identical to a solution line — a red herring must never be valid');
      });
    }
  }
  for (let i = 1; i < ex.solution.length; i++) {
    const a = ex.solution[i - 1], b = ex.solution[i];
    if (a && b && a.code === b.code && (a.indent ?? 0) === (b.indent ?? 0)) {
      warn(`${path}.solution[${i}]`, 'identical to the previous line — order may be ambiguous for grading');
    }
  }
}

if (!data || typeof data !== 'object' || Array.isArray(data)) {
  bad('file', 'top level must be an object with an "exercises" array');
} else if (!Array.isArray(data.exercises) || data.exercises.length < 1 || data.exercises.length > 50) {
  bad('exercises', 'must be an array of 1 to 50 exercises');
} else {
  data.exercises.forEach((ex, i) => {
    const path = `exercises[${i}]`;
    if (!ex || typeof ex !== 'object') return bad(path, 'must be an object');
    if (ex.id !== undefined) warn(path, 'remove "id" — ids are generated on import');
    switch (ex.type) {
      case 'mc': return checkMc(path, ex);
      case 'text': return checkText(path, ex);
      case 'parsons': return checkParsons(path, ex);
      default: return bad(`${path}.type`, 'must be "mc", "text" or "parsons"');
    }
  });
}

for (const w of warnings) console.warn(`warning: ${w}`);
if (problems.length) {
  for (const p of problems) console.error(`error: ${p}`);
  console.error(`\n${problems.length} problem(s) found.`);
  process.exit(1);
}
console.log(`OK (${data.exercises.length} exercise(s)${warnings.length ? `, ${warnings.length} warning(s)` : ''})`);

// Pure helpers of the exercise builders: new exercises, type switching, paste-to-lines and the cheap
// client-side checks (the server stays the authority; backend/src/lib/exercises.ts holds the schemas).
import type { ExerciseEntry } from './forms';

export type ExerciseType = 'mc' | 'text' | 'parsons' | 'open';
export const EXERCISE_TYPES: ExerciseType[] = ['mc', 'text', 'parsons', 'open'];
export type ExerciseValue = Record<string, unknown>;
export interface CodeLine {
	code: string;
	indent: number;
}

/** An exercise slide holds exactly one exercise (the server rejects more). */
export const MAX_EXERCISES_PER_SLIDE = 1;
/** The form still opens slides with up to this many (old or pasted ones) so they can be split; more falls back to Markdown. */
export const MAX_EXERCISES_IN_FORM = 3;
export const RECOMMENDED_MAX_HERRINGS = 3;
export const MAX_INDENT = 6;
export const LONG_LINE = 40;
export const MC_MIN = 2;
export const MC_MAX = 8;
export const TEXT_MAX = 20;
export const PARSONS_MIN = 2;
export const PARSONS_MAX = 30;
export const HERRINGS_MAX = 10;

export function typeOf(value: ExerciseValue): ExerciseType | null {
	const t = value.type;
	return t === 'mc' || t === 'text' || t === 'parsons' || t === 'open' ? t : null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : []);
export function codeLines(v: unknown): CodeLine[] {
	if (!Array.isArray(v)) return [];
	return v.map((l) => {
		const o = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
		const indent = typeof o.indent === 'number' && Number.isFinite(o.indent) ? o.indent : 0;
		return { code: str(o.code), indent };
	});
}

/** The main text of an exercise: question (mc), description (parsons), prompt (text, open). */
export function promptOf(value: ExerciseValue): string {
	return str(typeOf(value) === 'mc' ? value.question : typeOf(value) === 'parsons' ? value.description : value.prompt);
}

export function newExercise(type: ExerciseType, title: string, prompt = ''): ExerciseValue {
	switch (type) {
		case 'mc':
			return { type, title, question: prompt, options: ['', ''], correctIndex: 0 };
		case 'text':
			return { type, title, prompt, accepted: [''], caseSensitive: false };
		case 'parsons':
			return {
				type,
				title,
				description: prompt,
				solution: [
					{ code: '', indent: 0 },
					{ code: '', indent: 0 }
				],
				redHerrings: []
			};
		case 'open':
			return { type, title, prompt, input: 'text' };
	}
}

/** Switches the type; title and the main text carry over, the rest starts empty. */
export function switchType(value: ExerciseValue, target: ExerciseType): ExerciseValue {
	if (typeOf(value) === target) return value;
	return newExercise(target, str(value.title), promptOf(value));
}

// --------------------------------------------------------------------------- paste to lines

function leading(line: string): { tabs: number; spaces: number; rest: string } {
	const m = /^([ \t]*)/.exec(line)![1]!;
	return { tabs: (m.match(/\t/g) ?? []).length, spaces: (m.match(/ /g) ?? []).length, rest: line.slice(m.length) };
}

/**
 * Splits pasted code into Parsons lines. Blank lines are dropped; the indent unit (tab, 2 or 4
 * spaces) is detected from the leading whitespace and the indent is capped at MAX_INDENT.
 */
export function pasteToLines(text: string): CodeLine[] {
	const raw = text
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((l) => l.trimEnd())
		.filter((l) => l.trim() !== '');
	const parts = raw.map(leading);
	const tabbed = parts.some((p) => p.tabs > 0);
	// Spaces equal one tab-width of 4 when tabs and spaces are mixed.
	const width = (p: { tabs: number; spaces: number }) => (tabbed ? p.tabs * 4 + p.spaces : p.spaces);
	const base = parts.length > 0 ? Math.min(...parts.map(width)) : 0;
	const rel = parts.map((p) => width(p) - base);
	const positive = rel.filter((w) => w > 0);
	let unit = 4;
	if (!tabbed && positive.length > 0) unit = positive.every((w) => w % 4 === 0) ? 4 : 2;
	return parts.map((p, i) => ({
		code: p.rest,
		indent: Math.min(MAX_INDENT, Math.floor(rel[i]! / unit))
	}));
}

/** Deterministic shuffle (the students' order is random; the preview keeps one stable). */
export function seededShuffle<T>(items: T[], seed: string): T[] {
	let h = 2166136261;
	for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
	return items
		.map((item, i) => ({ item, key: Math.imul(h ^ (i + 1), 2654435761) >>> 0 }))
		.sort((a, b) => a.key - b.key)
		.map((x) => x.item);
}

// -------------------------------------------------------------------------------- validation

export type IssueCode =
	| 'unknownType'
	| 'titleMissing'
	| 'promptMissing'
	| 'mcOptionsMin'
	| 'mcOptionsMax'
	| 'mcOptionEmpty'
	| 'mcCorrect'
	| 'mcDistinct'
	| 'textAcceptedMin'
	| 'textAcceptedMax'
	| 'textAcceptedEmpty'
	| 'parsonsMin'
	| 'parsonsMax'
	| 'parsonsLineEmpty'
	| 'parsonsLeading'
	| 'parsonsIndent'
	| 'herringsMax'
	| 'herringEmpty'
	| 'herringLeading'
	| 'longLine'
	| 'openPlaceholder'
	| 'tooMany';

export interface Issue {
	code: IssueCode;
	severity: 'error' | 'warning';
	/** 1-based position the message talks about (answer, line …). */
	n?: number;
}

const err = (code: IssueCode, n?: number): Issue => ({ code, severity: 'error', n });
const warn = (code: IssueCode, n?: number): Issue => ({ code, severity: 'warning', n });

export function validateExercise(value: ExerciseValue): Issue[] {
	const out: Issue[] = [];
	const type = typeOf(value);
	if (!type) return [err('unknownType')];
	if (str(value.title).trim() === '') out.push(err('titleMissing'));
	if (promptOf(value).trim() === '' && type !== 'parsons') out.push(err('promptMissing'));
	switch (type) {
		case 'mc': {
			const options = strings(value.options);
			if (options.length < MC_MIN) out.push(err('mcOptionsMin'));
			if (options.length > MC_MAX) out.push(err('mcOptionsMax'));
			options.forEach((o, i) => o.trim() === '' && out.push(err('mcOptionEmpty', i + 1)));
			const c = value.correctIndex;
			if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= options.length) out.push(err('mcCorrect'));
			const filled = options.map((o) => o.trim()).filter(Boolean);
			if (new Set(filled).size !== filled.length) out.push(err('mcDistinct'));
			break;
		}
		case 'text': {
			const accepted = strings(value.accepted);
			if (accepted.length < 1) out.push(err('textAcceptedMin'));
			if (accepted.length > TEXT_MAX) out.push(err('textAcceptedMax'));
			accepted.forEach((a, i) => a.trim() === '' && out.push(err('textAcceptedEmpty', i + 1)));
			break;
		}
		case 'parsons': {
			const solution = codeLines(value.solution);
			const herrings = codeLines(value.redHerrings);
			if (solution.length < PARSONS_MIN) out.push(err('parsonsMin'));
			if (solution.length > PARSONS_MAX) out.push(err('parsonsMax'));
			if (herrings.length > HERRINGS_MAX) out.push(err('herringsMax'));
			solution.forEach((l, i) => lineIssues(l, i + 1, false, out));
			herrings.forEach((l, i) => lineIssues(l, i + 1, true, out));
			break;
		}
		case 'open':
			if (value.input === 'none' && value.placeholder !== undefined) out.push(err('openPlaceholder'));
			break;
	}
	return out;
}

function lineIssues(l: CodeLine, n: number, herring: boolean, out: Issue[]): void {
	if (l.code.trim() === '') out.push(err(herring ? 'herringEmpty' : 'parsonsLineEmpty', n));
	else if (l.code !== l.code.trimStart()) out.push(err(herring ? 'herringLeading' : 'parsonsLeading', n));
	if (l.indent < 0 || l.indent > MAX_INDENT || !Number.isInteger(l.indent)) out.push(err('parsonsIndent', n));
	if (l.code.trim().length > LONG_LINE) out.push(warn('longLine', n));
}

/** Issues of the exercise slide as a whole (one list per exercise plus slide-level warnings). */
export function validateSlide(entries: ExerciseEntry[]): { perExercise: Issue[][]; slide: Issue[] } {
	return {
		perExercise: entries.map((e) => validateExercise(e.value)),
		slide: entries.length > MAX_EXERCISES_PER_SLIDE ? [err('tooMany', entries.length)] : []
	};
}

export type Validity = { state: 'valid' } | { state: 'hints'; n: number } | { state: 'errors'; n: number };

export function summarise(issues: Issue[]): Validity {
	const errors = issues.filter((i) => i.severity === 'error').length;
	if (errors > 0) return { state: 'errors', n: errors };
	if (issues.length > 0) return { state: 'hints', n: issues.length };
	return { state: 'valid' };
}

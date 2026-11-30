// Pure helpers for the exercise footer: what counts as answered and which status to show.
import { formatTime } from './i18n/index.svelte.js';
import type { AnswerPayload } from './types.js';

export type Drafts = Record<string, AnswerPayload | undefined>;

/** A filled-in answer: a blank text answer does not count. */
export function isFilled(p: AnswerPayload | undefined): p is AnswerPayload {
	if (!p) return false;
	if (p.type === 'text') return p.answer.trim() !== '';
	if (p.type === 'open') return p.done === true || (p.text ?? '').trim() !== '';
	return true;
}

/** The payload as it is sent: text trimmed, open text with LF line breaks, an untoggled Done dropped. */
export function normalizePayload(p: AnswerPayload): AnswerPayload {
	if (p.type === 'text') return { ...p, answer: p.answer.trim() };
	if (p.type === 'open') {
		return p.done === true ? { type: 'open', done: true } : { type: 'open', text: (p.text ?? '').replace(/\r\n?/g, '\n').trim() };
	}
	return p;
}

/** How many of the exercises have a filled-in answer, submitted or not. */
export function answeredCount(ids: string[], answers: Drafts): number {
	return ids.filter((id) => isFilled(answers[id])).length;
}

/** True when a filled-in draft differs from what was last saved (a text answer compares trimmed). */
export function hasUnsavedChanges(ids: string[], drafts: Drafts, saved: Drafts): boolean {
	const norm = (p: AnswerPayload) => JSON.stringify(normalizePayload(p));
	return ids.some((id) => {
		const d = drafts[id];
		if (!isFilled(d)) return false;
		const s = saved[id];
		return !s || norm(s) !== norm(d);
	});
}

export type ExerciseStatus = 'not-submitted' | 'submitted' | 'unsaved' | 'closed';

export function exerciseStatus(opts: { open: boolean; submitted: boolean; unsaved: boolean }): ExerciseStatus {
	if (!opts.open) return 'closed';
	if (!opts.submitted) return 'not-submitted';
	return opts.unsaved ? 'unsaved' : 'submitted';
}

/** Local HH:MM of an ISO timestamp, or null when it is missing or invalid. */
export function timeText(iso: string | null | undefined): string | null {
	if (!iso) return null;
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return null;
	return formatTime(d);
}

/** MC options go in two columns when every option is short (<= 60 characters) and a single line. */
export function mcTwoColumns(options: string[]): boolean {
	return options.length > 1 && options.every((o) => o.length <= 60 && !/[\r\n]/.test(o));
}

export type ParsonsLineState = 'right' | 'wrong' | 'extra';

/**
 * Marks each of the student's lines like the server grades it: right when code and indent match the
 * solution at that position. Students order all lines, so red herrings left after the solution's
 * length are 'extra' (correctly not used), never wrong.
 */
export function parsonsLineStates(
	own: { id: string; code: string; indent: number }[],
	solution: { id: string; code: string; indent: number }[]
): ParsonsLineState[] {
	const same = (a: { code: string; indent: number } | undefined, b: { code: string; indent: number }) =>
		!!a && a.code === b.code && a.indent === b.indent;
	const complete = solution.every((want, i) => same(own[i], want));
	const needed = new Set(solution.map((l) => l.id));
	return own.map((l, i) => {
		const want = solution[i];
		if (want) return same(l, want) ? 'right' : 'wrong';
		return complete || !needed.has(l.id) ? 'extra' : 'wrong';
	});
}

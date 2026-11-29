// Pure helpers for the exercise footer: what counts as answered and which status to show.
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
	return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// Pure helpers for the exercise footer: what counts as answered and which status to show.
import type { AnswerPayload } from './types.js';

export type Drafts = Record<string, AnswerPayload | undefined>;

/** A filled-in answer: a blank text answer does not count. */
export function isFilled(p: AnswerPayload | undefined): p is AnswerPayload {
	if (!p) return false;
	return !(p.type === 'text' && p.answer.trim() === '');
}

/** How many of the exercises have a filled-in answer, submitted or not. */
export function answeredCount(ids: string[], answers: Drafts): number {
	return ids.filter((id) => isFilled(answers[id])).length;
}

/** True when a filled-in draft differs from what was last saved (a text answer compares trimmed). */
export function hasUnsavedChanges(ids: string[], drafts: Drafts, saved: Drafts): boolean {
	const norm = (p: AnswerPayload) => JSON.stringify(p.type === 'text' ? { ...p, answer: p.answer.trim() } : p);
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

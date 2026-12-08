// Self-study check in review: compares the student's answer with the solution the review response carries.
// Pure and without network access. Mirrors backend/src/lib/grading.ts `grade` (and `normaliseTextAnswer`
// in backend/src/lib/exercises.ts): keep them in step.
import type { AnswerPayload, ExerciseSolution, PublicExercise, PublicLine } from './types.js';

export interface SelfVerdict {
	correct: boolean;
	/** 0..1; only the Parsons puzzle has values in between (share of lines in the right place). */
	score: number;
}

/** Like the backend: trim, collapse whitespace, case-fold unless the exercise is case-sensitive. */
export function normaliseText(value: string, caseSensitive = false): string {
	const collapsed = value.trim().replace(/\s+/g, ' ');
	return caseSensitive ? collapsed : collapsed.toLowerCase();
}

export function checkMc(choice: number, correctIndex: number): SelfVerdict {
	const correct = choice === correctIndex;
	return { correct, score: correct ? 1 : 0 };
}

export function checkText(answer: string, accepted: string[], caseSensitive = false): SelfVerdict {
	const norm = normaliseText(answer, caseSensitive);
	const correct = accepted.some((a) => normaliseText(a, caseSensitive) === norm);
	return { correct, score: correct ? 1 : 0 };
}

/**
 * Slot k is right when the placed line has the code and indent of the line `solutionOrder[k]` (both looked up in
 * `lines`), so identical lines are interchangeable and red herrings fail their slot. Correct when every slot is
 * right; lines after the last slot are not graded (the board holds all lines, unused herrings end up there, as in
 * the live grading). A shorter order leaves slots empty, which are wrong.
 */
export function checkParsons(lines: PublicLine[], solutionOrder: string[], order: string[]): SelfVerdict {
	const byId = new Map(lines.map((l) => [l.id, l]));
	let right = 0;
	solutionOrder.forEach((wantId, k) => {
		const want = byId.get(wantId);
		const got = byId.get(order[k] ?? '');
		if (want && got && got.code === want.code && got.indent === want.indent) right++;
	});
	const total = solutionOrder.length;
	return { correct: total > 0 && right === total, score: total > 0 ? right / total : 0 };
}

/**
 * Verdict for one exercise, or null when there is none to give: `open` exercises are never checked, and
 * without a solution or an answer of the matching type there is nothing to compare.
 */
export function selfCheck(
	ex: PublicExercise,
	solution: ExerciseSolution | undefined,
	answer: AnswerPayload | undefined
): SelfVerdict | null {
	if (!solution || !answer) return null;
	if (ex.type === 'mc' && solution.type === 'mc' && answer.type === 'mc') return checkMc(answer.choice, solution.correctIndex);
	if (ex.type === 'text' && solution.type === 'text' && answer.type === 'text') {
		return checkText(answer.answer, solution.accepted, solution.caseSensitive === true);
	}
	if (ex.type === 'parsons' && solution.type === 'parsons' && answer.type === 'parsons') {
		return checkParsons(ex.lines, solution.order, answer.order);
	}
	return null;
}

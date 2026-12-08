// Helpers of the anonymous public deck page (/d/:publicId).
import { ApiError } from './api.js';
import type { PublicDeckResponse, StudentSlideResponse } from './types.js';

/** Public ids are 22 base64url characters (128 bit); anything else cannot exist, so no request is needed. */
export const PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export type PublicProblem = 'notfound' | 'ratelimited' | 'network' | 'error';

/** Which of the page's failure states an error from the public deck request stands for. */
export function publicProblem(err: unknown): PublicProblem {
	if (err instanceof ApiError) {
		if (err.status === 404) return 'notfound';
		if (err.status === 429) return 'ratelimited';
		if (err.status === 0) return 'network';
	}
	return 'error';
}

type PublicSlide = PublicDeckResponse['slides'][number];

/** An exercise slide in the shape ExerciseSlide renders (no run, no own answers, no solutions). */
export function exerciseSlideOf(s: PublicSlide): StudentSlideResponse {
	return { index: s.index, kind: s.kind, html: s.html, exercises: s.exercises ?? [], run: null };
}

// Review slides are plain slides or (self-study) exercise slides. PDFs only ever hold the plain ones.
import type { ReviewSlide, StudentSlideResponse } from './types.js';

/** A missing `kind` (older backends) counts as a plain slide. */
export const isExerciseSlide = (s: Pick<ReviewSlide, 'kind'>): boolean => s.kind === 'exercise';

/** The slides a PDF may contain: no exercise slides. */
export function plainSlides<T extends Pick<ReviewSlide, 'kind'>>(slides: T[]): T[] {
	return slides.filter((s) => !isExerciseSlide(s));
}

/** The review slide in the shape `ExerciseSlide` renders. */
export function asExerciseSlide(s: ReviewSlide): StudentSlideResponse {
	return { index: s.index, kind: 'exercise', html: s.html, exercises: s.exercises ?? [], solutions: s.solutions ?? {} };
}

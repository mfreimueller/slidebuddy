import { describe, expect, it } from 'vitest';
import { asExerciseSlide, isExerciseSlide, plainSlides } from './reviewSlides.js';
import { loadReviews } from './student.js';
import type { ReviewResponse, ReviewSlide } from './types.js';

const slides: ReviewSlide[] = [
	{ index: 1, kind: 'slide', html: 'a' },
	{ index: 2, kind: 'exercise', html: 'b', exercises: [], solutions: {} },
	{ index: 3, html: 'older backend, no kind' },
	{ index: 4, kind: 'slide', html: 'c' }
];

describe('review slides', () => {
	it('a missing kind counts as a plain slide', () => {
		expect(isExerciseSlide(slides[2]!)).toBe(false);
		expect(isExerciseSlide(slides[1]!)).toBe(true);
	});

	it('plainSlides (what PDFs print) drops exercise slides only', () => {
		expect(plainSlides(slides).map((s) => s.index)).toEqual([1, 3, 4]);
	});

	it('asExerciseSlide fills in missing exercises and solutions', () => {
		expect(asExerciseSlide({ index: 2, kind: 'exercise', html: 'x' })).toEqual({
			index: 2,
			kind: 'exercise',
			html: 'x',
			exercises: [],
			solutions: {}
		});
	});

	it('loadReviews (All as PDF) drops exercise slides and decks that only had exercises', async () => {
		const review = (title: string, s: ReviewSlide[]): ReviewResponse => ({ title, maxSlide: 9, css: '', slides: s });
		const out = await loadReviews(
			[
				{ kind: 'course', courseId: 'c', slug: 'a' },
				{ kind: 'course', courseId: 'c', slug: 'b' }
			],
			async (src) => (src.kind === 'course' && src.slug === 'a' ? review('a', slides) : review('b', [slides[1]!]))
		);
		expect(out.map((r) => r.title)).toEqual(['a']);
		expect(out[0]!.slides.map((s) => s.index)).toEqual([1, 3, 4]);
	});
});

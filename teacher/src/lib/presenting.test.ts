import { describe, expect, it } from 'vitest';
import { ranges, visibilityHint } from './presenting.js';
import type { TeacherPresentationState } from './types.js';

function state(currentSlide: number, studentVisible: number[], slideCount = 10): TeacherPresentationState {
	return { currentSlide, studentVisible, slideCount } as TeacherPresentationState;
}

describe('ranges', () => {
	it('collapses consecutive numbers', () => {
		expect(ranges([1, 2, 3, 5])).toBe('1–3, 5');
	});
});

describe('visibilityHint', () => {
	it('title slide', () => {
		expect(visibilityHint(state(1, [1]), 'slide')).toBe('Schüler:innen sehen die Titelfolie mit dir');
	});

	it('middle slide stays on the projector', () => {
		expect(visibilityHint(state(4, [1, 2, 3]), 'slide')).toBe(
			'Schüler:innen können die Folien 1–3 öffnen. Diese Folie bleibt auf dem Beamer.'
		);
	});

	it('last slide reached and visible is unlocked, not on the projector', () => {
		const hint = visibilityHint(state(10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'slide');
		expect(hint).toBe('Schüler:innen können die Folien 1–10 öffnen – die letzte Folie ist auch freigeschaltet.');
		expect(hint).not.toContain('Beamer');
	});

	it('last slide that is not visible (dashboard) keeps the old wording', () => {
		expect(visibilityHint(state(10, [1, 2, 3, 9]), 'dashboard')).toBe(
			'Schüler:innen können die Folien 1–3, 9 öffnen. Diese Folie bleibt auf dem Beamer.'
		);
	});

	it('last slide that is an exercise and not running keeps the old wording', () => {
		expect(visibilityHint(state(10, [1, 2, 9]), 'exercise')).toBe(
			'Schüler:innen können die Folien 1–2, 9 öffnen. Diese Folie bleibt auf dem Beamer.'
		);
	});

	it('running exercise: everyone is on this slide', () => {
		expect(visibilityHint(state(5, [1, 2, 5]), 'exercise')).toBe('Alle sind auf dieser Folie');
	});

	it('no slides yet', () => {
		expect(visibilityHint(state(2, []), 'slide')).toBe(
			'Schüler:innen sehen noch keine Folien. Diese Folie bleibt auf dem Beamer.'
		);
	});
});

describe('open exercises helpers', async () => {
	const { onlyOpenExercises, openAnswersSlide } = await import('./presenting.js');
	it('onlyOpenExercises', () => {
		expect(onlyOpenExercises([])).toBe(false);
		expect(onlyOpenExercises([{ type: 'open' }])).toBe(true);
		expect(onlyOpenExercises([{ type: 'open' }, { type: 'mc' }])).toBe(false);
	});
	const slides = [
		{ index: 1, kind: 'slide' as const, exercises: [] },
		{ index: 2, kind: 'exercise' as const, exercises: [{ type: 'open' }] },
		{ index: 3, kind: 'dashboard' as const, exercises: [] },
		{ index: 4, kind: 'exercise' as const, exercises: [{ type: 'mc' }] }
	];
	it('openAnswersSlide picks the started open exercise slide, also from its results slide', () => {
		expect(openAnswersSlide(slides, 2, [{ slide: 2 }])).toBe(2);
		expect(openAnswersSlide(slides, 3, [{ slide: 2 }])).toBe(2);
		expect(openAnswersSlide(slides, 2, [])).toBeNull();
		expect(openAnswersSlide(slides, 4, [{ slide: 4 }])).toBeNull();
		expect(openAnswersSlide(slides, 1, [{ slide: 2 }])).toBeNull();
	});
});

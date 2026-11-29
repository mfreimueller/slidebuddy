import { describe, expect, it } from 'vitest';
import { answeredCount, exerciseStatus, hasUnsavedChanges, timeText } from './exercise.js';
import type { AnswerPayload } from './types.js';

const mc = (choice: number): AnswerPayload => ({ type: 'mc', choice });
const text = (answer: string): AnswerPayload => ({ type: 'text', answer });

describe('answeredCount', () => {
	it('counts filled-in answers only', () => {
		expect(answeredCount(['a', 'b'], {})).toBe(0);
		expect(answeredCount(['a', 'b'], { a: mc(0) })).toBe(1);
		expect(answeredCount(['a', 'b'], { a: mc(0), b: text('x') })).toBe(2);
	});
	it('ignores blank text and unknown ids', () => {
		expect(answeredCount(['a', 'b'], { a: text('  '), z: mc(1) })).toBe(0);
	});
});

describe('hasUnsavedChanges', () => {
	it('is true for a new or changed answer', () => {
		expect(hasUnsavedChanges(['a'], { a: mc(1) }, {})).toBe(true);
		expect(hasUnsavedChanges(['a'], { a: mc(1) }, { a: mc(0) })).toBe(true);
	});
	it('is false when equal, blank or missing', () => {
		expect(hasUnsavedChanges(['a'], { a: mc(1) }, { a: mc(1) })).toBe(false);
		expect(hasUnsavedChanges(['a'], { a: text(' hi ') }, { a: text('hi') })).toBe(false);
		expect(hasUnsavedChanges(['a'], { a: text('') }, { a: text('hi') })).toBe(false);
		expect(hasUnsavedChanges(['a'], {}, {})).toBe(false);
	});
});

describe('exerciseStatus', () => {
	it('derives the four states', () => {
		expect(exerciseStatus({ open: true, submitted: false, unsaved: true })).toBe('not-submitted');
		expect(exerciseStatus({ open: true, submitted: true, unsaved: false })).toBe('submitted');
		expect(exerciseStatus({ open: true, submitted: true, unsaved: true })).toBe('unsaved');
		expect(exerciseStatus({ open: false, submitted: true, unsaved: false })).toBe('closed');
	});
});

describe('timeText', () => {
	it('formats local HH:MM', () => {
		const d = new Date(2026, 0, 5, 9, 7);
		expect(timeText(d.toISOString())).toBe('09:07');
	});
	it('returns null for missing or invalid input', () => {
		expect(timeText(null)).toBeNull();
		expect(timeText('nope')).toBeNull();
	});
});

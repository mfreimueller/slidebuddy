import { describe, expect, it } from 'vitest';
import { answeredCount, normalizePayload, exerciseStatus, hasUnsavedChanges, mcTwoColumns, parsonsLineStates, timeText } from './exercise.js';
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

describe('open exercises', () => {
	const open = (text: string): AnswerPayload => ({ type: 'open', text });
	const done: AnswerPayload = { type: 'open', done: true };
	it('counts text and done, not blank text or an untoggled Done', () => {
		expect(answeredCount(['a'], { a: open('hello') })).toBe(1);
		expect(answeredCount(['a'], { a: done })).toBe(1);
		expect(answeredCount(['a'], { a: open('  \n ') })).toBe(0);
		expect(answeredCount(['a'], { a: { type: 'open' } })).toBe(0);
	});
	it('normalises text (trim, LF) and compares normalised', () => {
		expect(normalizePayload(open('  a\r\nb \n'))).toEqual({ type: 'open', text: 'a\nb' });
		expect(normalizePayload(done)).toEqual(done);
		expect(hasUnsavedChanges(['a'], { a: open(' hi\r\n') }, { a: open('hi') })).toBe(false);
		expect(hasUnsavedChanges(['a'], { a: done }, { a: open('hi') })).toBe(true);
	});
});

describe('mcTwoColumns', () => {
	it('is true when every option is short and single-line', () => {
		expect(mcTwoColumns(['a', 'b', 'x'.repeat(60)])).toBe(true);
	});
	it('is false when one option is longer than 60 characters', () => {
		expect(mcTwoColumns(['a', 'x'.repeat(61)])).toBe(false);
	});
	it('is false when an option has a line break', () => {
		expect(mcTwoColumns(['a', 'b\nc'])).toBe(false);
		expect(mcTwoColumns(['a', 'b\r\nc'])).toBe(false);
	});
	it('is false for fewer than two options', () => {
		expect(mcTwoColumns([])).toBe(false);
		expect(mcTwoColumns(['a'])).toBe(false);
	});
});

describe('parsonsLineStates', () => {
	const a = { id: '0', code: 'if x:', indent: 0 };
	const b = { id: '1', code: 'go()', indent: 1 };
	const herring = { id: '2', code: 'stop()', indent: 0 };
	it('marks lines with the same code and indent at the same position', () => {
		expect(parsonsLineStates([a, b], [a, b])).toEqual(['right', 'right']);
	});
	it('marks a wrong indent or position', () => {
		expect(parsonsLineStates([a, { ...b, indent: 0 }], [a, b])).toEqual(['right', 'wrong']);
		expect(parsonsLineStates([b, a], [a, b])).toEqual(['wrong', 'wrong']);
	});
	it('does not mark an unused herring at the end as wrong', () => {
		expect(parsonsLineStates([a, b, herring], [a, b])).toEqual(['right', 'right', 'extra']);
	});
	it('marks a used herring and the solution line it displaced as wrong', () => {
		expect(parsonsLineStates([a, herring, b], [a, b])).toEqual(['right', 'wrong', 'wrong']);
	});
	it('treats identical lines as interchangeable', () => {
		const twin = { ...b, id: '3' };
		expect(parsonsLineStates([a, twin, b], [a, b])).toEqual(['right', 'right', 'extra']);
	});
});

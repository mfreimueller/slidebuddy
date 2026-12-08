import { describe, expect, it } from 'vitest';
import { checkMc, checkParsons, checkText, normaliseText, selfCheck } from './selfcheck.js';
import type { PublicExercise, PublicLine } from './types.js';

describe('mc', () => {
	it.each([
		[2, 2, true],
		[0, 2, false],
		[1, 0, false],
		[0, 0, true]
	])('choice %i, correct %i -> %s', (choice, correctIndex, correct) => {
		expect(checkMc(choice, correctIndex)).toEqual({ correct, score: correct ? 1 : 0 });
	});
});

describe('text', () => {
	const cases: [string, string, string[], boolean, boolean][] = [
		['exact', 'Foo', ['Foo'], false, true],
		['trim', '  Foo  ', ['Foo'], false, true],
		['collapsed inner whitespace', 'a   b\t c', ['a b c'], false, true],
		['case folded by default', 'FOO', ['foo'], false, true],
		['accepted is folded too', 'foo', ['FOO'], false, true],
		['one of several', 'bar', ['foo', 'bar'], false, true],
		['wrong', 'baz', ['foo', 'bar'], false, false],
		['caseSensitive: other case is wrong', 'foo', ['Foo'], true, false],
		['caseSensitive: same case is right', 'Foo', ['Foo'], true, true],
		['caseSensitive still trims and collapses', '  Fo   o ', ['Fo o'], true, true],
		['empty answer is wrong', '   ', ['foo'], false, false]
	];
	it.each(cases)('%s', (_n, answer, accepted, caseSensitive, correct) => {
		expect(checkText(answer, accepted, caseSensitive)).toEqual({ correct, score: correct ? 1 : 0 });
	});

	it('normalises like the backend', () => {
		expect(normaliseText('  Ab  Cd ')).toBe('ab cd');
		expect(normaliseText('  Ab  Cd ', true)).toBe('Ab Cd');
	});
});

describe('parsons', () => {
	// Board lines (shuffled): ids are positions. Solution: if x: / go() (indent 1) / go() (indent 1) / end().
	const lines: PublicLine[] = [
		{ id: '0', code: 'go()', indent: 1 },
		{ id: '1', code: 'end()', indent: 0 },
		{ id: '2', code: 'if x:', indent: 0 },
		{ id: '3', code: 'go()', indent: 1 },
		{ id: '4', code: 'stop()', indent: 1 }, // red herring
		{ id: '5', code: 'go()', indent: 0 } // same code, wrong indent: a herring too
	];
	const solution = ['2', '0', '3', '1'];

	it('is correct for the solution order', () => {
		expect(checkParsons(lines, solution, ['2', '0', '3', '1'])).toEqual({ correct: true, score: 1 });
	});
	it('treats identical lines as interchangeable', () => {
		expect(checkParsons(lines, solution, ['2', '3', '0', '1']).correct).toBe(true);
	});
	it('the herrings after the last slot are not graded (the board holds every line)', () => {
		expect(checkParsons(lines, solution, ['2', '0', '3', '1', '4', '5']).correct).toBe(true);
	});
	it('checks the indent: same code with another indent fails its slot', () => {
		// slot 2 gets 'go()' with indent 0
		expect(checkParsons(lines, solution, ['2', '0', '5', '1'])).toEqual({ correct: false, score: 0.75 });
	});
	it('a herring in a slot fails that slot; the shifted lines after it can match by accident', () => {
		expect(checkParsons(lines, solution, ['2', '4', '0', '3', '1'])).toEqual({ correct: false, score: 0.5 });
	});
	it('wrong order gives the share of lines in the right place', () => {
		expect(checkParsons(lines, solution, ['1', '2', '0', '3'])).toEqual({ correct: false, score: 0.25 });
	});
	it('a short order leaves slots empty', () => {
		expect(checkParsons(lines, solution, ['2', '0'])).toEqual({ correct: false, score: 0.5 });
		expect(checkParsons(lines, solution, [])).toEqual({ correct: false, score: 0 });
	});
	it('ignores unknown ids', () => {
		expect(checkParsons(lines, solution, ['2', 'x', '3', '1'])).toEqual({ correct: false, score: 0.75 });
	});
});

describe('selfCheck', () => {
	const mc: PublicExercise = { id: 'a', type: 'mc', title: 't', question: 'q', options: ['x', 'y'] };
	const text: PublicExercise = { id: 'b', type: 'text', title: 't', prompt: 'p' };
	const parsons: PublicExercise = {
		id: 'c',
		type: 'parsons',
		title: 't',
		description: '',
		lines: [
			{ id: '0', code: 'a', indent: 0 },
			{ id: '1', code: 'b', indent: 0 }
		]
	};
	const open: PublicExercise = { id: 'd', type: 'open', title: 't', prompt: 'p', input: 'text' };

	it('dispatches by type', () => {
		expect(selfCheck(mc, { type: 'mc', correctIndex: 1 }, { type: 'mc', choice: 1 })?.correct).toBe(true);
		expect(selfCheck(text, { type: 'text', accepted: ['Yes'], caseSensitive: true }, { type: 'text', answer: 'yes' })?.correct).toBe(false);
		expect(selfCheck(text, { type: 'text', accepted: ['Yes'] }, { type: 'text', answer: 'yes' })?.correct).toBe(true);
		expect(selfCheck(parsons, { type: 'parsons', order: ['1', '0'] }, { type: 'parsons', order: ['1', '0'] })?.correct).toBe(true);
		expect(selfCheck(parsons, { type: 'parsons', order: ['1', '0'] }, { type: 'parsons', order: ['0', '1'] })?.correct).toBe(false);
	});
	it('gives no verdict for open exercises, without a solution or without an answer', () => {
		expect(selfCheck(open, undefined, { type: 'open', done: true })).toBeNull();
		expect(selfCheck(mc, undefined, { type: 'mc', choice: 0 })).toBeNull();
		expect(selfCheck(mc, { type: 'mc', correctIndex: 0 }, undefined)).toBeNull();
		expect(selfCheck(mc, { type: 'mc', correctIndex: 0 }, { type: 'text', answer: 'x' })).toBeNull();
	});
});

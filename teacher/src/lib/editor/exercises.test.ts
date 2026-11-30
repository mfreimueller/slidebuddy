import { describe, expect, it } from 'vitest';
import {
	MAX_EXERCISES_PER_SLIDE,
	newExercise,
	pasteToLines,
	promptOf,
	seededShuffle,
	summarise,
	switchType,
	validateExercise,
	validateSlide
} from './exercises';
import { exerciseToMarkdown } from './forms';

const codes = (v: Record<string, unknown>) => validateExercise(v).map((i) => i.code);

describe('pasteToLines', () => {
	it('detects 4 spaces', () => {
		const text = 'def f(x):\n    if x:\n        return 1\n    return 0\n';
		expect(pasteToLines(text)).toEqual([
			{ code: 'def f(x):', indent: 0 },
			{ code: 'if x:', indent: 1 },
			{ code: 'return 1', indent: 2 },
			{ code: 'return 0', indent: 1 }
		]);
	});
	it('detects 2 spaces', () => {
		expect(pasteToLines('a {\n  b {\n    c\n  }\n}').map((l) => l.indent)).toEqual([0, 1, 2, 1, 0]);
	});
	it('detects tabs and CRLF, drops blank lines', () => {
		expect(pasteToLines('if x:\r\n\r\n\tfoo\r\n\t\tbar')).toEqual([
			{ code: 'if x:', indent: 0 },
			{ code: 'foo', indent: 1 },
			{ code: 'bar', indent: 2 }
		]);
	});
	it('removes a common indent and caps at 6', () => {
		expect(pasteToLines('    a\n      b')[0]).toEqual({ code: 'a', indent: 0 });
		expect(pasteToLines('a\n' + ' '.repeat(40) + 'b')[1]!.indent).toBe(6);
	});
	it('handles empty input', () => {
		expect(pasteToLines('  \n\n')).toEqual([]);
	});
});

describe('type switching', () => {
	it('keeps title and main text', () => {
		const mc = { ...newExercise('mc', 'Quick', 'Was ist 1+1?'), options: ['1', '2'] };
		const text = switchType(mc, 'text');
		expect(text).toMatchObject({ type: 'text', title: 'Quick', prompt: 'Was ist 1+1?' });
		const parsons = switchType(text, 'parsons');
		expect(promptOf(parsons)).toBe('Was ist 1+1?');
		expect(switchType(parsons, 'open')).toMatchObject({ type: 'open', title: 'Quick', prompt: 'Was ist 1+1?', input: 'text' });
		expect(switchType(mc, 'mc')).toBe(mc);
	});
});

describe('validateExercise', () => {
	it('accepts a complete mc', () => {
		expect(codes({ type: 'mc', title: 'T', question: 'Q', options: ['a', 'b'], correctIndex: 1 })).toEqual([]);
	});
	it('flags mc problems', () => {
		const base = { type: 'mc', title: 'T', question: 'Q' };
		expect(codes({ ...base, options: ['a'], correctIndex: 0 })).toContain('mcOptionsMin');
		expect(codes({ ...base, options: Array(9).fill('x').map((x, i) => x + i), correctIndex: 0 })).toContain('mcOptionsMax');
		expect(codes({ ...base, options: ['a', 'b'], correctIndex: 2 })).toContain('mcCorrect');
		expect(codes({ ...base, options: ['a', 'a'], correctIndex: 0 })).toContain('mcDistinct');
		expect(codes({ ...base, options: ['a', ' '], correctIndex: 0 })).toContain('mcOptionEmpty');
		expect(codes({ ...base, question: ' ', options: ['a', 'b'], correctIndex: 0 })).toContain('promptMissing');
	});
	it('flags text problems', () => {
		expect(codes({ type: 'text', title: '', prompt: 'p', accepted: [] })).toEqual(['titleMissing', 'textAcceptedMin']);
		expect(codes({ type: 'text', title: 't', prompt: 'p', accepted: ['x', ''] })).toEqual(['textAcceptedEmpty']);
	});
	it('flags parsons problems and warns about long lines', () => {
		const line = (code: string, indent = 0) => ({ code, indent });
		const p = (solution: unknown[], redHerrings: unknown[] = []) => ({ type: 'parsons', title: 't', description: '', solution, redHerrings });
		expect(codes(p([line('a')]))).toEqual(['parsonsMin']);
		expect(codes(p([line('a'), line('  b')]))).toEqual(['parsonsLeading']);
		expect(codes(p([line('a'), line('')]))).toEqual(['parsonsLineEmpty']);
		expect(codes(p([line('a'), line('b', 7)]))).toEqual(['parsonsIndent']);
		expect(codes(p([line('a'), line('b')], [line(' x')]))).toEqual(['herringLeading']);
		expect(codes(p([line('a'), line('b')], Array(11).fill(line('x'))))).toEqual(['herringsMax']);
		const long = validateExercise(p([line('a'), line('x'.repeat(41))]));
		expect(long).toEqual([{ code: 'longLine', severity: 'warning', n: 2 }]);
		expect(summarise(long)).toEqual({ state: 'hints', n: 1 });
	});
	it('flags open placeholder without text input', () => {
		expect(codes({ type: 'open', title: 't', prompt: 'p', input: 'none', placeholder: 'x' })).toEqual(['openPlaceholder']);
		expect(codes({ type: 'open', title: 't', prompt: 'p', input: 'text', placeholder: 'x' })).toEqual([]);
	});
	it('flags unknown types and summarises', () => {
		expect(codes({ type: 'x' })).toEqual(['unknownType']);
		expect(summarise([])).toEqual({ state: 'valid' });
		expect(summarise(validateExercise({ type: 'x' }))).toEqual({ state: 'errors', n: 1 });
	});
	it('allows one exercise per slide; more is an error', () => {
		const e = { value: newExercise('open', 't', 'p'), raw: null };
		expect(MAX_EXERCISES_PER_SLIDE).toBe(1);
		for (const k of [2, 3, 4]) {
			const slide = validateSlide(Array.from({ length: k }, () => e)).slide;
			expect(slide.map((i) => [i.code, i.severity, i.n])).toEqual([['tooMany', 'error', k]]);
		}
		expect(validateSlide([e]).slide).toEqual([]);
		expect(validateSlide([]).slide).toEqual([]);
	});
});

describe('round trip', () => {
	it('keeps the raw text while the value is unchanged', () => {
		const raw = '{"type":"open","title":"T","prompt":"P"}';
		const value = JSON.parse(raw);
		expect(exerciseToMarkdown({ value, raw })).toContain(raw);
		expect(exerciseToMarkdown({ value: { ...value, prompt: 'Q' }, raw })).toContain('"prompt": "Q"');
	});
});

describe('seededShuffle', () => {
	it('is deterministic and a permutation', () => {
		const items = [1, 2, 3, 4, 5, 6];
		const a = seededShuffle(items, 'x');
		expect(a).toEqual(seededShuffle(items, 'x'));
		expect([...a].sort()).toEqual(items);
	});
});

import { describe, expect, it } from 'vitest';
import { History } from './history';

describe('History', () => {
	it('undoes and redoes', () => {
		const h = new History();
		h.record('a');
		h.record('b');
		expect(h.undo('c')).toBe('b');
		expect(h.undo('b')).toBe('a');
		expect(h.undo('a')).toBeNull();
		expect(h.redo('a')).toBe('b');
		expect(h.redo('b')).toBe('c');
		expect(h.redo('c')).toBeNull();
	});

	it('a new edit clears redo', () => {
		const h = new History();
		h.record('a');
		h.undo('b');
		h.record('a');
		expect(h.canRedo).toBe(false);
	});

	it('merges edits with the same key inside the window only', () => {
		const h = new History(200, 1000);
		h.record('a', 'f', 0);
		h.record('ab', 'f', 500);
		h.record('abc', 'f', 2000);
		h.record('abcd', 'g', 1300);
		expect(h.steps).toBe(3);
		expect(h.undo('x')).toBe('abcd');
	});

	it('keeps at least 50 steps (limit 200) and drops the oldest beyond the limit', () => {
		const h = new History(200);
		for (let i = 0; i < 250; i++) h.record(String(i));
		expect(h.steps).toBe(200);
		let n = 0;
		while (h.undo('x') !== null) n++;
		expect(n).toBe(200);
	});
});

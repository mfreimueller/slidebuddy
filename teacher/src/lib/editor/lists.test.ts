import { describe, expect, it } from 'vitest';
import { applyInline } from './inline';
import { flattenList, unflattenList } from './lists';

describe('lists', () => {
	it('flattens and unflattens with sub-items', () => {
		const list = {
			ordered: true,
			start: 3,
			items: [
				{ text: 'a', children: ['a1', 'a2'] },
				{ text: 'b', children: [] }
			]
		};
		const rows = flattenList(list);
		expect(rows.map((r) => `${r.depth}${r.text}`)).toEqual(['0a', '1a1', '1a2', '0b']);
		expect(unflattenList(rows, list)).toEqual(list);
	});

	it('a leading sub-item becomes a top-level item', () => {
		expect(unflattenList([{ text: 'x', depth: 1 }], { ordered: false, start: 1 }).items).toEqual([
			{ text: 'x', children: [] }
		]);
	});
});

describe('applyInline', () => {
	it('wraps the selection', () => {
		expect(applyInline('hello world', 6, 11, 'bold')).toEqual({ value: 'hello **world**', start: 8, end: 13 });
		expect(applyInline('x', 0, 1, 'code').value).toBe('`x`');
	});
	it('toggles off when already wrapped', () => {
		expect(applyInline('**a**', 2, 3, 'bold')).toEqual({ value: 'a', start: 0, end: 1 });
	});
	it('inserts empty markers without a selection', () => {
		expect(applyInline('ab', 1, 1, 'italic')).toEqual({ value: 'a**b', start: 2, end: 2 });
	});
	it('builds a link and selects the url', () => {
		const r = applyInline('see docs', 4, 8, 'link');
		expect(r.value).toBe('see [docs](https://)');
		expect(r.value.slice(r.start, r.end)).toBe('https://');
	});
});

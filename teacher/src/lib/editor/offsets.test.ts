import { describe, expect, it } from 'vitest';
import { slideAtOffset, slideOffsets, slideTitle } from './offsets';
import { splitDeck } from './split';

const text = '---\nmarp: true\n---\n\n# A\n\n---\n\n## B\n\n- x\n\n---\n\nplain\n';

describe('slideOffsets', () => {
	it('points at the start of each slide', () => {
		const parts = splitDeck(text);
		const offs = slideOffsets(parts);
		expect(offs.map((o, i) => text.slice(o, o + parts.slides[i]!.md.length))).toEqual(parts.slides.map((s) => s.md));
	});
	it('finds the slide at a position', () => {
		const parts = splitDeck(text);
		expect(slideAtOffset(parts, 0)).toBe(0);
		expect(slideAtOffset(parts, text.indexOf('- x'))).toBe(1);
		expect(slideAtOffset(parts, text.length)).toBe(2);
	});
});

describe('slideTitle', () => {
	it('takes the first heading', () => {
		expect(slideTitle('<!-- _class: lead -->\n\n# **Hi** there\n\n## sub')).toBe('Hi there');
		expect(slideTitle('no heading')).toBe('');
	});
});

import { describe, expect, it } from 'vitest';
import { chipLayout, chipTier, CHIP_FONT_PX, fitFactor, MAX_CHIPS, sortGroups } from './results.js';

const g = (answer: string, count: number, correct?: boolean) => ({ answer, count, correct });

describe('sortGroups', () => {
	it('sorts by count desc, then answer', () => {
		expect(sortGroups([g('b', 1), g('c', 3), g('a', 1), g('B2', 3)]).map((x) => x.answer)).toEqual(['B2', 'c', 'a', 'b']);
	});
	it('does not mutate its input', () => {
		const input = [g('a', 1), g('b', 2)];
		sortGroups(input);
		expect(input[0]!.answer).toBe('a');
	});
});

describe('chipTier', () => {
	it('steps down with frequency', () => {
		expect(chipTier(9, 9)).toBe('l');
		expect(chipTier(5, 9)).toBe('m');
		expect(chipTier(1, 9)).toBe('s');
	});
	it('keeps everyone-once answers medium', () => {
		expect(chipTier(1, 1)).toBe('m');
	});
	it('never goes below a readable size', () => {
		expect(Math.min(...Object.values(CHIP_FONT_PX))).toBeGreaterThanOrEqual(20);
	});
});

describe('chipLayout', () => {
	it('shows everything up to the cap', () => {
		const out = chipLayout(Array.from({ length: MAX_CHIPS }, (_, i) => g(`a${i}`, 1)));
		expect(out.chips).toHaveLength(MAX_CHIPS);
		expect(out.more).toBeNull();
	});
	it('says each given once when only singletons are left', () => {
		const groups = [g('x', 4), ...Array.from({ length: 14 }, (_, i) => g(`a${String(i).padStart(2, '0')}`, 1))];
		const out = chipLayout(groups);
		expect(out.chips).toHaveLength(12);
		expect(out.more).toBe('+ 3 weitere (je einmal genannt)');
	});
	it('plain "more" when the rest has repeats', () => {
		const groups = Array.from({ length: 14 }, (_, i) => g(`a${String(i).padStart(2, '0')}`, 14 - i));
		expect(chipLayout(groups).more).toBe('+ 2 weitere');
	});
	it('assigns tiers relative to the top answer', () => {
		const out = chipLayout([g('a', 6), g('b', 3), g('c', 1)]);
		expect(out.chips.map((c) => c.tier)).toEqual(['l', 'm', 's']);
	});
});

describe('fitFactor', () => {
	it('is 1 when it fits', () => expect(fitFactor(500, 400)).toBe(1));
	it('shrinks proportionally', () => expect(fitFactor(300, 400)).toBeCloseTo(0.75));
	it('never below the minimum', () => expect(fitFactor(100, 400)).toBe(0.6));
	it('ignores degenerate input', () => expect(fitFactor(0, 0)).toBe(1));
});

describe('open answer wall', () => {
	it('keeps submission order and caps the cards', async () => {
		const { wallLayout, openSummary, MAX_WALL_CARDS } = await import('./results.js');
		const texts = Array.from({ length: MAX_WALL_CARDS + 3 }, (_, i) => `t${i}`);
		const w = wallLayout(texts);
		expect(w.cards).toEqual(texts.slice(0, MAX_WALL_CARDS));
		expect(w.more).toBe('+ 3 weitere');
		expect(wallLayout(['a', 'b']).more).toBeNull();
		expect(openSummary('text', 1, 5)).toBe('1 Antwort');
		expect(openSummary('text', 7, 5)).toBe('7 Antworten');
		expect(openSummary('none', 3, 10)).toBe('3 von 10 erledigt');
		expect(openSummary('none', 4, 2)).toBe('4 von 4 erledigt');
	});
});

import { describe, expect, it, vi } from 'vitest';
import { loadRailCollapsed, RAIL_KEY, saveRailCollapsed } from './rail.svelte.js';

describe('rail collapsed state', () => {
	it('defaults to expanded', () => {
		expect(loadRailCollapsed({ getItem: () => null })).toBe(false);
		expect(loadRailCollapsed(undefined)).toBe(false);
	});
	it('reads a stored collapsed flag', () => {
		const getItem = vi.fn(() => '1');
		expect(loadRailCollapsed({ getItem })).toBe(true);
		expect(getItem).toHaveBeenCalledWith(RAIL_KEY);
	});
	it('stores collapsed and clears when expanded', () => {
		const setItem = vi.fn();
		const removeItem = vi.fn();
		saveRailCollapsed(true, { setItem, removeItem });
		expect(setItem).toHaveBeenCalledWith(RAIL_KEY, '1');
		saveRailCollapsed(false, { setItem, removeItem });
		expect(removeItem).toHaveBeenCalledWith(RAIL_KEY);
	});
	it('survives a throwing storage', () => {
		const boom = () => {
			throw new Error('denied');
		};
		expect(loadRailCollapsed({ getItem: boom })).toBe(false);
		expect(() => saveRailCollapsed(true, { setItem: boom, removeItem: boom })).not.toThrow();
	});
});

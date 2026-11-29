import { describe, expect, it, vi } from 'vitest';
import { currentFullscreenElement, exitFullscreen, fitBox, fullscreenSupport, requestFullscreen, swipeDirection } from './fullscreen.js';

describe('fullscreenSupport', () => {
	it('uses native fullscreen when the document and element support it', () => {
		expect(fullscreenSupport({ fullscreenEnabled: true }, { requestFullscreen: async () => {} })).toBe('native');
	});
	it('accepts the webkit-prefixed element API', () => {
		expect(fullscreenSupport({}, { webkitRequestFullscreen: () => {} })).toBe('native');
	});
	it('falls back to the focus view (iPhone Safari)', () => {
		expect(fullscreenSupport({ fullscreenEnabled: false }, {})).toBe('focus');
		expect(fullscreenSupport({ fullscreenEnabled: false }, { requestFullscreen: async () => {} })).toBe('focus');
	});
});

describe('request / exit', () => {
	it('prefers the standard API and falls back to webkit', async () => {
		const std = vi.fn(async () => {});
		const wk = vi.fn();
		await requestFullscreen({ requestFullscreen: std, webkitRequestFullscreen: wk });
		expect(std).toHaveBeenCalled();
		expect(wk).not.toHaveBeenCalled();
		await requestFullscreen({ webkitRequestFullscreen: wk });
		expect(wk).toHaveBeenCalled();
		await expect(requestFullscreen({})).rejects.toThrow();
	});
	it('exits only while something is fullscreen', async () => {
		const exit = vi.fn(async () => {});
		await exitFullscreen({ exitFullscreen: exit });
		expect(exit).not.toHaveBeenCalled();
		const el = {} as Element;
		await exitFullscreen({ fullscreenElement: el, exitFullscreen: exit });
		expect(exit).toHaveBeenCalledTimes(1);
		const wk = vi.fn();
		await exitFullscreen({ webkitFullscreenElement: el, webkitExitFullscreen: wk });
		expect(wk).toHaveBeenCalled();
		expect(currentFullscreenElement({ webkitFullscreenElement: el })).toBe(el);
	});
});

describe('swipeDirection', () => {
	it('swipe left is next, right is previous', () => {
		expect(swipeDirection(-80, 5)).toBe('next');
		expect(swipeDirection(80, -5)).toBe('prev');
	});
	it('ignores short swipes', () => {
		expect(swipeDirection(-49, 0)).toBeNull();
		expect(swipeDirection(50, 0)).toBe('prev');
	});
	it('ignores vertical and diagonal swipes', () => {
		expect(swipeDirection(60, 200)).toBeNull();
		expect(swipeDirection(-70, 60)).toBeNull();
		expect(swipeDirection(0, 300)).toBeNull();
	});
});

describe('fitBox', () => {
	it('is height-limited in a wide area', () => {
		expect(fitBox(2000, 720)).toEqual({ width: 1280, height: 720 });
	});
	it('is width-limited in a tall area', () => {
		expect(fitBox(390, 800)).toEqual({ width: 390, height: 219 });
	});
	it('handles an exact fit and degenerate sizes', () => {
		expect(fitBox(1920, 1080)).toEqual({ width: 1920, height: 1080 });
		expect(fitBox(0, 500)).toEqual({ width: 0, height: 0 });
		expect(fitBox(-1, 500)).toEqual({ width: 0, height: 0 });
	});
});

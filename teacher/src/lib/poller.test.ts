import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPoller } from './poller.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createPoller', () => {
	it('runs at once, then every interval', async () => {
		const run = vi.fn(async () => {});
		const p = createPoller({ run, intervalMs: 3000 });
		p.start();
		await vi.advanceTimersByTimeAsync(0);
		expect(run).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(3000);
		expect(run).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(6000);
		expect(run).toHaveBeenCalledTimes(4);
		p.stop();
	});

	it('never overlaps: the interval starts after a slow run finished', async () => {
		let active = 0;
		let max = 0;
		const run = vi.fn(async () => {
			active++;
			max = Math.max(max, active);
			await new Promise((r) => setTimeout(r, 5000));
			active--;
		});
		const p = createPoller({ run, intervalMs: 3000 });
		p.start();
		await vi.advanceTimersByTimeAsync(4000);
		p.refresh();
		await vi.advanceTimersByTimeAsync(1000);
		expect(max).toBe(1);
		expect(run).toHaveBeenCalledTimes(2); // the refresh ran right after the first run
		p.stop();
	});

	it('stop prevents further runs, also from a run in flight', async () => {
		const run = vi.fn(async () => {});
		const p = createPoller({ run, intervalMs: 1000 });
		p.start();
		await vi.advanceTimersByTimeAsync(0);
		p.stop();
		await vi.advanceTimersByTimeAsync(10000);
		expect(run).toHaveBeenCalledTimes(1);
		p.refresh();
		await vi.advanceTimersByTimeAsync(0);
		expect(run).toHaveBeenCalledTimes(1);
	});

	it('skips runs while inactive and goes on afterwards', async () => {
		let visible = false;
		const run = vi.fn(async () => {});
		const p = createPoller({ run, intervalMs: 1000, active: () => visible });
		p.start();
		await vi.advanceTimersByTimeAsync(5000);
		expect(run).not.toHaveBeenCalled();
		visible = true;
		await vi.advanceTimersByTimeAsync(1000);
		expect(run).toHaveBeenCalledTimes(1);
		p.stop();
	});

	it('keeps polling after a failed run', async () => {
		const run = vi.fn(async () => {
			throw new Error('x');
		});
		const p = createPoller({ run, intervalMs: 1000 });
		p.start();
		await vi.advanceTimersByTimeAsync(2500);
		expect(run).toHaveBeenCalledTimes(3);
		p.stop();
	});
});

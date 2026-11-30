import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api.js';
import {
	clearNameRequest,
	loadNameRequest,
	pollNameRequest,
	saveNameRequest,
	type NameRequestOutcome,
	type Visibility
} from './nameRequest.js';
import type { NameSigninStatus, StudentSessionResponse } from './student.js';

const TOKEN = 'a'.repeat(64);
const SESSION: StudentSessionResponse = { sessionToken: 's', email: 'anna@schule.at', name: 'Anna Berger', courseId: 'c1' };

function fakeVisibility() {
	let hidden = false;
	const listeners = new Set<() => void>();
	const v: Visibility = {
		isHidden: () => hidden,
		onChange: (cb) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		}
	};
	return {
		v,
		listeners,
		set(h: boolean) {
			hidden = h;
			for (const cb of [...listeners]) cb();
		}
	};
}

function setup(responses: Array<NameSigninStatus | Error>) {
	const queue = [...responses];
	const fetchStatus = vi.fn(async () => {
		const next = queue.shift() ?? { status: 'pending' as const };
		if (next instanceof Error) throw next;
		return next;
	});
	const outcomes: NameRequestOutcome[] = [];
	const persist = vi.fn();
	const vis = fakeVisibility();
	const stop = pollNameRequest(TOKEN, (o) => outcomes.push(o), {
		fetchStatus,
		persistSession: persist,
		visibility: vis.v
	});
	return { fetchStatus, outcomes, persist, vis, stop };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('pollNameRequest', () => {
	it('polls every 3 s and reports approved after persisting the session', async () => {
		const t = setup([{ status: 'pending' }, { status: 'approved', session: SESSION }]);
		expect(t.fetchStatus).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(3000);
		expect(t.fetchStatus).toHaveBeenCalledTimes(1);
		expect(t.outcomes).toEqual([]);
		await vi.advanceTimersByTimeAsync(3000);
		expect(t.persist).toHaveBeenCalledWith(SESSION);
		expect(t.outcomes).toEqual([{ kind: 'approved', session: SESSION }]);
		await vi.advanceTimersByTimeAsync(30000);
		expect(t.fetchStatus).toHaveBeenCalledTimes(2);
		expect(t.vis.listeners.size).toBe(0);
	});

	it('reports declined and expired and then stops', async () => {
		const d = setup([{ status: 'declined' }]);
		await vi.advanceTimersByTimeAsync(3000);
		expect(d.outcomes).toEqual([{ kind: 'declined' }]);
		const e = setup([{ status: 'expired' }]);
		await vi.advanceTimersByTimeAsync(3000);
		expect(e.outcomes).toEqual([{ kind: 'expired' }]);
		await vi.advanceTimersByTimeAsync(30000);
		expect(d.fetchStatus).toHaveBeenCalledTimes(1);
		expect(e.fetchStatus).toHaveBeenCalledTimes(1);
	});

	it('keeps polling after a network error, 429 and 5xx', async () => {
		const t = setup([
			new ApiError(0, 'NETWORK', 'x'),
			new ApiError(429, 'RATE_LIMITED', 'x'),
			new ApiError(503, 'INTERNAL', 'x'),
			{ status: 'declined' }
		]);
		await vi.advanceTimersByTimeAsync(3000 * 4);
		expect(t.fetchStatus).toHaveBeenCalledTimes(4);
		expect(t.outcomes).toEqual([{ kind: 'declined' }]);
	});

	it('treats 400 and 404 as expired', async () => {
		const a = setup([new ApiError(404, 'NOT_FOUND', 'x')]);
		await vi.advanceTimersByTimeAsync(3000);
		expect(a.outcomes).toEqual([{ kind: 'expired' }]);
		const b = setup([new ApiError(400, 'VALIDATION', 'x')]);
		await vi.advanceTimersByTimeAsync(3000);
		expect(b.outcomes).toEqual([{ kind: 'expired' }]);
	});

	it('pauses while the tab is hidden and asks at once when it is visible again', async () => {
		const t = setup([]);
		await vi.advanceTimersByTimeAsync(3000);
		expect(t.fetchStatus).toHaveBeenCalledTimes(1);
		t.vis.set(true);
		await vi.advanceTimersByTimeAsync(30000);
		expect(t.fetchStatus).toHaveBeenCalledTimes(1);
		t.vis.set(false);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.fetchStatus).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(3000);
		expect(t.fetchStatus).toHaveBeenCalledTimes(3);
		t.stop();
	});

	it('never runs two calls at once', async () => {
		let release: (s: NameSigninStatus) => void = () => {};
		let running = 0;
		let maxRunning = 0;
		const fetchStatus = vi.fn(
			() =>
				new Promise<NameSigninStatus>((resolve) => {
					running++;
					maxRunning = Math.max(maxRunning, running);
					release = (s) => {
						running--;
						resolve(s);
					};
				})
		);
		const vis = fakeVisibility();
		const outcomes: NameRequestOutcome[] = [];
		pollNameRequest(TOKEN, (o) => outcomes.push(o), { fetchStatus, persistSession: vi.fn(), visibility: vis.v });
		await vi.advanceTimersByTimeAsync(3000);
		// Hidden and visible again while the call is still open: no second call.
		vis.set(true);
		vis.set(false);
		await vi.advanceTimersByTimeAsync(20000);
		expect(fetchStatus).toHaveBeenCalledTimes(1);
		release({ status: 'declined' });
		await vi.advanceTimersByTimeAsync(0);
		expect(maxRunning).toBe(1);
		expect(outcomes).toEqual([{ kind: 'declined' }]);
	});

	it('stop() ends polling and ends a session that is still on its way', async () => {
		const t = setup([{ status: 'approved', session: SESSION }]);
		t.stop();
		await vi.advanceTimersByTimeAsync(30000);
		expect(t.fetchStatus).not.toHaveBeenCalled();

		let release: (s: NameSigninStatus) => void = () => {};
		const fetchStatus = vi.fn(() => new Promise<NameSigninStatus>((r) => (release = r)));
		const persist = vi.fn();
		const outcomes: NameRequestOutcome[] = [];
		const dropSession = vi.fn();
		const stop = pollNameRequest(TOKEN, (o) => outcomes.push(o), { fetchStatus, persistSession: persist, dropSession, visibility: fakeVisibility().v });
		await vi.advanceTimersByTimeAsync(3000);
		stop();
		release({ status: 'approved', session: SESSION });
		await vi.advanceTimersByTimeAsync(10000);
		expect(outcomes).toEqual([]);
		expect(persist).not.toHaveBeenCalled();
		expect(dropSession).toHaveBeenCalledExactlyOnceWith(SESSION);
		expect(fetchStatus).toHaveBeenCalledTimes(1);
	});

	it('asks at once for a resumed request', async () => {
		const fetchStatus = vi.fn(async (): Promise<NameSigninStatus> => ({ status: 'pending' }));
		const stop = pollNameRequest(TOKEN, () => {}, { fetchStatus, immediate: true, visibility: fakeVisibility().v });
		await vi.advanceTimersByTimeAsync(0);
		expect(fetchStatus).toHaveBeenCalledTimes(1);
		stop();
	});
});

describe('stored request', () => {
	function memoryStorage(initial: Record<string, string> = {}) {
		const data = new Map(Object.entries(initial));
		return {
			getItem: (k: string) => data.get(k) ?? null,
			setItem: (k: string, v: string) => void data.set(k, v),
			removeItem: (k: string) => void data.delete(k)
		};
	}
	const req = { requestToken: TOKEN, confirmCode: '07', name: 'Anna Berger', code: 'K7M2QX', title: '3A Physik' };

	it('survives a reload and can be cleared', () => {
		vi.stubGlobal('sessionStorage', memoryStorage());
		expect(loadNameRequest()).toBeNull();
		saveNameRequest(req);
		expect(loadNameRequest()).toEqual(req);
		clearNameRequest();
		expect(loadNameRequest()).toBeNull();
	});

	it('ignores garbage', () => {
		vi.stubGlobal('sessionStorage', memoryStorage({ 'slidebuddy.student.nameRequest': '{"requestToken":"nope"}' }));
		expect(loadNameRequest()).toBeNull();
		vi.stubGlobal('sessionStorage', memoryStorage({ 'slidebuddy.student.nameRequest': 'not json' }));
		expect(loadNameRequest()).toBeNull();
	});

	it('does not throw when storage does', () => {
		const boom = () => {
			throw new Error('blocked');
		};
		vi.stubGlobal('sessionStorage', { getItem: boom, setItem: boom, removeItem: boom });
		expect(loadNameRequest()).toBeNull();
		expect(() => saveNameRequest(req)).not.toThrow();
		expect(() => clearNameRequest()).not.toThrow();
	});
});

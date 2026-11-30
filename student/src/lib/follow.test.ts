import { describe, expect, it } from 'vitest';
import { follow } from './follow.js';

const base = { prevNewest: 3, newest: 4, current: 3, running: null as number | null, pulled: false };

describe('follow', () => {
	it('moves along when the student was on the previous newest slide', () => {
		expect(follow(base)).toEqual({ current: 4, notice: null });
	});
	it('moves along over several slides at once', () => {
		expect(follow({ ...base, newest: 7 })).toEqual({ current: 7, notice: null });
	});
	it('shows the notice when the student is on an older slide', () => {
		expect(follow({ ...base, current: 1 })).toEqual({ current: 1, notice: 'raise' });
	});
	it('keeps the student on an exercise whose run is still open and shows the notice', () => {
		expect(follow({ ...base, running: 3 })).toEqual({ current: 3, notice: 'raise' });
	});
	it('moves along from an exercise whose run is closed', () => {
		expect(follow({ ...base, running: null })).toEqual({ current: 4, notice: null });
	});
	it('an open run on another slide does not hold the student back', () => {
		expect(follow({ ...base, running: 2 })).toEqual({ current: 4, notice: null });
	});
	it('a run pull takes precedence and shows no notice', () => {
		expect(follow({ ...base, current: 4, running: 4, pulled: true })).toEqual({ current: 4, notice: null });
		expect(follow({ ...base, current: 1, newest: 4, running: 4, pulled: true })).toEqual({ current: 1, notice: null });
	});
	it('no notice when the newest slide did not rise', () => {
		expect(follow({ ...base, newest: 3, current: 1 })).toEqual({ current: 1, notice: null });
	});
	it('no notice when the presenter goes back', () => {
		expect(follow({ ...base, newest: 2, current: 3 })).toEqual({ current: 3, notice: null });
	});
	it('no notice when the student is already on the newest slide', () => {
		expect(follow({ ...base, current: 4 })).toEqual({ current: 4, notice: null });
	});
	it('raises again at the next rise (dismissed notices come back)', () => {
		expect(follow({ prevNewest: 4, newest: 5, current: 1, running: null, pulled: false }).notice).toBe('raise');
	});
});

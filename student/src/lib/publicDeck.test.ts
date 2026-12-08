import { describe, expect, it } from 'vitest';
import { ApiError } from './api.js';
import { exerciseSlideOf, PUBLIC_ID_PATTERN, publicProblem } from './publicDeck.js';

describe('PUBLIC_ID_PATTERN', () => {
	it('accepts 22 base64url characters only', () => {
		expect(PUBLIC_ID_PATTERN.test('AbCdEfGhIjKlMnOpQr-_12')).toBe(true);
		expect(PUBLIC_ID_PATTERN.test('short')).toBe(false);
		expect(PUBLIC_ID_PATTERN.test('AbCdEfGhIjKlMnOpQr-_123')).toBe(false);
		expect(PUBLIC_ID_PATTERN.test('AbCdEfGhIjKlMnOpQr-_1!')).toBe(false);
	});
});

describe('publicProblem', () => {
	it('maps the status to the page state', () => {
		expect(publicProblem(new ApiError(404, 'NOT_FOUND', 'x'))).toBe('notfound');
		expect(publicProblem(new ApiError(429, 'RATE_LIMITED', 'x'))).toBe('ratelimited');
		expect(publicProblem(new ApiError(0, 'NETWORK', 'x'))).toBe('network');
		expect(publicProblem(new ApiError(500, 'INTERNAL', 'x'))).toBe('error');
		expect(publicProblem(new Error('boom'))).toBe('error');
	});
});

describe('exerciseSlideOf', () => {
	it('has no run, answers or solutions', () => {
		const s = exerciseSlideOf({ index: 3, kind: 'exercise', html: '<section></section>' });
		expect(s).toEqual({ index: 3, kind: 'exercise', html: '<section></section>', exercises: [], run: null });
	});
});

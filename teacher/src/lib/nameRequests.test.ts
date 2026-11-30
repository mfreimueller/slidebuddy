import { describe, expect, it } from 'vitest';
import { groupRequests, requestAge } from './nameRequests.js';
import type { NameSigninRequest } from './types.js';

const req = (id: number, email: string, createdAt: string): NameSigninRequest => ({
	id, name: email.split('@')[0]!, email, confirmCode: '42', createdAt
});

describe('groupRequests', () => {
	it('groups by email (case-insensitive), oldest first, groups ordered by their oldest request', () => {
		const g = groupRequests([
			req(3, 'b@x.at', '2026-11-30T10:00:03Z'),
			req(1, 'a@x.at', '2026-11-30T10:00:01Z'),
			req(2, 'B@x.at', '2026-11-30T10:00:02Z'),
			req(4, 'a@x.at', '2026-11-30T10:00:04Z')
		]);
		expect(g.map((x) => x.email)).toEqual(['a@x.at', 'B@x.at']);
		expect(g[0]!.requests.map((r) => r.id)).toEqual([1, 4]);
		expect(g[1]!.requests.map((r) => r.id)).toEqual([2, 3]);
	});
	it('returns nothing for no requests', () => {
		expect(groupRequests([])).toEqual([]);
	});
});

describe('requestAge', () => {
	const now = Date.parse('2026-11-30T12:00:00Z');
	it('counts seconds, then minutes', () => {
		expect(requestAge('2026-11-30T11:59:48Z', now)).toBe('vor 12 Sek.');
		expect(requestAge('2026-11-30T12:00:05Z', now)).toBe('vor 0 Sek.');
		expect(requestAge('2026-11-30T11:55:00Z', now)).toBe('vor 5 Min.');
	});
});

import { ApiError } from './api.js';
import type { ReviewResponse } from './types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	clearSession,
	cleanPin,
	courseForCode,
	courseSubtitle,
	filterNames,
	hasPrintable,
	loadReviews,
	printQuery,
	loadSession,
	parseSigninHash,
	reviewQuery,
	reviewSourceFromParams,
	saveSession,
	slideRangeText
} from './student.js';

describe('parseSigninHash', () => {
	it('reads the token of a sign-in link', () => {
		expect(parseSigninHash('#/signin?t=abc_DEF-123')).toBe('abc_DEF-123');
		expect(parseSigninHash('#signin?t=x')).toBe('x');
	});
	it('ignores other fragments and empty tokens', () => {
		expect(parseSigninHash('')).toBeNull();
		expect(parseSigninHash('#/other?t=x')).toBeNull();
		expect(parseSigninHash('#/signin?t=')).toBeNull();
		expect(parseSigninHash('#/signin')).toBeNull();
	});
});

describe('slideRangeText', () => {
	it('says all when fully unlocked', () => {
		expect(slideRangeText(24, 24)).toBe('Alle 24 Folien');
		expect(slideRangeText(30, 24)).toBe('Alle 24 Folien');
	});
	it('shows the range otherwise', () => {
		expect(slideRangeText(16, 28)).toBe('Folien 1–16 von 28');
	});
	it('counts only openable slides when the backend sends them', () => {
		// 18 plain slides + 3 exercises + 3 dashboards, all unlocked
		expect(slideRangeText(24, 24, 18, 18)).toBe('Alle 18 Folien');
		expect(slideRangeText(14, 24, 12, 18)).toBe('12 von 18 Folien');
		expect(slideRangeText(1, 1, 1, 1)).toBe('1 Folie');
	});
	it('says there are no slides yet when nothing openable is unlocked', () => {
		expect(slideRangeText(2, 24, 0, 18)).toBe('Noch keine Folien');
		expect(slideRangeText(2, 2, 0, 0)).toBe('Noch keine Folien');
	});
	it('falls back to the old text when only one of the open counts is missing', () => {
		expect(slideRangeText(24, 24, 18)).toBe('Alle 24 Folien');
		expect(slideRangeText(16, 28, undefined, 20)).toBe('Folien 1–16 von 28');
	});
});

describe('cleanPin', () => {
	it('keeps digits only, max 6', () => {
		expect(cleanPin('48 12-3x4567')).toBe('481234');
	});
});

describe('courseSubtitle', () => {
	it('distinguishes archived courses', () => {
		expect(courseSubtitle({ schoolYearId: '2026/27', archived: false, deckCount: 5 })).toBe('2026/27 · 5 Foliensätze zum Nachlesen');
		expect(courseSubtitle({ schoolYearId: '2025/26', archived: true, deckCount: 1 })).toBe('Nur Nachlesen · 1 Foliensatz');
	});
});

describe('review source', () => {
	it('prefers the course source and round-trips the query', () => {
		const src = reviewSourceFromParams(new URLSearchParams('course=c1&deck=06 x&code=abc'));
		expect(src).toEqual({ kind: 'course', courseId: 'c1', slug: '06 x' });
		expect(reviewQuery(src!)).toBe('?course=c1&deck=06%20x');
		expect(reviewSourceFromParams(new URLSearchParams('code=abc234'))).toEqual({ kind: 'code', code: 'ABC234' });
		expect(reviewSourceFromParams(new URLSearchParams(''))).toBeNull();
	});
});

describe('session storage', () => {
	const store = new Map<string, string>();
	beforeEach(() => {
		store.clear();
		vi.stubGlobal('localStorage', {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, v),
			removeItem: (k: string) => void store.delete(k)
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('saves, loads and clears', () => {
		expect(loadSession()).toBeNull();
		saveSession({ sessionToken: 't', email: 'a@s.at', name: 'Anna' });
		expect(loadSession()).toEqual({ sessionToken: 't', email: 'a@s.at', name: 'Anna' });
		clearSession();
		expect(loadSession()).toBeNull();
	});
	it('survives corrupt or blocked storage', () => {
		store.set('slidebuddy.student.session', '{nope');
		expect(loadSession()).toBeNull();
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			},
			removeItem: () => {
				throw new Error('blocked');
			}
		});
		expect(loadSession()).toBeNull();
		expect(() => saveSession({ sessionToken: 't', email: 'e', name: '' })).not.toThrow();
		expect(() => clearSession()).not.toThrow();
	});
});

describe('courseForCode', () => {
	const c = (id: string, name: string, archived: boolean) => ({ id, name, schoolYearId: 'y', archived, live: false, deckCount: 1 });
	const courses = [c('old', 'POS 3EHIF', true), c('new', 'POS 3EHIF', false), c('other', 'NWT', false)];
	it('uses the course id when the lookup has one', () => {
		expect(courseForCode(courses, 'POS 3EHIF', 'old')?.id).toBe('old');
		expect(courseForCode(courses, 'POS 3EHIF', 'missing')).toBeUndefined();
	});
	it('falls back to the name, current year first', () => {
		expect(courseForCode(courses, 'POS 3EHIF')?.id).toBe('new');
		expect(courseForCode(courses, 'unknown')).toBeUndefined();
	});
});

describe('filterNames', () => {
	const list = [
		{ id: 'a', name: 'Anna Berger' },
		{ id: 'b', name: 'Jörg Müller' },
		{ id: 'c', name: 'Ben Aigner' }
	];
	it('returns everything for an empty search', () => {
		expect(filterNames(list, '  ')).toEqual(list);
	});
	it('ignores case, accents and extra spaces', () => {
		expect(filterNames(list, 'jorg  MULLER').map((s) => s.id)).toEqual(['b']);
		expect(filterNames(list, 'ber').map((s) => s.id)).toEqual(['a']);
	});
	it('finds nothing for an unknown name', () => {
		expect(filterNames(list, 'zed')).toEqual([]);
	});
});

describe('hasPrintable / printQuery', () => {
	it('counts an unknown open count as printable', () => {
		expect(hasPrintable({})).toBe(true);
		expect(hasPrintable({ openSlides: 2 })).toBe(true);
		expect(hasPrintable({ openSlides: 0 })).toBe(false);
	});
	it('adds from=course only for a course source', () => {
		const c = { kind: 'course', courseId: 'c 1', slug: 'd' } as const;
		expect(printQuery(c)).toBe('?course=c%201&deck=d');
		expect(printQuery(c, true)).toBe('?course=c%201&deck=d&from=course');
		expect(printQuery({ kind: 'code', code: 'ABC' }, true)).toBe('?code=ABC');
	});
});

describe('loadReviews', () => {
	const src = (slug: string) => ({ kind: 'course', courseId: 'c', slug }) as const;
	const review = (slug: string, n = 1): ReviewResponse => ({
		title: slug,
		maxSlide: n,
		css: '',
		slides: Array.from({ length: n }, (_, i) => ({ index: i, html: '' }))
	});
	const slugOf = (s: { kind: string; slug?: string }) => (s as { slug: string }).slug;

	it('keeps the order and never has more than 4 requests in flight', async () => {
		let inFlight = 0;
		let max = 0;
		const slugs = Array.from({ length: 10 }, (_, i) => `d${i}`);
		const out = await loadReviews(slugs.map(src), async (s) => {
			inFlight++;
			max = Math.max(max, inFlight);
			// later decks answer first
			await new Promise((r) => setTimeout(r, 10 - slugs.indexOf(slugOf(s))));
			inFlight--;
			return review(slugOf(s));
		});
		expect(out.map((r) => r.title)).toEqual(slugs);
		expect(max).toBe(4);
	});
	it('leaves out a 404 and a deck without slides', async () => {
		const out = await loadReviews([src('a'), src('gone'), src('empty'), src('b')], async (s) => {
			const slug = slugOf(s);
			if (slug === 'gone') throw new ApiError(404, 'NOT_FOUND', 'x');
			return review(slug, slug === 'empty' ? 0 : 1);
		});
		expect(out.map((r) => r.title)).toEqual(['a', 'b']);
	});
	it('rejects on any other error, 500 and 429 included', async () => {
		for (const status of [500, 429]) {
			await expect(
				loadReviews([src('a'), src('bad'), src('c')], async (s) => {
					if (slugOf(s) === 'bad') throw new ApiError(status, 'X', 'x');
					return review(slugOf(s));
				})
			).rejects.toMatchObject({ status });
		}
	});
	it('reports progress', async () => {
		const seen: number[] = [];
		await loadReviews(
			[src('a'), src('b')],
			async (s) => review(slugOf(s)),
			(d) => seen.push(d)
		);
		expect(seen).toEqual([1, 2]);
	});
	it('returns an empty list for nothing to load', async () => {
		expect(await loadReviews([], async () => review('x'))).toEqual([]);
	});
});

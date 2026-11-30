import { afterEach, describe, expect, it, vi } from 'vitest';
import { de } from './de.js';
import { en } from './en.js';
import { errorText, formatDate, formatTime, getLocale, LOCALE_KEY, setLocale, t } from './index.svelte.js';

/** Dotted paths of all leaves, with `fn` marking functions (compared by arity). */
function shape(obj: Record<string, unknown>, prefix = ''): string[] {
	return Object.entries(obj).flatMap(([k, v]) => {
		const path = prefix ? `${prefix}.${k}` : k;
		if (typeof v === 'function') return [`${path}()`];
		if (v && typeof v === 'object') return shape(v as Record<string, unknown>, path);
		return [path];
	});
}

describe('dictionaries', () => {
	it('de and en have identical keys (deep) and the same kinds of values', () => {
		expect(shape(en as unknown as Record<string, unknown>).sort()).toEqual(shape(de as unknown as Record<string, unknown>).sort());
	});

	it('has no empty strings', () => {
		const empty = (o: Record<string, unknown>): string[] =>
			Object.entries(o).flatMap(([k, v]) =>
				typeof v === 'string' ? (v === '' ? [k] : []) : v && typeof v === 'object' ? empty(v as Record<string, unknown>).map((p) => `${k}.${p}`) : []
			);
		expect(empty(de as unknown as Record<string, unknown>)).toEqual([]);
		expect(empty(en as unknown as Record<string, unknown>)).toEqual([]);
	});

	it('plural functions agree on 1 and many', () => {
		expect(de.results.answers(1)).toBe('1 Antwort');
		expect(de.results.answers(3)).toBe('3 Antworten');
		expect(en.results.answers(1)).toBe('1 answer');
		expect(en.results.answers(3)).toBe('3 answers');
	});
});

function stubStorage(initial: Record<string, string> = {}) {
	const store = new Map(Object.entries(initial));
	const storage = {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: vi.fn((k: string, v: string) => void store.set(k, v)),
		removeItem: (k: string) => void store.delete(k)
	};
	vi.stubGlobal('localStorage', storage);
	return { store, storage };
}

describe('locale', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		setLocale('de');
	});

	it('defaults to German', () => {
		expect(getLocale()).toBe('de');
		expect(t.common.cancel).toBe('Abbrechen');
	});

	it('setLocale switches t at once, stores the choice and sets the html lang', () => {
		const { store } = stubStorage();
		const doc = { documentElement: { lang: 'de' } };
		vi.stubGlobal('document', doc);
		setLocale('en');
		expect(getLocale()).toBe('en');
		expect(t.common.cancel).toBe('Cancel');
		expect(t.results.answers(2)).toBe('2 answers');
		expect(store.get(LOCALE_KEY)).toBe('en');
		expect(doc.documentElement.lang).toBe('en');
		setLocale('de');
		expect(t.common.cancel).toBe('Abbrechen');
		expect(store.get(LOCALE_KEY)).toBe('de');
	});

	it('still switches when storage is blocked', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			}
		});
		expect(() => setLocale('en')).not.toThrow();
		expect(getLocale()).toBe('en');
	});

	it('formats dates and times per locale', () => {
		const d = new Date('2026-11-24T09:05:00');
		expect(formatDate(d, { day: 'numeric', month: 'short' })).toBe('24. Nov.');
		expect(formatTime(d)).toBe('09:05');
		setLocale('en');
		expect(formatDate(d, { day: 'numeric', month: 'short' })).toBe('24 Nov');
	});
});

describe('errorText', () => {
	afterEach(() => setLocale('de'));
	const apiError = (code: string, message: string) => Object.assign(new Error(message), { code });

	it('translates a known code into the current language', () => {
		expect(errorText(apiError('NOTHING_TO_REVEAL', 'Open exercises have no solution to reveal.'))).toBe(de.errors.NOTHING_TO_REVEAL);
		setLocale('en');
		expect(errorText(apiError('NOT_OPEN', 'x'))).toBe(en.errors.NOT_OPEN);
	});

	it('translates the sign-in mail limit and the join lock errors', () => {
		expect(errorText(apiError('MAIL_LIMIT', 'x'))).toBe(de.errors.MAIL_LIMIT);
		setLocale('en');
		expect(errorText(apiError('MAIL_LIMIT', 'x'))).toBe(en.errors.MAIL_LIMIT);
		expect(errorText(apiError('NOT_AD_HOC', 'x'))).toBe(en.errors.NOT_AD_HOC);
	});

	it('keeps the server detail for validation errors', () => {
		setLocale('de');
		expect(errorText(apiError('VALIDATION', 'Slide 7, exercise 2: options must be distinct'))).toBe(
			`${de.errors.VALIDATION} Slide 7, exercise 2: options must be distinct`
		);
	});

	it('falls back to the server message for an unknown code', () => {
		expect(errorText(apiError('SOMETHING_NEW', 'Server says no.'))).toBe('Server says no.');
	});

	it('falls back to the given text, else a generic message, for anything else', () => {
		expect(errorText(new Error('boom'), 'Konnte nicht laden.')).toBe('Konnte nicht laden.');
		expect(errorText('weird')).toBe(de.errors.ERROR);
		expect(errorText(null, 'Fallback')).toBe('Fallback');
	});
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { de } from './de.js';
import { en } from './en.js';

/** Dotted paths of every leaf (string or function) of a message tree. */
function paths(o: Record<string, unknown>, prefix = ''): string[] {
	return Object.entries(o).flatMap(([k, v]) =>
		typeof v === 'object' && v !== null ? paths(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}:${typeof v}`]
	);
}

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => void data.set(k, v),
		removeItem: (k: string) => void data.delete(k),
		data
	};
}

async function loadModule() {
	vi.resetModules();
	// Same module graph as index.svelte.ts, so instanceof ApiError holds.
	const { ApiError } = await import('../api.js');
	return { ...(await import('./index.svelte.js')), ApiError };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('dictionaries', () => {
	it('de and en have identical keys and value kinds', () => {
		expect(paths(en).sort()).toEqual(paths(de).sort());
	});

	it('no message is empty', () => {
		for (const [k, v] of Object.entries(de.errors)) expect(v, k).not.toBe('');
		for (const [k, v] of Object.entries(en.errors)) expect(v, k).not.toBe('');
	});
});

describe('locale', () => {
	it('defaults to German without a stored choice', async () => {
		vi.stubGlobal('localStorage', memoryStorage());
		const m = await loadModule();
		expect(m.i18n.locale).toBe('de');
		expect(m.t.common.back).toBe(de.common.back);
	});

	it('ignores an unknown stored value and a throwing storage', async () => {
		vi.stubGlobal('localStorage', memoryStorage({ 'slidebuddy.locale': 'fr' }));
		expect((await loadModule()).i18n.locale).toBe('de');
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			}
		});
		const m = await loadModule();
		expect(m.i18n.locale).toBe('de');
		expect(() => m.setLocale('en')).not.toThrow();
		expect(m.i18n.locale).toBe('en');
	});

	it('restores a stored English choice', async () => {
		vi.stubGlobal('localStorage', memoryStorage({ 'slidebuddy.locale': 'en' }));
		const m = await loadModule();
		expect(m.i18n.locale).toBe('en');
		expect(m.t.common.back).toBe(en.common.back);
	});

	it('setLocale switches t, persists the choice and sets the document language', async () => {
		const storage = memoryStorage();
		const doc = { documentElement: { lang: '' } };
		vi.stubGlobal('localStorage', storage);
		vi.stubGlobal('document', doc);
		const m = await loadModule();
		expect(doc.documentElement.lang).toBe('de');
		m.setLocale('en');
		expect(m.t.exercise.submitAnswers).toBe('Submit answers');
		expect(storage.data.get('slidebuddy.locale')).toBe('en');
		expect(doc.documentElement.lang).toBe('en');
		m.setLocale('de');
		expect(m.t.exercise.submitAnswers).toBe('Antworten abgeben');
		expect(storage.data.get('slidebuddy.locale')).toBe('de');
	});

	it('formats dates and times per locale', async () => {
		vi.stubGlobal('localStorage', memoryStorage());
		const m = await loadModule();
		const d = new Date(2026, 10, 29, 9, 7);
		expect(m.formatTime(d)).toBe('09:07');
		expect(m.formatDate(d)).toBe('29.11.2026');
		m.setLocale('en');
		expect(m.formatDate(d)).toBe('29/11/2026');
		expect(m.formatDateTime(d)).toBe('29/11/2026, 09:07');
	});
});

describe('errorText', () => {
	it('translates a known API code', async () => {
		vi.stubGlobal('localStorage', memoryStorage());
		const m = await loadModule();
		const err = new m.ApiError(404, 'NOT_LIVE', 'No presentation is running right now.');
		expect(m.errorText(err)).toBe(de.errors.NOT_LIVE);
		m.setLocale('en');
		expect(m.errorText(err)).toBe(en.errors.NOT_LIVE);
	});

	it('translates the join, sign-in mail and answer limits', async () => {
		vi.stubGlobal('localStorage', memoryStorage());
		const m = await loadModule();
		for (const code of ['JOIN_LOCKED', 'PRESENTATION_FULL', 'MAIL_LIMIT'] as const) {
			expect(m.errorText(new m.ApiError(403, code, 'x'))).toBe(de.errors[code]);
			m.setLocale('en');
			expect(m.errorText(new m.ApiError(403, code, 'x'))).toBe(en.errors[code]);
			m.setLocale('de');
		}
		expect(de.exercise.tooFast).not.toBe('');
		expect(en.exercise.tooFast).not.toBe('');
	});

	it('falls back to the server message for an unknown code', async () => {
		vi.stubGlobal('localStorage', memoryStorage());
		const m = await loadModule();
		expect(m.errorText(new m.ApiError(409, 'SOMETHING_NEW', 'Server says no.'))).toBe('Server says no.');
		// Codes that merely exist on Object.prototype are not translations.
		expect(m.errorText(new m.ApiError(400, 'constructor', 'Odd.'))).toBe('Odd.');
	});

	it('uses the generic text for anything that is not an API error', async () => {
		vi.stubGlobal('localStorage', memoryStorage());
		const m = await loadModule();
		expect(m.errorText(new Error('Failed to fetch'))).toBe(de.errors.UNKNOWN);
		expect(m.errorText(undefined)).toBe(de.errors.UNKNOWN);
		expect(m.errorText(new m.ApiError(500, 'WHATEVER', ''))).toBe(de.errors.UNKNOWN);
	});
});

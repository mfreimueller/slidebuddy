import { de, type Messages } from './de.js';
import { en } from './en.js';

export type Locale = 'de' | 'en';
export type { Messages };

export const LOCALE_KEY = 'slidebuddy.locale';
const dictionaries: Record<Locale, Messages> = { de, en };
const intlTags: Record<Locale, string> = { de: 'de-AT', en: 'en-GB' };

const isLocale = (v: unknown): v is Locale => v === 'de' || v === 'en';

function readStored(): Locale {
	try {
		const v = localStorage.getItem(LOCALE_KEY);
		if (isLocale(v)) return v;
	} catch {
		// Storage blocked or unavailable: use the default.
	}
	return 'de';
}

function applyLang(l: Locale): void {
	if (typeof document !== 'undefined') document.documentElement.lang = l;
}

const state = $state<{ locale: Locale }>({ locale: readStored() });
applyLang(state.locale);

/** The current locale (reactive). */
export function getLocale(): Locale {
	return state.locale;
}

/** Switches the language at once and remembers it; other windows follow via the `storage` event. */
export function setLocale(l: Locale): void {
	state.locale = l;
	applyLang(l);
	try {
		localStorage.setItem(LOCALE_KEY, l);
	} catch {
		// The choice then lasts until the page is closed.
	}
}

// The control window and the projector window are separate pages: follow a change made in the other one.
if (typeof window !== 'undefined') {
	window.addEventListener('storage', (e) => {
		if (e.key === LOCALE_KEY && isLocale(e.newValue) && e.newValue !== state.locale) {
			state.locale = e.newValue;
			applyLang(e.newValue);
		}
	});
}

/** The messages of the current locale. Reactive: `{t.common.cancel}`, `{t.results.answers(n)}`. */
export const t: Messages = new Proxy({} as Messages, {
	get: (_, key) => dictionaries[state.locale][key as keyof Messages]
});

/**
 * User-facing text for a failed request: the translation of the error code, else the server's
 * (English) message, else `fallback`. Accepts anything that was thrown.
 */
const DETAIL_CODES = new Set(['VALIDATION', 'SYNC_FAILED']);

export function errorText(err: unknown, fallback?: string): string {
	const code = err instanceof Error ? (err as Error & { code?: unknown }).code : undefined;
	if (err instanceof Error && typeof code === 'string') {
		const known = (t.errors as Record<string, string>)[code];
		// The server detail (field, "Slide 7, exercise 2: …", git error) is what the teacher needs to fix it.
		if (known && DETAIL_CODES.has(code) && err.message) return `${known} ${err.message}`;
		if (known) return known;
		if (err.message) return err.message;
	}
	return fallback ?? t.errors.ERROR;
}

type DateInput = Date | string | number;
const toDate = (d: DateInput) => (d instanceof Date ? d : new Date(d));

/** Date, per locale (de-AT / en-GB). */
export function formatDate(d: DateInput, opts: Intl.DateTimeFormatOptions = {}): string {
	return toDate(d).toLocaleDateString(intlTags[state.locale], opts);
}

/** Clock time "09:47", per locale. */
export function formatTime(d: DateInput, opts: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }): string {
	return toDate(d).toLocaleTimeString(intlTags[state.locale], opts);
}

export function formatDateTime(
	d: DateInput,
	opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }
): string {
	return toDate(d).toLocaleString(intlTags[state.locale], opts);
}

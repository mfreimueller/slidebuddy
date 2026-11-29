// UI language: German by default, English by choice (stored in localStorage). `t` is reactive:
// reading it in a component or $derived re-runs when setLocale() switches the language.
import { ApiError } from '../api.js';
import { de, type Messages } from './de.js';
import { en } from './en.js';

export type Locale = 'de' | 'en';
export const LOCALE_KEY = 'slidebuddy.locale';

const dictionaries: Record<Locale, Messages> = { de, en };

function readStoredLocale(): Locale {
	try {
		const v = localStorage.getItem(LOCALE_KEY);
		return v === 'de' || v === 'en' ? v : 'de';
	} catch {
		return 'de';
	}
}

function applyLang(l: Locale): void {
	if (typeof document !== 'undefined') document.documentElement.lang = l;
}

const state = $state<{ locale: Locale }>({ locale: readStoredLocale() });
applyLang(state.locale);

/** Reactive view of the current locale: `i18n.locale`. */
export const i18n = {
	get locale(): Locale {
		return state.locale;
	}
};

export function setLocale(l: Locale): void {
	state.locale = l;
	try {
		localStorage.setItem(LOCALE_KEY, l);
	} catch {
		// Storage blocked: the choice holds until the page is reloaded.
	}
	applyLang(l);
}

/** The current messages: `{t.common.loading}`, `{t.exercise.answered(a, n)}`. */
export const t: Messages = new Proxy({} as Messages, {
	get: (_target, key) => dictionaries[state.locale][key as keyof Messages]
});

const intlTag = () => (state.locale === 'de' ? 'de-AT' : 'en-GB');
const toDate = (d: Date | string | number) => (d instanceof Date ? d : new Date(d));

export function formatDate(d: Date | string | number): string {
	return new Intl.DateTimeFormat(intlTag(), { day: '2-digit', month: '2-digit', year: 'numeric' }).format(toDate(d));
}

export function formatTime(d: Date | string | number): string {
	return new Intl.DateTimeFormat(intlTag(), { hour: '2-digit', minute: '2-digit', hour12: false }).format(toDate(d));
}

export function formatDateTime(d: Date | string | number): string {
	return `${formatDate(d)}, ${formatTime(d)}`;
}

/** User-facing text of an error: the translation of its API code, else the server's message. */
export function errorText(err: unknown): string {
	const errors = t.errors as Record<string, string>;
	if (err instanceof ApiError) {
		if (Object.hasOwn(errors, err.code)) return errors[err.code]!;
		return err.message || t.errors.UNKNOWN;
	}
	return t.errors.UNKNOWN;
}

import { apiUrl } from './api.js';

export interface SignInProvider {
	id: string;
	label: string;
	kind: 'email-link' | 'redirect' | 'password';
}

export interface SignInMethods {
	/** Provider id for the e-mail form, or null when e-mail sign-in is not enabled. */
	email: string | null;
	redirect: SignInProvider[];
	password: SignInProvider[];
}

/** What the login page shows when the provider list could not be loaded: today's e-mail form. */
export const DEFAULT_METHODS: SignInMethods = { email: 'email', redirect: [], password: [] };

/** Sorts the backend's provider list into the three forms the login page can show. */
export function signInMethods(list: SignInProvider[]): SignInMethods {
	return {
		email: list.find((p) => p.kind === 'email-link')?.id ?? null,
		redirect: list.filter((p) => p.kind === 'redirect'),
		password: list.filter((p) => p.kind === 'password')
	};
}

/** True when only the e-mail form is shown (the page then looks like it always did). */
export const emailOnly = (m: SignInMethods) => m.email !== null && m.redirect.length === 0 && m.password.length === 0;

/** Redirect providers are a full page navigation, so this is a link target, not a fetch. */
export const startUrl = (id: string) => apiUrl(`/teacher/auth/${encodeURIComponent(id)}/start`);

/** Request path of the e-mail form; `email` keeps the original route. */
export const requestLinkPath = (id: string) =>
	id === 'email' ? '/teacher/auth/request-link' : `/teacher/auth/${encodeURIComponent(id)}/request`;

export const passwordLoginPath = (id: string) => `/teacher/auth/${encodeURIComponent(id)}/login`;

/** The `?error=` code the backend callback sends back, as the key of a translated message. */
export function loginErrorKey(code: string | null): 'errorNotRegistered' | 'errorLoginFailed' | 'errorGeneric' | null {
	if (!code) return null;
	if (code === 'NOT_REGISTERED') return 'errorNotRegistered';
	if (code === 'LOGIN_FAILED') return 'errorLoginFailed';
	return 'errorGeneric';
}

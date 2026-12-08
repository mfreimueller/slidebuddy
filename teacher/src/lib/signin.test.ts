import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import { DEFAULT_METHODS, emailOnly, loginErrorKey, passwordLoginPath, requestLinkPath, signInMethods, startUrl } from './signin.js';
import type { SignInProvider } from './signin.js';

const email: SignInProvider = { id: 'email', label: 'E-Mail', kind: 'email-link' };
const oidc: SignInProvider = { id: 'entra', label: 'Uni Login', kind: 'redirect' };
const ldap: SignInProvider = { id: 'ldap', label: 'Schul-Login', kind: 'password' };

describe('signInMethods', () => {
	it('default config (email only) is the plain e-mail form', () => {
		const m = signInMethods([email]);
		expect(m).toEqual({ email: 'email', redirect: [], password: [] });
		expect(emailOnly(m)).toBe(true);
	});
	it('sorts providers by kind and keeps their order', () => {
		const m = signInMethods([oidc, email, ldap]);
		expect(m.email).toBe('email');
		expect(m.redirect).toEqual([oidc]);
		expect(m.password).toEqual([ldap]);
		expect(emailOnly(m)).toBe(false);
	});
	it('has no e-mail form when no email-link provider is enabled', () => {
		const m = signInMethods([oidc]);
		expect(m.email).toBeNull();
		expect(emailOnly(m)).toBe(false);
	});
	it('falls back to the e-mail form', () => {
		expect(emailOnly(DEFAULT_METHODS)).toBe(true);
	});
});

describe('paths', () => {
	it('builds the start URL on the api base', () => {
		expect(startUrl('entra')).toBe('/api/teacher/auth/entra/start');
	});
	it('keeps request-link for the email provider only', () => {
		expect(requestLinkPath('email')).toBe('/teacher/auth/request-link');
		expect(requestLinkPath('magic')).toBe('/teacher/auth/magic/request');
		expect(passwordLoginPath('ldap')).toBe('/teacher/auth/ldap/login');
	});
});

describe('loginErrorKey', () => {
	it('maps known codes and falls back to a generic message', () => {
		expect(loginErrorKey(null)).toBeNull();
		expect(loginErrorKey('')).toBeNull();
		expect(loginErrorKey('NOT_REGISTERED')).toBe('errorNotRegistered');
		expect(loginErrorKey('LOGIN_FAILED')).toBe('errorLoginFailed');
		expect(loginErrorKey('SOMETHING_ELSE')).toBe('errorGeneric');
	});
});

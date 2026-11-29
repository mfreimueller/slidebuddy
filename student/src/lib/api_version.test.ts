import { describe, it, expect } from 'vitest';
import { compareApiVersion, versionMessage } from './api_version.js';

describe('compareApiVersion', () => {
	it('is ok for the same version', () => {
		expect(compareApiVersion(1, 1)).toBe('ok');
	});
	it('says the app is outdated when the server is newer', () => {
		expect(compareApiVersion(2, 1)).toBe('app-outdated');
	});
	it('says the server is outdated when it is older', () => {
		expect(compareApiVersion(1, 2)).toBe('server-outdated');
	});
	it('ignores missing or malformed versions', () => {
		for (const v of [undefined, null, '2', 1.5, NaN]) expect(compareApiVersion(v, 1)).toBe('ok');
	});
});

describe('versionMessage', () => {
	it('has a text only for mismatches', () => {
		expect(versionMessage('ok')).toBeNull();
		expect(versionMessage('app-outdated')).toContain('reload');
		expect(versionMessage('server-outdated')).toContain('try again later');
	});
});

/** API version this build of the student app was written for (see docs/api-contract.md). */
export const SUPPORTED_API_VERSION = 1;

export type VersionStatus = 'ok' | 'app-outdated' | 'server-outdated';

/**
 * Compares the server's `apiVersion` (from GET /health) with the version this app supports.
 * A missing or non-integer value (old server, odd response) counts as ok: never nag without evidence.
 */
export function compareApiVersion(server: unknown, supported: number = SUPPORTED_API_VERSION): VersionStatus {
	if (typeof server !== 'number' || !Number.isInteger(server)) return 'ok';
	if (server > supported) return 'app-outdated';
	if (server < supported) return 'server-outdated';
	return 'ok';
}

export function versionMessage(status: VersionStatus): string | null {
	if (status === 'app-outdated') return 'SlideBuddy was updated. Please reload the page.';
	if (status === 'server-outdated') return 'This page is newer than the server. Please try again later.';
	return null;
}

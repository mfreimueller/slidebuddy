import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { ApiError } from './api.js';

/** 401 means the session is gone: back to the start. Returns true when it handled the error. */
export function handleSignedOut(err: unknown): boolean {
	if (err instanceof ApiError && err.status === 401) {
		void goto(resolve('/') + '?add=1', { replaceState: true });
		return true;
	}
	return false;
}

export const isRevoked = (err: unknown): boolean => err instanceof ApiError && err.status === 403 && err.code === 'REVOKED';

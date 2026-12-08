import { goto } from '$app/navigation';
import { auth } from './auth.svelte.js';
import { filenameFromDisposition } from './participation.js';

const API = import.meta.env.VITE_API_URL ?? '/api';

/** Where browser navigations to the API (redirect sign-in) go: the same base as `api()`. */
export const apiUrl = (path: string) => `${API}${path}`;

export class ApiError extends Error {
	constructor(
		public status: number,
		public code: string,
		message: string,
		public data: Record<string, unknown> = {}
	) {
		super(message);
	}
}

interface Options {
	method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	body?: unknown;
	/** Send the session token and sign out on 401. Default true. */
	auth?: boolean;
}

/** Fetches an authenticated file and saves it through a temporary link. */
export async function download(path: string, fallbackName: string): Promise<void> {
	let res: Response;
	try {
		res = await fetch(`${API}${path}`, { headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : {} });
	} catch {
		throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
	}
	if (!res.ok) {
		if (res.status === 401) {
			auth.clear();
			await goto('/login');
		}
		const data = await res.json().catch(() => ({}));
		throw new ApiError(res.status, data.error ?? 'ERROR', data.message ?? 'Download failed.', data);
	}
	const name = filenameFromDisposition(res.headers.get('Content-Disposition')) ?? fallbackName;
	const url = URL.createObjectURL(await res.blob());
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function api<T = unknown>(path: string, opts: Options = {}): Promise<T> {
	const { method = 'GET', body, auth: useAuth = true } = opts;
	const headers: Record<string, string> = {};
	// A FormData body sets its own multipart Content-Type (with the boundary).
	if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
	if (useAuth && auth.token) headers.Authorization = `Bearer ${auth.token}`;

	let res: Response;
	try {
		res = await fetch(`${API}${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body)
		});
	} catch {
		throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
	}

	const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
	if (res.ok) return data as T;

	if (res.status === 401 && useAuth) {
		auth.clear();
		await goto('/login');
	}
	throw new ApiError(res.status, data.error ?? 'ERROR', data.message ?? 'Something went wrong.', data);
}

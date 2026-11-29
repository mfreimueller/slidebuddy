/** Base URL of the backend API. Absolute when the app is served from another origin than the API. */
export const API = import.meta.env.VITE_API_URL ?? '/api';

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
	method?: 'GET' | 'POST';
	body?: unknown;
	/** Participant token; join and lookup have none yet. */
	token?: string;
	/** Sent as If-None-Match. */
	etag?: string;
}

export interface Raw<T> {
	status: number;
	data: T | null;
	etag: string | null;
}

/** Like api() but exposes 304 (data null) and the ETag, for polling. */
export async function apiRaw<T = unknown>(path: string, opts: Options = {}): Promise<Raw<T>> {
	const { method = 'GET', body, token, etag } = opts;
	const headers: Record<string, string> = {};
	if (body !== undefined) headers['Content-Type'] = 'application/json';
	if (token) headers.Authorization = `Bearer ${token}`;
	if (etag) headers['If-None-Match'] = etag;

	let res: Response;
	try {
		res = await fetch(`${API}${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	} catch {
		throw new ApiError(0, 'NETWORK', 'No connection. Check your Wi-Fi and try again.');
	}
	if (res.status === 304) return { status: 304, data: null, etag: res.headers.get('ETag') ?? etag ?? null };

	const isJson = (res.headers.get('Content-Type') ?? '').includes('json');
	const data = isJson ? await res.json().catch(() => ({})) : await res.text().catch(() => '');
	if (res.ok) return { status: res.status, data: data as T, etag: res.headers.get('ETag') };
	const err = (typeof data === 'object' ? data : {}) as Record<string, unknown>;
	throw new ApiError(
		res.status,
		(err.error as string) ?? 'ERROR',
		(err.message as string) ?? 'Something went wrong.',
		err
	);
}

export async function api<T = unknown>(path: string, opts: Options = {}): Promise<T> {
	return (await apiRaw<T>(path, opts)).data as T;
}

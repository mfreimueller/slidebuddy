// Pure helpers for the pending sign-in-by-name requests.
import { relativeTime } from './courses.js';
import { t } from './i18n/index.svelte.js';
import type { NameSigninRequest } from './types.js';

export interface RequestGroup {
	email: string;
	name: string;
	/** Oldest first. */
	requests: NameSigninRequest[];
}

/** Groups the requests by student (email), in the order of each group's oldest request. */
export function groupRequests(requests: NameSigninRequest[]): RequestGroup[] {
	const groups = new Map<string, RequestGroup>();
	const sorted = [...requests].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
	for (const r of sorted) {
		const key = r.email.toLowerCase();
		const g = groups.get(key);
		if (g) g.requests.push(r);
		else groups.set(key, { email: r.email, name: r.name, requests: [r] });
	}
	return [...groups.values()];
}

/** "vor 12 Sek.", then the usual minutes and hours. */
export function requestAge(iso: string, now: number = Date.now()): string {
	const secs = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
	return secs < 60 ? t.nameSignin.ageSeconds(secs) : relativeTime(iso, now);
}

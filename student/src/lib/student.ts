// Student account (course sign-in): the session in localStorage, the API calls that need it and a few
// pure helpers. Live participation keeps using the per-presentation token of session.svelte.ts.
import { api, ApiError } from './api.js';
import { t } from './i18n/index.svelte.js';
import { plainSlides } from './reviewSlides.js';
import type { ReviewResponse } from './types.js';

const SESSION_KEY = 'slidebuddy.student.session';

export interface StudentSession {
	sessionToken: string;
	email: string;
	name: string;
}

export interface StudentMeCourse {
	id: string;
	name: string;
	schoolYearId: string;
	archived: boolean;
	live: boolean;
	deckCount: number;
}
export interface StudentMe {
	email: string;
	name: string;
	courses: StudentMeCourse[];
}
export interface StudentCourse {
	id: string;
	name: string;
	subject: string;
	schoolYearId: string;
	archived: boolean;
	live: { slug: string; title: string } | null;
	decks: {
		slug: string;
		title: string;
		unlockedTo: number;
		slideCount: number;
		/** Openable slides now / with everything unlocked; missing on an older backend. */
		openSlides?: number;
		totalOpenSlides?: number;
	}[];
}
export interface StudentSessionResponse extends StudentSession {
	/** Null after an email-only sign-in (no course code). */
	courseId: string | null;
}

/** One roster name of the sign-in-by-name list. The id is opaque (never the email). */
export interface NameSigninStudent {
	id: string;
	name: string;
}
export interface NameSigninList {
	courseName: string;
	until: string;
	students: NameSigninStudent[];
}

/** Names matching the search text (case, accents and spaces ignored). */
export function filterNames(students: NameSigninStudent[], query: string): NameSigninStudent[] {
	const fold = (v: string) =>
		v
			.normalize('NFD')
			.replace(/\p{M}/gu, '')
			.toLowerCase()
			.replace(/\s+/g, ' ')
			.trim();
	const q = fold(query);
	return q === '' ? students : students.filter((s) => fold(s.name).includes(q));
}

export function fetchNameSigninList(code: string): Promise<NameSigninList> {
	return api<NameSigninList>('/student/name-signin/list', { method: 'POST', body: { code } });
}

/** The teacher has to approve a name sign-in: the request to wait for. */
export interface NameSigninRequest {
	requestToken: string;
	/** Two digits the student tells the teacher, e.g. "07". */
	confirmCode: string;
	name: string;
}
export type NameSigninStatus =
	| { status: 'pending' | 'declined' | 'expired' }
	| { status: 'approved'; session: StudentSessionResponse };

/** Without the teacher's approval switch the name signs in at once (200): the session comes back instead of a request. */
export interface NameSigninImmediate {
	name: string;
	session: StudentSessionResponse;
}

/** Asks to sign in as a roster name. The caller checks for `session` (signed in) or `requestToken` (wait for approval). */
export function signInByName(code: string, studentId: string): Promise<NameSigninRequest | NameSigninImmediate> {
	return api<NameSigninRequest | NameSigninImmediate>('/student/name-signin', { method: 'POST', body: { code, studentId } });
}

/** Approved comes back exactly once, so never run two of these at the same time. */
export function fetchNameSigninStatus(requestToken: string): Promise<NameSigninStatus> {
	return api<NameSigninStatus>('/student/name-signin/status', { method: 'POST', body: { requestToken } });
}

/** The course a course code leads to among the student's courses: by id, else by name (archived last). */
export function courseForCode(courses: StudentMeCourse[], name: string, courseId?: string): StudentMeCourse | undefined {
	if (courseId) return courses.find((c) => c.id === courseId);
	return courses.filter((c) => c.name === name).sort((a, b) => Number(a.archived) - Number(b.archived))[0];
}

export function loadSession(): StudentSession | null {
	try {
		const raw = localStorage.getItem(SESSION_KEY);
		if (!raw) return null;
		const v = JSON.parse(raw) as Partial<StudentSession>;
		return v.sessionToken && v.email ? { sessionToken: v.sessionToken, email: v.email, name: v.name ?? '' } : null;
	} catch {
		return null;
	}
}

export function saveSession(s: StudentSession): void {
	try {
		localStorage.setItem(SESSION_KEY, JSON.stringify({ sessionToken: s.sessionToken, email: s.email, name: s.name }));
	} catch {
		// Storage blocked (private mode): signed in until the page is reloaded.
	}
}

export function clearSession(): void {
	try {
		localStorage.removeItem(SESSION_KEY);
	} catch {
		// nothing to clean up
	}
}

/** Authenticated call. Throws ApiError; 401 SIGNED_OUT also forgets the stored session. */
export async function sapi<T = unknown>(path: string, opts: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<T> {
	const session = loadSession();
	if (!session) throw new ApiError(401, 'SIGNED_OUT', 'You are signed out.');
	try {
		return await api<T>(path, { ...opts, token: session.sessionToken });
	} catch (err) {
		if (err instanceof ApiError && err.status === 401) clearSession();
		throw err;
	}
}

export async function signOut(): Promise<void> {
	try {
		await sapi('/student/logout', { method: 'POST' });
	} catch {
		// The session may already be gone; either way this device forgets it.
	}
	clearSession();
}

/** The sign-in link is `<student url>/#/signin?t=<token>`; returns the token or null. */
export function parseSigninHash(hash: string): string | null {
	const m = /^#\/?signin\?(.*)$/.exec(hash);
	if (!m) return null;
	const t = new URLSearchParams(m[1]).get('t');
	return t && t.trim() !== '' ? t.trim() : null;
}

/** Keeps only digits, at most 6 (PINs pasted with spaces or dashes still work). */
/** "K7M2QX" -> "K7M-2QX" */
export function formatCode(code: string): string {
	return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;
}

export function cleanPin(input: string): string {
	return input.replace(/\D/g, '').slice(0, 6);
}

/**
 * "Alle 18 Folien", "12 von 18 Folien" or "Noch keine Folien", counting only slides that can be opened.
 * Without the open counts (older backend) it falls back to "Alle 24 Folien" / "Folien 1–16 von 28".
 */
export function slideRangeText(unlockedTo: number, slideCount: number, openSlides?: number, totalOpenSlides?: number): string {
	if (openSlides === undefined || totalOpenSlides === undefined) {
		if (unlockedTo >= slideCount) return t.course.allSlides(slideCount);
		return t.course.slideRange(unlockedTo, slideCount);
	}
	if (openSlides < 1) return t.course.noSlides;
	if (openSlides >= totalOpenSlides) return t.course.allSlides(totalOpenSlides);
	return t.course.openRange(openSlides, totalOpenSlides);
}

/** The "2026/27 · 5 Foliensätze zum Nachlesen" line of the course list. */
export function courseSubtitle(c: Pick<StudentMeCourse, 'schoolYearId' | 'archived' | 'deckCount'>): string {
	const n = t.courses.decks(c.deckCount);
	return c.archived ? t.courses.reviewOnly(n) : t.courses.toReview(c.schoolYearId, n);
}

export function firstName(name: string): string {
	return name.trim().split(/\s+/)[0] ?? '';
}

export type ReviewSource = { kind: 'code'; code: string } | { kind: 'course'; courseId: string; slug: string };

export function reviewSourceFromParams(sp: Pick<URLSearchParams, 'get'>): ReviewSource | null {
	const courseId = sp.get('course');
	const slug = sp.get('deck');
	if (courseId && slug) return { kind: 'course', courseId, slug };
	const code = (sp.get('code') ?? '').toUpperCase();
	return code ? { kind: 'code', code } : null;
}

export function reviewQuery(src: ReviewSource): string {
	return src.kind === 'course'
		? `?course=${encodeURIComponent(src.courseId)}&deck=${encodeURIComponent(src.slug)}`
		: `?code=${encodeURIComponent(src.code)}`;
}

/** Review data of either source: a review code (public) or a course deck (student session). */
export function fetchReview(src: ReviewSource): Promise<ReviewResponse> {
	return src.kind === 'course'
		? sapi<ReviewResponse>(`/student/courses/${encodeURIComponent(src.courseId)}/decks/${encodeURIComponent(src.slug)}`)
		: api<ReviewResponse>(`/review/${encodeURIComponent(src.code)}`);
}

/** A deck has something to print unless the backend says it has no open slides (older backends do not say). */
export const hasPrintable = (d: { openSlides?: number }): boolean => d.openSlides !== 0;

/** Query of the single-deck print page; `from=course` makes "Back" lead to the course page. */
export function printQuery(src: ReviewSource, fromCourse = false): string {
	return reviewQuery(src) + (fromCourse && src.kind === 'course' ? '&from=course' : '');
}

/**
 * Loads several reviews, at most `limit` requests at a time, in the order of `sources`. A 404 (removed or locked in
 * the meantime) and a review without slides are left out; any other error rejects, so a PDF is never silently incomplete.
 */
export async function loadReviews(
	sources: ReviewSource[],
	fetcher: (src: ReviewSource) => Promise<ReviewResponse> = fetchReview,
	onProgress?: (done: number, total: number) => void,
	limit = 4
): Promise<ReviewResponse[]> {
	const results: (ReviewResponse | null)[] = new Array(sources.length).fill(null);
	let next = 0;
	let done = 0;
	let failed = false;
	async function worker(): Promise<void> {
		while (!failed && next < sources.length) {
			const i = next++;
			try {
				results[i] = await fetcher(sources[i]);
			} catch (err) {
				if (!(err instanceof ApiError && err.status === 404)) {
					failed = true;
					throw err;
				}
			}
			onProgress?.(++done, sources.length);
		}
	}
	await Promise.all(Array.from({ length: Math.min(limit, sources.length) }, worker));
	// PDFs never contain exercises (self-study is on screen only).
	return results
		.filter((r): r is ReviewResponse => r !== null)
		.map((r) => ({ ...r, slides: plainSlides(r.slides) }))
		.filter((r) => r.slides.length > 0);
}

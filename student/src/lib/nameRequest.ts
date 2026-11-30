// Sign-in by name waits for the teacher's approval: the pending request lives in sessionStorage (a reload keeps
// waiting) and a small poller asks for its status every few seconds.
import { api, ApiError } from './api.js';
import {
	fetchNameSigninStatus,
	saveSession,
	type NameSigninStatus,
	type StudentSessionResponse
} from './student.js';

const REQUEST_KEY = 'slidebuddy.student.nameRequest';
export const POLL_INTERVAL_MS = 3000;

/** What a reload needs to show the waiting screen again (and to go back to the list). */
export interface StoredNameRequest {
	requestToken: string;
	confirmCode: string;
	name: string;
	/** The course code the student typed. */
	code: string;
	/** The course name shown on the chip. */
	title: string;
}

export function loadNameRequest(): StoredNameRequest | null {
	try {
		const raw = sessionStorage.getItem(REQUEST_KEY);
		if (!raw) return null;
		const v = JSON.parse(raw) as Partial<StoredNameRequest>;
		if (typeof v.requestToken !== 'string' || !/^[0-9a-f]{64}$/.test(v.requestToken)) return null;
		if (typeof v.confirmCode !== 'string' || typeof v.code !== 'string') return null;
		return {
			requestToken: v.requestToken,
			confirmCode: v.confirmCode,
			name: typeof v.name === 'string' ? v.name : '',
			code: v.code,
			title: typeof v.title === 'string' ? v.title : ''
		};
	} catch {
		return null;
	}
}

export function saveNameRequest(r: StoredNameRequest): void {
	try {
		sessionStorage.setItem(REQUEST_KEY, JSON.stringify(r));
	} catch {
		// Storage blocked: the request still works, only a reload forgets it.
	}
}

export function clearNameRequest(): void {
	try {
		sessionStorage.removeItem(REQUEST_KEY);
	} catch {
		// nothing to clean up
	}
}

export type NameRequestOutcome =
	| { kind: 'approved'; session: StudentSessionResponse }
	| { kind: 'declined' }
	| { kind: 'expired' };

/** Tab visibility, injectable for tests. */
export interface Visibility {
	isHidden(): boolean;
	/** Calls back when the tab changes; returns the unsubscribe function. */
	onChange(cb: () => void): () => void;
}

function documentVisibility(): Visibility {
	return {
		isHidden: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
		onChange: (cb) => {
			if (typeof document === 'undefined') return () => {};
			document.addEventListener('visibilitychange', cb);
			return () => document.removeEventListener('visibilitychange', cb);
		}
	};
}

export interface PollOptions {
	intervalMs?: number;
	/** Ask at once instead of after the first interval (a resumed request). */
	immediate?: boolean;
	fetchStatus?: (requestToken: string) => Promise<NameSigninStatus>;
	/** Stores the approved session; runs before anything else can fail. */
	persistSession?: (s: StudentSessionResponse) => void;
	/** Ends a session that was approved after stop(). */
	dropSession?: (s: StudentSessionResponse) => void;
	visibility?: Visibility;
}

/** Nobody would hold this session, yet it would keep the name off the list until the teacher signs it out. */
function endSession(s: StudentSessionResponse): void {
	api('/student/logout', { method: 'POST', token: s.sessionToken }).catch(() => {});
}

/**
 * Polls the status of a name request until it is decided. Never runs two calls at once (approved is handed out
 * only once), pauses while the tab is hidden and asks again as soon as it is visible, and keeps going after
 * network errors, 429 and 5xx. A 400/404 means the backend does not know the request: expired. Returns stop();
 * after it nothing is reported any more (cancel only forgets the request locally).
 */
export function pollNameRequest(
	requestToken: string,
	onOutcome: (o: NameRequestOutcome) => void,
	opts: PollOptions = {}
): () => void {
	const interval = opts.intervalMs ?? POLL_INTERVAL_MS;
	const fetchStatus = opts.fetchStatus ?? fetchNameSigninStatus;
	const persist = opts.persistSession ?? saveSession;
	const drop = opts.dropSession ?? endSession;
	const visibility = opts.visibility ?? documentVisibility();
	let stopped = false;
	let inFlight = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function clearTimer() {
		if (timer !== undefined) clearTimeout(timer);
		timer = undefined;
	}

	function schedule(ms: number) {
		clearTimer();
		if (stopped) return;
		timer = setTimeout(() => {
			timer = undefined;
			void tick();
		}, ms);
	}

	function finish(o: NameRequestOutcome) {
		stop();
		onOutcome(o);
	}

	async function tick() {
		if (stopped || inFlight || visibility.isHidden()) return;
		inFlight = true;
		let res: NameSigninStatus | null = null;
		let gone = false;
		try {
			res = await fetchStatus(requestToken);
		} catch (err) {
			gone = err instanceof ApiError && (err.status === 400 || err.status === 404);
		}
		inFlight = false;
		if (stopped) {
			if (res?.status === 'approved' && res.session?.sessionToken) drop(res.session);
			return;
		}
		if (gone) return finish({ kind: 'expired' });
		if (res?.status === 'approved') {
			if (!res.session?.sessionToken) return finish({ kind: 'expired' });
			persist(res.session);
			return finish({ kind: 'approved', session: res.session });
		}
		if (res?.status === 'declined') return finish({ kind: 'declined' });
		if (res?.status === 'expired') return finish({ kind: 'expired' });
		schedule(interval);
	}

	const unsubscribe = visibility.onChange(() => {
		if (stopped || visibility.isHidden()) return;
		// Back in the tab: ask now instead of waiting out the rest of the interval.
		clearTimer();
		void tick();
	});

	function stop() {
		stopped = true;
		clearTimer();
		unsubscribe();
	}

	schedule(opts.immediate ? 0 : interval);
	return stop;
}

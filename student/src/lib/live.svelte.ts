// Live viewer state: polls the presentation state, caches slides, decides what to show.
import { api, apiRaw, ApiError } from './api.js';
import { follow } from './follow.js';
import { errorText, t } from './i18n/index.svelte.js';
import type { AnswerPayload, StudentSlideResponse, StudentState, SubmitAnswersResponse } from './types.js';

const POLL_MS = 2000;

export type Problem = 'ended' | 'kicked' | 'revoked' | null;

export function slideTitle(html: string | undefined): string | null {
	if (!html) return null;
	const m = html.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/);
	if (!m) return null;
	const text = m[1]!.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
	return text || null;
}

export class LiveViewer {
	state = $state<StudentState | null>(null);
	problem = $state<Problem>(null);
	offline = $state(false);
	css = $state('');
	/** Slide currently shown (1-based); 0 until the first state arrived. */
	current = $state(0);
	/** Bumped on every cache write so derived values re-evaluate. */
	private tick = $state(0);
	loadingSlide = $state(false);
	/** A newer slide unlocked while the student stayed where they were; cleared when they reach it. */
	private noticeRaised = $state(false);
	private noticeDismissed = $state(false);
	slideError = $state<string | null>(null);

	private cache = new Map<string, StudentSlideResponse>();
	private etag: string | null = null;
	private stamp = '';
	/** Bumped after each own submit: the state ETag only counts answers, so an update would not change it. */
	private answerGen = 0;
	private cssVersion: string | null = null;
	private lastRunning: number | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private stopped = false;
	private prefetching = false;

	constructor(
		private code: string,
		private token: string
	) {}

	start() {
		this.stopped = false;
		void this.poll();
	}

	stop() {
		this.stopped = true;
		if (this.timer) clearTimeout(this.timer);
	}

	private async poll() {
		if (this.stopped) return;
		try {
			const res = await apiRaw<StudentState>(`/student/p/${this.code}/state`, {
				token: this.token,
				etag: this.etag ?? undefined
			});
			this.offline = false;
			if (res.status !== 304 && res.data) {
				this.etag = res.etag;
				this.stamp = res.etag ?? String(res.data.rev);
				this.apply(res.data);
			}
		} catch (err) {
			if (err instanceof ApiError && err.status === 410) return this.fail('ended');
			if (err instanceof ApiError && err.status === 403 && err.code === 'KICKED') return this.fail('kicked');
			if (err instanceof ApiError && err.status === 403 && err.code === 'REVOKED') return this.fail('revoked');
			if (err instanceof ApiError && err.status === 0) this.offline = true;
			// Other errors (5xx): keep trying, the next poll may succeed.
		}
		if (!this.stopped) this.timer = setTimeout(() => void this.poll(), POLL_MS);
	}

	private fail(p: Exclude<Problem, null>) {
		this.problem = p;
		this.stop();
	}

	private apply(next: StudentState) {
		const first = this.state === null;
		const prev = this.state;
		this.state = next;
		if (first || prev?.deckVersion !== next.deckVersion) void this.loadCss(next.deckVersion);
		if (prev && prev.deckVersion !== next.deckVersion) this.cache.clear();

		const newest = Math.max(0, ...next.visible);
		if (first) this.current = newest;
		// An exercise started: pull the student onto it, once per run.
		const running = next.running?.slide ?? null;
		const pulled = running !== null && running !== this.lastRunning && next.visible.includes(running);
		if (pulled) this.current = running;
		this.lastRunning = running;
		if (prev) {
			const res = follow({ prevNewest: Math.max(0, ...prev.visible), newest, current: this.current, running, pulled });
			this.current = res.current;
			if (res.notice === 'raise') {
				this.noticeRaised = true;
				this.noticeDismissed = false;
			}
		}
		if (!next.visible.includes(this.current)) this.current = newest;
		if (this.current === newest) this.noticeRaised = false;

		this.tick++;
		void this.ensureSlide(this.current);
		void this.prefetch();
	}

	private async loadCss(version: string) {
		if (this.cssVersion === version) return;
		this.cssVersion = version;
		try {
			const res = await apiRaw<string>(`/student/p/${this.code}/deck-css?v=${encodeURIComponent(version)}`, {
				token: this.token
			});
			if (this.cssVersion === version) this.css = res.data ?? '';
		} catch {
			this.cssVersion = null; // retried with the next state change
		}
	}

	private key(i: number): string {
		const kind = this.state?.kinds[i - 1];
		const v = this.state?.deckVersion ?? '';
		// Exercise slides carry run phase and own answers, which change without the deck changing.
		return kind === 'exercise' ? `${v}:${i}:${this.stamp}:${this.answerGen}` : `${v}:${i}`;
	}

	/** The cached slide, or the stale exercise version while a refetch is pending. */
	slide(i: number): StudentSlideResponse | undefined {
		void this.tick;
		const hit = this.cache.get(this.key(i));
		if (hit) return hit;
		if (this.state?.kinds[i - 1] === 'exercise') {
			const prefix = `${this.state.deckVersion}:${i}:`;
			for (const [k, v] of [...this.cache].reverse()) if (k.startsWith(prefix)) return v;
		}
		return undefined;
	}

	async ensureSlide(i: number): Promise<void> {
		const s = this.state;
		// Never ask for a slide the server has not unlocked: it would only answer 403.
		if (!s || !s.visible.includes(i)) return;
		const key = this.key(i);
		if (this.cache.has(key)) return;
		this.loadingSlide = true;
		try {
			const res = await api<StudentSlideResponse>(`/student/p/${this.code}/slides/${i}?v=${encodeURIComponent(s.deckVersion)}`, {
				token: this.token
			});
			if (this.key(i) === key) {
				if (res.kind === 'exercise') {
					for (const k of [...this.cache.keys()]) if (k.startsWith(`${s.deckVersion}:${i}:`)) this.cache.delete(k);
				}
				this.cache.set(key, res);
				this.slideError = null;
				this.tick++;
			}
		} catch (err) {
			if (err instanceof ApiError && err.status === 410) this.fail('ended');
			else if (err instanceof ApiError && err.status === 403 && err.code === 'KICKED') this.fail('kicked');
			else if (err instanceof ApiError && err.status === 403 && err.code === 'REVOKED') this.fail('revoked');
			else if (!(err instanceof ApiError && err.code === 'SLIDE_LOCKED') && this.current === i) {
				this.slideError = err instanceof ApiError ? errorText(err) : t.live.slideLoadFailed;
			}
		} finally {
			this.loadingSlide = false;
		}
	}

	/** Loads the visible plain slides one by one so the slide list can show their titles. */
	private async prefetch() {
		if (this.prefetching) return;
		this.prefetching = true;
		try {
			for (const i of this.state?.visible ?? []) {
				if (this.stopped) break;
				if (!this.cache.has(this.key(i)) && this.state?.kinds[i - 1] === 'slide') await this.ensureSlide(i);
			}
		} finally {
			this.prefetching = false;
		}
	}

	/** The newest slide the notice points to, or null while there is nothing to point at. */
	get notice(): { newest: number; current: number } | null {
		const newest = Math.max(0, ...(this.state?.visible ?? []));
		if (!this.noticeRaised || this.noticeDismissed || this.current === newest || this.current === 0) return null;
		return { newest, current: this.current };
	}

	dismiss() {
		this.noticeDismissed = true;
	}

	/** Button of the notice: go to the newest slide. */
	goToNewest() {
		const newest = Math.max(0, ...(this.state?.visible ?? []));
		if (newest) this.goTo(newest);
	}

	goTo(i: number) {
		if (!this.state?.visible.includes(i)) return;
		this.current = i;
		if (i === Math.max(0, ...this.state.visible)) this.noticeRaised = false;
		void this.ensureSlide(i);
	}

	/** Previous/next visible slide relative to the current one. */
	step(dir: -1 | 1) {
		const v = this.state?.visible ?? [];
		const idx = v.indexOf(this.current);
		const target = v[idx + dir];
		if (target !== undefined) this.goTo(target);
	}

	async submit(slide: number, answers: { exerciseId: string; payload: AnswerPayload }[]): Promise<SubmitAnswersResponse> {
		const res = await api<SubmitAnswersResponse>(`/student/p/${this.code}/answers`, {
			method: 'POST',
			token: this.token,
			body: { slide, answers }
		});
		// Refetch the slide (its `mine`) whatever the state ETag does, then poll right away.
		this.answerGen++;
		if (this.timer) clearTimeout(this.timer);
		this.etag = null;
		await this.poll();
		await this.ensureSlide(slide);
		return res;
	}
}

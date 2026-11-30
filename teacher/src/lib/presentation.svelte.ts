import { goto } from '$app/navigation';
import { api, ApiError } from './api.js';
import { errorText, t } from './i18n/index.svelte.js';
import type { TeacherDeckResponse, TeacherPresentationState, TeacherRunState } from './types.js';

const POLL_MS = 2000;

/**
 * Live view of one presentation for the control panel and the presenter window:
 * polls the state every 2 s, loads the deck once (again when its version changes)
 * and wraps the teacher actions. Both windows run their own instance.
 */
export class LivePresentation {
	state = $state<TeacherPresentationState | null>(null);
	deck = $state<TeacherDeckResponse | null>(null);
	error = $state<string | null>(null);
	busy = $state(false);
	/** Set once the server says the presentation is gone (ended elsewhere or expired). */
	gone = $state(false);

	private timer: ReturnType<typeof setTimeout> | undefined;
	private stopped = false;
	private loadingVersion: string | null = null;

	constructor(readonly id: number) {}

	start(): () => void {
		this.stopped = false;
		void this.poll();
		return () => this.stop();
	}

	stop(): void {
		this.stopped = true;
		clearTimeout(this.timer);
	}

	private async poll(): Promise<void> {
		try {
			this.apply(await api<TeacherPresentationState>(`/teacher/presentations/${this.id}`));
			this.error = null;
		} catch (e) {
			if (e instanceof ApiError && e.status === 404 && e.code === 'NOT_FOUND') {
				this.gone = true;
				this.stop();
				await goto('/decks');
				return;
			}
			this.error = errorText(e, t.control.connectionLost);
		}
		if (!this.stopped) this.timer = setTimeout(() => void this.poll(), POLL_MS);
	}

	private apply(next: TeacherPresentationState): void {
		// Ignore a stale poll that was in flight while a faster action response arrived.
		if (this.state && next.rev < this.state.rev) return;
		this.state = next;
		if (this.deck?.version !== next.deckVersion && this.loadingVersion !== next.deckVersion) {
			void this.loadDeck(next.deckVersion);
		}
	}

	private async loadDeck(version: string): Promise<void> {
		this.loadingVersion = version;
		try {
			this.deck = await api<TeacherDeckResponse>(`/teacher/presentations/${this.id}/deck`);
		} catch (e) {
			this.error = errorText(e, t.control.deckLoadFailed);
		} finally {
			this.loadingVersion = null;
		}
	}

	private async act(path: string, body: unknown): Promise<void> {
		this.busy = true;
		try {
			this.apply(await api<TeacherPresentationState>(`/teacher/presentations/${this.id}${path}`, { method: 'POST', body }));
			this.error = null;
		} catch (e) {
			this.error = errorText(e, t.control.actionFailed);
		} finally {
			this.busy = false;
		}
	}

	/** Slide the presenter wants to be on, while a navigation is not yet confirmed by the server. */
	target = $state<number | null>(null);
	private flushing: Promise<void> | null = null;

	/** The slide to show: the optimistic target while navigating, else the server's. */
	get slide(): number {
		return this.target ?? this.state?.currentSlide ?? 1;
	}

	/**
	 * Navigate without dropping presses: the target updates at once, at most one request
	 * is in flight, and when it returns the latest target is sent if it changed.
	 */
	goto(slide: number): Promise<void> {
		if (!this.state || slide < 1 || slide > this.state.slideCount) return Promise.resolve();
		this.target = slide;
		this.flushing ??= this.flush().finally(() => (this.flushing = null));
		return this.flushing;
	}

	private async flush(): Promise<void> {
		while (this.target !== null) {
			const sending = this.target;
			try {
				this.apply(await api<TeacherPresentationState>(`/teacher/presentations/${this.id}/goto`, { method: 'POST', body: { slide: sending } }));
				this.error = null;
			} catch (e) {
				this.error = errorText(e, t.control.actionFailed);
				this.target = null;
				return;
			}
			if (this.target === sending) this.target = null;
		}
	}

	next = () => this.goto(this.slide + 1);
	previous = () => this.goto(this.slide - 1);
	startExercise = (slide: number) => this.act('/exercise/start', { slide });
	closeExercise = (slide: number) => this.act('/exercise/close', { slide });
	revealExercise = (slide: number) => this.act('/exercise/reveal', { slide });
	/** Ad-hoc only: closes or reopens joining. Participants already in stay. */
	setJoinLocked = (locked: boolean) => this.act('/join-lock', { locked });

	async kick(participantId: number): Promise<void> {
		try {
			await api(`/teacher/presentations/${this.id}/participants/${participantId}/kick`, { method: 'POST', body: {} });
			this.error = null;
		} catch (e) {
			this.error = errorText(e, t.control.kickFailed);
		}
	}

	/** The run of the exercise slide `slide`, if it was ever started. */
	run(slide: number): TeacherRunState | undefined {
		return this.state?.runs.find((r) => r.slide === slide);
	}

	get currentKind() {
		return this.deck?.slides[(this.state?.currentSlide ?? 1) - 1]?.kind;
	}
}

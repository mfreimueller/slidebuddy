// Repeating async job without overlap: the next run is scheduled only after the previous one finished.

export interface PollerOptions {
	run: () => Promise<void>;
	intervalMs: number;
	/** Runs are skipped (not queued) while this returns false, e.g. a hidden tab. */
	active?: () => boolean;
}

export interface Poller {
	start(): void;
	stop(): void;
	/** Run as soon as possible: now, or right after the run in flight. Does nothing when stopped. */
	refresh(): void;
}

export function createPoller({ run, intervalMs, active = () => true }: PollerOptions): Poller {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = true;
	let running = false;
	let again = false;

	const schedule = () => {
		clearTimeout(timer);
		if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
	};

	async function tick(): Promise<void> {
		if (stopped) return;
		if (running) {
			again = true;
			return;
		}
		if (!active()) return schedule();
		running = true;
		clearTimeout(timer);
		try {
			await run();
		} catch {
			// The job reports its own errors; polling goes on.
		} finally {
			running = false;
		}
		if (again && !stopped) {
			again = false;
			await tick();
			return;
		}
		schedule();
	}

	return {
		start() {
			if (!stopped) return;
			stopped = false;
			again = false;
			void tick();
		},
		stop() {
			stopped = true;
			again = false;
			clearTimeout(timer);
		},
		refresh() {
			if (!stopped) void tick();
		}
	};
}

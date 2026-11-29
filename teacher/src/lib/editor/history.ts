// Undo/redo over whole-deck Markdown snapshots. Consecutive edits with the same `key` (typing in one
// field) within `windowMs` count as one step.

export class History {
	private past: string[] = [];
	private future: string[] = [];
	private lastKey: string | null = null;
	private lastAt = 0;

	constructor(
		private readonly limit = 200,
		private readonly windowMs = 1000
	) {}

	/** Call with the text as it was *before* an edit. */
	record(before: string, key: string | null = null, now = Date.now()): void {
		const merge = key !== null && key === this.lastKey && now - this.lastAt <= this.windowMs && this.past.length > 0;
		this.lastKey = key;
		this.lastAt = now;
		this.future = [];
		if (merge) return;
		this.past.push(before);
		if (this.past.length > this.limit) this.past.shift();
	}

	get canUndo(): boolean {
		return this.past.length > 0;
	}
	get canRedo(): boolean {
		return this.future.length > 0;
	}
	get steps(): number {
		return this.past.length;
	}

	undo(current: string): string | null {
		const prev = this.past.pop();
		if (prev === undefined) return null;
		this.future.push(current);
		this.lastKey = null;
		return prev;
	}

	redo(current: string): string | null {
		const next = this.future.pop();
		if (next === undefined) return null;
		this.past.push(current);
		this.lastKey = null;
		return next;
	}

	clear(): void {
		this.past = [];
		this.future = [];
		this.lastKey = null;
	}
}

// Following the presenter: what the student's view does when a newer slide unlocks.

export interface FollowInput {
	/** Newest visible slide before this update. */
	prevNewest: number;
	/** Newest visible slide now. */
	newest: number;
	/** The slide the student is on (before this update is applied). */
	current: number;
	/** The slide with an open exercise run in the NEW state, or null. */
	running: number | null;
	/** True when an exercise run just started and pulled the student onto it. */
	pulled: boolean;
}

export interface FollowResult {
	current: number;
	/** 'raise': show the notice (again, even if it was dismissed); null: leave the notice as it is. */
	notice: 'raise' | null;
}

export function follow({ prevNewest, newest, current, running, pulled }: FollowInput): FollowResult {
	// Presenter went back or nothing changed: no new notice.
	if (newest <= prevNewest) return { current, notice: null };
	// A starting run pulls the student onto it and takes precedence.
	if (pulled) return { current, notice: null };
	// On the previous newest slide, which is not an exercise that is still open: move along.
	if (current === prevNewest && running !== prevNewest) return { current: newest, notice: null };
	if (current !== newest) return { current, notice: 'raise' };
	return { current, notice: null };
}

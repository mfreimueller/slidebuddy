import type { SlideKind } from './decks/parse.js';

// The core invariant of presentations: which slides a student may fetch. The server calls this
// for every slide request, so it stays tiny, pure and table-tested.

export type VisibilityContext =
  | {
      mode: 'live';
      /** Highest slide the teacher has been on; never decreases. */
      maxReached: number;
      /** Slide of the exercise that is currently open, if any. */
      runningSlide: number | null;
      /** Course switch: students also see the slide the teacher is on (plain slides only). */
      showCurrent: boolean;
    }
  | {
      mode: 'review';
      /** Last slide unlocked by the review code. */
      maxSlide: number;
    };

/**
 * 1-based indices a student may see, ascending. `kinds[i - 1]` is the kind of slide i.
 * Dashboard slides are projector-only and never visible, in any mode.
 */
export function visibleSlides(kinds: readonly SlideKind[], ctx: VisibilityContext): number[] {
  const out: number[] = [];
  kinds.forEach((kind, idx) => {
    const i = idx + 1;
    if (kind === 'dashboard') return;
    if (ctx.mode === 'review') {
      // Exercises are meaningless without a run, so review hides them as well.
      if (kind === 'slide' && i <= ctx.maxSlide) out.push(i);
      return;
    }
    // `i < maxReached` (not <=): the slide the teacher is on stays hidden, except slide 1
    // and a running exercise, which students need to join in.
    // Once the teacher has reached the last slide there is nothing left to read ahead to, so
    // that slide opens too (plain slides only; exercises and dashboards keep their own rules).
    const lastReached = kind === 'slide' && i === kinds.length && ctx.maxReached >= kinds.length;
    // With the course switch `showCurrent`, a plain slide opens at `i <= maxReached`.
    const current = ctx.showCurrent && kind === 'slide' && i <= ctx.maxReached;
    if (i === 1 || i < ctx.maxReached || i === ctx.runningSlide || lastReached || current) out.push(i);
  });
  return out;
}

export function isSlideVisible(kinds: readonly SlideKind[], ctx: VisibilityContext, slide: number): boolean {
  return visibleSlides(kinds, ctx).includes(slide);
}

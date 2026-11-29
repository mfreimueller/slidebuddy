import { describe, expect, it } from 'vitest';
import type { SlideKind } from '../src/lib/decks/parse.js';
import { isSlideVisible, visibleSlides, type VisibilityContext } from '../src/lib/visibility.js';

// 1 slide, 2 slide, 3 slide, 4 exercise, 5 dashboard, 6 slide, 7 exercise, 8 dashboard, 9 slide
const kinds: SlideKind[] = ['slide', 'slide', 'slide', 'exercise', 'dashboard', 'slide', 'exercise', 'dashboard', 'slide'];

const live = (maxReached: number, runningSlide: number | null = null): VisibilityContext => ({
  mode: 'live',
  maxReached,
  runningSlide,
});
const review = (maxSlide: number): VisibilityContext => ({ mode: 'review', maxSlide });

describe('visibleSlides', () => {
  const cases: [string, VisibilityContext, number[]][] = [
    ['live: teacher on slide 1 -> only slide 1', live(1), [1]],
    ['live: teacher on slide 2 -> slide 1', live(2), [1]],
    ['live: teacher on slide 3 -> 1-2', live(3), [1, 2]],
    ['live: current slide is hidden', live(4), [1, 2, 3]],
    ['live: skipped exercise slide is visible once passed, dashboard never', live(7), [1, 2, 3, 4, 6]],
    ['live: jump ahead unlocks everything before it', live(9), [1, 2, 3, 4, 6, 7]],
    ['live: running exercise slide is visible although current', live(4, 4), [1, 2, 3, 4]],
    ['live: running exercise on the later slide', live(7, 7), [1, 2, 3, 4, 6, 7]],
    ['live: maxReached stays after going back (caller keeps max)', live(7), [1, 2, 3, 4, 6]],
    ['live: nothing reached yet still shows slide 1', live(0), [1]],
    ['review: range up to 3', review(3), [1, 2, 3]],
    ['review: exercises and dashboards stay hidden', review(9), [1, 2, 3, 6, 9]],
    ['review: range ending on an exercise slide', review(4), [1, 2, 3]],
    ['review: range 0 shows nothing', review(0), []],
  ];

  it.each(cases)('%s', (_name, ctx, expected) => {
    expect(visibleSlides(kinds, ctx)).toEqual(expected);
  });

  it('never shows a dashboard slide, whatever the context', () => {
    for (const ctx of [live(9, 5), live(9, 8), live(99), review(99)]) {
      const v = visibleSlides(kinds, ctx);
      expect(v).not.toContain(5);
      expect(v).not.toContain(8);
    }
  });

  it('returns ascending indices', () => {
    const v = visibleSlides(kinds, live(9, 7));
    expect(v).toEqual([...v].sort((a, b) => a - b));
  });

  it('isSlideVisible agrees with the list', () => {
    expect(isSlideVisible(kinds, live(4), 3)).toBe(true);
    expect(isSlideVisible(kinds, live(4), 4)).toBe(false);
    expect(isSlideVisible(kinds, live(4), 100)).toBe(false);
  });
});

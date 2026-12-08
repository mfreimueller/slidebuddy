import { describe, expect, it } from 'vitest';
import type { SlideKind } from '../src/lib/decks/parse.js';
import { isSlideVisible, visibleSlides, type VisibilityContext } from '../src/lib/visibility.js';

// 1 slide, 2 slide, 3 slide, 4 exercise, 5 dashboard, 6 slide, 7 exercise, 8 dashboard, 9 slide
const kinds: SlideKind[] = ['slide', 'slide', 'slide', 'exercise', 'dashboard', 'slide', 'exercise', 'dashboard', 'slide'];

const live = (maxReached: number, runningSlide: number | null = null, showCurrent = false): VisibilityContext => ({
  mode: 'live',
  maxReached,
  runningSlide,
  showCurrent,
});
const review = (maxSlide: number): VisibilityContext => ({ mode: 'review', maxSlide });

describe('visibleSlides', () => {
  const cases: [string, VisibilityContext, number[]][] = [
    ['live: teacher on slide 1 -> only slide 1', live(1), [1]],
    ['live: teacher on slide 2 -> slide 1', live(2), [1]],
    ['live: teacher on slide 3 -> 1-2', live(3), [1, 2]],
    ['live: current slide is hidden', live(4), [1, 2, 3]],
    ['live: skipped exercise slide is visible once passed, dashboard never', live(7), [1, 2, 3, 4, 6]],
    ['live: jump ahead unlocks everything before it', live(8), [1, 2, 3, 4, 6, 7]],
    ['live: last slide reached -> it is visible too', live(9), [1, 2, 3, 4, 6, 7, 9]],
    ['live: teacher went back from the last slide (maxReached stays last) -> still visible', live(9, null), [1, 2, 3, 4, 6, 7, 9]],
    ['live: running exercise slide is visible although current', live(4, 4), [1, 2, 3, 4]],
    ['live: running exercise on the later slide', live(7, 7), [1, 2, 3, 4, 6, 7]],
    ['live: maxReached stays after going back (caller keeps max)', live(7), [1, 2, 3, 4, 6]],
    ['live: nothing reached yet still shows slide 1', live(0), [1]],
    ['live+showCurrent: teacher on slide 1 -> slide 1', live(1, null, true), [1]],
    ['live+showCurrent: teacher on slide 3 -> 1-3', live(3, null, true), [1, 2, 3]],
    ['live+showCurrent: exercise at maxReached stays hidden until it runs', live(4, null, true), [1, 2, 3]],
    ['live+showCurrent: running exercise at maxReached is visible', live(4, 4, true), [1, 2, 3, 4]],
    ['live+showCurrent: dashboard at maxReached never', live(5, null, true), [1, 2, 3, 4]],
    ['live+showCurrent: plain slide after exercise and dashboard', live(6, null, true), [1, 2, 3, 4, 6]],
    ['live+showCurrent off: slide at maxReached stays hidden', live(3, null, false), [1, 2]],
    ['review: range up to 3', review(3), [1, 2, 3]],
    ['review: exercises are included, dashboards stay hidden', review(9), [1, 2, 3, 4, 6, 7, 9]],
    ['review: exercise beyond maxSlide is not included', review(6), [1, 2, 3, 4, 6]],
    ['review: range ending on an exercise slide includes it', review(4), [1, 2, 3, 4]],
    ['review: range 0 shows nothing', review(0), []],
  ];

  it.each(cases)('%s', (_name, ctx, expected) => {
    expect(visibleSlides(kinds, ctx)).toEqual(expected);
  });

  it('never shows a dashboard slide, whatever the context', () => {
    for (const ctx of [live(9, 5), live(9, 8), live(99), live(99, 5, true), live(8, 8, true), review(99)]) {
      const v = visibleSlides(kinds, ctx);
      expect(v).not.toContain(5);
      expect(v).not.toContain(8);
    }
  });

  it('last slide that is an exercise or dashboard keeps its own rules', () => {
    expect(visibleSlides(['slide', 'slide', 'exercise'], live(3))).toEqual([1, 2]);
    expect(visibleSlides(['slide', 'slide', 'exercise'], live(3, 3))).toEqual([1, 2, 3]);
    expect(visibleSlides(['slide', 'slide', 'dashboard'], live(3, 3))).toEqual([1, 2]);
  });

  it('one-slide deck: slide 1 is visible', () => {
    expect(visibleSlides(['slide'], live(1))).toEqual([1]);
    expect(visibleSlides(['slide'], live(0))).toEqual([1]);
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

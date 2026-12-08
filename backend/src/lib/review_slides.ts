import type { ExerciseSolution, ReviewSlide } from './api_types.js';
import type { RenderedDeck } from './decks/parse.js';
import { publicView, solutionOf } from './grading.js';
import { exerciseSeed, publicExerciseId } from './public_ids.js';
import { visibleSlides } from './visibility.js';

/**
 * One slide as review serves it (self-study). `key` derives the public exercise ids and Parsons seeds:
 * `review:course:<courseId>:<slug>` or `review:code:<reviewCodeId>`. Stable per source, so the shuffle
 * does not change between visits.
 */
export function reviewSlide(slide: RenderedDeck['slides'][number], key: string): ReviewSlide {
  if (slide.kind !== 'exercise') return { index: slide.index, kind: 'slide', html: slide.html };
  const solutions: Record<string, ExerciseSolution> = {};
  const exercises = slide.exercises.map((ex) => {
    const id = publicExerciseId(key, ex.id);
    const seed = exerciseSeed(key, ex.id);
    const solution = solutionOf(ex, seed);
    if (solution) solutions[id] = solution;
    return publicView(ex, seed, id);
  });
  return { index: slide.index, kind: 'exercise', html: slide.html, exercises, solutions };
}

/** Unlocked plain and exercise slides, never dashboards. */
export function reviewSlides(deck: RenderedDeck, maxSlide: number, key: string): ReviewSlide[] {
  const allowed = new Set(visibleSlides(deck.slides.map((s) => s.kind), { mode: 'review', maxSlide }));
  return deck.slides.filter((s) => allowed.has(s.index)).map((s) => reviewSlide(s, key));
}

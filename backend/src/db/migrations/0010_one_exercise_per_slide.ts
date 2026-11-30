import type { Migration } from './index.js';
import { splitDecksToOneExercisePerSlide } from '../../lib/decks/split_migration.js';

// One exercise per slide (docs/spec-student-followup.md §2): a code step, no schema change. It rewrites
// the decks that still have slides with several exercises and moves the slide numbers that point into
// them. Idempotent and crash-safe (one transaction per deck), so the runner may repeat it.
export const MIGRATION_0010_ONE_EXERCISE_PER_SLIDE: Migration = {
  version: 10,
  name: 'one_exercise_per_slide',
  statements: [],
  run: async (db) => {
    const report = await splitDecksToOneExercisePerSlide(db);
    if (report.changed.length > 0) console.warn(`deck split: ${report.changed.length} deck(s) rewritten to one exercise per slide`);
  },
};

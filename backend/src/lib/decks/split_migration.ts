import type { SQLInstance, TransactionSQL } from '../../db/sql.js';
import { canonicalAssets, sha256, snapshotHash, themesStamp } from './hash.js';
import { parseDeck, type RenderedDeck } from './parse.js';
import { slideNumberMapper, splitExerciseSlides } from './split_exercises.js';

// Migration 0010 (docs/spec-student-followup.md §2): every deck that has slides with several exercises is
// rewritten to one exercise per slide, and everything that is served from the current deck by slide
// number (course unlock points, review codes) follows. Each deck is done in one transaction with its row
// locked, so a crash leaves every deck either untouched or complete, and a re-run finds nothing to split.

export interface SplitMigrationReport {
  /** Slugs of decks that were rewritten. */
  changed: string[];
  /** Decks left as they were because the split did not verify, with the reason. */
  failed: { slug: string; reason: string }[];
}

interface DeckRow {
  id: number;
  slug: string;
  markdown: string;
  goodMarkdown: string | null;
  revision: number;
  goodRevision: number | null;
  slideCount: number;
  exerciseSlideCount: number;
  importedHash: string | null;
}

type Outcome =
  | { kind: 'none' } // nothing to split, or the version does not render (cannot be verified)
  | { kind: 'split'; markdown: string; old: RenderedDeck; next: RenderedDeck; map: (n: number) => number }
  | { kind: 'failed'; reason: string };

const lenient = (markdown: string, themes: string[]) =>
  parseDeck({ slug: 'migration', markdown, themes, assetBase: '/a', version: 'migration' });
const strict = (markdown: string, themes: string[]) =>
  parseDeck({ slug: 'migration', markdown, themes, assetBase: '/a', version: 'migration', maxExercisesPerSlide: 1 });

/** Exercises in deck order without their ids (the id changes with the slide ordinal). */
const exercisesOf = (deck: RenderedDeck): string[] =>
  deck.slides.flatMap((s) => s.exercises.map((e) => JSON.stringify({ ...e, id: undefined })));

/** Splits one stored version and verifies the result; see the spec for what verified means. */
export function splitVersion(markdown: string, themes: string[]): Outcome {
  const split = splitExerciseSlides(markdown);
  if (split.slidesSplit === 0) return { kind: 'none' };
  let old: RenderedDeck;
  try {
    old = lenient(markdown, themes);
  } catch {
    return { kind: 'none' }; // does not render: nothing was served from it, nothing to verify against
  }
  try {
    const next = strict(split.markdown, themes);
    const map = slideNumberMapper(old.slides.map((s) => s.kind), split.parts);
    if (map(old.slides.length) !== next.slides.length) throw new Error('slide count differs from the expected one');
    const a = exercisesOf(old);
    const b = exercisesOf(next);
    if (a.length !== b.length || a.some((x, i) => x !== b[i])) throw new Error('exercises differ after the split');
    return { kind: 'split', markdown: split.markdown, old, next, map };
  } catch (e) {
    return { kind: 'failed', reason: e instanceof Error ? e.message : String(e) };
  }
}

export async function splitDecksToOneExercisePerSlide(
  db: SQLInstance,
  log: (message: string) => void = (m) => console.warn(m)
): Promise<SplitMigrationReport> {
  const report: SplitMigrationReport = { changed: [], failed: [] };
  const stamps = await db<{ name: string; h: string }[]>`SELECT name, SHA2(css, 256) AS h FROM deck_themes ORDER BY name`;
  const stamp = themesStamp(stamps);
  const themes = (await db<{ css: string }[]>`SELECT css FROM deck_themes ORDER BY name`).map((r) => r.css);
  const ids = await db<{ id: number }[]>`SELECT id FROM decks ORDER BY id`;
  for (const { id } of ids) {
    const result = await db.begin((tx) => splitDeck(tx, Number(id), themes, stamp));
    if (result === 'changed') report.changed.push(await slugOf(db, Number(id)));
    else if (result !== 'none') {
      const slug = await slugOf(db, Number(id));
      report.failed.push({ slug, reason: result.reason });
      log(`deck split: ${slug} left as is (${result.reason})`);
    }
  }
  return report;
}

const slugOf = async (db: SQLInstance, id: number) => (await db<{ slug: string }[]>`SELECT slug FROM decks WHERE id = ${id}`)[0]!.slug;

async function splitDeck(tx: TransactionSQL, id: number, themes: string[], stamp: string): Promise<'none' | 'changed' | { reason: string }> {
  const rows = await tx<DeckRow[]>`
    SELECT id, slug, markdown, good_markdown AS goodMarkdown, revision, good_revision AS goodRevision,
           slide_count AS slideCount, exercise_slide_count AS exerciseSlideCount, imported_hash AS importedHash
    FROM decks WHERE id = ${id} FOR UPDATE
  `;
  const deck = rows[0];
  if (!deck) return 'none';

  // The version that is served now (as DeckStore.getDeck picks it): the markdown if it renders, else the last good one.
  let served: 'markdown' | 'good' | null = null;
  try {
    lenient(deck.markdown, themes);
    served = 'markdown';
  } catch {
    if (deck.goodMarkdown !== null) {
      try {
        lenient(deck.goodMarkdown, themes);
        served = 'good';
      } catch {
        // not served at all
      }
    }
  }

  const mdOutcome = splitVersion(deck.markdown, themes);
  const goodOutcome: Outcome = deck.goodMarkdown === null ? { kind: 'none' } : deck.goodMarkdown === deck.markdown ? mdOutcome : splitVersion(deck.goodMarkdown, themes);
  const failed = [mdOutcome, goodOutcome].find((o) => o.kind === 'failed');
  if (failed?.kind === 'failed') return { reason: failed.reason };
  if (mdOutcome.kind !== 'split' && goodOutcome.kind !== 'split') return 'none';

  const assetRows = await tx<{ path: string; sha256: string }[]>`SELECT path, sha256 FROM deck_assets WHERE deck_id = ${id}`;
  const assets: Record<string, string> = {};
  for (const a of assetRows) assets[a.path] = a.sha256;

  const markdown = mdOutcome.kind === 'split' ? mdOutcome.markdown : deck.markdown;
  const goodMarkdown = goodOutcome.kind === 'split' ? goodOutcome.markdown : deck.goodMarkdown;
  const revision = Number(deck.revision) + (mdOutcome.kind === 'split' ? 1 : 0);
  const goodRevision = goodOutcome.kind === 'split' ? Number(deck.goodRevision ?? deck.revision) + 1 : deck.goodRevision;
  // imported_hash follows the content only if the deck was still what the last import wrote.
  const oldHash = sha256(deck.markdown, canonicalAssets(assets));
  const importedHash = mdOutcome.kind === 'split' && deck.importedHash === oldHash ? sha256(markdown, canonicalAssets(assets)) : deck.importedHash;

  const servedOutcome = served === 'markdown' ? mdOutcome : served === 'good' ? goodOutcome : null;
  const servedSplit = servedOutcome?.kind === 'split' ? servedOutcome : null;
  // The summary describes the version that is served.
  const slideCount = servedSplit ? servedSplit.next.slides.filter((s) => s.kind !== 'dashboard').length : Number(deck.slideCount);
  const exerciseSlideCount = servedSplit ? servedSplit.next.slides.filter((s) => s.kind === 'exercise').length : Number(deck.exerciseSlideCount);

  await tx`
    UPDATE decks SET markdown = ${markdown}, good_markdown = ${goodMarkdown}, revision = ${revision}, good_revision = ${goodRevision},
           slide_count = ${slideCount}, exercise_slide_count = ${exerciseSlideCount}, imported_hash = ${importedHash}
    WHERE id = ${id}
  `;

  if (servedSplit) {
    const oldServed = served === 'markdown' ? deck.markdown : deck.goodMarkdown!;
    const oldServedRevision = served === 'markdown' ? Number(deck.revision) : Number(deck.goodRevision ?? deck.revision);
    await pinPresentations(tx, deck, oldServed, oldServedRevision, assets, stamp);
    await remapSlideNumbers(tx, deck.slug, servedSplit.map);
  }
  return 'changed';
}

/** Presentations that follow the current deck keep showing what they showed: they get a snapshot of the old content. */
async function pinPresentations(tx: TransactionSQL, deck: DeckRow, markdown: string, revision: number, assets: Record<string, string>, stamp: string): Promise<void> {
  const open = await tx<{ id: number }[]>`SELECT id FROM presentations WHERE deck_slug = ${deck.slug} AND deck_snapshot_id IS NULL`;
  if (open.length === 0) return;
  const hash = snapshotHash(markdown, assets, stamp);
  let snapshotId = (await tx<{ id: number }[]>`SELECT id FROM deck_snapshots WHERE deck_id = ${deck.id} AND hash = ${hash}`)[0]?.id;
  if (snapshotId === undefined) {
    const res = await tx`
      INSERT INTO deck_snapshots (deck_id, revision, hash, markdown, assets, created_at)
      VALUES (${deck.id}, ${revision}, ${hash}, ${markdown}, ${JSON.stringify(assets)}, ${new Date()})
    `;
    snapshotId = res.lastInsertRowid;
  }
  await tx`UPDATE presentations SET deck_snapshot_id = ${snapshotId} WHERE deck_slug = ${deck.slug} AND deck_snapshot_id IS NULL`;
}

/**
 * Slide numbers that are read against the current deck: the unlock point of a course deck that is not
 * pinned to a snapshot (this includes the old `pinned_commit` rows whose snapshot was never created) and
 * the last slide of a review code. 0 stays 0.
 */
async function remapSlideNumbers(tx: TransactionSQL, slug: string, map: (n: number) => number): Promise<void> {
  const unlocks = await tx<{ courseId: string; n: number }[]>`
    SELECT course_id AS courseId, unlocked_to AS n FROM course_decks
    WHERE deck_slug = ${slug} AND pinned_snapshot_id IS NULL AND unlocked_to > 0 FOR UPDATE
  `;
  for (const r of unlocks) {
    const next = map(Number(r.n));
    if (next !== Number(r.n)) await tx`UPDATE course_decks SET unlocked_to = ${next} WHERE course_id = ${r.courseId} AND deck_slug = ${slug}`;
  }
  const codes = await tx<{ id: number; n: number }[]>`SELECT id, max_slide AS n FROM review_codes WHERE deck_slug = ${slug} FOR UPDATE`;
  for (const r of codes) {
    const next = map(Number(r.n));
    if (next !== Number(r.n)) await tx`UPDATE review_codes SET max_slide = ${next} WHERE id = ${r.id}`;
  }
}

/** Pure helpers for the projector results view of free-text exercises. */
import { t } from './i18n/index.svelte.js';

export interface TextGroup {
	answer: string;
	count: number;
	correct?: boolean;
}

export type ChipTier = 'l' | 'm' | 's';

/** Font size in px on the 1280-wide stage per tier; the smallest stays readable from the back row. */
export const CHIP_FONT_PX: Record<ChipTier, number> = { l: 36, m: 28, s: 22 };

/** Chips shown on the projector before the rest collapses into "+ N more". */
export const MAX_CHIPS = 12;

/** Smallest scale factor the results are shrunk to when they do not fit the slide. */
export const MIN_FIT_FACTOR = 0.6;

/** Most given answers first, ties alphabetical (case-insensitive) so the order is stable between polls. */
export function sortGroups<T extends TextGroup>(groups: readonly T[]): T[] {
	return [...groups].sort((a, b) => b.count - a.count || a.answer.localeCompare(b.answer, undefined, { sensitivity: 'base' }));
}

/** Size step by frequency relative to the most given answer. Everyone-once answers all stay medium. */
export function chipTier(count: number, max: number): ChipTier {
	if (max <= 1) return 'm';
	const ratio = count / max;
	if (ratio >= 2 / 3) return 'l';
	if (ratio >= 1 / 3) return 'm';
	return 's';
}

export interface ChipLayout {
	chips: (TextGroup & { tier: ChipTier })[];
	/** Text for the "more" chip; null when everything fits. */
	more: string | null;
}

export function chipLayout(groups: readonly TextGroup[], cap = MAX_CHIPS): ChipLayout {
	const sorted = sortGroups(groups);
	const max = sorted[0]?.count ?? 0;
	const shown = sorted.slice(0, cap);
	const rest = sorted.slice(cap);
	return {
		chips: shown.map((g) => ({ ...g, tier: chipTier(g.count, max) })),
		more: rest.length === 0 ? null : moreText(rest)
	};
}

export function moreText(rest: readonly TextGroup[]): string {
	return rest.every((g) => g.count === 1) ? t.results.moreEachOnce(rest.length) : t.results.more(rest.length);
}

/** Scale factor that makes `needed` px of content fit into `available` px, within [MIN_FIT_FACTOR, 1]. */
export function fitFactor(available: number, needed: number): number {
	if (!(needed > 0) || !(available > 0)) return 1;
	return Math.min(1, Math.max(MIN_FIT_FACTOR, available / needed));
}

/** Answer cards on the projector before the rest collapses into "+ N more". */
export const MAX_WALL_CARDS = 16;

export interface WallLayout {
	cards: string[];
	/** Text for the "more" card; null when everything fits. */
	more: string | null;
}

/** The anonymous answer wall of an open exercise: submission order, capped, never sorted by author. */
export function wallLayout(texts: readonly string[], cap = MAX_WALL_CARDS): WallLayout {
	const rest = texts.length - cap;
	return { cards: texts.slice(0, cap), more: rest > 0 ? t.results.more(rest) : null };
}

/** Header line of an open exercise on the projector. */
export function openSummary(input: 'text' | 'none', count: number, present: number): string {
	if (input === 'none') return t.results.doneOf(count, Math.max(present, count));
	return t.results.answers(count);
}

import { formatDate, t } from "./i18n/index.svelte.js";
import type { DeckSummary } from "./types.js";

export interface DeckGroup {
  /** Folder of the decks, e.g. "POS › 3xHIF"; a localized "top level" label for decks at the repository root. */
  label: string;
  decks: DeckSummary[];
}

const byText = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** "POS/3xHIF/06_TDD" -> "POS › 3xHIF" (the deck's own folder is the last segment and not part of the label). */
export function groupLabel(path: string): string {
  const parents = path.split("/").filter(Boolean).slice(0, -1);
  return parents.length ? parents.join(" › ") : t.decks.topLevel;
}

/** Whether every word of `filter` occurs in the deck's title, slug or path (case-insensitive). */
export function matchesFilter(deck: DeckSummary, filter: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${deck.title} ${deck.slug} ${deck.path}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Decks grouped by folder: groups alphabetical, decks by path. An optional filter narrows the decks first. */
export function groupDecks(decks: DeckSummary[], filter = ""): DeckGroup[] {
  const groups = new Map<string, DeckSummary[]>();
  for (const d of decks) {
    if (!matchesFilter(d, filter)) continue;
    const label = groupLabel(d.path);
    groups.set(label, [...(groups.get(label) ?? []), d]);
  }
  return [...groups.entries()]
    // Decks at the repository root come last, whatever the language of the label.
    .sort(([a], [b]) => Number(a === t.decks.topLevel) - Number(b === t.decks.topLevel) || byText(a, b))
    .map(([label, list]) => ({
      label,
      decks: [...list].sort((a, b) => byText(a.path, b.path)),
    }));
}

/** First folder segment, '' for decks at the top level. */
export const topFolder = (deck: Pick<DeckSummary, "path">): string => deck.path.split("/").filter(Boolean)[0] ?? "";

/** The distinct first folder segments, sorted ('' = top level comes last). */
export function topFolders(decks: Pick<DeckSummary, "path">[]): string[] {
  return [...new Set(decks.map(topFolder))].sort(
    (a, b) => Number(a === "") - Number(b === "") || byText(a, b),
  );
}

/** "vor 5 Min.", "vor 3 Std.", "vor 2 Tg." and a date after a week. */
export function relativeTime(when: Date | string, now = new Date()): string {
  const d = when instanceof Date ? when : new Date(when);
  const minutes = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (minutes < 1) return t.time.justNow;
  if (minutes < 60) return t.time.minutesAgo(minutes);
  if (minutes < 60 * 24) return t.time.hoursAgo(Math.floor(minutes / 60));
  if (minutes < 60 * 24 * 7) return t.time.daysAgo(Math.floor(minutes / (60 * 24)));
  return formatDate(d);
}

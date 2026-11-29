import { t } from "./i18n/index.svelte.js";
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

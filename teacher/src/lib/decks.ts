import { formatDate, t } from "./i18n/index.svelte.js";
import type { DeckSummary } from "./types.js";

export interface DeckGroup {
  /** Folder of the decks, e.g. "POS › 3xHIF"; a localized "top level" label for decks at the repository root. */
  label: string;
  /** Raw folder path of the group ("" = top level), e.g. "POS/3xHIF". */
  folder: string;
  decks: DeckSummary[];
}

const byText = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** "POS/3xHIF" -> "POS › 3xHIF"; the localized "top level" label for ''. */
export function groupLabel(folder: string): string {
  const parts = folder.split("/").filter(Boolean);
  return parts.length ? parts.join(" › ") : t.decks.topLevel;
}

/** Whether every word of `filter` occurs in the deck's title, slug or path (case-insensitive). */
export function matchesFilter(deck: DeckSummary, filter: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${deck.title} ${deck.slug} ${deck.folder}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Decks grouped by folder: groups alphabetical, decks by title. An optional filter narrows the decks first. */
export function groupDecks(decks: DeckSummary[], filter = ""): DeckGroup[] {
  const groups = new Map<string, { folder: string; list: DeckSummary[] }>();
  for (const d of decks) {
    if (!matchesFilter(d, filter)) continue;
    const label = groupLabel(d.folder);
    const group = groups.get(label) ?? { folder: folderSegments(d.folder).join("/"), list: [] };
    group.list.push(d);
    groups.set(label, group);
  }
  return [...groups.entries()]
    // Decks at the repository root come last, whatever the language of the label.
    .sort(([a], [b]) => Number(a === t.decks.topLevel) - Number(b === t.decks.topLevel) || byText(a, b))
    .map(([label, { folder, list }]) => ({
      label,
      folder,
      decks: [...list].sort((a, b) => byText(a.slug, b.slug)),
    }));
}

/** "POS/3xHIF" -> ["POS", "3xHIF"]; empty parts are dropped. */
export const folderSegments = (folder: string): string[] => folder.split("/").filter(Boolean);

/**
 * Whether the deck lies in the folder `path` or below it (whole-segment prefix match).
 * `[]` matches every deck, `['']` only decks at the top level.
 */
export function inFolder(deck: Pick<DeckSummary, "folder">, path: string[]): boolean {
  const segments = folderSegments(deck.folder);
  if (path.length === 0) return true;
  if (path.length === 1 && path[0] === "") return segments.length === 0;
  return path.length <= segments.length && path.every((p, i) => segments[i] === p);
}

/** The distinct subfolder names directly below `path`, sorted ('' = top level comes last, only for `[]`). */
export function childFolders(decks: Pick<DeckSummary, "folder">[], path: string[]): string[] {
  const names = new Set<string>();
  for (const d of decks) {
    if (!inFolder(d, path)) continue;
    const segments = folderSegments(d.folder);
    if (path.length === 0) names.add(segments[0] ?? "");
    else if (segments.length > path.length) names.add(segments[path.length]!);
  }
  return [...names].sort((a, b) => Number(a === "") - Number(b === "") || byText(a, b));
}

export interface FolderRow {
  level: number;
  parent: string[];
  options: string[];
}

/** One chip row per level: level 0 = first segments, level i = children of folderPath[0..i]. */
export function folderRows(decks: Pick<DeckSummary, "folder">[], folderPath: string[]): FolderRow[] {
  const rows: FolderRow[] = [];
  for (let level = 0; level <= folderPath.length; level++) {
    const parent = folderPath.slice(0, level);
    if (parent.length === 1 && parent[0] === "") break;
    const options = childFolders(decks, parent);
    // Row 1 only when there is something to choose: several first segments, or one that has subfolders
    // (otherwise the deeper rows could never be reached). Deeper rows with at least one subfolder.
    const worthShowing =
      level === 0
        ? options.length > 1 || (options.length === 1 && options[0] !== "" && childFolders(decks, options).length > 0)
        : options.length > 0;
    if (!worthShowing) break;
    rows.push({ level, parent, options });
  }
  return rows;
}

/** First folder segment, '' for decks at the top level. */
export const topFolder = (deck: Pick<DeckSummary, "folder">): string => folderSegments(deck.folder)[0] ?? "";

/** The distinct first folder segments, sorted ('' = top level comes last). */
export const topFolders = (decks: Pick<DeckSummary, "folder">[]): string[] => childFolders(decks, []);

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

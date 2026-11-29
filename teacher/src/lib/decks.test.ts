import { describe, expect, it } from "vitest";
import { groupDecks, groupLabel, matchesFilter } from "./decks.js";
import type { DeckSummary } from "./types.js";

const deck = (
  path: string,
  title = path,
  slug = path.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
): DeckSummary => ({
  slug,
  path,
  title,
  slideCount: 1,
  exerciseSlideCount: 0,
  version: "v",
});

describe("groupLabel", () => {
  it("uses the parent folders", () => {
    expect(groupLabel("POS/3xHIF/06_TDD_FIRST")).toBe("POS › 3xHIF");
    expect(groupLabel("POS/intro")).toBe("POS");
    expect(groupLabel("intro")).toBe("Oberste Ebene");
  });
});

describe("groupDecks", () => {
  const decks = [
    deck("SYT/4AHIF/02_B"),
    deck("POS/3xHIF/10_X"),
    deck("POS/3xHIF/02_Y"),
    deck("POS/1AHIF/01_Z"),
    deck("root-deck"),
  ];

  it("sorts groups alphabetically and decks by path", () => {
    const groups = groupDecks(decks);
    expect(groups.map((g) => g.label)).toEqual([
      "POS › 1AHIF",
      "POS › 3xHIF",
      "SYT › 4AHIF",
      "Oberste Ebene",
    ]);
    expect(groups[1]!.decks.map((d) => d.path)).toEqual([
      "POS/3xHIF/02_Y",
      "POS/3xHIF/10_X",
    ]);
  });

  it("filters by title, slug and path, all words must match", () => {
    const list = [
      deck("POS/3xHIF/06_TDD", "Test driven development", "tdd"),
      deck("POS/3xHIF/07_Git", "Git basics", "git"),
    ];
    expect(matchesFilter(list[0]!, "driven pos")).toBe(true);
    expect(matchesFilter(list[0]!, "git")).toBe(false);
    expect(
      groupDecks(list, "  GIT ").flatMap((g) => g.decks.map((d) => d.slug)),
    ).toEqual(["git"]);
    expect(groupDecks(list, "nothing")).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { groupDecks, groupLabel, matchesFilter, relativeTime, topFolder, topFolders } from "./decks.js";
import type { DeckSummary } from "./types.js";

const deck = (
  path: string,
  title = path,
  slug = path.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
): DeckSummary => ({
  slug,
  path,
  folder: path,
  title,
  slideCount: 1,
  exerciseSlideCount: 0,
  version: "v",
  revision: 1,
  updatedAt: "2026-01-01T00:00:00Z",
  updatedBy: null,
  source: "import",
  courses: 0,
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

describe("topFolders", () => {
  it("lists distinct first segments, top level last", () => {
    const decks = [deck("SYT/4AHIF/02_B"), deck("POS/3xHIF/10_X"), deck("POS/x"), deck("")];
    expect(topFolders(decks)).toEqual(["POS", "SYT", ""]);
    expect(topFolder(deck("POS/3xHIF/10_X"))).toBe("POS");
  });
});

describe("relativeTime", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  it("uses minutes, hours and days", () => {
    expect(relativeTime("2026-11-29T11:59:30Z", now)).toBe("gerade eben");
    expect(relativeTime("2026-11-29T11:55:00Z", now)).toBe("vor 5 Min.");
    expect(relativeTime("2026-11-29T09:00:00Z", now)).toBe("vor 3 Std.");
    expect(relativeTime("2026-11-27T12:00:00Z", now)).toBe("vor 2 Tg.");
  });
});

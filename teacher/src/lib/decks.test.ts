import { describe, expect, it } from "vitest";
import { childFolders, folderRows, folderSegments, groupDecks, inFolder, groupLabel, matchesFilter, relativeTime, topFolder, topFolders } from "./decks.js";
import type { DeckSummary } from "./types.js";

const deck = (
  folder: string,
  title = folder,
  slug = folder.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
): DeckSummary => ({
  slug,
  path: folder,
  folder,
  title,
  slideCount: 1,
  exerciseSlideCount: 0,
  version: "v",
  revision: 1,
  updatedAt: "2026-01-01T00:00:00Z",
  updatedBy: null,
  updatedVia: "teacher",
  source: "import",
  courses: 0,
  owner: null,
  access: "owner",
  public: false,
  publicUrl: null,
});

describe("groupLabel", () => {
  it("joins the folder segments", () => {
    expect(groupLabel("POS/3xHIF")).toBe("POS › 3xHIF");
    expect(groupLabel("POS")).toBe("POS");
    expect(groupLabel("")).toBe("Oberste Ebene");
  });
});

describe("groupDecks", () => {
  const decks = [
    deck("SYT/4AHIF", "B"),
    deck("POS/3xHIF", "Alpha", "pos-3xhif-10-alpha"),
    deck("POS/3xHIF", "Zeta", "pos-3xhif-02-zeta"),
    deck("POS/1AHIF", "Z"),
    deck("", "Root"),
  ];

  it("sorts groups alphabetically and decks by slug (lesson number), not title", () => {
    const groups = groupDecks(decks);
    expect(groups.map((g) => g.label)).toEqual([
      "POS › 1AHIF",
      "POS › 3xHIF",
      "SYT › 4AHIF",
      "Oberste Ebene",
    ]);
    expect(groups[1]!.decks.map((d) => d.title)).toEqual(["Zeta", "Alpha"]);
  });

  it("filters by title, slug and path, all words must match", () => {
    const list = [
      deck("POS/3xHIF", "Test driven development", "tdd"),
      deck("POS/3xHIF", "Git basics", "git"),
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
    const decks = [deck("SYT/4AHIF"), deck("POS/3xHIF"), deck("POS"), deck("")];
    expect(topFolders(decks)).toEqual(["POS", "SYT", ""]);
    expect(topFolder(deck("POS/3xHIF"))).toBe("POS");
  });
});

describe("folderSegments", () => {
  it("splits and drops empty parts", () => {
    expect(folderSegments("DBI/3xHIF")).toEqual(["DBI", "3xHIF"]);
    expect(folderSegments("/DBI//3xHIF/")).toEqual(["DBI", "3xHIF"]);
    expect(folderSegments("")).toEqual([]);
  });
});

describe("inFolder", () => {
  it("matches everything for the empty path", () => {
    expect(inFolder(deck("DBI"), [])).toBe(true);
    expect(inFolder(deck(""), [])).toBe(true);
  });
  it("matches only root decks for ['']", () => {
    expect(inFolder(deck(""), [""])).toBe(true);
    expect(inFolder(deck("DBI"), [""])).toBe(false);
  });
  it("matches the folder itself and everything below it", () => {
    expect(inFolder(deck("DBI/3xHIF"), ["DBI"])).toBe(true);
    expect(inFolder(deck("DBI/3xHIF/Data"), ["DBI", "3xHIF"])).toBe(true);
    expect(inFolder(deck("DBI/3xHIF"), ["DBI", "3xHIF"])).toBe(true);
    expect(inFolder(deck("DBI"), ["DBI", "3xHIF"])).toBe(false);
    expect(inFolder(deck("SYT/3xHIF"), ["DBI", "3xHIF"])).toBe(false);
    expect(inFolder(deck(""), ["DBI"])).toBe(false);
  });
  it("matches whole segments, not string prefixes", () => {
    expect(inFolder(deck("DBI/3xHIFX"), ["DBI", "3xHIF"])).toBe(false);
    expect(inFolder(deck("DBI/3xHIF"), ["DBI", "3xHIFX"])).toBe(false);
    expect(inFolder(deck("DBIX/3xHIF"), ["DBI"])).toBe(false);
  });
});

describe("childFolders", () => {
  const decks = [
    deck("DBI/3xHIF/Data_Modeling"),
    deck("DBI/3xHIF"),
    deck("DBI/10xHIF"),
    deck("DBI/2xHIF/SQL"),
    deck("DBI"),
    deck("pos/x"),
    deck("SYT"),
    deck(""),
  ];
  it("level 0 equals topFolders with top level last", () => {
    expect(childFolders(decks, [])).toEqual(["DBI", "pos", "SYT", ""]);
    expect(childFolders(decks, [])).toEqual(topFolders(decks));
  });
  it("level 1 lists subfolders sorted numerically and case-insensitively", () => {
    expect(childFolders(decks, ["DBI"])).toEqual(["2xHIF", "3xHIF", "10xHIF"]);
  });
  it("level 2 and leaf folders", () => {
    expect(childFolders(decks, ["DBI", "3xHIF"])).toEqual(["Data_Modeling"]);
    expect(childFolders(decks, ["DBI", "3xHIF", "Data_Modeling"])).toEqual([]);
    expect(childFolders(decks, ["SYT"])).toEqual([]);
  });
  it("has no children for the top level or unknown folders", () => {
    expect(childFolders(decks, [""])).toEqual([]);
    expect(childFolders(decks, ["nope"])).toEqual([]);
  });
  it("does not mix segment-prefix siblings", () => {
    const d = [deck("DBI/3xHIF/A"), deck("DBI/3xHIFX/B")];
    expect(childFolders(d, ["DBI", "3xHIF"])).toEqual(["A"]);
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

describe("folderRows", () => {
  it("shows nothing for a single top-level folder without subfolders", () => {
    expect(folderRows([deck("POS")], [])).toEqual([]);
    expect(folderRows([], [])).toEqual([]);
  });

  it("shows the first row for several first segments", () => {
    expect(folderRows([deck("POS"), deck("DBI")], [])).toEqual([{ level: 0, parent: [], options: ["DBI", "POS"] }]);
  });

  it("shows the first row for one folder that has subfolders", () => {
    expect(folderRows([deck("POS/3xHIF")], [])).toEqual([{ level: 0, parent: [], options: ["POS"] }]);
  });

  it("adds a row per level while subfolders exist", () => {
    const decks = [deck("POS/3xHIF"), deck("POS/4xHIF"), deck("DBI")];
    expect(folderRows(decks, ["POS"])).toEqual([
      { level: 0, parent: [], options: ["DBI", "POS"] },
      { level: 1, parent: ["POS"], options: ["3xHIF", "4xHIF"] }
    ]);
    expect(folderRows(decks, ["POS", "3xHIF"])).toHaveLength(2);
  });

  it("stops at the top-level folder", () => {
    expect(folderRows([deck(""), deck("POS")], [""])).toEqual([{ level: 0, parent: [], options: ["POS", ""] }]);
  });
});

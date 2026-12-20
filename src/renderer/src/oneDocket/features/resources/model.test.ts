import { describe, expect, it } from "vitest";
import type { MadeRow } from "@shared/contract-resources-made";
import { bodyOf, byDay, dayGroup, keepView, kindFact, merge, oneHouse, sumCounts, viewOf } from "./model";

const row = (id: string, changedAt: number, more: Partial<MadeRow> = {}): MadeRow => ({
  id,
  kind: "page",
  title: id,
  by: { sessionId: "s", title: "Maker", provider: "claude", model: "m", reasoning: null },
  house: { masterId: null, projectId: null, workspaceId: null },
  madeAt: changedAt,
  changedAt,
  open: { at: "looks", sessionId: "s" },
  ...more,
});

// Saturday 19 December 2026; the week began Monday the 14th, 3 PM, in the zone the test runs in.
const NOW = new Date(2026, 11, 19, 15).getTime();
const at = (day: number, month = 11, year = 2026) => new Date(year, month, day, 9).getTime();

describe("dayGroup", () => {
  it("names today, yesterday, this week, this month, then the month", () => {
    expect(dayGroup(at(19), NOW)).toBe("Today");
    expect(dayGroup(at(18), NOW)).toBe("Yesterday");
    expect(dayGroup(at(15), NOW)).toBe("Earlier this week");
    expect(dayGroup(at(14), NOW)).toBe("Earlier this week");
    expect(dayGroup(at(12), NOW)).toBe("Earlier this month");
    expect(dayGroup(at(3, 10), NOW, "en-US")).toBe("November");
    expect(dayGroup(at(3, 10, 2025), NOW, "en-US")).toBe("November 2025");
  });
});

describe("byDay", () => {
  it("keeps the order and draws no empty heading", () => {
    const groups = byDay([row("a", at(19)), row("b", at(19)), row("c", at(12))], NOW);
    expect(groups.map((g) => [g.name, g.rows.map((r) => r.id)])).toEqual([
      ["Today", ["a", "b"]],
      ["Earlier this month", ["c"]],
    ]);
  });
});

describe("merge", () => {
  it("puts every computer's rows in one list, newest first, each once", () => {
    const rows = merge([
      { environmentId: "box", list: { rows: [row("a", 30), row("b", 10)] } },
      { environmentId: "mac", list: { rows: [row("a", 20)] } },
      { environmentId: "box", list: { rows: [row("a", 30)] } },
    ]);
    expect(rows.map((r) => `${r.environmentId}:${r.id}`)).toEqual(["box:a", "mac:a", "box:b"]);
  });

  it("shows nothing older than the newest edge of a list with a page left", () => {
    const rows = merge([
      { environmentId: "box", list: { rows: [row("a", 50), row("b", 40)], next: "40|b" } },
      { environmentId: "box", list: { rows: [row("c", 45), row("d", 10)] } },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["a", "c", "b"]);
  });

  it("adds the computers' counts", () => {
    expect(sumCounts([{ counts: { page: 2 } }, { counts: { page: 1, plan: 3 } }])).toEqual({ page: 3, plan: 3 });
  });
});

describe("kindFact", () => {
  it("says the kind and its count, never the kind's word twice", () => {
    expect(kindFact({ kind: "page" })).toBe("Page");
    expect(kindFact({ kind: "looks", count: { n: 4, noun: "pictures" } })).toBe("4 pictures");
    expect(kindFact({ kind: "looks", count: { n: 1, noun: "picture" } })).toBe("1 picture");
    expect(kindFact({ kind: "report", count: { n: 9, noun: "sources" } })).toBe("Report, 9 sources");
  });
});

describe("the view he left", () => {
  it("is the list until he picks previews, per scope", () => {
    const kept = new Map<string, string>();
    const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    expect(viewOf("master:a", store)).toBe("list");
    keepView("master:a", "previews", store);
    expect(viewOf("master:a", store)).toBe("previews");
    expect(viewOf("master:b", store)).toBe("list");
    keepView("master:a", "list", store);
    expect(kept.size).toBe(0);
  });
});

describe("bodyOf", () => {
  it("drops the frontmatter and a first heading that is the title, and nothing else", () => {
    expect(bodyOf("---\ntitle: A\n---\n# The plan\n\nFirst words.", "The plan")).toBe("First words.");
    expect(bodyOf("# Another heading\n\nWords.", "The plan")).toBe("# Another heading\n\nWords.");
    expect(bodyOf("Words only.", "The plan")).toBe("Words only.");
  });
});

describe("oneHouse", () => {
  it("is true when every row shares a house, or has none, and false once two differ", () => {
    const house = (r: { h: string | null }) => r.h;
    expect(oneHouse([{ h: "Work & Code" }, { h: "Work & Code" }], house)).toBe(true);
    expect(oneHouse([{ h: null }, { h: null }], house)).toBe(true);
    expect(oneHouse([], house)).toBe(true);
    expect(oneHouse([{ h: "Work & Code" }, { h: "Alpha" }], house)).toBe(false);
    expect(oneHouse([{ h: "Work & Code" }, { h: null }], house)).toBe(false);
  });
});

it("keeps pinned files first across computers and draws only one Pinned group", () => {
  const pinned = row("old", 1, { pinned: true });
  const rows = merge([
    { environmentId: "one", list: { rows: [row("new", NOW)] } },
    { environmentId: "two", list: { rows: [pinned] } },
  ]);
  expect(rows.map((r) => r.id)).toEqual(["old", "new"]);
  expect(byDay(rows, NOW).map((g) => g.name)).toEqual(["Pinned", "Today"]);
});

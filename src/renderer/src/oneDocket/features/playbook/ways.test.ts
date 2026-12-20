import { describe, expect, it } from "vitest";
import { MASTER_SHARE, type PlaybookLine, type PlaybookPage } from "@shared/playbook/page";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import type { CodeGroup, JobGroup, WorkspaceTab } from "../../identity";
import { EVERYWHERE, carryOf, cutIn, levelsOf, lineRefusal, offeredParts, restored, saved, shifted, sizeWords, without } from "./ways";

const line = (id: string, text = `Line ${id}.`, extra: Partial<PlaybookLine> = {}): PlaybookLine => ({ id, text, reach: "batch", addedAt: 1, ...extra });
const page = (...lines: PlaybookLine[]): PlaybookPage => ({ lines });
const ids = (p: PlaybookPage | null | undefined): string[] => (p?.lines ?? []).map((one) => one.id);

const copy = (environmentId: string, id: string, kind: "code" | "work" = "code"): WorkspaceMeta => ({ environmentId, id, kind, name: id, path: `/${id}` }) as WorkspaceMeta;
const code = (key: string, label: string, copies: WorkspaceMeta[]): CodeGroup => ({ kind: "code", key: key as CodeGroup["key"], label, copies, leader: copies[0], path: copies[0].path });
const job = (key: string, label: string, copies: WorkspaceMeta[]): JobGroup => ({ kind: "job", key: key as JobGroup["key"], label, copies, home: copies[0] });

describe("the page's parts", () => {
  it("is everywhere alone outside a workspace, asked of the home computer", () => {
    expect(levelsOf(null, "box", ["local", "box"])).toEqual([{ id: EVERYWHERE, title: "Everywhere", environmentId: "box", workspaceId: null, work: false }]);
  });

  it("follows everywhere with the workspace's job, then each repo, each on the home computer when it has a row there", () => {
    const repo = code("code:wl_1", "trail-guide", [copy("local", "w-mac"), copy("box", "w-box")]);
    const work = job("job:trail", "Trail guide", [copy("box", "j-box", "work")]);
    const tab: WorkspaceTab = { key: work.key, label: work.label, job: work, code: [repo] };
    expect(levelsOf(tab, "box", ["local", "box"]).map((l) => [l.id, l.title, l.environmentId, l.workspaceId, l.work])).toEqual([
      [EVERYWHERE, "Everywhere", "box", null, false],
      ["job:trail", "Trail guide", "box", "j-box", true],
      ["code:wl_1", "trail-guide", "box", "w-box", false],
    ]);
  });

  it("asks a part with no row at home on the first reachable computer that has one, and leaves out a part no computer in reach holds", () => {
    const here = code("code:wl_1", "atlas", [copy("local", "w-mac")]);
    const far = code("code:wl_2", "garden", [copy("mini", "w-mini")]);
    const tab: WorkspaceTab = { key: "job:x" as JobGroup["key"], label: "X", job: null, code: [here, far] };
    expect(levelsOf(tab, "box", ["box", "local"]).map((l) => [l.id, l.environmentId, l.workspaceId])).toEqual([
      [EVERYWHERE, "box", null],
      ["code:wl_1", "local", "w-mac"],
    ]);
  });
});

describe("the parts a line is offered for", () => {
  const level = (id: string, environmentId: string) => ({ id, title: id, environmentId, workspaceId: id === EVERYWHERE ? null : `w-${id}`, work: false });
  const ids = (levels: ReturnType<typeof level>[]) => offeredParts(levels).map((part) => part.id);

  it("are the workspace's parts on the home computer", () => {
    expect(ids([level(EVERYWHERE, "box"), level("job:trail", "box"), level("code:wl_1", "box")])).toEqual(["job:trail", "code:wl_1"]);
  });

  it("leave out a part kept on another computer", () => {
    expect(ids([level(EVERYWHERE, "box"), level("job:trail", "mini"), level("code:wl_1", "box")])).toEqual(["code:wl_1"]);
  });

  it("are none when no part is on the home computer, and never Everywhere", () => {
    expect(ids([level(EVERYWHERE, "box"), level("job:trail", "mini")])).toEqual([]);
    expect(ids([level(EVERYWHERE, "box")])).toEqual([]);
  });
});

describe("an edit", () => {
  it("refuses an empty line, one past 500 characters, and a second copy in the part, but not the line's own text", () => {
    const held = page(line("a", "Ship at the end."));
    expect(lineRefusal(held, "   ")).toBe("Write the line first.");
    expect(lineRefusal(held, "x".repeat(501))).toMatch(/500 characters/);
    expect(lineRefusal(held, " Ship  at the end. ")).toBe("This line is already here.");
    expect(lineRefusal(held, "Ship at the end.", "a")).toBeNull();
    expect(lineRefusal(null, "A new line.")).toBeNull();
  });

  it("moves a line a place up or down and leaves it at an end", () => {
    const held = page(line("a"), line("b"), line("c"));
    expect(ids(shifted(held, "b", -1))).toEqual(["b", "a", "c"]);
    expect(ids(shifted(held, "b", 1))).toEqual(["a", "c", "b"]);
    expect(shifted(held, "a", -1)).toBe(held);
    expect(shifted(held, "c", 1)).toBe(held);
  });

  it("removes a line and puts it back where it stood, at the end when the place is gone", () => {
    const held = page(line("a"), line("b"), line("c"));
    const gone = without(held, "b");
    expect(ids(gone)).toEqual(["a", "c"]);
    expect(ids(restored(gone, line("b"), 1))).toEqual(["a", "b", "c"]);
    expect(ids(restored(page(), line("b"), 5))).toEqual(["b"]);
    expect(ids(restored(null, line("b"), 0))).toEqual(["b"]);
  });

  it("saves an edit in place with its id, its place and where it came from", () => {
    const from = { sessionId: "s", seq: 4, at: 9 };
    const pages = { all: page(line("a"), line("b", "Old words.", { from }), line("c")) };
    const [write, ...rest] = saved(pages, { text: "  New   words. ", reach: "master", level: "all" }, { line: pages.all.lines[1], level: "all" });
    expect(rest).toEqual([]);
    expect(write.level).toBe("all");
    expect(write.page.lines[1]).toEqual({ id: "b", text: "New words.", reach: "master", from, addedAt: 1 });
    expect(ids(write.page)).toEqual(["a", "b", "c"]);
  });

  it("moves a line by writing the part it goes to first, then the part it left, and keeps the rest of each page", () => {
    const pages = { all: { ...page(line("a"), line("b")), floor: "high" as const }, "code:wl_1": page(line("x")) };
    const writes = saved(pages, { text: "Line b.", reach: "batch", level: "code:wl_1" }, { line: pages.all.lines[1], level: "all" });
    expect(writes.map((w) => [w.level, ids(w.page)])).toEqual([
      ["code:wl_1", ["x", "b"]],
      ["all", ["a"]],
    ]);
    expect(writes[1].page.floor).toBe("high");
  });

  it("puts a new line at its part's end, in a part with no page yet too", () => {
    const [write] = saved({ all: null }, { text: "First.", reach: "batch", level: "all" }, undefined, { id: "n1", now: 7 });
    expect(write.page.lines).toEqual([{ id: "n1", text: "First.", reach: "batch", addedAt: 7 }]);
  });
});

describe("what a new master reads", () => {
  it("is nothing for an empty page, and every line with its size under the share", () => {
    expect(carryOf(null, null)).toMatchObject({ text: "", bytes: 0, lines: 0, kept: 0, cap: MASTER_SHARE });
    const carry = carryOf(page(line("a", "Ship at the end.")), page(line("b", "Maps are proven on real data.")));
    expect(carry.text).toContain("## His playbook");
    expect(carry.text).toContain("- Ship at the end.\n- Maps are proven on real data.");
    expect(carry).toMatchObject({ lines: 2, kept: 2 });
    expect(carry.bytes).toBe(new TextEncoder().encode(carry.text).length);
    expect(sizeWords(carry)).toBe(`${carry.bytes} of 2,048 bytes`);
    expect(cutIn(carry, 1, "everywhere")).toBeNull();
    expect(cutIn(carry, 1, "here")).toBeNull();
  });

  it("past the share keeps whole lines in his order and says where the cut falls in each part", () => {
    const long = (id: string): PlaybookLine => line(id, `${id} ${"word ".repeat(60)}`.trim());
    const everywhere = page(long("a"), long("b"), long("c"));
    const here = page(long("d"), long("e"), long("f"), long("g"), long("h"));
    const carry = carryOf(everywhere, here);
    expect(carry.lines).toBe(8);
    expect(carry.kept).toBeGreaterThan(3);
    expect(carry.kept).toBeLessThan(8);
    expect(carry.bytes).toBeLessThanOrEqual(MASTER_SHARE);
    expect(carry.text).toContain(`(and ${8 - carry.kept} more line`);
    expect(cutIn(carry, 3, "everywhere")).toBeNull();
    expect(cutIn(carry, 3, "here")).toBe(carry.kept - 3);
    // Everywhere alone over the share: the cut falls inside it, and none of the workspace's lines is read whole.
    const wide = page(...["a", "b", "c", "d", "e", "f", "g", "h"].map(long));
    const over = carryOf(wide, page(long("z")));
    expect(cutIn(over, 8, "everywhere")).toBe(over.kept);
    expect(cutIn(over, 8, "here")).toBe(0);
  });
});

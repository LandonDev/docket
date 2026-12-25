import { describe, expect, it } from "vitest";
import { EMPTY, activeTab, addTab, closeTab, dropPane, findPane, focusTo, gridOf, newPane, panesOf, placesOf, prune, readLayout, reopen, reorder, resize, setOut, setTerminal, shownTabs, split, step, takeOut, terminalTab, type Layout, type TerminalTab } from "./layout";

const one = (serverId: string, terminalId: string | null = `x-${serverId}`): TerminalTab => terminalTab([newPane(serverId, terminalId)]);
const tabs = (...names: string[]): Layout => names.reduce((l, name) => addTab(l, { ...one(name), id: name }), EMPTY);
const shape = (l: Layout, id = l.active): string[][] => (l.tabs.find((t) => t.id === id) as TerminalTab).columns.map((c) => c.panes.map((p) => p.serverId));

describe("tabs", () => {
  it("opens beside the one he is on, and closing one shows the next along", () => {
    let l = tabs("a", "b", "c");
    l = { ...l, active: "a" };
    l = addTab(l, { ...one("d"), id: "d" });
    expect(l.tabs.map((t) => t.id)).toEqual(["a", "d", "b", "c"]);
    l = closeTab(l, "d");
    expect(l.active).toBe("b");
    expect(closeTab(closeTab(closeTab(l, "c"), "b"), "a").active).toBeNull();
  });
  it("steps round both ends and brings back the one he closed last", () => {
    const l = tabs("a", "b", "c");
    expect(step(l, 1).active).toBe("a");
    expect(step({ ...l, active: "a" }, -1).active).toBe("c");
    const back = reopen(closeTab(closeTab(l, "a"), "b"));
    expect(activeTab(back)?.id).toBe("b");
    expect(back.closed.map((t) => t.id)).toEqual(["a"]);
    expect(reopen(EMPTY)).toBe(EMPTY);
  });
  it("brings the keys forward when they are open again already", () => {
    let l = closeTab(addTab(tabs("a"), { id: "k1", kind: "keys" }), "k1");
    l = { ...addTab(l, { id: "k2", kind: "keys" }), active: "a" };
    expect(reopen(l)).toMatchObject({ active: "k2", closed: [] });
    expect(reopen(l).tabs).toHaveLength(2);
  });
  it("reorders the strip and leaves a tab in its own window where it was", () => {
    const l = setOut(tabs("a", "b", "c"), "b", true);
    expect(reorder(l, ["c", "a"]).tabs.map((t) => t.id)).toEqual(["c", "b", "a"]);
  });
});

describe("panes", () => {
  it("splits half of a pane's room to the right and under it", () => {
    let l = tabs("a");
    const [first] = panesOf(l.tabs[0]!);
    l = split(l, first!.id, "right", newPane("b"));
    l = split(l, first!.id, "down", newPane("c"));
    expect(shape(l)).toEqual([["a", "c"], ["b"]]);
    const tab = l.tabs[0] as TerminalTab;
    expect(tab.columns.map((c) => c.size)).toEqual([0.5, 0.5]);
    expect(tab.columns[0]!.sizes).toEqual([0.5, 0.5]);
    expect(panesOf(tab).find((p) => p.id === tab.focus)?.serverId).toBe("c");
  });
  it("closes a pane, then the tab with its last, and remembers how a server's own stood", () => {
    let l = tabs("a");
    const first = panesOf(l.tabs[0]!)[0]!;
    l = split(l, first.id, "right", newPane("a", "x2"));
    const second = panesOf(l.tabs[0]!)[1]!;
    const closed = closeTab(l, "a");
    expect(closed.last).toEqual({ a: [["x-a"], ["x2"]] });
    l = dropPane(l, second.id);
    expect(shape(l)).toEqual([["a"]]);
    expect(dropPane(l, first.id).tabs).toEqual([]);
  });
  it("moves the focus to the pane level with it", () => {
    let l = tabs("a");
    const a = panesOf(l.tabs[0]!)[0]!;
    l = split(l, a.id, "right", newPane("b"));
    const b = panesOf(l.tabs[0]!)[1]!;
    l = split(l, b.id, "down", newPane("c"));
    const focus = (x: Layout): string => panesOf(x.tabs[0]!).find((p) => p.id === (x.tabs[0] as TerminalTab).focus)!.serverId;
    expect(focus(l)).toBe("c");
    expect(focus(focusTo(l, "a", "up"))).toBe("b");
    expect(focus(focusTo(l, "a", "left"))).toBe("a");
    expect(focus(focusTo(focusTo(l, "a", "left"), "a", "right"))).toBe("c");
    expect(focusTo(l, "a", "right")).toBe(l);
  });
  it("lays a grid as near square as it goes", () => {
    const sizes = (n: number): number[] => gridOf(Array.from({ length: n }, (_, i) => newPane(`s${i}`))).map((c) => c.panes.length);
    expect([1, 2, 3, 4, 5, 6, 7, 9, 16].map(sizes)).toEqual([[1], [1, 1], [2, 1], [2, 2], [2, 2, 1], [2, 2, 2], [3, 2, 2], [3, 3, 3], [4, 4, 4, 4]]);
  });
  it("moves the line between two panes, never past the least, and makes them equal again", () => {
    let l = tabs("a");
    l = split(l, panesOf(l.tabs[0]!)[0]!.id, "right", newPane("b"));
    l = split(l, panesOf(l.tabs[0]!)[1]!.id, "down", newPane("c"));
    const places = (x: Layout) => placesOf(x.tabs[0] as TerminalTab);
    const rects = (x: Layout): number[][] => places(x).panes.map(({ rect }) => [rect.x, rect.y, rect.w, rect.h].map((n) => Math.round(n * 100)));
    const [across, down] = places(l).lines;
    expect(rects(resize(l, "a", across!, 0.7))).toEqual([[0, 0, 70, 100], [70, 0, 30, 50], [70, 50, 30, 50]]);
    expect(rects(resize(l, "a", across!, 2))[0]).toEqual([0, 0, 92, 100]);
    const low = resize(l, "a", down!, 0.25);
    expect(rects(low).slice(1)).toEqual([[50, 0, 50, 25], [50, 25, 50, 75]]);
    expect(rects(resize(low, "a", down!, null))).toEqual(rects(l));
    expect(resize(l, "a", { ...across!, index: 4 }, 0.2)).toBe(l);
  });
});

describe("a window of its own", () => {
  it("takes one pane of several with it, and puts it back as a tab", () => {
    let l = tabs("a");
    l = split(l, panesOf(l.tabs[0]!)[0]!.id, "right", newPane("b"));
    const out = takeOut(l, panesOf(l.tabs[0]!)[1]!.id)!;
    l = setOut(out.layout, out.tab.id, true);
    expect(shownTabs(l).map((t) => t.id)).toEqual(["a"]);
    expect(l.active).toBe("a");
    expect(activeTab(setOut(l, out.tab.id, false))?.id).toBe(out.tab.id);
  });
});

describe("what is kept", () => {
  it("drops panes whose shell or server is gone, and reads back no window", () => {
    let l = tabs("a", "b");
    l = split(l, panesOf(l.tabs[1]!)[0]!.id, "right", newPane("a", "gone"));
    l = setOut(l, "a", true);
    const kept = prune(readLayout(JSON.stringify(l)), new Set(["x-a", "x-b"]), new Set(["a", "b"]));
    expect(shownTabs(kept).map((t) => t.id)).toEqual(["a", "b"]);
    expect(shape(kept, "b")).toEqual([["b"]]);
    expect(prune(kept, new Set(["x-a", "x-b"]), new Set(["b"])).tabs.map((t) => t.id)).toEqual(["b"]);
    expect(prune(kept, new Set(["x-a", "x-b"]), new Set(["a", "b"]))).toBe(kept);
  });
  it("is an empty page when it cannot be read", () => {
    expect(readLayout("{")).toBe(EMPTY);
    expect(readLayout(JSON.stringify({ tabs: [{ id: "t", kind: "terminal", columns: [] }], active: "t" }))).toMatchObject({ tabs: [], active: null });
  });
  it("finds a server's pane, the focused one first", () => {
    const l = setTerminal(tabs("a", "b"), "none", "x");
    expect(findPane(l, { serverId: "a" })?.tab.id).toBe("a");
    expect(findPane(l, { terminalId: "x-b" })?.pane.serverId).toBe("b");
    expect(findPane(l, { serverId: "z" })).toBeNull();
  });
});

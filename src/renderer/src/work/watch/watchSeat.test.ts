import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkingThing } from "@shared/work/working";
import { DWELL_MS } from "@shared/work/working";
import { canvasItem, fakeHost } from "../canvas/testkit";
import { fold, leave, pick, rejoin, settled, startWatch, watchEntries, watchShown, type WatchState } from "./watchSeat";

/** A subagent's view of its thread's pane, as rules: what it lists, what it shows while following and after, its fold. */

const host = vi.hoisted(() => ({ current: null as ReturnType<typeof import("../canvas/testkit").fakeHost> | null, pushes: new Set<(push: never) => void>(), opens: new Set<() => void>() }));
vi.mock("../../lib/connection", () => {
  const link = {
    environmentId: "local",
    request: (method: string, params?: Record<string, unknown>) => host.current!.link.request(method, params),
    onPush: (listener: (push: never) => void) => (host.pushes.add(listener), () => host.pushes.delete(listener)),
    onOpen: (listener: () => void) => (host.opens.add(listener), () => host.opens.delete(listener)),
  };
  return { registry: { linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});

import { applyCanvasPush, canvasOf, loadCanvas, resetCanvasStore, selectItem, setFolded, setWatch, showOpened, watchOf } from "../canvas/store";

const A = canvasItem("a", { kind: "sheet" });
const B = canvasItem("b");
const C = canvasItem("c");
const thing = (ref: string, item?: string, effect: WorkingThing["effect"] = "write"): WorkingThing => ({ ref, kind: item === "a" ? "sheet" : "document", ...(item ? { item } : {}), effect });
const never = (): number | null => null;
const NOW = 1_000_000;

/** What the view shows after the pane settled on it, as the seat runs it. */
function show(state: WatchState, things: WorkingThing[], lastWriteAt: (ref: string) => number | null = never, now = NOW): { state: WatchState; show: string | null; wait: number | null } {
  const answer = watchShown(state, things, lastWriteAt, now);
  return { state: settled(state, answer.show), ...answer };
}

describe("the tabs", () => {
  it("lists only the record's things, those with an item in the pane's order and then the rest in the record's", () => {
    const entries = watchEntries([thing("r-c", "c"), thing("r-x"), thing("r-a", "a"), thing("r-y")], [A, B, C]);
    expect(entries.map((e) => e.ref)).toEqual(["r-a", "r-c", "r-x", "r-y"]);
    expect(entries[0].item).toBe(A);
    expect(entries[2]).toEqual({ ref: "r-x", kind: "document", item: null });
  });

  it("a child with none has no tabs and nothing to fold", () => {
    expect(watchEntries([], [A, B])).toEqual([]);
    const state = startWatch("k", true, false);
    expect(state.folded).toBe(false);
    expect(fold(state, true, false).folded).toBe(false);
    expect(show(state, []).show).toBeNull();
  });
});

describe("following", () => {
  it("opens following, on the newest thing", () => {
    const state = startWatch("k", false, true);
    expect(state.following).toBe(true);
    expect(show(state, [thing("r-a", "a"), thing("r-b", "b")]).show).toBe("r-a");
  });

  it("holds the shown file five seconds after its last write before a newer one takes the pane, then moves", () => {
    let state = show(startWatch("k", false, true), [thing("r-a", "a")]).state;
    const things = [thing("r-b", "b"), thing("r-a", "a")];
    const wrote = (ref: string) => (ref === "r-a" ? NOW - 1000 : null);
    const held = show(state, things, wrote);
    expect(held).toMatchObject({ show: "r-a", wait: DWELL_MS - 1000 });
    state = held.state;
    expect(show(state, things, wrote, NOW + DWELL_MS).show).toBe("r-b");
  });

  it("takes a new thing at once when the shown one was not written lately", () => {
    const state = show(startWatch("k", false, true), [thing("r-a", "a")]).state;
    expect(show(state, [thing("r-b", "b"), thing("r-a", "a")], () => NOW - DWELL_MS).show).toBe("r-b");
  });

  it("shows the first file the moment it arrives, the conversation still open", () => {
    let state = startWatch("k", false, false);
    expect(show(state, []).show).toBeNull();
    state = show(state, []).state;
    const first = show(state, [thing("r-a", "a")]);
    expect(first.show).toBe("r-a");
    expect(first.state.folded).toBe(false);
  });

  it("keeps a finished child's last file shown: the record stays and nothing moves", () => {
    const things = [thing("r-a", "a"), thing("r-b", "b")];
    const state = show(startWatch("k", false, true), things).state;
    expect(show(state, things, () => NOW - 60_000, NOW + 60_000)).toMatchObject({ show: "r-a", wait: null });
  });
});

describe("leaving and rejoining", () => {
  const things = [thing("r-a", "a"), thing("r-b", "b")];

  it("stays where he put it once he takes over: a new thing lands and takes no tab", () => {
    const state = leave(show(startWatch("k", false, true), things).state, "r-a");
    expect(state.following).toBe(false);
    expect(show(state, [thing("r-c", "c"), ...things]).show).toBe("r-a");
  });

  it("a press on another tab leaves on that tab; on the subagent's own tab it rejoins", () => {
    const followed = show(startWatch("k", false, true), things).state;
    const away = pick(followed, "r-b", things);
    expect(away).toMatchObject({ following: false, picked: "r-b" });
    expect(show(away, things).show).toBe("r-b");
    expect(pick(away, "r-a", things).following).toBe(true);
  });

  it("Follow goes back to where the subagent is now, past any dwell", () => {
    const state = leave(show(startWatch("k", false, true), things).state, "r-b");
    const back = rejoin(state);
    expect(back.following).toBe(true);
    expect(show(back, [thing("r-c", "c"), ...things], () => NOW).show).toBe("r-c");
  });

  it("a tab he chose that leaves the record gives the pane back to the newest", () => {
    const state = pick(show(startWatch("k", false, true), things).state, "r-b", things);
    expect(show(state, [thing("r-a", "a")]).show).toBe("r-a");
  });

  it("a second leave or a rejoin while following changes nothing", () => {
    const state = startWatch("k", false, true);
    expect(rejoin(state)).toBe(state);
    const left = leave(state, "r-a");
    expect(leave(left, "r-b")).toBe(left);
  });
});

describe("the view's own tab and fold, apart from the thread's", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    resetCanvasStore();
  });

  async function loaded() {
    host.current = fakeHost([A, B, C], host as never);
    await loadCanvas("local", "t1");
  }

  it("opens folded on the file in a narrow pane, open in a wide one", () => {
    expect(startWatch("k", true, true).folded).toBe(true);
    expect(startWatch("k", false, true).folded).toBe(false);
  });

  it("never writes the thread's saved view, ignores what another opens while it shows, and Back finds the thread's tab and fold as he left them", async () => {
    await loaded();
    selectItem("t1", "b");
    const saved = localStorage.getItem("work.canvas.view.v1");
    setWatch("t1", startWatch("k", true, true));
    setWatch("t1", { ...watchOf("t1")!, folded: false, picked: "r-c" });
    applyCanvasPush({ sessionId: "t1", items: [A, B, C, canvasItem("d")], opened: "d" });
    showOpened("t1", canvasItem("e"));
    expect(localStorage.getItem("work.canvas.view.v1")).toBe(saved);
    setWatch("t1", null);
    expect(watchOf("t1")).toBeNull();
    expect(canvasOf("t1")).toMatchObject({ selected: "b", folded: false });
    // Back in the thread's own view, an open takes the tab again.
    applyCanvasPush({ sessionId: "t1", items: [A, B, C, canvasItem("f")], opened: "f" });
    expect(canvasOf("t1").selected).toBe("f");
  });

  it("a thread that starts folded opens a subagent's view with the conversation showing, and is folded again on Back", async () => {
    await loaded();
    setFolded("t1", true);
    setWatch("t1", startWatch("k", false, true));
    expect(watchOf("t1")!.folded).toBe(false);
    setWatch("t1", null);
    expect(canvasOf("t1").folded).toBe(true);
  });
});

describe("the file he picked", () => {
  const things = [thing("r-a", "a"), thing("r-b", "b")];
  it("is held while it stays open, even once its ref leaves the record; following, or once closed, it is not", async () => {
    const { heldThings } = await import("./watchSeat");
    const left = pick(show(startWatch("k", false, true), things).state, "r-b", things, { ref: "r-b", kind: "document", item: B });
    const later = [thing("r-c", "c"), thing("r-a", "a")];
    const open = (id: string) => id === "b";
    const kept = heldThings(left, later, open);
    expect(kept.map((t) => t.ref)).toEqual(["r-c", "r-a", "r-b"]);
    expect(show(left, [...kept]).show).toBe("r-b");
    expect(heldThings(left, later, () => false)).toBe(later);
    expect(heldThings(rejoin(left), later, open)).toBe(later);
  });
});

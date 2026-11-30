import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkingPush } from "@shared/contract-work-working";
import { BUSY_MS, DWELL_MS } from "@shared/work/working";

/** What this window hears of a thread's subagents' touches: the watch, the pushes it keeps, who is at work, the hues. */

const host = vi.hoisted(() => ({ calls: [] as { method: string; params: unknown }[], answer: { pane: "root", names: [] as unknown[] }, opens: new Set<() => void>(), pushes: new Set<(push: unknown) => void>() }));
vi.mock("../../lib/connection", async (original) => {
  const link = {
    environmentId: "local",
    request: async (method: string, params: unknown) => {
      host.calls.push({ method, params });
      return host.answer;
    },
    onPush: (listener: (push: unknown) => void) => (host.pushes.add(listener), () => host.pushes.delete(listener)),
    onOpen: (listener: () => void) => (host.opens.add(listener), () => host.opens.delete(listener)),
  };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});

import { sessionStore } from "../../lib/tcserver/store";
import { agentHues, agentsOn, applyTouch, barAgentsOf, busyOf, lastWriteAt, namesOf, readBusy, resetTouches, touchOf, watchPane } from "./touches";

const touch = (over: Partial<WorkingPush>): WorkingPush => ({ push: "work.touch", pane: "root", by: "a", ref: "r1", item: "i1", effect: "write", seq: 1, at: 0, ...over });
const row = (id: string, status: "running" | "idle", title = `Agent ${id}`) =>
  sessionStore.adopt({ id, parentId: "root", environmentId: "local", status, archived: false, workspaceId: "w1", projectId: null, scope: "work", title, agentType: "explorer", createdAt: 0, updatedAt: 0 } as never);
const busy = (): Map<string, string[]> => busyOf(readBusy("local", "root"));
const flush = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  host.calls.length = 0;
  host.answer = { pane: "root", names: [] };
  resetTouches();
  row("a", "running");
  row("b", "running");
});
afterEach(() => vi.useRealTimers());

describe("the watch", () => {
  it("asks once for a pane however many seats watch it, lets go with the last, and asks again when the socket reopens", () => {
    const one = watchPane("local", "root");
    const two = watchPane("local", "root");
    expect(host.calls).toEqual([{ method: "work.watch", params: { sessionId: "root", on: true } }]);
    for (const open of host.opens) open();
    expect(host.calls).toHaveLength(2);
    one();
    one();
    expect(host.calls).toHaveLength(2);
    two();
    expect(host.calls.at(-1)).toEqual({ method: "work.watch", params: { sessionId: "root", on: false } });
    for (const open of host.opens) open();
    expect(host.calls).toHaveLength(3);
  });

  it("keeps the answer's names of things with no item", async () => {
    host.answer = { pane: "root", names: [{ by: "a", ref: "r9", kind: "sheet", title: "Budget.xlsx" }] };
    const off = watchPane("local", "root");
    await flush();
    expect(namesOf("local", "root")).toEqual([{ by: "a", ref: "r9", kind: "sheet", title: "Budget.xlsx" }]);
    off();
    expect(namesOf("local", "root")).toEqual([]);
  });

  it("keeps a touch only for a watched pane, drops one older than what the pane holds, and hears the link's pushes", () => {
    applyTouch("local", touch({ seq: 1 }));
    expect(touchOf("local", "root", "i1", "a")).toBeNull();
    const off = watchPane("local", "root");
    applyTouch("local", touch({ seq: 5, where: { block: 2 } }), 100);
    applyTouch("local", touch({ seq: 4, where: { block: 9 } }), 200);
    expect(touchOf("local", "root", "i1", "a")).toMatchObject({ where: { block: 2 }, at: 100 });
    for (const push of host.pushes) push(touch({ seq: 6, by: "b" }));
    expect(agentsOn("local", "root", "i1")).toEqual(["a", "b"]);
    off();
    expect(touchOf("local", "root", "i1", "a")).toBeNull();
  });
});

describe("who is at work", () => {
  it("counts an agent on an item for ten seconds after its last touch there while its row works, and no longer once it stops", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const off = watchPane("local", "root");
    applyTouch("local", touch({ seq: 1 }));
    applyTouch("local", touch({ seq: 2, by: "b", item: "i2" }));
    expect(busy()).toEqual(new Map([["i1", ["a"]], ["i2", ["b"]]]));
    vi.advanceTimersByTime(BUSY_MS - 1);
    applyTouch("local", touch({ seq: 3, by: "b", item: "i2" }));
    vi.advanceTimersByTime(2);
    expect(busy()).toEqual(new Map([["i2", ["b"]]]));
    row("b", "idle");
    expect(busy()).toEqual(new Map());
    off();
  });

  it("notes when each agent last wrote a thing; a read is no write", () => {
    const off = watchPane("local", "root");
    applyTouch("local", touch({ seq: 1, effect: "read", ref: "r2" }), 50);
    applyTouch("local", touch({ seq: 2, effect: "suggest" }), 70);
    expect(lastWriteAt("a", "r1")).toBe(70);
    expect(lastWriteAt("a", "r2")).toBeNull();
    expect(lastWriteAt("b", "r1")).toBeNull();
    off();
  });
});

describe("a write and what comes after it", () => {
  it("keeps the dot and Follow's place on a write through a read that comes after it, until the write's ten seconds end", async () => {
    const { readWriting } = await import("./touches");
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const off = watchPane("local", "root");
    applyTouch("local", touch({ seq: 1, where: { block: 3 } }));
    vi.advanceTimersByTime(1000);
    applyTouch("local", touch({ seq: 2, effect: "read", where: { block: 0 } }));
    expect(readWriting("local", "root")).toBe("i1");
    expect(touchOf("local", "root", "i1", "a")).toMatchObject({ effect: "write", where: { block: 3 } });
    vi.advanceTimersByTime(BUSY_MS - 1000);
    expect(readWriting("local", "root")).toBe("");
    // The face holds for the read's own ten seconds.
    expect(busy()).toEqual(new Map([["i1", ["a"]]]));
    off();
  });

  it("forgets when a thing was written once Follow's dwell is past", () => {
    const off = watchPane("local", "root");
    applyTouch("local", touch({ seq: 1 }), 0);
    applyTouch("local", touch({ seq: 2, ref: "r2" }), DWELL_MS);
    expect(lastWriteAt("a", "r1")).toBeNull();
    expect(lastWriteAt("a", "r2")).toBe(DWELL_MS);
    off();
  });

  it("hears a new socket from its first touch, though its count starts below the old one's", () => {
    const off = watchPane("local", "root");
    applyTouch("local", touch({ seq: 40, where: { block: 1 } }));
    for (const open of host.opens) open();
    applyTouch("local", touch({ seq: 1, where: { block: 2 } }));
    expect(touchOf("local", "root", "i1", "a")?.where).toEqual({ block: 2 });
    off();
  });
});

describe("hues", () => {
  it("never gives 4 or 7, keeps clear of the people's, and gives each agent its own while there are hues left", () => {
    expect([...agentHues(["a", "b", "c"]).values()]).toEqual([1, 2, 3]);
    expect([...agentHues(["a", "b"], [1, 3]).values()]).toEqual([2, 5]);
    const many = [...agentHues(["a", "b", "c", "d", "e", "f", "g"]).values()];
    expect(many).not.toContain(4);
    expect(many).not.toContain(7);
    expect(new Set(many.slice(0, 6)).size).toBe(6);
  });

  it("names the bar's agents for their threads, rings each in its hue in this file, and leaves out the one whose view this is", () => {
    const off = watchPane("local", "root");
    row("a", "running", "Budget agent");
    applyTouch("local", touch({ seq: 1 }));
    applyTouch("local", touch({ seq: 2, by: "b" }));
    const agents = barAgentsOf("local", "root", "i1", ["b", "a"], [1], "b");
    expect(agents.map(({ id, name, hue }) => ({ id, name, hue }))).toEqual([{ id: "a", name: "Budget agent", hue: 2 }]);
    off();
  });
});

describe("the window's cost and the writing dot", () => {
  it("marks a tab written only for a write; a read, an open or a suggestion keeps the face but no dot", async () => {
    const { readWriting } = await import("./touches");
    const off = watchPane("local", "root");
    applyTouch("local", touch({ seq: 1, effect: "read" }));
    applyTouch("local", touch({ seq: 2, by: "b", item: "i2", effect: "suggest" }));
    expect(busy()).toEqual(new Map([["i1", ["a"]], ["i2", ["b"]]]));
    expect(readWriting("local", "root")).toBe("");
    applyTouch("local", touch({ seq: 3, effect: "write" }));
    expect(readWriting("local", "root")).toBe("i1");
    off();
  });

  it("forgets the touches of an item that closed", async () => {
    const { pruneItems } = await import("./touches");
    const off = watchPane("local", "root");
    applyTouch("local", touch({ seq: 1 }));
    applyTouch("local", touch({ seq: 2, item: "i2" }));
    pruneItems("local", "root", new Set(["i2"]));
    expect(agentsOn("local", "root", "i1")).toEqual([]);
    expect([...busy().keys()]).toEqual(["i2"]);
    off();
  });

  it("lands a write naming only its ref on the item it was seated as while that item is open, and on no closed one", async () => {
    const { pruneItems, seatRef } = await import("./touches");
    const off = watchPane("local", "root");
    seatRef("local", "root", "a", "r9", "i9");
    applyTouch("local", touch({ seq: 1, ref: "r9", item: undefined, where: { block: 1 } }));
    expect(touchOf("local", "root", "i9", "a")?.where).toEqual({ block: 1 });
    // The tab closed: the next write by path waits for its item again.
    pruneItems("local", "root", new Set());
    applyTouch("local", touch({ seq: 2, ref: "r9", item: undefined, where: { block: 2 } }));
    expect(touchOf("local", "root", "i9", "a")).toBeNull();
    off();
  });

  it("does no busy work for a change to a row none of its agents is", () => {
    const off = watchPane("local", "root");
    applyTouch("local", touch({ seq: 1 }));
    const before = readBusy("local", "root");
    row("stranger", "idle");
    expect(readBusy("local", "root")).toBe(before);
    row("a", "idle");
    expect(readBusy("local", "root")).toBe("");
    off();
  });
});

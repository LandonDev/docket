import { describe, expect, it } from "vitest";
import type { RunningReport, RunningThing } from "@shared/running";
import { batchWords, batchesMixed, clearlyOver, holdOrder, leadWords, shareWords, sumLines, threadGroups, tightLine, totalOf, type OrderRow } from "./model";
import { firstOpen, threadUnder } from "./ComputerRunning";

const GB = 1024 ** 3;
const thing = (id: string, over: Partial<RunningThing> = {}): RunningThing => ({
  id,
  kind: "command",
  name: "Build",
  detail: {},
  threadId: "t1",
  rootId: "t1",
  threadTitle: "Checkout page",
  threadState: "running",
  state: "running",
  since: 0,
  cpu: 1,
  memory: GB,
  processes: 1,
  tail: false,
  stop: true,
  ...over,
});
const report = (host: string, things: RunningThing[], over: Partial<RunningReport> = {}): RunningReport => ({
  at: 0,
  host: { id: host, name: host === "mac" ? "MacBook Pro" : "Studio box", platform: "linux" },
  complete: true,
  things,
  machine: { cores: 12, cpu: 6, memUsed: 20 * GB, memTotal: 36 * GB },
  sum: { cpu: things.reduce((s, t) => s + (t.cpu ?? 0), 0), memory: things.reduce((s, t) => s + t.memory, 0), things: things.filter((t) => t.kind !== "agent").length, threads: new Set(things.map((t) => t.threadId)).size },
  docket: [],
  others: [],
  ...over,
});

describe("the Running screens' arithmetic", () => {
  it("groups things under their top-level thread per computer, heaviest first, a subagent's under its parent", () => {
    const groups = threadGroups([
      report("mac", [
        thing("a", { cpu: 10.8, memory: 5 * GB }),
        thing("b", { threadId: "sub", threadTitle: "Read the guard", kind: "server", name: "Dev server", cpu: 0.1 }),
        thing("c", { threadId: "t2", rootId: "t2", threadTitle: "Lodge booking", threadState: "idle", batch: "Shop launch", cpu: 0.1, memory: 3 * GB }),
      ]),
    ]);
    expect(groups.map((g) => [g.title, g.things.length])).toEqual([
      ["Checkout page", 2],
      ["Lodge booking", 1],
    ]);
    expect(groups[0]).toMatchObject({ cpu: 10.9, memory: 6 * GB, resting: false, bad: null });
    // One batch's thread beside a thread of none is still one batch: it is named only beside another batch's.
    expect(batchesMixed(groups)).toBe(false);
    expect(batchesMixed([groups[1], { ...groups[1], key: "k2", batch: "Trail guide" }])).toBe(true);
    expect(threadUnder(groups[1], true)).toBe("In Shop launch, at rest");
    expect(threadUnder(groups[0], true)).toBeUndefined();
    // Every line of the same batch: the batch is said under none of them.
    expect(threadUnder(groups[1], false)).toBe("At rest");
    expect(batchesMixed([groups[1], { ...groups[1], key: "k2" }])).toBe(false);
  });

  it("an ended thing costs nothing, and one that ended badly marks its thread", () => {
    const ended = thing("x", { kind: "server", name: "Dev server", state: "ended", cpu: null, memory: 0, ended: { at: 0, how: "failed", bad: true } });
    const [group] = threadGroups([report("mac", [thing("a"), ended])]);
    expect(group.bad?.id).toBe("x");
    expect(group.memory).toBe(GB);
    expect(firstOpen([group], { machine: report("mac", []).machine })).toEqual(new Set([group.key]));
  });

  it("says a thread's things in a few words", () => {
    expect(leadWords([thing("a"), thing("b", { name: "Preview window" }), thing("c", { name: "Dev server" }), thing("d", { kind: "agent", name: "Agent app" })])).toBe("Build and 2 more");
    expect(leadWords([thing("a", { name: "Tests" }), thing("b", { name: "Browser page" })])).toBe("Tests, Browser page");
    expect(leadWords([thing("d", { kind: "agent", name: "Agent app" })])).toBe("Agent app alone");
    expect(leadWords([thing("a", { name: "Wait" }), thing("b", { name: "Wait" })])).toBe("Wait");
  });

  it("sums a batch over computers, naming the computers only when there are several", () => {
    const one = totalOf([report("mac", [thing("a"), thing("b", { threadId: "t2", rootId: "t2" })])]);
    expect(batchWords(one)).toBe("2 things in 2 threads");
    const two = totalOf([report("mac", [thing("a")]), report("box", [thing("b", { threadId: "t2" }), thing("c", { threadId: "t2" })])]);
    expect(two).toMatchObject({ cpu: 3, memory: 3 * GB, things: 3, threads: 2, hosts: 2 });
    expect(batchWords(two)).toBe("3 things in 2 threads, on 2 computers");
  });

  it("names what holds memory when it is tight, without its thread inside that thread", () => {
    const tight = { cores: 12, cpu: 8, memUsed: 35 * GB, memTotal: 36 * GB, tight: { what: "memory" as const, culprit: { thing: "g", name: "Gradle build", threadId: "t2", threadTitle: "Lodge booking", memory: 13.8 * GB } } };
    expect(tightLine({ machine: tight })).toBe("Memory nearly full: Gradle build in Lodge booking holds 14 GB");
    expect(tightLine({ machine: tight }, "t2")).toBe("Memory nearly full: Gradle build holds 14 GB");
    expect(tightLine({ machine: { ...tight, tight: { what: "memory" } } })).toBe("Memory nearly full");
    expect(tightLine({ machine: { ...tight, tight: { what: "load" } } })).toBe("CPU overloaded");
    expect(tightLine({ machine: { ...tight, tight: undefined } })).toBeNull();
  });

  it("says the scope's share under each meter, and sums lines", () => {
    expect(shareWords("This thread", { cpu: 11.2, memory: 7.8 * GB })).toEqual({ cpu: "This thread 11.2 cores", memory: "This thread 7.8 GB" });
    expect(sumLines([{ name: "Server", cpu: 0.1, memory: GB, processes: 1 }, { name: "File cache", cpu: null, memory: GB, processes: 0 }])).toEqual({ cpu: 0.1, memory: 2 * GB });
  });

  describe("rows hold still", () => {
    const MB = 1024 ** 2;
    const wholes = { cores: 32, memory: 96 * GB };
    const row = (key: string, memoryMb: number, cpu: number | null = 0, tier = 0): OrderRow => ({ key, tier, cpu, memory: memoryMb * MB });

    it("starts by weight, each tier under the one before", () => {
      expect(holdOrder([], [row("agent", 900, 0, 1), row("b", 200), row("ended", 0, null, 2), row("a", 5000)], wholes, false)).toEqual(["a", "b", "agent", "ended"]);
    });

    it("idle lines a few megabytes apart keep the order last drawn, whichever is ahead this reading", () => {
      const drawn = ["a", "b", "c"];
      // b is now 2% over a, c 5% over b: no clear margin, so nothing moves.
      expect(holdOrder(drawn, [row("a", 200), row("b", 204), row("c", 214)], wholes, false)).toEqual(drawn);
      expect(clearlyOver(row("b", 204), row("a", 200), wholes)).toBe(false);
    });

    it("a line moves once its weight passes its neighbour's by a tenth, or by half a core", () => {
      expect(holdOrder(["a", "b"], [row("a", 200), row("b", 221)], wholes, false)).toEqual(["b", "a"]);
      // Heavier by cores: 16.6 against 16.0 is under a tenth, and over half a core.
      const a = row("a", 100, 16);
      expect(clearlyOver(row("b", 100, 16.6), a, wholes)).toBe(true);
      expect(clearlyOver(row("b", 100, 16.4), a, wholes)).toBe(false);
      expect(holdOrder(["a", "b"], [a, row("b", 100, 16.6)], wholes, false)).toEqual(["b", "a"]);
      // It rises past every line it clearly outweighs, in one reading.
      expect(holdOrder(["a", "b", "c"], [row("a", 200), row("b", 210), row("c", 4000)], wholes, false)).toEqual(["c", "a", "b"]);
    });

    it("never moves while a hand is in the list: a new line goes last and a gone line leaves", () => {
      const reading = [row("a", 200), row("b", 4000), row("new", 9000)];
      expect(holdOrder(["a", "gone", "b"], reading, wholes, true)).toEqual(["a", "b", "new"]);
      // The hand leaves: the same reading now settles by weight.
      expect(holdOrder(["a", "b", "new"], reading, wholes, false)).toEqual(["new", "b", "a"]);
    });

    it("a new line enters by weight among lines that held their places", () => {
      expect(holdOrder(["a", "b"], [row("a", 4000), row("b", 200), row("new", 1000)], wholes, false)).toEqual(["a", "new", "b"]);
    });

    it("a thing that ends drops under what runs, and its agent app stays under its other things", () => {
      expect(holdOrder(["build", "server", "agent"], [row("build", 5000), row("server", 0, null, 2), row("agent", 1300, 0, 1)], wholes, false)).toEqual(["build", "agent", "server"]);
    });

    it("settles: the order it gives is the order it keeps", () => {
      const reading = [row("a", 200), row("b", 221), row("c", 215), row("d", 4000, 2), row("e", 190, 0.6)];
      const once = holdOrder(["a", "b", "c", "d", "e"], reading, wholes, false);
      expect(holdOrder(once, reading, wholes, false)).toEqual(once);
    });
  });
});

import { describe, expect, it } from "vitest";
import { CATCH_UP_BYTES_PER_SEC, CatchUpLane, FRONT_WAIT_MS, TURN_WAIT_MS } from "./catchUp";

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function harness(shown: string | null = null) {
  const state = { shown, onScreen: new Set<string>(), bytes: 0, now: 0 };
  const sleeps: number[] = [];
  const naps: (() => void)[] = [];
  /** The lane's bounds, by length, fired by hand. */
  const timers: { ms: number; fire: () => void }[] = [];
  const lane = new CatchUpLane({
    shown: (id: string) => id === state.shown || state.onScreen.has(id),
    bytesIn: () => state.bytes,
    now: () => state.now,
    sleep: (ms) => {
      sleeps.push(ms);
      return new Promise<void>((resolve) => naps.push(resolve));
    },
    timer: (ms) => new Promise<void>((fire) => timers.push({ ms, fire })),
  });
  const started: string[] = [];
  const answers = new Map<string, { resolve: () => void; reject: (e: Error) => void }>();
  const fetch = (id: string) => (): Promise<void> => {
    started.push(id);
    return new Promise<void>((resolve, reject) => answers.set(id, { resolve, reject }));
  };
  /** The fetch for `id` took `bytes`; the lane's pause after it ends. */
  const answer = async (id: string, bytes = 0): Promise<void> => {
    state.bytes += bytes;
    answers.get(id)!.resolve();
    await flush();
    naps.shift()?.();
    await flush();
  };
  const wake = async (): Promise<void> => {
    naps.shift()?.();
    await flush();
  };
  /** The first pending bound of this length runs out. */
  const expire = async (ms: number): Promise<void> => {
    const at = timers.findIndex((t) => t.ms === ms);
    timers.splice(at, 1)[0].fire();
    await flush();
  };
  return { state, lane, started, fetch, answer, answers, sleeps, wake, expire };
}

describe("CatchUpLane", () => {
  it("runs background transcripts one at a time, in the order asked", async () => {
    const h = harness();
    for (const id of ["a", "b", "c"]) void h.lane.run(id, h.fetch(id));
    await flush();
    expect(h.started).toEqual(["a"]);
    expect(h.lane.queued()).toEqual(["b", "c"]);
    await h.answer("a");
    expect(h.started).toEqual(["a", "b"]);
    await h.answer("b");
    expect(h.started).toEqual(["a", "b", "c"]);
  });

  it("never holds the shown thread behind the others", async () => {
    const h = harness("focused");
    for (const id of ["a", "b"]) void h.lane.run(id, h.fetch(id));
    void h.lane.run("focused", h.fetch("focused"));
    await flush();
    // The others wait while its fetch is out.
    expect(h.started).toEqual(["focused"]);
  });

  it("starts no background transcript while the shown thread's fetch is out", async () => {
    const h = harness("focused");
    void h.lane.run("focused", h.fetch("focused"));
    for (const id of ["a", "b"]) void h.lane.run(id, h.fetch(id));
    await flush();
    expect(h.started).toEqual(["focused"]);
    h.answers.get("focused")!.resolve();
    await flush();
    expect(h.started).toEqual(["focused", "a"]);
  });

  it("takes the shown thread first when the window names it after asking for it", async () => {
    const h = harness();
    for (const id of ["a", "b", "c"]) void h.lane.run(id, h.fetch(id));
    // The window's focus lands in a microtask of the same turn, after its loads.
    queueMicrotask(() => (h.state.shown = "c"));
    await flush();
    expect(h.started).toEqual(["c"]);
    await h.answer("c");
    expect(h.started).toEqual(["c", "a"]);
  });

  it("starts a waiting transcript at once when it becomes the shown one", async () => {
    const h = harness();
    for (const id of ["a", "b", "c"]) void h.lane.run(id, h.fetch(id));
    await flush();
    h.state.shown = "c";
    h.lane.promoteShown();
    await flush();
    expect(h.started).toEqual(["a", "c"]);
    expect(h.lane.queued()).toEqual(["b"]);
    // The lane's own turn moves on to b once c is in, never c again.
    await h.answer("a");
    expect(h.started).toEqual(["a", "c"]);
    h.answers.get("c")!.resolve();
    await flush();
    expect(h.started).toEqual(["a", "c", "b"]);
  });

  it("replaces a stale queued entry when that same thread starts as shown and settles its waiter with the shown fetch", async () => {
    const h = harness();
    let warmRan = 0;
    void h.lane.run("a", h.fetch("a"));
    const queued = h.lane.run("b", async () => {
      warmRan++;
      return "warm";
    });
    await flush();
    expect(h.started).toEqual(["a"]);
    expect(h.lane.queued()).toEqual(["b"]);
    // Thread "b" becomes shown before promoteShown drains the queue: the shown fetch replaces the queued one
    // without running the old callback, and the queued caller settles with the shown fetch's outcome (not undefined).
    h.state.shown = "b";
    let finishShown!: (v: string) => void;
    const shown = h.lane.run("b", () => new Promise<string>((r) => (finishShown = r)));
    await flush();
    expect(h.lane.queued()).toEqual([]);
    let queuedSettled = false;
    void queued.then(() => (queuedSettled = true));
    await flush();
    expect(queuedSettled).toBe(false);
    finishShown("real");
    await expect(shown).resolves.toBe("real");
    await expect(queued).resolves.toBe("real");
    await h.answer("a");
    expect(warmRan).toBe(0);
  });

  it("pauses after a transcript so it took half the link's measured rate: as long again as the fetch took", async () => {
    const h = harness();
    for (const id of ["a", "b", "c"]) void h.lane.run(id, h.fetch(id));
    await flush();
    // 2 MiB in 100 ms: the link runs at 20 MiB/s, and background takes half of it.
    h.state.now = 100;
    await h.answer("a", 2 * 1024 * 1024);
    expect(h.sleeps).toEqual([100]);
    expect(h.lane.linkRate).toBe(20 * 1024 * 1024);
    expect(h.started).toEqual(["a", "b"]);
  });

  it("a slow link is paced to half of itself and a fast LAN is never held to 2 MiB/s", async () => {
    const slow = harness();
    for (const id of ["a", "b"]) void slow.lane.run(id, slow.fetch(id));
    await flush();
    slow.state.now = 4_000;
    await slow.answer("a", 2 * 1024 * 1024); // 0.5 MiB/s
    expect(slow.sleeps).toEqual([4_000]);
    const fast = harness();
    for (const id of ["a", "b"]) void fast.lane.run(id, fast.fetch(id));
    await flush();
    fast.state.now = 20;
    await fast.answer("a", 2 * 1024 * 1024); // 100 MiB/s; 2 MiB/s fixed would have slept 980 ms
    expect(fast.sleeps).toEqual([20]);
  });

  it("before any fetch big enough to measure, it paces at half the assumed 2 MiB/s", async () => {
    const h = harness();
    for (const id of ["a", "b"]) void h.lane.run(id, h.fetch(id));
    await flush();
    h.state.now = 10;
    await h.answer("a", 32 * 1024);
    expect(h.lane.linkRate).toBeNull();
    expect(h.sleeps).toEqual([(32 * 1024 * 1000) / (CATCH_UP_BYTES_PER_SEC / 2) - 10]);
  });

  it("yields between two transcripts even when they took nothing", async () => {
    const h = harness();
    for (const id of ["a", "b"]) void h.lane.run(id, h.fetch(id));
    await flush();
    h.answers.get("a")!.resolve();
    await flush();
    expect(h.sleeps).toEqual([0]);
    expect(h.started).toEqual(["a"]);
  });

  it("a failed fetch rejects its caller and the lane goes on", async () => {
    const h = harness();
    const a = h.lane.run("a", h.fetch("a"));
    void h.lane.run("b", h.fetch("b"));
    await flush();
    h.answers.get("a")!.reject(new Error("connection closed"));
    await expect(a).rejects.toThrow("connection closed");
    await flush();
    await h.wake();
    expect(h.started).toEqual(["a", "b"]);
    expect(h.lane.queued()).toEqual([]);
  });

  it("a shown thread's fetch that keeps the front full holds background work no longer than FRONT_WAIT_MS", async () => {
    const h = harness("master");
    void h.lane.run("master", h.fetch("master"));
    void h.lane.run("a", h.fetch("a"));
    await flush();
    expect(h.started).toEqual(["master"]);
    // The master is asked for again before its first page lands: the front never empties.
    void h.lane.run("master", h.fetch("master"));
    await h.expire(FRONT_WAIT_MS);
    expect(h.started).toEqual(["master", "master", "a"]);
  });

  it("one fetch that never settles holds the next no longer than TURN_WAIT_MS", async () => {
    const h = harness();
    for (const id of ["stuck", "b"]) void h.lane.run(id, h.fetch(id));
    await flush();
    expect(h.started).toEqual(["stuck"]);
    await h.expire(TURN_WAIT_MS);
    await h.wake();
    expect(h.started).toEqual(["stuck", "b"]);
  });

  it("a transcript asked for twice while it waits is queued once, the newer fetch run, both callers answered", async () => {
    const h = harness();
    void h.lane.run("a", h.fetch("a"));
    const calls: string[] = [];
    const first = h.lane.run("b", async () => void calls.push("old"));
    const second = h.lane.run("b", async () => void calls.push("new"));
    expect(h.lane.queued()).toEqual(["a", "b"]);
    await flush();
    await h.answer("a");
    await Promise.all([first, second]);
    expect(calls).toEqual(["new"]);
  });

  it("puts every thread on screen in front, more than one at a time", async () => {
    const h = harness("a");
    for (const id of ["a", "b", "c", "d"]) void h.lane.run(id, h.fetch(id));
    await flush();
    h.state.onScreen.add("c").add("d");
    h.lane.promoteShown();
    await flush();
    expect(h.started).toEqual(["a", "c", "d"]);
    expect(h.lane.queued()).toEqual(["b"]);
  });

  it("promote (Retry) starts a waiting transcript now, ahead of a running one", async () => {
    const h = harness();
    for (const id of ["a", "b"]) void h.lane.run(id, h.fetch(id));
    await flush();
    h.lane.promote("b");
    expect(h.started).toEqual(["a", "b"]);
    expect(h.lane.queued()).toEqual([]);
  });
});

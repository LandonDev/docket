// @vitest-environment jsdom
/**
 * The path that moves the host's mark, end to end in one window: `useFeedSeen` over a real BatchHolder and the
 * timeline store, a fake link that answers `batch.timeline` and takes `batch.seen` as the host does, an IntersectionObserver the test tells
 * what is in view, his input as window events, and a fake clock.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updateUnseen, type FeedSeen, type TimelineEntry } from "@server/shared/contract-batch";

type SeenAsk = { masterId: string; at: number; also?: number[] };

const host = vi.hoisted(() => ({
  entries: [] as TimelineEntry[],
  /** Each `batch.seen` as it was asked. */
  seen: [] as SeenAsk[],
  /** The mark the host keeps. */
  mark: { at: 0, lookedAt: 0 } as FeedSeen,
  /** While true, each `batch.timeline` waits until the test calls the next of `held`; it answers with the entries then. */
  hold: false,
  held: [] as (() => void)[],
}));

vi.mock("../../../lib/connection", () => ({
  registry: {
    link: () => ({
      connected: false,
      request: async (method: string, params: SeenAsk) => {
        if (method === "batch.timeline") {
          const page = () => ({ entries: [...host.entries].sort((a, b) => b.at - a.at), before: null });
          if (host.hold) return new Promise((resolve) => host.held.push(() => resolve(page())));
          return page();
        }
        if (method === "batch.seen") {
          host.seen.push({ ...params });
          // As batchTimeline.ts `markSeen` takes it: `at` forward only and never past now, the times seen one by one kept while newer.
          const now = Date.now();
          const at = Math.max(host.mark.at, Math.min(params.at, now));
          const also = [...new Set([...(host.mark.also ?? []), ...(params.also ?? [])])].filter((t) => t > at && t <= now).sort((a, b) => a - b);
          host.mark = { at, lookedAt: now, ...(also.length ? { also } : {}) };
          return host.mark;
        }
        throw new Error(`unknown ${method}`);
      },
      onOpen: () => () => undefined,
      onPush: () => () => undefined,
    }),
  },
}));

import { focusSignal } from "../../../lib/tcserver/commands";
import { RuleSight, SEEN_ACTIVE_MS, SEEN_DWELL_MS, useFeedSeen } from "./feedSeen";
import { BatchHolder } from "./useMasterModel";
import { timelineOf } from "./useTimeline";

const ENV = "box";
const MASTER = "m";
/** What the board waits after the last row's dwell before it asks (feedSeen.ts SETTLE_MS). */
const SETTLE = 50;

/** An IntersectionObserver the test tells what is in view. */
class FakeObserver {
  static made: FakeObserver[] = [];
  constructor(private readonly report: IntersectionObserverCallback) {
    FakeObserver.made.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
  see(ratio: number, ...els: Element[]) {
    this.report(
      els.map((target) => ({ target, isIntersecting: ratio > 0, intersectionRatio: ratio }) as IntersectionObserverEntry),
      this as unknown as IntersectionObserver,
    );
  }
}

const update = (at: number): TimelineEntry => ({ kind: "status", at, text: `update ${at}` });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** A key under his hand: he is at the machine. */
const stir = () => act(() => void window.dispatchEvent(new Event("keydown")));

/** Each case on a clock an hour past the last, so his last key in one case is long gone in the next. */
let clock = Date.UTC(2026, 11, 7, 15);
let holder: BatchHolder;

/** The board of a master whose host holds `updates` and the mark `seen`, its pages read. */
async function board(updates: number[], seen: FeedSeen, opts: { may?: boolean; onVisit?: () => void } = {}) {
  host.entries = updates.map(update);
  host.mark = seen;
  holder.setSeen(seen);
  const newest = Math.max(...updates);
  holder.setStatus({ line: `update ${newest}`, at: newest, movedAt: null, stale: false });
  await act(() => timelineOf(holder, MASTER, ENV).head());
  await act(async () => focusSignal.pane(ENV, MASTER));
  const view = renderHook(() => useFeedSeen(holder, MASTER, ENV, true, opts.may ?? true, opts.onVisit));
  const rows = new Map<number, Element>();
  return {
    view,
    /** The board draws the row of the update of time `at` and watches it. */
    draw: (at: number) => {
      const el = document.createElement("div");
      rows.set(at, el);
      act(() => void view.result.current.watch(el, at));
    },
    /** The board draws the head, which shows the update of time `at`, and watches it. */
    head: (at: number): Element => {
      const el = document.createElement("div");
      act(() => void view.result.current.watch(el, at));
      return el;
    },
    /** These rows (by their update's time) or elements are in view, at `ratio`. */
    see: (ratio: number, ...at: (number | Element)[]) =>
      act(() => FakeObserver.made.at(-1)!.see(ratio, ...at.map((t) => (typeof t === "number" ? rows.get(t)! : t)))),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: (clock += 3_600_000), toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  FakeObserver.made = [];
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  host.entries = [];
  host.seen = [];
  host.mark = { at: 0, lookedAt: 0 };
  host.hold = false;
  host.held = [];
  holder = new BatchHolder(MASTER);
});
afterEach(() => {
  cleanup();
  focusSignal.left(MASTER);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useFeedSeen", () => {
  it("the oldest unseen update's row in view for the dwell, the pages whole, moves the host's mark to it once, and the split holds", async () => {
    const onVisit = vi.fn();
    const b = await board([100, 200], { at: 100, lookedAt: 100 }, { onVisit });
    expect(onVisit).toHaveBeenCalledTimes(1);
    expect(b.view.result.current.seen?.at).toBe(100);
    expect(b.view.result.current.markSeen).toBeTypeOf("function");
    expect(Object.keys(b.view.result.current).sort()).toEqual(["markSeen", "see", "seen", "sight", "watch"]);
    expect(b.view.result.current.sight).toBeInstanceOf(RuleSight);
    await stir();
    b.draw(200);
    b.see(0.95, 200);
    await pass(SEEN_DWELL_MS + SETTLE - 1);
    expect(host.seen).toEqual([]);
    await pass(1);
    expect(host.seen).toEqual([{ masterId: MASTER, at: 200 }]);
    expect(holder.seenOf()).toEqual({ at: 200, lookedAt: Date.now() });
    expect(b.view.result.current.seen?.at).toBe(100);
    b.view.rerender();
    await pass(5 * SEEN_DWELL_MS);
    expect(host.seen).toHaveLength(1);
    expect(onVisit).toHaveBeenCalledTimes(1);
  });

  it("an update that arrives during the visit is marked once its row has dwelt", async () => {
    const b = await board([100, 200], { at: 200, lookedAt: 200 });
    await stir();
    await pass(SEEN_DWELL_MS);
    host.entries = [...host.entries, update(300)];
    holder.setStatus({ line: "update 300", at: 300, movedAt: null, stale: false });
    await act(() => timelineOf(holder, MASTER, ENV).head());
    b.draw(300);
    b.see(1, 300);
    await pass(SEEN_DWELL_MS + SETTLE);
    expect(host.seen).toEqual([{ masterId: MASTER, at: 300 }]);
    // New to him when it came: it stays new on this screen for the visit.
    expect(b.view.result.current.seen?.at).toBe(200);
  });

  it("five rows shown with older unseen ones folded behind them tell the five one by one, and the mark moves once the folded ones are shown", async () => {
    const updates = [200, 300, 400, 500, 600, 700, 800, 900];
    const b = await board([100, ...updates], { at: 100, lookedAt: 100 });
    await stir();
    const shown = updates.slice(-5);
    for (const at of shown) b.draw(at);
    b.see(1, ...shown);
    await pass(3 * SEEN_DWELL_MS);
    expect(host.seen).toEqual([{ masterId: MASTER, at: 100, also: shown }]);
    expect(holder.seenOf()?.also).toEqual(shown);
    for (const at of updates.slice(0, 3)) expect(updateUnseen(holder.seenOf()!, at)).toBe(true);
    // He opens the fold: once the older ones have dwelt, the mark reaches the newest.
    const folded = updates.slice(0, 3);
    for (const at of folded) b.draw(at);
    b.see(1, ...folded);
    await pass(SEEN_DWELL_MS + SETTLE);
    expect(host.seen).toEqual([
      { masterId: MASTER, at: 100, also: shown },
      { masterId: MASTER, at: 900 },
    ]);
    expect(holder.seenOf()?.at).toBe(900);
  });

  it("a key that may only read takes the split and tells the host nothing", async () => {
    const b = await board([100, 200], { at: 100, lookedAt: 100 }, { may: false });
    expect(b.view.result.current.markSeen).toBeUndefined();
    await stir();
    b.draw(200);
    b.see(1, 200);
    await pass(3 * SEEN_DWELL_MS);
    act(() => holder.setSeen({ at: 200, lookedAt: Date.now() }));
    expect(b.view.result.current.seen?.at).toBe(100);
    b.view.unmount();
    await pass(SEEN_DWELL_MS);
    expect(host.seen).toEqual([]);
  });

  it("with no input for a while, a row that dwells waits for his next move", async () => {
    const b = await board([100, 200], { at: 100, lookedAt: 100 });
    await pass(SEEN_ACTIVE_MS + 1);
    // His hands went still: the host heard when he looked, at its own mark.
    expect(host.seen).toEqual([{ masterId: MASTER, at: 100 }]);
    b.draw(200);
    b.see(1, 200);
    await pass(3 * SEEN_DWELL_MS);
    expect(host.seen).toHaveLength(1);
    await stir();
    await pass(SEEN_DWELL_MS + SETTLE - 1);
    expect(host.seen).toHaveLength(1);
    await pass(1);
    expect(host.seen).toEqual([
      { masterId: MASTER, at: 100 },
      { masterId: MASTER, at: 200 },
    ]);
  });

  it("the head's update shown before the timeline confirms it is told one by one, and the update before it stays unseen until its row dwells", async () => {
    const b = await board([100, 200], { at: 200, lookedAt: 200 });
    await stir();
    // 300 and 400 are posted; the head shows 400 while the read that would bring both is out.
    host.entries = [...host.entries, update(300), update(400)];
    host.hold = true;
    act(() => holder.setStatus({ line: "update 400", at: 400, movedAt: null, stale: false }));
    let read!: Promise<void>;
    act(() => void (read = timelineOf(holder, MASTER, ENV).head()));
    const head = b.head(400);
    b.see(1, head);
    await pass(SEEN_DWELL_MS + SETTLE);
    expect(host.held).toHaveLength(1);
    expect(host.seen).toEqual([{ masterId: MASTER, at: 200, also: [400] }]);
    // The page with 300 and 400 arrives: 300 has not been before him.
    await act(async () => {
      host.held.shift()!();
      await read;
    });
    await pass(SETTLE);
    expect(host.seen).toHaveLength(1);
    expect(updateUnseen(holder.seenOf()!, 300)).toBe(true);
    expect(holder.seenOf()!.at).toBeLessThan(300);
    b.draw(300);
    b.see(1, 300);
    await pass(SEEN_DWELL_MS + SETTLE);
    expect(host.seen).toEqual([
      { masterId: MASTER, at: 200, also: [400] },
      { masterId: MASTER, at: 400 },
    ]);
    expect(holder.seenOf()).toEqual({ at: 400, lookedAt: Date.now() });
  });

  it("his hands still for the active window tell the host once when he looked, and leaving then tells nothing more", async () => {
    const b = await board([100, 200, 300], { at: 200, lookedAt: 200 });
    await stir();
    await pass(SEEN_ACTIVE_MS - 1);
    expect(host.seen).toEqual([]);
    await pass(1);
    // The host's own mark: 300 stays unseen.
    expect(host.seen).toEqual([{ masterId: MASTER, at: 200 }]);
    expect(holder.seenOf()?.at).toBe(200);
    await pass(3 * SEEN_ACTIVE_MS);
    b.view.unmount();
    await pass(SEEN_DWELL_MS);
    expect(host.seen).toHaveLength(1);
  });

  it("leaving after a look of the dwell, his hands on the machine, tells the host when he looked", async () => {
    const b = await board([100, 200, 300], { at: 200, lookedAt: 200 });
    await stir();
    await pass(SEEN_DWELL_MS);
    expect(host.seen).toEqual([]);
    b.view.unmount();
    await pass(SETTLE);
    expect(host.seen).toEqual([{ masterId: MASTER, at: 200 }]);
  });
});

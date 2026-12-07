import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BatchTimeline, TimelineEntry } from "@server/shared/contract-batch";
import { TIMELINE_FILL, TIMELINE_FILL_PAGES } from "./timelineModel";
import { EARLIER_LINES, TimelineStore } from "./useTimeline";

const NOW = new Date(2026, 11, 6, 21, 33).getTime();
const sec = (n: number) => NOW - n * 1000;
// A status is a line the view draws; a thread starting is an entry it leaves out.
const status = (at: number): TimelineEntry => ({ kind: "status", at, text: `status ${at}` });
const started = (at: number): TimelineEntry => ({ kind: "started", at, sessionId: `s${at}`, title: "A thread" });

/**
 * A host's `batch.timeline` over a list held newest first: a page of `size`
 * entries older than `before`, and the cursor for the next one (the oldest
 * entry's time, or null once the list is spent). `entries` may grow at the
 * top between reads, as a live batch's does.
 */
function host(entries: TimelineEntry[], size: number) {
  const ask = vi.fn(async (before?: number): Promise<BatchTimeline> => {
    const rest = before === undefined ? entries : entries.filter((e) => e.at < before);
    const page = rest.slice(0, size);
    return { entries: page, before: rest.length > size ? page[page.length - 1].at : null };
  });
  return { entries, ask };
}

/** A promise the test settles by hand, to look at the store while a read is out. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const statuses = (count: number, from = 0) => Array.from({ length: count }, (_, i) => status(sec(from + i)));
const shown = (store: TimelineStore) => store.get().pages.entries.length;

let entries: TimelineEntry[];
beforeEach(() => {
  entries = [];
});

describe("the first read", () => {
  it("starts loading, with nothing held and no cursor yet", () => {
    const store = new TimelineStore(host([], 10).ask, () => NOW);
    expect(store.get()).toEqual({ pages: { entries: [], before: undefined }, loading: true, failed: false, busy: false });
  });

  it("goes on to older pages until about twenty lines show, then stops though more pages exist", async () => {
    entries = statuses(60);
    const { ask } = host(entries, 8);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    // 8, then 16, then 24: the third page passes TIMELINE_FILL and the read stops there.
    expect(TIMELINE_FILL).toBe(20);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask.mock.calls[0]).toEqual([]);
    expect(ask.mock.calls[1]).toEqual([sec(7)]);
    expect(ask.mock.calls[2]).toEqual([sec(15)]);
    expect(shown(store)).toBe(24);
    expect(store.get()).toMatchObject({ loading: false, failed: false, busy: false });
    expect(store.get().pages.before).toBe(sec(23));
  });

  it("stops at the timeline's start when that comes before twenty lines", async () => {
    const { ask } = host(statuses(12), 5);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    expect(ask).toHaveBeenCalledTimes(3);
    expect(shown(store)).toBe(12);
    expect(store.get().pages.before).toBeNull();
  });

  it("counts only lines the view draws: pages of threads starting send it on, up to its page limit", async () => {
    // One status and then nothing but starts: no page adds a line, so only the page cap ends the read.
    entries = [status(sec(0)), ...Array.from({ length: 50 }, (_, i) => started(sec(i + 1)))];
    const { ask } = host(entries, 5);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    expect(ask).toHaveBeenCalledTimes(TIMELINE_FILL_PAGES);
    expect(shown(store)).toBe(5 * TIMELINE_FILL_PAGES);
    expect(store.get().pages.before).not.toBeNull();
  });

  it("asks once when the first page already fills the view", async () => {
    const { ask } = host(statuses(40), 25);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(shown(store)).toBe(25);
  });

  it("a failed first read is failed and no longer loading, and a later read that answers clears it", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("The master's host is not connected"));
    ask.mockResolvedValue({ entries: statuses(3), before: null });
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    expect(store.get()).toMatchObject({ loading: false, failed: true });
    expect(shown(store)).toBe(0);
    await store.head();
    expect(store.get()).toMatchObject({ loading: false, failed: false });
    expect(shown(store)).toBe(3);
  });

  it("shows the head page the moment it answers, before the fill's older pages", async () => {
    const older = deferred<BatchTimeline>();
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockResolvedValueOnce({ entries: statuses(3), before: sec(2) }).mockImplementationOnce(() => older.promise);
    const store = new TimelineStore(ask, () => NOW);
    const read = store.head();
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(store.get()).toMatchObject({ loading: false, failed: false });
    expect(shown(store)).toBe(3);
    older.resolve({ entries: [status(sec(10))], before: null });
    await read;
    expect(shown(store)).toBe(4);
  });

  it("a first read whose older page fails while filling keeps the head page, is not failed, and Earlier pages on from it", async () => {
    // Only the head request failing is a failed first read: each page is kept as it arrives.
    const ask = vi
      .fn<(before?: number) => Promise<BatchTimeline>>()
      .mockResolvedValueOnce({ entries: statuses(3), before: sec(2) })
      .mockRejectedValueOnce(new Error("gone"))
      .mockResolvedValueOnce({ entries: statuses(2, 10), before: null });
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    expect(store.get()).toMatchObject({ loading: false, failed: false });
    expect(shown(store)).toBe(3);
    expect(store.get().pages.before).toBe(sec(2));
    await store.older();
    expect(ask).toHaveBeenLastCalledWith(sec(2));
    expect(shown(store)).toBe(5);
    expect(store.get().pages.before).toBeNull();
  });
});

describe("a read again as the batch moves", () => {
  it("adds what is new on top, keeps the cursor and fills no further", async () => {
    entries = statuses(60, 10);
    const h = host(entries, 8);
    const store = new TimelineStore(h.ask, () => NOW);
    await store.head();
    const before = store.get().pages.before;
    h.ask.mockClear();
    entries.unshift(status(sec(1)), status(sec(0)));
    entries.sort((a, b) => b.at - a.at);
    await store.head();
    // One page, never the older ones: only the first read fills.
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.ask).toHaveBeenCalledWith();
    expect(store.get().pages.entries.slice(0, 3).map((e) => e.at)).toEqual([sec(0), sec(1), sec(10)]);
    expect(shown(store)).toBe(26);
    expect(store.get().pages.before).toBe(before);
  });

  it("with nothing new it keeps the same state and tells no one", async () => {
    const { ask } = host(statuses(30), 25);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    const held = store.get();
    const listener = vi.fn();
    store.subscribe(listener);
    await store.head();
    expect(store.get()).toBe(held);
    expect(listener).not.toHaveBeenCalled();
  });

  it("a failed read after one answered keeps what is held and is not failed", async () => {
    const { ask } = host(statuses(30), 25);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    const held = store.get();
    ask.mockRejectedValueOnce(new Error("dropped"));
    await store.head();
    expect(store.get()).toBe(held);
    expect(store.get()).toMatchObject({ loading: false, failed: false });
  });
});

describe("one read at a time", () => {
  it("two head() calls at once make one read, and both wait on it", async () => {
    const answer = deferred<BatchTimeline>();
    const ask = vi.fn(() => answer.promise);
    const store = new TimelineStore(ask, () => NOW);
    const a = store.head();
    const b = store.head();
    expect(b).toBe(a);
    // The read takes its turn after whatever read came before it: a tick, with none out.
    await Promise.resolve();
    expect(ask).toHaveBeenCalledTimes(1);
    answer.resolve({ entries: statuses(2), before: null });
    await Promise.all([a, b]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(shown(store)).toBe(2);
  });

  // A push that lands after the host was asked is not in that answer: it is owed one more read.
  it("a head() asked after the host was asked reads once more when that answer comes, however many asked", async () => {
    const first = deferred<BatchTimeline>();
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockReturnValueOnce(first.promise).mockResolvedValue({ entries: statuses(3), before: null });
    const store = new TimelineStore(ask, () => NOW);
    const a = store.head();
    await Promise.resolve();
    expect(ask).toHaveBeenCalledTimes(1);
    // Two more asks while the first is out: one read between them.
    expect(store.head()).toBe(a);
    expect(store.head()).toBe(a);
    first.resolve({ entries: statuses(2, 1), before: null });
    await a;
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown(store)).toBe(3);
    // Nothing is owed after that.
    await store.head();
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("a store at rest drops the read it was owed: nothing asks the host once the timeline left the screen", async () => {
    const first = deferred<BatchTimeline>();
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockReturnValueOnce(first.promise).mockResolvedValue({ entries: statuses(3), before: null });
    const store = new TimelineStore(ask, () => NOW);
    const a = store.head();
    await Promise.resolve();
    void store.head();
    store.rest();
    first.resolve({ entries: statuses(2, 1), before: null });
    await a;
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("a store at rest asks for no further page: the first read stops filling, and what arrived is kept", async () => {
    const page = deferred<BatchTimeline>();
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockReturnValueOnce(page.promise).mockResolvedValue({ entries: statuses(8, 40), before: null });
    const store = new TimelineStore(ask, () => NOW);
    const read = store.head();
    await Promise.resolve();
    store.rest();
    // One page of eight, with more behind it: awake, the first read would go on to fill the view.
    page.resolve({ entries: statuses(8), before: sec(8) });
    await read;
    expect(ask).toHaveBeenCalledTimes(1);
    expect(shown(store)).toBe(8);
    expect(store.get().loading).toBe(false);
  });

  it("a head read queued behind Earlier asks nothing once the store rests, and Earlier stops paging", async () => {
    entries = [...Array.from({ length: 30 }, (_, i) => started(sec(i))), ...statuses(30, 30)];
    const { ask } = host(entries, 5);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    const before = ask.mock.calls.length;
    const earlier = store.older();
    const head = store.head();
    store.rest();
    await Promise.all([earlier, head]);
    // Earlier had not asked yet when the store went to rest, and the head read behind it never asks.
    expect(ask.mock.calls.length).toBe(before);
    expect(store.get().busy).toBe(false);
    // Back on screen, a read asks again.
    await store.head();
    expect(ask.mock.calls.length).toBe(before + 1);
  });

  it("a head() after the last one ended reads again", async () => {
    const { ask } = host(statuses(30), 25);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    await store.head();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("a head() after a failed one reads again: the failure does not hold the slot", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ entries: statuses(1), before: null });
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    await store.head();
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe("Earlier", () => {
  it("pages back until about ten more lines show", async () => {
    entries = statuses(100);
    const { ask } = host(entries, 4);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    // The fill stops at its page cap: four pages of four.
    expect(shown(store)).toBe(16);
    ask.mockClear();
    await store.older();
    // 4, 8, 12: the third page passes EARLIER_LINES.
    expect(EARLIER_LINES).toBe(10);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask.mock.calls[0]).toEqual([sec(15)]);
    expect(shown(store)).toBe(28);
    expect(store.get().pages.before).toBe(sec(27));
    expect(store.get().busy).toBe(false);
  });

  it("stops at the timeline's start", async () => {
    const { ask } = host(statuses(25), 20);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    ask.mockClear();
    await store.older();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(shown(store)).toBe(25);
    expect(store.get().pages.before).toBeNull();
  });

  it("counts only drawn lines, so pages of threads starting send it on up to its page limit", async () => {
    entries = [...statuses(20), ...Array.from({ length: 50 }, (_, i) => started(sec(100 + i)))];
    const { ask } = host(entries, 20);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    ask.mockClear();
    await store.older();
    expect(ask).toHaveBeenCalledTimes(TIMELINE_FILL_PAGES - 1);
    expect(store.get().pages.before).toBeNull();
  });

  it("is busy while it reads, and a second press then asks nothing", async () => {
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockResolvedValueOnce({ entries: statuses(25), before: sec(24) });
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    const page = deferred<BatchTimeline>();
    ask.mockClear();
    ask.mockImplementation(() => page.promise);
    const pressed = store.older();
    expect(store.get().busy).toBe(true);
    await store.older();
    expect(ask).toHaveBeenCalledTimes(1);
    page.resolve({ entries: [status(sec(30))], before: null });
    await pressed;
    expect(store.get().busy).toBe(false);
    expect(shown(store)).toBe(26);
  });

  it("does nothing at the start of the timeline, and nothing before the first read answered", async () => {
    const ask = vi.fn().mockResolvedValue({ entries: statuses(3), before: null });
    const store = new TimelineStore(ask, () => NOW);
    const listener = vi.fn();
    store.subscribe(listener);
    // No cursor yet (undefined): there is nothing to page back from.
    await store.older();
    expect(ask).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    await store.head();
    ask.mockClear();
    listener.mockClear();
    // before === null: the start is held.
    await store.older();
    expect(ask).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    expect(store.get().busy).toBe(false);
  });

  it("a page that fails after others answered keeps the pages that arrived, ends busy, and pages on from the last cursor", async () => {
    // Pages of two: Earlier wants ten more lines, so it asks several; the third ask fails.
    const { ask } = host(statuses(60), 2);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    const before = shown(store);
    const real = ask.getMockImplementation()!;
    let asked = 0;
    ask.mockImplementation(async (at?: number) => {
      if (++asked === 3) throw new Error("dropped");
      return real(at);
    });
    await store.older();
    expect(store.get().busy).toBe(false);
    expect(store.get().failed).toBe(false);
    // The two pages that answered before the failure are kept, with the cursor the second one gave.
    expect(shown(store)).toBe(before + 4);
    expect(store.get().pages.before).toBe(store.get().pages.entries.at(-1)!.at);
    ask.mockImplementation(real);
    await store.older();
    expect(shown(store)).toBeGreaterThan(before + 4);
  });

  it("a failed page ends busy and keeps what was held before the press", async () => {
    const { ask } = host(statuses(60), 25);
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    const held = store.get().pages;
    ask.mockRejectedValueOnce(new Error("dropped"));
    await store.older();
    expect(store.get().busy).toBe(false);
    expect(store.get().pages).toBe(held);
  });
});

describe("subscribe", () => {
  it("tells each listener on every change and stops once it unsubscribes", async () => {
    const { ask } = host(statuses(30), 25);
    const store = new TimelineStore(ask, () => NOW);
    const one = vi.fn();
    const two = vi.fn();
    const offOne = store.subscribe(one);
    store.subscribe(two);
    await store.head();
    expect(one).toHaveBeenCalledTimes(1);
    expect(two).toHaveBeenCalledTimes(1);
    offOne();
    // Earlier: busy on, the page as it arrives, then busy off.
    await store.older();
    expect(one).toHaveBeenCalledTimes(1);
    expect(two).toHaveBeenCalledTimes(4);
  });

  it("each change is a new state object, so useSyncExternalStore sees it", async () => {
    const { ask } = host(statuses(30), 25);
    const store = new TimelineStore(ask, () => NOW);
    const seen: unknown[] = [];
    store.subscribe(() => seen.push(store.get()));
    await store.head();
    await store.older();
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen[1]).toMatchObject({ busy: true });
  });
});

describe("a head read and Earlier at once", () => {
  // The view can ask for both: a batch move or BOARD_RENEW_MS calls head() while an Earlier press is out. The reads
  // run one at a time, each from what the one before it left, so neither lays its answer over a stale copy.
  it("a head read asked during Earlier waits its turn, and both pages are held", async () => {
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockResolvedValueOnce({ entries: statuses(25, 10), before: sec(34) });
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    const olderPage = deferred<BatchTimeline>();
    ask.mockImplementationOnce(() => olderPage.promise).mockResolvedValueOnce({ entries: [status(sec(0)), ...statuses(5, 10)], before: sec(14) });
    const pressed = store.older();
    const read = store.head();
    await Promise.resolve();
    await Promise.resolve();
    // Earlier is out; the head read has not asked yet.
    expect(ask).toHaveBeenCalledTimes(2);
    olderPage.resolve({ entries: [status(sec(40))], before: null });
    await pressed;
    await read;
    expect(ask).toHaveBeenCalledTimes(3);
    expect(store.get().pages.entries[0].at).toBe(sec(0));
    expect(store.get().pages.entries.at(-1)?.at).toBe(sec(40));
    expect(store.get().pages.before).toBeNull();
    expect(store.get().busy).toBe(false);
  });

  it("Earlier pressed during a head read waits its turn, and keeps the head's new entry with its own older page and cursor", async () => {
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockResolvedValueOnce({ entries: statuses(25, 10), before: sec(34) });
    const store = new TimelineStore(ask, () => NOW);
    await store.head();
    const headPage = deferred<BatchTimeline>();
    ask.mockImplementationOnce(() => headPage.promise).mockResolvedValueOnce({ entries: [status(sec(40))], before: null });
    const read = store.head();
    const pressed = store.older();
    // The press shows at once, though its read waits.
    expect(store.get().busy).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(ask).toHaveBeenCalledTimes(2);
    headPage.resolve({ entries: [status(sec(0)), ...statuses(5, 10)], before: sec(14) });
    await read;
    await pressed;
    expect(store.get().pages.entries[0].at).toBe(sec(0));
    expect(store.get().pages.entries.at(-1)?.at).toBe(sec(40));
    expect(store.get().pages.before).toBeNull();
  });
});

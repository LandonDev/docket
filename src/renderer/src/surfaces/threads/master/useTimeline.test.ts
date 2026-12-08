import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BatchTimeline, TimelineEntry } from "@server/shared/contract-batch";
import { TIMELINE_FILL, TIMELINE_FILL_PAGES, TIMELINE_REACH_PAGES } from "./timelineModel";
import { EARLIER_LINES, TimelineStore } from "./useTimeline";

const NOW = new Date(2026, 11, 6, 21, 33).getTime();
const sec = (n: number) => NOW - n * 1000;
// A status and his message are the account's own lines; a thread starting, or a thread's own status, are entries it
// folds or leaves out, so they fill nothing.
const status = (at: number): TimelineEntry => ({ kind: "status", at, text: `status ${at}` });
const message = (at: number): TimelineEntry => ({ kind: "message", at, text: `message ${at}`, seq: at });
const threadStatus = (at: number): TimelineEntry => ({ kind: "thread-status", at, sessionId: `s${at}`, title: "A thread", text: `thread ${at}` });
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
    const store = new TimelineStore(host([], 10).ask);
    expect(store.get()).toEqual({ pages: { entries: [], before: undefined }, loading: true, failed: false, busy: false });
  });

  it("goes on to older pages until about twenty lines show, then stops though more pages exist", async () => {
    entries = statuses(60);
    const { ask } = host(entries, 8);
    const store = new TimelineStore(ask);
    await store.head();
    // 8, then 16, then 24: the third page passes TIMELINE_FILL and the read stops there.
    expect(TIMELINE_FILL).toBe(20);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask.mock.calls[0]).toEqual([undefined]);
    expect(ask.mock.calls[1]).toEqual([sec(7)]);
    expect(ask.mock.calls[2]).toEqual([sec(15)]);
    expect(shown(store)).toBe(24);
    expect(store.get()).toMatchObject({ loading: false, failed: false, busy: false });
    expect(store.get().pages.before).toBe(sec(23));
  });

  it("stops at the timeline's start when that comes before twenty lines", async () => {
    const { ask } = host(statuses(12), 5);
    const store = new TimelineStore(ask);
    await store.head();
    expect(ask).toHaveBeenCalledTimes(3);
    expect(shown(store)).toBe(12);
    expect(store.get().pages.before).toBeNull();
  });

  it("counts only lines the view draws: pages of threads starting send it on, up to its page limit", async () => {
    // One status and then nothing but starts: no page adds a line, so only the page cap ends the read.
    entries = [status(sec(0)), ...Array.from({ length: 50 }, (_, i) => started(sec(i + 1)))];
    const { ask } = host(entries, 5);
    const store = new TimelineStore(ask);
    await store.head();
    expect(ask).toHaveBeenCalledTimes(TIMELINE_FILL_PAGES);
    expect(shown(store)).toBe(5 * TIMELINE_FILL_PAGES);
    expect(store.get().pages.before).not.toBeNull();
  });

  it("counts his messages with the master's updates, and neither a thread's own status nor an update with no words", async () => {
    // Pages of five: the first two hold ten of the account's lines, then three pages of lines it does not count.
    entries = [
      ...Array.from({ length: 10 }, (_, i) => (i % 2 ? message(sec(i)) : status(sec(i)))),
      ...Array.from({ length: 15 }, (_, i) => (i % 3 ? threadStatus(sec(10 + i)) : { kind: "status" as const, at: sec(10 + i), text: "  " })),
      ...statuses(20, 30),
    ];
    const { ask } = host(entries, 5);
    const store = new TimelineStore(ask);
    await store.head();
    // Ten lines after four pages, under TIMELINE_FILL: only the page cap ends the read.
    expect(ask).toHaveBeenCalledTimes(TIMELINE_FILL_PAGES);
    expect(shown(store)).toBe(20);
    // His messages alone fill it: four pages of five messages is twenty lines, and the read stops there.
    const mine = host(Array.from({ length: 40 }, (_, i) => message(sec(i))), 5);
    const filled = new TimelineStore(mine.ask);
    await filled.head();
    expect(mine.ask).toHaveBeenCalledTimes(4);
    expect(shown(filled)).toBe(TIMELINE_FILL);
  });

  it("with his messages hidden counts them as no lines: the first read goes on past a page of them, and Older reads until updates show", async () => {
    // Pages of ten: five of his messages, then updates. Listed, two pages hold twenty lines.
    entries = [...Array.from({ length: 5 }, (_, i) => message(sec(i))), ...statuses(40, 5)];
    const listed = new TimelineStore(host(entries, 10).ask);
    await listed.head();
    expect(shown(listed)).toBe(TIMELINE_FILL);
    const { ask } = host(entries, 10);
    const store = new TimelineStore(ask);
    store.listMessages(false);
    await store.head();
    // Hidden, those two pages draw fifteen: a third is read.
    expect(shown(store)).toBe(TIMELINE_FILL + 10);
    // Older: a press that would read only his messages reads on to the updates behind them.
    const older = host([...statuses(TIMELINE_FILL), ...Array.from({ length: EARLIER_LINES }, (_, i) => message(sec(100 + i))), ...statuses(30, 200)], EARLIER_LINES);
    const paged = new TimelineStore(older.ask);
    paged.listMessages(false);
    await paged.head();
    const before = older.ask.mock.calls.length;
    await paged.older();
    expect(older.ask.mock.calls.length - before).toBe(2);
    expect(paged.get().pages.entries.filter((e) => e.kind === "status")).toHaveLength(TIMELINE_FILL + EARLIER_LINES);
  });

  it("asks once when the first page already fills the view", async () => {
    const { ask } = host(statuses(40), 25);
    const store = new TimelineStore(ask);
    await store.head();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(shown(store)).toBe(25);
  });

  it("a failed first read is failed and no longer loading, and a later read that answers clears it", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("The master's host is not connected"));
    ask.mockResolvedValue({ entries: statuses(3), before: null });
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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

describe("reaching back to what he has seen", () => {
  /** What he has seen, as the board's holder keeps it: the mark the read reaches back to, and each page's word on it. */
  const seenAt = (at: number | null) => ({ take: vi.fn(), at: () => at });

  it("goes on past the fill until it holds everything newer than the seen mark", async () => {
    // Pages of ten: the head page fills nothing short (ten lines), but the mark is fifty-five seconds back.
    const { ask } = host(statuses(200), 10);
    const store = new TimelineStore(ask, seenAt(sec(55)));
    await store.head();
    // Ten, twenty (TIMELINE_FILL met), then on to sixty: the oldest held, sec(59), is older than the mark.
    expect(ask).toHaveBeenCalledTimes(6);
    expect(store.get().pages.entries.at(-1)!.at).toBeLessThanOrEqual(sec(55));
    expect(store.get().pages.before).toBe(sec(59));
  });

  it("stops at TIMELINE_REACH_PAGES however far back the mark is", async () => {
    const { ask } = host(statuses(1000), 10);
    const store = new TimelineStore(ask, seenAt(sec(900)));
    await store.head();
    expect(TIMELINE_REACH_PAGES).toBe(12);
    expect(ask).toHaveBeenCalledTimes(TIMELINE_REACH_PAGES);
    expect(shown(store)).toBe(10 * TIMELINE_REACH_PAGES);
    expect(store.get().pages.before).not.toBeNull();
  });

  it("with no mark, or one the head page already reaches, it reads only what the fill wants", async () => {
    const none = host(statuses(200), 25);
    await new TimelineStore(none.ask, seenAt(null)).head();
    expect(none.ask).toHaveBeenCalledTimes(1);
    const near = host(statuses(200), 25);
    await new TimelineStore(near.ask, seenAt(sec(3))).head();
    expect(near.ask).toHaveBeenCalledTimes(1);
  });

  it("reads the mark before each page, so a mark that moves while it reads ends the reach", async () => {
    let mark: number | null = sec(150);
    const { ask } = host(statuses(200), 10);
    const store = new TimelineStore(ask, { take: () => (mark = sec(25)), at: () => mark });
    await store.head();
    // The head page's answer moved the mark to sec(25): the read reaches it on the third page and the fill stops it there.
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("hands each page's word on what he has seen to take, absent from an older host included", async () => {
    const seen = seenAt(null);
    const ask = vi
      .fn<(before?: number) => Promise<BatchTimeline>>()
      .mockResolvedValueOnce({ entries: statuses(5), before: sec(4), seen: { at: sec(2), lookedAt: NOW } })
      .mockResolvedValueOnce({ entries: statuses(5, 5), before: null });
    const store = new TimelineStore(ask, seen);
    await store.head();
    expect(seen.take.mock.calls).toEqual([[{ at: sec(2), lookedAt: NOW }], [undefined]]);
    // Earlier's pages are handed on too.
    const more = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockResolvedValueOnce({ entries: statuses(25), before: sec(24) }).mockResolvedValueOnce({ entries: [status(sec(30))], before: null, seen: { at: sec(1), lookedAt: NOW + 1 } });
    const other = seenAt(null);
    const later = new TimelineStore(more, other);
    await later.head();
    await later.older();
    expect(other.take).toHaveBeenLastCalledWith({ at: sec(1), lookedAt: NOW + 1 });
  });
});

describe("every read reaches back, not only the first", () => {
  const seenAt = (at: number | null) => ({ take: vi.fn(), at: () => at });

  it("a first read that fails partway to the mark keeps its pages, and the next head read finishes the reach", async () => {
    const h = host(statuses(200), 10);
    const real = h.ask.getMockImplementation()!;
    let calls = 0;
    h.ask.mockImplementation(async (before?: number) => {
      if (++calls === 3) throw new Error("dropped");
      return real(before);
    });
    const store = new TimelineStore(h.ask, seenAt(sec(55)));
    await store.head();
    // Two pages arrived before the third failed: kept, short of the mark.
    expect(shown(store)).toBe(20);
    expect(store.get().failed).toBe(false);
    await store.head();
    // The head page again (nothing new), then on from the cursor to sixty.
    expect(store.get().pages.entries.at(-1)!.at).toBeLessThanOrEqual(sec(55));
    expect(store.get().pages.before).toBe(sec(59));
    expect(h.ask.mock.calls.slice(3).map((c) => c[0])).toEqual([undefined, sec(19), sec(29), sec(39), sec(49)]);
  });

  it("a read that rests partway to the mark goes on from where it stopped once it is asked again", async () => {
    const h = host(statuses(200), 10);
    const real = h.ask.getMockImplementation()!;
    const held = deferred<BatchTimeline>();
    let calls = 0;
    h.ask.mockImplementation((before?: number) => (++calls === 2 ? held.promise : real(before)));
    const store = new TimelineStore(h.ask, seenAt(sec(55)));
    const read = store.head();
    await vi.waitFor(() => expect(h.ask).toHaveBeenCalledTimes(2));
    store.rest();
    held.resolve(await real(sec(9)));
    await read;
    // The page that was out is kept; no further one is asked while it rests.
    expect(h.ask).toHaveBeenCalledTimes(2);
    expect(shown(store)).toBe(20);
    await store.head();
    expect(store.get().pages.before).toBe(sec(59));
  });

  it("a head page after a gap starts the list again, and the read reaches back to the mark from it", async () => {
    // Pages of 25, the mark 130 seconds back: the first read holds 100 to 149.
    const list = statuses(200, 100);
    const h = host(list, 25);
    const store = new TimelineStore(h.ask, seenAt(sec(130)));
    await store.head();
    expect(h.ask).toHaveBeenCalledTimes(2);
    // Thirty new entries, more than a page: the next head page shares nothing with what is held.
    list.unshift(...statuses(30));
    h.ask.mockClear();
    await store.head();
    expect(h.ask.mock.calls.map((c) => c[0])).toEqual([undefined, sec(24), sec(119)]);
    const times = store.get().pages.entries.map((e) => e.at);
    expect(times[0]).toBe(sec(0));
    expect(times.at(-1)).toBe(sec(144));
    // Whole from the newest to the mark: the thirty new, then 100 on, nothing missing between.
    expect(times).toEqual([...statuses(30), ...statuses(45, 100)].map((e) => e.at));
  });

  it("reaches back to the mark the board draws from, and to the nearer of the two when the host has one too", async () => {
    const drawnOnly = host(statuses(200), 10);
    const one = new TimelineStore(drawnOnly.ask, seenAt(null));
    one.drawFrom(sec(45));
    await one.head();
    expect(one.get().pages.before).toBe(sec(49));
    // The host's mark is newer than the board's: the read goes back to the older of the two.
    const both = host(statuses(200), 10);
    const two = new TimelineStore(both.ask, seenAt(sec(25)));
    two.drawFrom(sec(65));
    await two.head();
    expect(two.get().pages.before).toBe(sec(69));
  });

  it("Older reaches back to the mark too, past the ten lines a press would read", async () => {
    const h = host(statuses(1000), 10);
    const store = new TimelineStore(h.ask, seenAt(sec(900)));
    await store.head();
    expect(shown(store)).toBe(10 * TIMELINE_REACH_PAGES);
    h.ask.mockClear();
    await store.older();
    // A press alone would read one page of ten; reaching for the mark it reads its dozen.
    expect(h.ask).toHaveBeenCalledTimes(TIMELINE_REACH_PAGES);
    expect(shown(store)).toBe(20 * TIMELINE_REACH_PAGES);
  });
});

describe("what the timeline has confirmed", () => {
  const seenNone = { take: () => {}, at: () => null };

  it("is 0 before a read answers, then the head's time as it stood when the read that answered was asked", async () => {
    let head: number | null = sec(5);
    const page = deferred<BatchTimeline>();
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockImplementationOnce(() => page.promise).mockResolvedValue({ entries: statuses(3), before: null });
    const store = new TimelineStore(ask, seenNone, () => head);
    expect(store.confirmedThrough()).toBe(0);
    const read = store.head();
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    // The head moves on while the read is out: the answer confirms only what the head showed when it was asked.
    head = sec(1);
    page.resolve({ entries: statuses(3, 5), before: null });
    await read;
    expect(store.confirmedThrough()).toBe(sec(5));
    await store.head();
    expect(store.confirmedThrough()).toBe(sec(1));
  });

  it("a read that fails confirms nothing", async () => {
    const head = sec(2);
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockResolvedValueOnce({ entries: statuses(3, 5), before: null }).mockRejectedValueOnce(new Error("dropped"));
    let at: number | null = sec(5);
    const store = new TimelineStore(ask, seenNone, () => at);
    await store.head();
    expect(store.confirmedThrough()).toBe(sec(5));
    at = head;
    await store.head();
    expect(store.confirmedThrough()).toBe(sec(5));
    // A first read that fails leaves it at 0.
    const failing = new TimelineStore(vi.fn().mockRejectedValue(new Error("down")), seenNone, () => head);
    await failing.head();
    expect(failing.confirmedThrough()).toBe(0);
  });

  it("a read that only confirms the head's update, with nothing new in its page, still tells its listeners", async () => {
    let at: number | null = sec(5);
    const { ask } = host(statuses(3, 5), 25);
    const store = new TimelineStore(ask, seenNone, () => at);
    await store.head();
    const listener = vi.fn();
    store.subscribe(listener);
    at = sec(1);
    await store.head();
    expect(store.get().pages.entries).toHaveLength(3);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.confirmedThrough()).toBe(sec(1));
    // Asked again with the head where it was: nothing new, nobody told.
    listener.mockClear();
    await store.head();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("a read again as the batch moves", () => {
  it("adds what is new on top, keeps the cursor and fills no further", async () => {
    entries = statuses(60, 10);
    const h = host(entries, 8);
    const store = new TimelineStore(h.ask);
    await store.head();
    const before = store.get().pages.before;
    h.ask.mockClear();
    entries.unshift(status(sec(1)), status(sec(0)));
    entries.sort((a, b) => b.at - a.at);
    await store.head();
    // One page, never the older ones: only the first read fills.
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(h.ask).toHaveBeenCalledWith(undefined);
    expect(store.get().pages.entries.slice(0, 3).map((e) => e.at)).toEqual([sec(0), sec(1), sec(10)]);
    expect(shown(store)).toBe(26);
    expect(store.get().pages.before).toBe(before);
  });

  it("with nothing new it keeps the same state and tells no one", async () => {
    const { ask } = host(statuses(30), 25);
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
    await store.head();
    await store.head();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("a head() after a failed one reads again: the failure does not hold the slot", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ entries: statuses(1), before: null });
    const store = new TimelineStore(ask);
    await store.head();
    await store.head();
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe("Earlier", () => {
  it("pages back until about ten more lines show", async () => {
    entries = statuses(100);
    const { ask } = host(entries, 4);
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
    await store.head();
    ask.mockClear();
    await store.older();
    expect(ask).toHaveBeenCalledTimes(TIMELINE_FILL_PAGES - 1);
    expect(store.get().pages.before).toBeNull();
  });

  it("is busy while it reads, and a second press then asks nothing", async () => {
    const ask = vi.fn<(before?: number) => Promise<BatchTimeline>>().mockResolvedValueOnce({ entries: statuses(25), before: sec(24) });
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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
    const store = new TimelineStore(ask);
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

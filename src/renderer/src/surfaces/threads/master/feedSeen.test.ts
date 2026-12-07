import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedSeen } from "@server/shared/contract-batch";
import { DwellWatch, RuleSight, SEEN_DWELL_MS, SeenVisit, VISIT_GAP_MS } from "./feedSeen";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** Past the next frame: without requestAnimationFrame the watch waits a timeout of 0. */
const FRAME = 16;

/**
 * A visit over a host that takes each mark as the real one does (batchTimeline.ts `markSeen`): `at` forward only and
 * never past now, the times in `also` kept while newer than it. Each ask is kept as `[at, also]`. With `held`, each
 * ask waits for the test to `answer` or `refuse` it; else the host answers on the next tick.
 */
function world(start: FeedSeen | null = { at: 100, lookedAt: 100 }, opts: { held?: boolean } = {}) {
  let host = start;
  let now = 1_000;
  let updates: number[] = [];
  let whole = true;
  const marks: [number, number[]][] = [];
  const waiting: { at: number; also: readonly number[]; resolve: (seen: FeedSeen) => void; reject: (e: Error) => void }[] = [];
  const take = (at: number, also: readonly number[]): FeedSeen => {
    const upTo = Math.max(host?.at ?? 0, Math.min(at, now));
    const one = [...new Set([...(host?.also ?? []), ...also])].filter((t) => t > upTo && t <= now).sort((a, b) => a - b);
    host = { at: upTo, lookedAt: now, ...(one.length ? { also: one } : {}) };
    visit.hostMoved();
    return host;
  };
  const visit = new SeenVisit({
    host: () => host,
    updates: () => updates,
    whole: () => whole,
    now: () => now,
    mark: (at, also) => {
      marks.push([at, [...also]]);
      if (opts.held) return new Promise<FeedSeen>((resolve, reject) => waiting.push({ at, also, resolve, reject }));
      return Promise.resolve().then(() => take(at, also));
    },
  });
  let draws = 0;
  visit.subscribe(() => draws++);
  return {
    visit,
    marks,
    host: () => host,
    draws: () => draws,
    pass: (ms: number) => (now += ms),
    now: () => now,
    post: (...at: number[]) => (updates = [...updates, ...at]),
    whole: (next: boolean) => (whole = next),
    hostSays: (seen: FeedSeen) => {
      host = seen;
      visit.hostMoved();
    },
    /** The host answers the oldest ask waiting, as `seen` (else as it would take it). */
    answer: (seen?: FeedSeen) => {
      const ask = waiting.shift()!;
      if (seen) {
        host = seen;
        visit.hostMoved();
      }
      ask.resolve(seen ?? take(ask.at, ask.also));
    },
    refuse: () => waiting.shift()!.reject(new Error("not connected")),
  };
}

describe("what he has seen, on this screen", () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  /** These updates have been before him; then the host is asked. */
  const see = async (v: ReturnType<typeof world>, ...at: number[]) => {
    for (const t of at) v.visit.shown(t);
    v.visit.advance();
    await flush();
  };

  it("draws from the host's mark until a visit takes one, then holds it still whatever the host's does", async () => {
    expect(w.visit.drawn()).toEqual({ at: 100, lookedAt: 100 });
    // Between visits the board follows the host, and hears that it moved.
    w.hostSays({ at: 150, lookedAt: 150 });
    expect(w.visit.drawn()).toEqual({ at: 150, lookedAt: 150 });
    expect(w.draws()).toBe(1);
    w.post(500);
    w.visit.attend(true);
    // The update was before him for the dwell: the host's mark moves, the split on screen does not.
    w.pass(SEEN_DWELL_MS);
    await see(w, 500);
    expect(w.marks).toEqual([[500, []]]);
    expect(w.host()?.at).toBe(500);
    expect(w.visit.drawn()).toEqual({ at: 150, lookedAt: 150 });
    // The phone marks further on: still the mark taken when he arrived.
    w.hostSays({ at: 600, lookedAt: 2_000 });
    expect(w.visit.drawn()).toEqual({ at: 150, lookedAt: 150 });
  });

  it("keeps the split through a short step away, and takes the host's mark again after a longer one", () => {
    w.visit.attend(true);
    w.hostSays({ at: 500, lookedAt: 1_200 });
    w.visit.attend(false);
    w.pass(VISIT_GAP_MS);
    w.visit.attend(true);
    expect(w.visit.drawn()?.at).toBe(100);
    w.visit.attend(false);
    w.pass(VISIT_GAP_MS + 1);
    w.visit.attend(true);
    expect(w.visit.drawn()).toEqual({ at: 500, lookedAt: 1_200 });
  });

  it("a host mark that differs only in the updates seen one by one is a new mark for a new visit, and the split holds within one", () => {
    w.visit.attend(true);
    const drawn = w.draws();
    w.hostSays({ at: 100, lookedAt: 100, also: [300] });
    expect(w.visit.drawn()).toEqual({ at: 100, lookedAt: 100 });
    expect(w.draws()).toBe(drawn);
    w.visit.attend(false);
    w.pass(VISIT_GAP_MS + 1);
    w.visit.attend(true);
    expect(w.visit.drawn()).toEqual({ at: 100, lookedAt: 100, also: [300] });
    expect(w.draws()).toBe(drawn + 1);
  });

  it("says a new visit began only when one did", () => {
    expect(w.visit.attend(true)).toBe(true);
    expect(w.visit.attend(true)).toBe(false);
    expect(w.visit.attend(false)).toBe(false);
    expect(w.visit.attend(false)).toBe(false);
    w.pass(VISIT_GAP_MS);
    expect(w.visit.attend(true)).toBe(false);
    w.visit.attend(false);
    w.pass(VISIT_GAP_MS + 1);
    expect(w.visit.attend(true)).toBe(true);
  });

  it("a visit that began before the host said its mark takes it when it comes", () => {
    const late = world(null);
    expect(late.visit.attend(true)).toBe(true);
    expect(late.visit.drawn()).toBeNull();
    late.hostSays({ at: 300, lookedAt: 300 });
    expect(late.visit.drawn()).toEqual({ at: 300, lookedAt: 300 });
    expect(late.draws()).toBe(1);
    late.hostSays({ at: 400, lookedAt: 400 });
    expect(late.visit.drawn()?.at).toBe(300);
    expect(late.draws()).toBe(1);
  });

  it("five listed rows shown over four older unseen ones tell the five one by one, and the mark stays", async () => {
    w.post(200, 300, 400, 500, 600, 700, 800, 900, 1_000);
    w.visit.attend(true);
    await see(w, 600, 700, 800, 900, 1_000);
    expect(w.marks).toEqual([[100, [600, 700, 800, 900, 1_000]]]);
    expect(w.host()).toEqual({ at: 100, lookedAt: w.now(), also: [600, 700, 800, 900, 1_000] });
  });

  it("once the ones missing are shown too, the mark moves to the newest and tells none one by one", async () => {
    w.post(200, 300, 400, 500, 600, 700, 800, 900, 1_000);
    w.visit.attend(true);
    await see(w, 600, 700, 800, 900, 1_000);
    await see(w, 200, 300, 400, 500);
    expect(w.marks).toEqual([
      [100, [600, 700, 800, 900, 1_000]],
      [1_000, []],
    ]);
    expect(w.host()).toEqual({ at: 1_000, lookedAt: w.now() });
  });

  it("a row skipped in the middle stops the mark there and does not hold back the ones above it", async () => {
    w.post(200, 300, 400);
    w.visit.attend(true);
    await see(w, 200, 400);
    expect(w.marks).toEqual([[200, [400]]]);
    // The skipped one is shown later: the mark goes through the one the host already holds.
    await see(w, 300);
    expect(w.marks).toEqual([
      [200, [400]],
      [400, []],
    ]);
  });

  it("while the pages held do not reach the host's mark, the mark stays and what was shown is told one by one", async () => {
    w.post(200);
    w.whole(false);
    w.visit.attend(true);
    await see(w, 200);
    expect(w.marks).toEqual([[100, [200]]]);
    // The older page arrived: the mark goes through what the host holds.
    w.whole(true);
    w.visit.advance();
    await flush();
    expect(w.marks).toEqual([
      [100, [200]],
      [200, []],
    ]);
  });

  it("an update the timeline has not confirmed is told one by one and never moves the mark", async () => {
    w.post(200);
    w.visit.attend(true);
    // The head shows 300 before the timeline holds it.
    await see(w, 200, 300);
    expect(w.marks).toEqual([[200, [300]]]);
    expect(w.host()?.at).toBe(200);
    w.post(300);
    w.visit.advance();
    await flush();
    expect(w.marks).toEqual([
      [200, [300]],
      [300, []],
    ]);
  });

  it("asks once for the same rows, and again after the host did not take them", async () => {
    const h = world({ at: 100, lookedAt: 100 }, { held: true });
    h.post(200, 300);
    h.visit.attend(true);
    h.visit.shown(300);
    h.visit.advance();
    h.visit.advance();
    expect(h.marks).toEqual([[100, [300]]]);
    h.refuse();
    await flush();
    h.visit.advance();
    expect(h.marks).toEqual([
      [100, [300]],
      [100, [300]],
    ]);
    h.answer();
    await flush();
    expect(h.host()?.also).toEqual([300]);
    h.visit.advance();
    expect(h.marks).toHaveLength(2);
  });

  it("Mark seen tells no update one by one, draws the host's answer once it comes, and keeps the split when it does not", async () => {
    const h = world({ at: 100, lookedAt: 100 }, { held: true });
    h.post(500);
    h.visit.attend(true);
    const press = h.visit.markSeen(500);
    expect(h.marks).toEqual([[500, []]]);
    expect(h.visit.drawn()?.at).toBe(100);
    h.answer({ at: 450, lookedAt: 1_000 });
    await press;
    expect(h.visit.drawn()).toEqual({ at: 450, lookedAt: 1_000 });
    // A press below what the host holds asks for the host's own mark.
    const low = h.visit.markSeen(300);
    expect(h.marks).toEqual([
      [500, []],
      [450, []],
    ]);
    h.refuse();
    await expect(low).rejects.toThrow("not connected");
    expect(h.visit.drawn()).toEqual({ at: 450, lookedAt: 1_000 });
  });

  it("a look of the dwell tells the host when he looked as it ends with his hands on the machine, unseen updates or not; a glance or still hands do not", async () => {
    const look = (setup: (v: ReturnType<typeof world>) => void, stay: number, active = true) => {
      const v = world({ at: 500, lookedAt: 900 });
      v.post(400, 500);
      setup(v);
      v.visit.attend(true);
      v.pass(stay);
      v.visit.attend(false, active);
      return v.marks;
    };
    // The host's own mark, never this window's clock, and no update one by one.
    expect(look(() => {}, SEEN_DWELL_MS)).toEqual([[500, []]]);
    expect(look(() => {}, SEEN_DWELL_MS - 1)).toEqual([]);
    expect(look((v) => v.post(700), SEEN_DWELL_MS)).toEqual([[500, []]]);
    expect(look((v) => v.whole(false), SEEN_DWELL_MS)).toEqual([[500, []]]);
    // Hands still when he left: they were told when they went still.
    expect(look(() => {}, SEEN_DWELL_MS, false)).toEqual([]);
  });

  it("a look tells the host its own mark during a visit of the dwell, and the mark stays; a glance, a key that may only read, no host mark or no visit tell nothing", async () => {
    w.post(700);
    w.visit.looked();
    w.visit.attend(true);
    w.visit.looked();
    w.pass(SEEN_DWELL_MS);
    w.visit.allow(false);
    w.visit.looked();
    w.visit.allow(true);
    await flush();
    expect(w.marks).toEqual([]);
    w.visit.looked();
    await flush();
    expect(w.marks).toEqual([[100, []]]);
    expect(w.host()).toEqual({ at: 100, lookedAt: w.now() });
    expect(w.visit.drawn()).toEqual({ at: 100, lookedAt: 100 });
    const none = world(null);
    none.visit.attend(true);
    none.pass(SEEN_DWELL_MS);
    none.visit.looked();
    expect(none.marks).toEqual([]);
  });

  it("a key that may only read takes the split and moves nothing", async () => {
    w.post(200);
    w.visit.allow(false);
    expect(w.visit.attend(true)).toBe(true);
    w.hostSays({ at: 150, lookedAt: 1_100 });
    expect(w.visit.drawn()?.at).toBe(100);
    w.visit.shown(200);
    w.visit.advance();
    w.pass(SEEN_DWELL_MS);
    w.visit.attend(false);
    const r = world({ at: 500, lookedAt: 900 });
    r.post(500);
    r.visit.allow(false);
    r.visit.attend(true);
    r.pass(SEEN_DWELL_MS);
    r.visit.attend(false);
    await flush();
    expect(w.marks).toEqual([]);
    expect(r.marks).toEqual([]);
  });

  it("an update shown outside a visit counts for nothing", async () => {
    w.post(200);
    w.visit.shown(200);
    w.visit.attend(true);
    w.visit.advance();
    await flush();
    expect(w.marks).toEqual([]);
    w.visit.attend(false);
    w.visit.shown(200);
    w.visit.advance();
    await flush();
    expect(w.marks).toEqual([]);
  });
});

/** An element as the watches read one: its attribute, its parent and children, and the rect the test gives it. */
class FakeEl {
  readonly kids: FakeEl[] = [];
  rect = { top: 0, bottom: 0, height: 0 };
  constructor(
    readonly attr: string | null = null,
    readonly parentElement: FakeEl | null = null,
  ) {
    parentElement?.kids.push(this);
  }
  closest(selector: string): FakeEl | null {
    for (let el: FakeEl | null = this; el; el = el.parentElement) if (`[${String(el.attr)}]` === selector) return el;
    return null;
  }
  querySelector(selector: string): FakeEl | null {
    for (const kid of this.kids) {
      const found = `[${String(kid.attr)}]` === selector ? kid : kid.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  getBoundingClientRect() {
    return this.rect;
  }
  /** The listeners on it, by the event's type. */
  readonly heard = new Map<string, Set<() => void>>();
  addEventListener(type: string, listener: () => void) {
    this.heard.set(type, (this.heard.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: () => void) {
    this.heard.get(type)?.delete(listener);
  }
  dispatchEvent(event: { type: string }) {
    for (const listener of this.heard.get(event.type) ?? []) listener();
  }
}
const E = (el: FakeEl): Element => el as unknown as Element;

/** An IntersectionObserver the test tells what is in view. */
class FakeObserver {
  static made: FakeObserver[] = [];
  readonly watched = new Set<Element>();
  constructor(
    private readonly report: IntersectionObserverCallback,
    private readonly options: IntersectionObserverInit = {},
  ) {
    FakeObserver.made.push(this);
  }
  get root() {
    return this.options.root ?? null;
  }
  get rootMargin() {
    return this.options.rootMargin ?? "0px";
  }
  observe(el: Element) {
    this.watched.add(el);
  }
  unobserve(el: Element) {
    this.watched.delete(el);
  }
  disconnected = false;
  disconnect() {
    this.watched.clear();
    this.disconnected = true;
  }
  see(ratio: number, ...els: (Element | FakeEl)[]) {
    this.report(
      els.map((target) => ({ target, isIntersecting: ratio > 0, intersectionRatio: ratio }) as IntersectionObserverEntry),
      this as unknown as IntersectionObserver,
    );
  }
}

describe("what has been on screen", () => {
  let shown: number[];
  let advances: number;
  let active: boolean;
  let watch: DwellWatch;
  /** A row outside every list, as the head is. */
  const row = (): Element => E(new FakeEl());
  const io = () => FakeObserver.made.at(-1)!;
  const ioOf = (root: FakeEl | null) => FakeObserver.made.find((o) => o.root === (root as unknown as Element | null))!;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeObserver.made = [];
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    shown = [];
    advances = 0;
    active = true;
    watch = new DwellWatch({ shown: (at) => shown.push(at), advance: () => advances++, active: () => active });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("reports a row in view for the dwell during a visit, then moves the mark once for rows that end together", () => {
    const a = row();
    const b = row();
    watch.watch(a, 200);
    watch.watch(b, 300);
    watch.visiting(true);
    io().see(0.95, a, b);
    vi.advanceTimersByTime(SEEN_DWELL_MS - 1);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([200, 300]);
    expect(advances).toBe(0);
    vi.advanceTimersByTime(49);
    expect(advances).toBe(0);
    vi.advanceTimersByTime(1);
    expect(advances).toBe(1);
    vi.advanceTimersByTime(10 * SEEN_DWELL_MS);
    expect(shown).toEqual([200, 300]);
    expect(advances).toBe(1);
  });

  it("reports nothing for a row partly in view, or out of a visit", () => {
    const a = row();
    const b = row();
    watch.watch(a, 200);
    watch.watch(b, 300);
    io().see(0.95, b);
    vi.advanceTimersByTime(2 * SEEN_DWELL_MS);
    watch.visiting(true);
    io().see(0.5, a);
    // The visit ends before b's dwell does.
    vi.advanceTimersByTime(SEEN_DWELL_MS - 1);
    watch.visiting(false);
    vi.advanceTimersByTime(2 * SEEN_DWELL_MS);
    expect(shown).toEqual([]);
    expect(advances).toBe(0);
  });

  it("waits for him to move when nobody is at the keys", () => {
    const a = row();
    watch.watch(a, 200);
    watch.visiting(true);
    active = false;
    io().see(1, a);
    vi.advanceTimersByTime(3 * SEEN_DWELL_MS);
    expect(shown).toEqual([]);
    active = true;
    watch.recheck();
    vi.advanceTimersByTime(SEEN_DWELL_MS);
    expect(shown).toEqual([200]);
  });

  it("does not report a reported row again until the next visit", () => {
    const a = row();
    watch.watch(a, 200);
    watch.visiting(true);
    io().see(1, a);
    vi.advanceTimersByTime(SEEN_DWELL_MS);
    expect(shown).toEqual([200]);
    watch.recheck();
    io().see(0, a);
    io().see(1, a);
    vi.advanceTimersByTime(3 * SEEN_DWELL_MS);
    expect(shown).toEqual([200]);
    watch.visiting(false);
    watch.visiting(true);
    vi.advanceTimersByTime(SEEN_DWELL_MS);
    expect(shown).toEqual([200, 200]);
  });

  it("stops watching a row when its watch's answer is called", () => {
    const a = row();
    const stop = watch.watch(a, 200);
    watch.visiting(true);
    io().see(1, a);
    vi.advanceTimersByTime(SEEN_DWELL_MS - 1);
    stop();
    expect(io().watched.has(a)).toBe(false);
    vi.advanceTimersByTime(2 * SEEN_DWELL_MS);
    io().see(1, a);
    vi.advanceTimersByTime(2 * SEEN_DWELL_MS);
    expect(shown).toEqual([]);
  });

  it("reports nothing without an IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const bare = new DwellWatch({ shown: (at) => shown.push(at), advance: () => advances++, active: () => true });
    const stop = bare.watch(row(), 200);
    bare.visiting(true);
    bare.recheck();
    vi.advanceTimersByTime(3 * SEEN_DWELL_MS);
    stop();
    expect(shown).toEqual([]);
    expect(advances).toBe(0);
  });

  it("reads a list's rows against their scroller, under the heading that stays at its top, one observer a list", () => {
    const list = new FakeEl("data-board-scroller");
    const a = new FakeEl(null, list);
    const b = new FakeEl(null, list);
    const other = new FakeEl("data-board-scroller");
    const c = new FakeEl(null, other);
    watch.watch(E(a), 200);
    watch.watch(E(b), 300);
    watch.watch(E(c), 400);
    expect(FakeObserver.made).toHaveLength(2);
    expect(ioOf(list).rootMargin).toBe("-32px 0px 0px 0px");
    expect(ioOf(list).watched).toEqual(new Set([a, b]));
    expect(ioOf(other).watched).toEqual(new Set([c]));
  });

  it("counts a list's row with four fifths of it in view, and the head with nine tenths", () => {
    const list = new FakeEl("data-board-scroller");
    const a = new FakeEl(null, list);
    const b = new FakeEl(null, list);
    const head = new FakeEl();
    watch.watch(E(a), 200);
    watch.watch(E(b), 300);
    watch.watch(E(head), 900);
    watch.visiting(true);
    ioOf(list).see(0.75, a);
    ioOf(list).see(0.85, b);
    ioOf(null).see(0.85, head);
    vi.advanceTimersByTime(SEEN_DWELL_MS);
    expect(shown).toEqual([300]);
    ioOf(null).see(0.9, head);
    vi.advanceTimersByTime(SEEN_DWELL_MS);
    expect(shown).toEqual([300, 900]);
    expect(ioOf(null).rootMargin).toBe("0px");
  });

  /** A list in a column of a pane, with the selection bar over the pane's foot (600 to 660), and its row `a`. */
  const barred = () => {
    const pane = new FakeEl();
    const column = new FakeEl("data-board-column", pane);
    const list = new FakeEl("data-board-scroller", column);
    const bar = new FakeEl("data-selection-bar", pane);
    bar.rect = { top: 600, bottom: 660, height: 60 };
    const a = new FakeEl(null, list);
    return { list, a, cover: () => (a.rect = { top: 620, bottom: 660, height: 40 }), clear: () => (a.rect = { top: 500, bottom: 540, height: 40 }) };
  };

  it("does not report a row the selection bar lies over, and reports it a dwell after a recheck finds it clear", () => {
    const { list, a, cover, clear } = barred();
    cover();
    watch.watch(E(a), 200);
    watch.visiting(true);
    ioOf(list).see(1, a);
    vi.advanceTimersByTime(3 * SEEN_DWELL_MS);
    expect(shown).toEqual([]);
    clear();
    vi.advanceTimersByTime(3 * SEEN_DWELL_MS);
    expect(shown).toEqual([]);
    watch.recheck();
    vi.advanceTimersByTime(SEEN_DWELL_MS);
    expect(shown).toEqual([200]);
  });

  it("starts no dwell for a row covered when it would start: the bar leaving just before the dwell's end reports nothing then, and a recheck starts a full dwell", () => {
    const { list, a, cover, clear } = barred();
    cover();
    watch.watch(E(a), 200);
    watch.visiting(true);
    ioOf(list).see(1, a);
    vi.advanceTimersByTime(SEEN_DWELL_MS - 1);
    clear();
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(SEEN_DWELL_MS);
    expect(shown).toEqual([]);
    watch.recheck();
    vi.advanceTimersByTime(SEEN_DWELL_MS - 1);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([200]);
  });

  it("stops the dwell of a row the bar comes over at a recheck", () => {
    const { list, a, cover, clear } = barred();
    clear();
    watch.watch(E(a), 200);
    watch.visiting(true);
    ioOf(list).see(1, a);
    vi.advanceTimersByTime(SEEN_DWELL_MS - 100);
    cover();
    watch.recheck();
    clear();
    vi.advanceTimersByTime(100);
    expect(shown).toEqual([]);
  });

  it("a row whose dwell ended under the bar is armed by the scroller's scroll a frame later, with no word from the observer, and reported a dwell after", () => {
    const { list, a, cover, clear } = barred();
    clear();
    watch.watch(E(a), 200);
    watch.visiting(true);
    ioOf(list).see(1, a);
    vi.advanceTimersByTime(SEEN_DWELL_MS - 100);
    cover();
    vi.advanceTimersByTime(100);
    expect(shown).toEqual([]);
    // The bar goes, or the row scrolls clear: the observer says nothing, its ratio never changed.
    clear();
    vi.advanceTimersByTime(3 * SEEN_DWELL_MS);
    expect(shown).toEqual([]);
    list.dispatchEvent(new Event("scroll"));
    list.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(FRAME);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(SEEN_DWELL_MS);
    expect(shown).toEqual([200]);
  });

  it("the watch's end for a list's last row disconnects that list's observer and stops hearing its scroll", () => {
    const list = new FakeEl("data-board-scroller");
    const stopA = watch.watch(E(new FakeEl(null, list)), 200);
    const stopB = watch.watch(E(new FakeEl(null, list)), 300);
    expect(list.heard.get("scroll")?.size).toBe(1);
    stopA();
    expect(ioOf(list).disconnected).toBe(false);
    expect(list.heard.get("scroll")?.size).toBe(1);
    stopB();
    expect(ioOf(list).disconnected).toBe(true);
    expect(list.heard.get("scroll")?.size).toBe(0);
    // A row drawn in it again gets an observer of its own.
    watch.watch(E(new FakeEl(null, list)), 400);
    expect(FakeObserver.made).toHaveLength(2);
    expect(FakeObserver.made[1].disconnected).toBe(false);
    expect(list.heard.get("scroll")?.size).toBe(1);
  });
});

describe("whether the rule is on screen", () => {
  beforeEach(() => {
    FakeObserver.made = [];
    vi.stubGlobal("IntersectionObserver", FakeObserver);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("follows the observer while the rule is watched, and is out of view once its watch ends", () => {
    const sight = new RuleSight();
    let told = 0;
    sight.subscribe(() => told++);
    const list = new FakeEl("data-board-scroller");
    const rule = new FakeEl(null, list);
    const stop = sight.ref(E(rule));
    const io = FakeObserver.made.at(-1)!;
    expect(io.root).toBe(list);
    expect(io.rootMargin).toBe("-32px 0px 0px 0px");
    expect(io.watched.has(E(rule))).toBe(true);
    expect(sight.get()).toBe(false);
    io.see(1, rule);
    expect(sight.get()).toBe(true);
    io.see(0, rule);
    expect(sight.get()).toBe(false);
    // Partly under the heading that stays at the top: not in sight until four fifths of it are clear.
    io.see(0.75, rule);
    expect(sight.get()).toBe(false);
    io.see(0.8, rule);
    expect(sight.get()).toBe(true);
    expect(told).toBe(3);
    stop();
    expect(sight.get()).toBe(false);
    expect(io.watched.size).toBe(0);
  });

  it("is never in view without an IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const sight = new RuleSight();
    const stop = sight.ref(E(new FakeEl()));
    expect(sight.get()).toBe(false);
    stop();
    expect(sight.get()).toBe(false);
  });
});

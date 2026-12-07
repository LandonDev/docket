import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { FEED_SEEN_CALL_MAX, updateUnseen, type FeedSeen } from "@server/shared/contract-batch";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import { registry } from "../../../lib/connection";
import { focusSignal } from "../../../lib/tcserver/commands";
import { updateTimes } from "./accountModel";
import { reaches } from "./timelineModel";
import { timelineOf } from "./useTimeline";
import type { BatchHolder } from "./useMasterModel";

/**
 * What he has seen of a master's account, on this screen (docs/LAYOUT.md
 * "Master", "Seen and unseen"). The host keeps the mark (`FeedSeen`,
 * `batch.seen`), so the desktop and the phone agree; this file decides when
 * this window moves it and which mark the board draws from.
 *
 * - The split holds still for a visit. A visit starts when the board's
 *   Updates are on screen in a window in front with him at the machine,
 *   and the mark is taken then (`drawn`). Whatever the host's mark does
 *   after that, the board draws from the one taken: what was new when he
 *   arrived stays new until he leaves for `VISIT_GAP_MS` or presses Mark
 *   seen. An update that arrives during the visit is newer than the mark
 *   taken, so it reads new too. A key that may only read takes the split
 *   as any other and moves nothing.
 * - An update is seen when it was before him, and only then: its own row
 *   (or the head, for the newest) on screen for `SEEN_DWELL_MS` during a
 *   visit, clear of the heading that stays at the list's top and of the
 *   selection bar, with a key or the pointer moved inside
 *   `SEEN_ACTIVE_MS`. The host is told that update's time (`also`), so
 *   what he read stops reading new at his next visit, and one he did not
 *   reach (folded behind "N more", scrolled past, still on the host) stays
 *   unseen whatever was seen above it, and comes up among the unseen next
 *   time. Nothing but his own look or his press marks an update.
 * - The mark's `at` (everything up to it seen) is housekeeping: it moves
 *   up through an unbroken run of seen updates from the oldest unseen one,
 *   when the pages held go back to it and the timeline has confirmed each
 *   (the head shows an update before the timeline may hold the one posted
 *   just before it).
 * - Mark seen marks everything up to the newest update known at the press.
 *   The split goes when the host has answered, not before.
 * - A look of at least the dwell tells the host when he looked (the mark
 *   itself stays where it is): when his hands have been still for
 *   `SEEN_ACTIVE_MS`, and when he leaves while active. A thread's own line
 *   and a landing are new by that time. A notice on his phone moves
 *   nothing.
 */

/** How long an update must be on screen, in front, before it counts as seen. */
export const SEEN_DWELL_MS = 1_500;
/** How long he must be away from the board before the next look is a new visit. */
export const VISIT_GAP_MS = 60_000;
/** How recent a key or a pointer move must be for what is on screen to count as read. */
export const SEEN_ACTIVE_MS = 20_000;
/** Rows that end their dwell together are told in one request. */
const SETTLE_MS = 50;
/** What the heading that stays at a list's top covers of it. */
const STICKY_PX = 32;

export interface SeenVisitDeps {
  /** The host's mark; null before it said, and on a host that keeps none. */
  host(): FeedSeen | null;
  /** Tell the host his screens have shown every update of the master's up to `at`, and each of the ones in `also`; its answer is the mark it keeps. */
  mark(at: number, also: readonly number[]): Promise<FeedSeen>;
  /** The times of the master's updates the timeline has confirmed: its own entries, and the head's once a read asked after it answered. */
  updates(): readonly number[];
  /** The pages held go back to `mark`: no update newer than it is still on the host. */
  whole(mark: number): boolean;
  now(): number;
}

const sameMark = (a: FeedSeen | null, b: FeedSeen | null): boolean =>
  a === b || (!!a && !!b && a.at === b.at && a.lookedAt === b.lookedAt && (a.also?.length ?? 0) === (b.also?.length ?? 0) && (a.also ?? []).every((t, i) => t === b.also?.[i]));

/** One master's visits in this window. Pure but for its clock, so its tests need no DOM. */
export class SeenVisit {
  private taken: FeedSeen | null = null;
  /** When the visit in flight began; null between visits. */
  private since: number | null = null;
  /** When the last visit ended; null before the first. */
  private leftAt: number | null = null;
  /** The updates that have been before him this visit, by their times. */
  private readonly shownAt = new Set<number>();
  /** What was last asked of the host, so the same rows ask once. */
  private asked = "";
  private may = true;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: SeenVisitDeps) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The mark the board draws from: the one taken for this visit (or the last), else the host's. */
  readonly drawn = (): FeedSeen | null => this.taken ?? this.deps.host();

  /** Whether this window's key may move the mark. */
  allow(may: boolean): void {
    this.may = may;
  }

  private take(next: FeedSeen | null): void {
    if (sameMark(next, this.taken)) return;
    this.taken = next;
    for (const listener of this.listeners) listener();
  }

  /** The Updates came on screen in front with him there (`true`), or stopped being so (`active`: his hands moved
   *  inside `SEEN_ACTIVE_MS`). True when a new visit began. */
  attend(on: boolean, active = true): boolean {
    const now = this.deps.now();
    if (on) {
      if (this.since !== null) return false;
      this.since = now;
      // Back within the gap: the same visit, and its split stands.
      if (this.taken !== null && this.leftAt !== null && now - this.leftAt <= VISIT_GAP_MS) return false;
      this.shownAt.clear();
      this.take(this.deps.host());
      return true;
    }
    if (this.since === null) return false;
    // He leaves with his hands on the machine: the look ends now. Still hands were told when they went still.
    if (active) this.looked();
    this.since = null;
    this.leftAt = now;
    return false;
  }

  /** He has looked at the board: the host hears when, and its mark stays where it is. A glance tells nothing. */
  looked(): void {
    const host = this.deps.host();
    if (this.since === null || !this.may || !host || this.deps.now() - this.since < SEEN_DWELL_MS) return;
    void this.deps.mark(host.at, []).catch(() => undefined);
  }

  /** The host's mark moved or first arrived: a visit that began before it knew takes it now. */
  hostMoved(): void {
    const host = this.deps.host();
    if (this.since !== null && this.taken === null) this.take(host);
    else if (this.taken === null) for (const listener of this.listeners) listener();
  }

  /** The update of time `at` has been before him for the dwell. */
  shown(at: number): void {
    if (this.since !== null && this.may) this.shownAt.add(at);
  }

  /** Tell the host which updates have been before him: each by its time, and the mark itself moved up through an
   *  unbroken run of seen ones from the oldest unseen. The split stays. */
  advance(): void {
    const host = this.deps.host();
    if (this.since === null || !this.may || !host || this.shownAt.size === 0) return;
    const seen = (at: number): boolean => this.shownAt.has(at) || !updateUnseen(host, at);
    let to = host.at;
    if (this.deps.whole(host.at)) {
      for (const at of this.deps.updates().filter((t) => t > host.at).sort((a, b) => a - b)) {
        if (!seen(at)) break;
        to = at;
      }
    }
    const also = [...this.shownAt].filter((at) => at > to && updateUnseen(host, at)).sort((a, b) => a - b).slice(-FEED_SEEN_CALL_MAX);
    if (to <= host.at && also.length === 0) return;
    const key = `${String(to)}:${also.join(",")}`;
    if (key === this.asked) return;
    this.asked = key;
    void this.deps.mark(to, also).catch(() => {
      // Not told: the next row seen asks again.
      if (this.asked === key) this.asked = "";
    });
  }

  /** His press on Mark seen: seen up to the newest update known at the press. The split goes once the host has answered. */
  async markSeen(newest: number): Promise<void> {
    const seen = await this.deps.mark(Math.max(newest, this.deps.host()?.at ?? 0), []);
    this.shownAt.clear();
    this.take(seen);
  }
}

/** One visit record per master for the app's run, so a tab switch that unmounts the board keeps the split. */
const VISITS = new WeakMap<BatchHolder, { key: string; visit: SeenVisit }>();

function visitOf(holder: BatchHolder, masterId: string, environmentId: string): SeenVisit {
  const key = `${environmentId}:${masterId}`;
  const kept = VISITS.get(holder);
  if (kept?.key === key) return kept.visit;
  const timeline = () => timelineOf(holder, masterId, environmentId);
  const visit = new SeenVisit({
    host: holder.seenOf,
    updates: () => {
      const store = timeline();
      const head = holder.statusOf()?.at ?? null;
      return updateTimes(store.get().pages.entries, head !== null && head <= store.confirmedThrough() ? head : null);
    },
    whole: (mark) => reaches(timeline().get().pages, mark),
    now: Date.now,
    mark: async (at, also) => {
      const link = registry.link(environmentId);
      if (!link) throw new Error("The master's host is not connected");
      const seen = await link.request<FeedSeen>("batch.seen", { masterId, at, ...(also.length ? { also } : {}) });
      holder.setSeen(seen);
      return seen;
    },
  });
  VISITS.set(holder, { key, visit });
  return visit;
}

// ── his hands on the machine ────────────────────────────────────────────

/** When a key or the pointer last moved in this window. */
let lastInput = 0;
let listening = false;
/** Called at a move after his hands were still. */
const stirred = new Set<() => void>();
/** Called at any move, a second apart at most. */
const moves = new Set<() => void>();
/** Called a frame after a press or a key: what he pressed may have covered a row or cleared it. */
const presses = new Set<() => void>();
let lastTold = 0;

const active = (): boolean => Date.now() - lastInput <= SEEN_ACTIVE_MS;
const nextFrame = (run: () => void): void => void (typeof requestAnimationFrame === "function" ? requestAnimationFrame(run) : setTimeout(run, 0));

/** Follow his input in this window, once for the app's run. */
function listen(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  // The board is opened by a key or a press: he was here a moment ago.
  lastInput = Date.now();
  const moved = (event: Event) => {
    const was = active();
    lastInput = Date.now();
    if (!was) for (const stir of stirred) stir();
    if (event.type === "pointerdown" || event.type === "pointerup" || event.type === "keydown" || event.type === "keyup") nextFrame(() => { for (const press of presses) press(); });
    if (lastInput - lastTold < 1_000) return;
    lastTold = lastInput;
    for (const move of moves) move();
  };
  for (const type of ["pointermove", "pointerdown", "pointerup", "keydown", "keyup", "wheel"]) window.addEventListener(type, moved, { passive: true, capture: true });
}

// ── what has been on screen ─────────────────────────────────────────────

type Watched = { at: number; el: Element; root: Element | null; inView: boolean; done: boolean; timer: ReturnType<typeof setTimeout> | undefined };

/** Whether the selection bar, drawn over the list's foot, lies over the row. */
function underBar(el: Element): boolean {
  const bar = el.closest("[data-board-column]")?.parentElement?.querySelector("[data-selection-bar]");
  if (!bar) return false;
  const row = el.getBoundingClientRect();
  const over = bar.getBoundingClientRect();
  return row.height > 0 && over.height > 0 && row.bottom > over.top && row.top < over.bottom;
}

/**
 * The unseen updates on screen, each timed by itself: a row that can be
 * read for the whole dwell during a visit, with him active, is reported
 * once. A row of a list can be read inside its scroller, under the heading
 * that stays at the list's top (`STICKY_PX`) and clear of the selection
 * bar; the dwell runs only while that holds, and starts over when the row
 * comes clear (the observer says so for the scroller's edges; a scroll, a
 * press or a key reads the bar again). The head is outside every list and
 * is read against the window. No IntersectionObserver (a test's DOM):
 * nothing is ever in view.
 */
export class DwellWatch {
  private readonly rows = new Map<Element, Watched>();
  /** One observer a list (and one for what is outside every list), with how many rows it watches. */
  private readonly lists = new Map<Element | null, { io: IntersectionObserver; rows: number }>();
  private on = false;
  private settle: ReturnType<typeof setTimeout> | undefined;
  private queued = false;

  constructor(private readonly deps: { shown(at: number): void; advance(): void; active(): boolean }) {}

  private readonly onScroll = (): void => {
    if (this.queued) return;
    this.queued = true;
    nextFrame(() => {
      this.queued = false;
      this.recheck();
    });
  };

  private list(root: Element | null): { io: IntersectionObserver; rows: number } | null {
    if (typeof IntersectionObserver === "undefined") return null;
    const kept = this.lists.get(root);
    if (kept) return kept;
    // A list's row counts with four fifths of it under the sticky heading's line: at the list's very top the first
    // heading is 4px shorter than that line, and the row under it is all there.
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const row = this.rows.get(entry.target);
          if (!row) continue;
          const inView = entry.isIntersecting && entry.intersectionRatio >= (root ? 0.8 : 0.9);
          if (inView === row.inView) continue;
          row.inView = inView;
          this.arm(row);
        }
      },
      root ? { root, rootMargin: `-${String(STICKY_PX)}px 0px 0px 0px`, threshold: [0, 0.8, 1] } : { threshold: [0, 0.9, 1] },
    );
    const list = { io, rows: 0 };
    this.lists.set(root, list);
    root?.addEventListener("scroll", this.onScroll, { passive: true });
    return list;
  }

  /** A row's dwell starts over: readable during a visit, it is seen when the dwell ends with him active. */
  private arm(row: Watched): void {
    clearTimeout(row.timer);
    row.timer = undefined;
    if (!this.on || !row.inView || row.done || underBar(row.el)) return;
    row.timer = setTimeout(() => {
      row.timer = undefined;
      // Nobody at the keys: it waits for the next move (`stir`). The bar came over it: for the row to come clear.
      if (!this.deps.active() || underBar(row.el)) return;
      row.done = true;
      this.deps.shown(row.at);
      clearTimeout(this.settle);
      this.settle = setTimeout(() => this.deps.advance(), SETTLE_MS);
    }, SEEN_DWELL_MS);
  }

  /** Watch the row of the update of time `at`; the answer stops the watch. A ref's callback and its cleanup. */
  readonly watch = (el: Element, at: number): (() => void) => {
    const root = el.closest("[data-board-scroller]");
    const row: Watched = { at, el, root, inView: false, done: false, timer: undefined };
    this.rows.set(el, row);
    const list = this.list(root);
    if (list) {
      list.rows++;
      list.io.observe(el);
    }
    return () => {
      clearTimeout(row.timer);
      if (this.rows.get(el) === row) this.rows.delete(el);
      if (!list) return;
      list.io.unobserve(el);
      if (--list.rows > 0) return;
      // The list's last row: its observer and its scroll listener go with it.
      list.io.disconnect();
      root?.removeEventListener("scroll", this.onScroll);
      if (this.lists.get(root) === list) this.lists.delete(root);
    };
  };

  /** A visit began or ended. A visit's rows are told afresh. */
  visiting(on: boolean): void {
    this.on = on;
    if (!on) clearTimeout(this.settle);
    for (const row of this.rows.values()) {
      if (on) row.done = false;
      this.arm(row);
    }
  }

  /** Something that can cover a row or clear it moved (a scroll, a press, a key), or he moved after being still: a
   *  row the bar now covers stops its dwell, and one that can be read and has none starts it. */
  readonly recheck = (): void => {
    for (const row of this.rows.values()) {
      if (row.timer !== undefined) {
        if (underBar(row.el)) this.arm(row);
      } else if (!row.done) this.arm(row);
    }
  };
}

/**
 * Whether the rule under the unseen updates can be read on screen (inside
 * its list, under the heading that stays at its top): while it cannot, the
 * head offers the way to it. No IntersectionObserver: never in view.
 */
export class RuleSight {
  private inView = false;
  private readonly listeners = new Set<() => void>();

  readonly get = (): boolean => this.inView;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(inView: boolean): void {
    if (inView === this.inView) return;
    this.inView = inView;
    for (const listener of this.listeners) listener();
  }

  /** The rule's element; the answer is called when it leaves. A ref's callback and its cleanup. */
  readonly ref = (el: Element): (() => void) => {
    if (typeof IntersectionObserver === "undefined") return () => {};
    const io = new IntersectionObserver((entries) => this.set(entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.8)), {
      root: el.closest("[data-board-scroller]"),
      rootMargin: `-${String(STICKY_PX)}px 0px 0px 0px`,
      threshold: [0, 0.8, 1],
    });
    io.observe(el);
    return () => {
      io.disconnect();
      this.set(false);
    };
  };
}

const subscribeAttended = (listener: () => void): (() => void) => focusSignal.onChange(listener);
const attendedThread = (): string | null => focusSignal.attended();

export type FeedSeenView = {
  /** The mark the board draws from. */
  seen: FeedSeen | null;
  /** Mark everything up to `newest` seen; settles with the host's answer. Absent for a key that may only read, and on a host that keeps no mark. */
  markSeen: ((newest: number) => Promise<void>) | undefined;
  /** The update of this time has been before him by his own act (he pressed it): seen, as one that dwelt. */
  see: (at: number) => void;
  /** For an unseen update's row and the head: watch it, and stop when the answer is called. */
  watch: (el: Element, at: number) => () => void;
  /** Whether the rule is on screen, and the ref that says so. */
  sight: RuleSight;
};

/**
 * The mark the board draws from, and the ways it moves. `shown`: the
 * Updates are drawn and nothing covers them. `may`: this window's key may
 * move the mark; a key that may only read sees the split and no Mark seen.
 * `onVisit` is called when a new visit begins; it must be the same function
 * from render to render, or each new one ends the visit and starts it again.
 */
export function useFeedSeen(holder: BatchHolder, masterId: string, environmentId: string, shown: boolean, may = true, onVisit?: () => void): FeedSeenView {
  const visit = useMemo(() => visitOf(holder, masterId, environmentId), [holder, masterId, environmentId]);
  const dwell = useMemo(() => new DwellWatch({ shown: (at) => visit.shown(at), advance: () => visit.advance(), active }), [visit]);
  const sight = useMemo(() => new RuleSight(), []);
  const seen = useSyncExternalStore(visit.subscribe, visit.drawn);
  const visible = usePaneVisible();
  const attended = useSyncExternalStore(subscribeAttended, attendedThread) === masterId;
  const visiting = shown && visible && attended;

  useEffect(() => visit.allow(may), [visit, may]);
  useEffect(() => holder.subscribeSeen(() => visit.hostMoved()), [holder, visit]);
  // A page that arrives can confirm the head's update or close the gap to what he has seen: the mark may reach further now.
  useEffect(() => timelineOf(holder, masterId, environmentId).subscribe(() => visit.advance()), [holder, masterId, environmentId, visit]);
  useEffect(() => {
    listen();
    stirred.add(dwell.recheck);
    presses.add(dwell.recheck);
    return () => {
      stirred.delete(dwell.recheck);
      presses.delete(dwell.recheck);
    };
  }, [dwell]);
  useEffect(() => {
    if (!visiting) return;
    if (visit.attend(true)) onVisit?.();
    dwell.visiting(true);
    // His hands still for the active window: the look is told as of then, not as of whenever the board leaves.
    let still: ReturnType<typeof setTimeout> | undefined;
    const moved = () => {
      clearTimeout(still);
      still = setTimeout(() => visit.looked(), SEEN_ACTIVE_MS);
    };
    moved();
    moves.add(moved);
    return () => {
      clearTimeout(still);
      moves.delete(moved);
      dwell.visiting(false);
      visit.attend(false, active());
    };
  }, [visiting, visit, dwell, onVisit]);

  const markSeen = useCallback((newest: number) => visit.markSeen(newest), [visit]);
  // An update he pressed has been before him: it is told to the host as one he read, with no wait for the dwell.
  const see = useCallback(
    (at: number) => {
      visit.shown(at);
      visit.advance();
    },
    [visit],
  );
  return { seen, markSeen: may && seen ? markSeen : undefined, see, watch: dwell.watch, sight };
}

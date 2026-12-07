import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { BatchTimeline } from "@server/shared/contract-batch";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import { registry } from "../../../lib/connection";
import { NO_PAGES, timelineLines, wantsMore, withHead, withOlder, type TimelinePages } from "./timelineModel";
import { BOARD_RENEW_MS, type BatchHolder } from "./useMasterModel";

/**
 * The master's timeline, read (docs/LAYOUT.md "Master"): `batch.timeline`
 * from the master's host, its newest page when the timeline shows and again
 * when the batch moves (a new status, a landing, a step ending), older
 * pages when he asks for them. The first read goes on to older pages until
 * the view has enough lines to fill it, since a page may hold mostly what
 * the timeline leaves out. Held outside React, so its tests need no DOM.
 */

export type TimelineState = {
  pages: TimelinePages;
  /** The first read is still out. */
  loading: boolean;
  /** No read has answered. */
  failed: boolean;
  /** An older page is being read. */
  busy: boolean;
};

const START: TimelineState = { pages: NO_PAGES, loading: true, failed: false, busy: false };

/** How many lines one press of Earlier tries to add. */
export const EARLIER_LINES = 10;

export class TimelineStore {
  private state: TimelineState = START;
  private readonly listeners = new Set<() => void>();
  /** The reads, one at a time: each starts from what the one before it left, so neither drops the other's page. */
  private last: Promise<void> = Promise.resolve();
  /** The head read waiting its turn or running: a second ask joins it. */
  private heading: Promise<void> | null = null;
  /** The head read has asked the host: what moves now is not in its answer. */
  private asked = false;
  /** An ask that came after that: one more read follows. */
  private again = false;
  /** The timeline is off screen: no read asks the host until the next call for one. What has arrived is kept. */
  private resting = false;

  constructor(
    private readonly ask: (before?: number) => Promise<BatchTimeline>,
    private readonly now: () => number = Date.now,
  ) {}

  readonly get = (): TimelineState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<TimelineState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private lines(pages: TimelinePages): number {
    return timelineLines(pages.entries, { now: this.now() }).length;
  }

  private after(run: () => Promise<void>): Promise<void> {
    this.last = this.last.then(run, run);
    return this.last;
  }

  /** The newest page, laid over what is held; the first one fills the view. A second call while one waits its turn
   *  joins it; one that comes after the host was asked is owed a read of its own, which follows at once. */
  head(): Promise<void> {
    this.resting = false;
    if (this.heading) {
      if (this.asked) this.again = true;
      return this.heading;
    }
    this.heading = this.after(async () => {
      do {
        this.again = false;
        if (this.resting) return;
        this.asked = true;
        await this.readHead();
      } while (this.again);
    }).finally(() => {
      this.heading = null;
      this.asked = false;
    });
    return this.heading;
  }

  /** The timeline left the screen: a read that is out ends, and no page is asked for after it. */
  rest(): void {
    this.again = false;
    this.resting = true;
  }

  private async readHead(): Promise<void> {
    const first = this.state.pages.before === undefined;
    try {
      const pages = withHead(this.state.pages, await this.ask());
      if (pages !== this.state.pages || this.state.loading || this.state.failed) this.set({ pages, loading: false, failed: false });
    } catch {
      // A read that fails after one answered keeps what is held: the next one settles it.
      if (first) this.set({ loading: false, failed: true });
      return;
    }
    if (!first) return;
    // The first read goes on until the view is full. Each page is kept as it arrives, so one that fails, or a
    // timeline that leaves the screen, loses nothing: Earlier pages on from there.
    try {
      for (let asked = 1; !this.resting && wantsMore(this.state.pages, this.lines(this.state.pages), asked); asked++) {
        this.set({ pages: withOlder(this.state.pages, await this.ask(this.state.pages.before ?? undefined)) });
      }
    } catch {
      /* what arrived stays */
    }
  }

  /** Earlier: older pages until some ten more lines show, or the timeline's start. One press at a time. */
  older(): Promise<void> {
    if (this.state.busy || this.state.pages.before == null) return Promise.resolve();
    this.resting = false;
    this.set({ busy: true });
    return this.after(async () => {
      try {
        const from = this.lines(this.state.pages);
        // Each page is kept as it arrives: a later one that fails takes none back.
        for (let asked = 0; this.state.pages.before != null && !this.resting && wantsMore(this.state.pages, this.lines(this.state.pages) - from, asked, EARLIER_LINES); asked++) {
          this.set({ pages: withOlder(this.state.pages, await this.ask(this.state.pages.before)) });
        }
      } catch {
        /* what arrived stays */
      }
      this.set({ busy: false });
    });
  }
}

/** What moves the timeline, as one string: the status and its batch's last move, the landings, each step's state. */
function movedSig(holder: BatchHolder): string {
  const state = holder.get();
  const status = holder.statusOf();
  return [status?.at ?? 0, status?.movedAt ?? 0, state.landed.length, ...state.steps.map((s) => `${s.id}:${s.status}`)].join("|");
}

/** How long the batch must hold still before the newest page is read again. */
const SETTLE_MS = 400;

/** One store per board, kept with its batch's holder: the switch to Threads and back shows what was held and starts no second read beside one that is out. */
const STORES = new WeakMap<BatchHolder, { key: string; store: TimelineStore }>();

function storeOf(holder: BatchHolder, masterId: string, environmentId: string): TimelineStore {
  const key = `${environmentId}:${masterId}`;
  const kept = STORES.get(holder);
  if (kept?.key === key) return kept.store;
  const store = new TimelineStore((before) => {
    const link = registry.link(environmentId);
    if (!link) return Promise.reject(new Error("The master's host is not connected"));
    return link.request<BatchTimeline>("batch.timeline", { masterId, ...(before !== undefined ? { before } : {}) });
  });
  STORES.set(holder, { key, store });
  return store;
}

/**
 * The timeline's store for one master, read while `active` and on screen:
 * at once, then whenever the batch moves, and every BOARD_RENEW_MS. A log
 * line moves nothing here (`movedSig`).
 */
export function useTimeline(holder: BatchHolder, masterId: string, environmentId: string, active: boolean): { store: TimelineStore; state: TimelineState } {
  const store = useMemo(() => storeOf(holder, masterId, environmentId), [holder, masterId, environmentId]);
  const state = useSyncExternalStore(store.subscribe, store.get);
  const visible = usePaneVisible();
  const on = active && visible;
  useEffect(() => {
    if (!on) return;
    void store.head();
    let sig = movedSig(holder);
    let timer: number | undefined;
    const moved = () => {
      const next = movedSig(holder);
      if (next === sig) return;
      sig = next;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void store.head(), SETTLE_MS);
    };
    const offState = holder.subscribe(moved);
    const offStatus = holder.subscribeStatus(moved);
    const renew = window.setInterval(() => void store.head(), BOARD_RENEW_MS);
    return () => {
      offState();
      offStatus();
      window.clearTimeout(timer);
      window.clearInterval(renew);
      store.rest();
    };
  }, [on, store, holder]);
  return { store, state };
}

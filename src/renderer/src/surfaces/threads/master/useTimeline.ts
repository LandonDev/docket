import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { BatchTimeline } from "@server/shared/contract-batch";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import { registry } from "../../../lib/connection";
import { NO_PAGES, accountLines, wantsMore, wantsReach, withHead, withOlder, type TimelinePages } from "./timelineModel";
import { BOARD_RENEW_MS, type BatchHolder } from "./useMasterModel";

/**
 * The master's timeline, read (docs/LAYOUT.md "Master"): `batch.timeline`
 * from the master's host, its newest page when the board's Updates show and
 * again when the batch moves (a new status, a landing, a step ending), older
 * pages when he asks for them. Every read of the newest page goes on to
 * older pages until it holds everything newer than what he has seen and
 * than the mark the board draws from (so the unseen side is whole after a
 * long absence, a page that failed, or a gap), a dozen pages a read; the
 * first also reads enough of the account to open Earlier updates on. Held
 * outside React, so its tests need no DOM.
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
  /** The mark the board draws its split from (a visit's, feedSeen.ts): the reads reach back to it too. */
  private drawn: number | null = null;
  /** The account lists his own messages: hidden, they fill no page (a first read and Older go on past them). */
  private messages = true;
  /** The newest update the timeline has confirmed: the head's time as it stood when the last read that answered was asked. */
  private through = 0;

  constructor(
    private readonly ask: (before?: number) => Promise<BatchTimeline>,
    /** What he has seen, as an answer says it (the board's holder keeps it); the read reaches back to it. */
    private readonly seen: { take(seen: BatchTimeline["seen"]): void; at(): number | null } = { take: () => {}, at: () => null },
    /** The time of the update the board's head shows now; null with none. */
    private readonly headAt: () => number | null = () => null,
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
    return accountLines(pages.entries, this.messages);
  }

  /** Every update up to this time is in the pages held, or was when they were read: a read of the newest page asked
   *  when the head showed it has answered. The head shows an update the moment it is posted, ahead of any read. */
  readonly confirmedThrough = (): number => this.through;

  /** The board draws its split from `mark` now: the pages reach back to it, starting with the next read. */
  drawFrom(mark: number | null): void {
    this.drawn = mark;
  }

  /** Whether the account lists his own messages now: what a read counts as lines drawn, starting with the next page. */
  listMessages(shown: boolean): void {
    this.messages = shown;
  }

  /** How far back the pages must go: to what the host says he has seen, and to the mark the board draws from. */
  private mark(): number | null {
    const host = this.seen.at();
    if (host === null || this.drawn === null) return host ?? this.drawn;
    return Math.min(host, this.drawn);
  }

  /** One page from the host; its word on what he has seen goes to the holder. */
  private async page(before?: number): Promise<BatchTimeline> {
    const page = await this.ask(before);
    this.seen.take(page.seen);
    return page;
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
      const head = this.headAt() ?? 0;
      const pages = withHead(this.state.pages, await this.page());
      const confirmed = head > this.through;
      if (confirmed) this.through = head;
      // A read that only confirms the head's update still tells whoever waits on it (feedSeen.ts).
      if (pages !== this.state.pages || this.state.loading || this.state.failed || confirmed) this.set({ pages, loading: false, failed: false });
    } catch {
      // A read that fails after one answered keeps what is held: the next one settles it.
      if (first) this.set({ loading: false, failed: true });
      return;
    }
    // Every read goes on until it holds all he has not seen (a read before it may have failed, rested or run out of
    // pages, and a page after a gap starts the list again); the first also reads enough of the account besides. Each
    // page is kept as it arrives, so one that fails, or a board that leaves the screen, loses nothing.
    try {
      for (let asked = 1; !this.resting && (wantsReach(this.state.pages, this.mark(), asked) || (first && wantsMore(this.state.pages, this.lines(this.state.pages), asked))); asked++) {
        this.set({ pages: withOlder(this.state.pages, await this.page(this.state.pages.before ?? undefined)) });
      }
    } catch {
      /* what arrived stays */
    }
  }

  /** Older: older pages until some ten more lines show and the pages reach what he has seen, or the timeline's start. One press at a time. */
  older(): Promise<void> {
    if (this.state.busy || this.state.pages.before == null) return Promise.resolve();
    this.resting = false;
    this.set({ busy: true });
    return this.after(async () => {
      try {
        const from = this.lines(this.state.pages);
        // Each page is kept as it arrives: a later one that fails takes none back.
        for (let asked = 0; this.state.pages.before != null && !this.resting && (wantsReach(this.state.pages, this.mark(), asked) || wantsMore(this.state.pages, this.lines(this.state.pages) - from, asked, EARLIER_LINES)); asked++) {
          this.set({ pages: withOlder(this.state.pages, await this.page(this.state.pages.before)) });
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

export function timelineOf(holder: BatchHolder, masterId: string, environmentId: string): TimelineStore {
  const key = `${environmentId}:${masterId}`;
  const kept = STORES.get(holder);
  if (kept?.key === key) return kept.store;
  const store = new TimelineStore(
    (before) => {
      const link = registry.link(environmentId);
      if (!link) return Promise.reject(new Error("The master's host is not connected"));
      return link.request<BatchTimeline>("batch.timeline", { masterId, ...(before !== undefined ? { before } : {}) });
    },
    { take: (seen) => holder.setSeen(seen), at: () => holder.seenOf()?.at ?? null },
    () => holder.statusOf()?.at ?? null,
  );
  STORES.set(holder, { key, store });
  return store;
}

/**
 * The timeline's store for one master, read while `active` (the board's
 * Updates show and nothing covers them) and on screen: at once, then
 * whenever the batch moves, and every BOARD_RENEW_MS. A log line moves
 * nothing here (`movedSig`).
 */
export function useTimeline(holder: BatchHolder, masterId: string, environmentId: string, active: boolean): { store: TimelineStore; state: TimelineState } {
  const store = useMemo(() => timelineOf(holder, masterId, environmentId), [holder, masterId, environmentId]);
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

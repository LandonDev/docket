import { useEffect, useMemo, useSyncExternalStore } from "react";
import { TIMELINE_PAGE_MAX, type BatchTimeline, type FeedSummary } from "@server/shared/contract-batch";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import { registry } from "../../../lib/connection";
import { masterFacesPort } from "../../../lib/threads/masterFacesPort";
import { mayHaveReached } from "../../../lib/connection/transport";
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
  /** The last press for older pages failed; the pages that arrived, and the cursor, stay. */
  olderFailed: boolean;
  /** A read of the newest page failed after one answered: what is held stays, and says it may be behind until a read
   *  of the newest page answers. */
  stale: boolean;
  /** What Summarize has archived and whether a summary is being written, as the host last said; null before it
   *  said, and on a host that has no Summarize. */
  summary: FeedSummary | null;
};

const START: TimelineState = { pages: NO_PAGES, loading: true, failed: false, busy: false, olderFailed: false, stale: false, summary: null };

/** How long after the host's wait for a summary ends the timeline is read again, so a press nobody answered stops reading busy. */
const ASK_SLACK_MS = 1_500;
/** How long until the next such read when that one still says a summary is asked (this clock runs ahead of the host's). */
const ASK_AGAIN_MS = 10_000;

/** How soon the head is read again while the host fills a master's work log (`filling`). */
export const FILL_AGAIN_MS = 800;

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
  /** The read that follows the end of the host's wait for a summary. */
  private askTimer: ReturnType<typeof setTimeout> | undefined;
  /** The read that follows an answer saying the host is still filling the work log. */
  private fillTimer: ReturnType<typeof setTimeout> | undefined;
  /** How many presses on Summarize the host has answered: a read sent before one is stale after it. */
  private presses = 0;
  /** His press on Summarize, from the click until the host has taken it or said where it stands: a second joins it. */
  private pressing: Promise<void> | null = null;
  /** A press whose answer was lost after the order left waits on this: the host's next word on Summarize. */
  private heard: (() => void) | null = null;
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
    const pressed = this.presses;
    const page = await this.ask(before);
    this.seen.take(page.seen);
    // A read that was out when he pressed says what stood before the press: it may move the edge on, and must not
    // say that nothing is asked.
    const stale = pressed !== this.presses;
    this.took(page.summary, stale);
    if (page.summary && !stale) this.heard?.();
    // The host is still reading an older master's turns into its work log (`batch.log`'s `filling`): the head is read
    // again shortly, until an answer no longer says so, so a master at rest gets its whole log with no reload.
    if ((page as { filling?: boolean }).filling && this.fillTimer === undefined)
      this.fillTimer = setTimeout(() => {
        this.fillTimer = undefined;
        if (!this.resting) void this.head();
      }, FILL_AGAIN_MS);
    return page;
  }

  /** The host's word on Summarize, from a page or from the press's own answer: the newest answer stands. `stale`:
   *  the answer is of a read sent before his press. */
  private took(summary: FeedSummary | undefined, stale = false): void {
    if (!summary) return;
    const held = this.state.summary;
    // An answer that left the host before a summary landed can arrive after one that saw it: the edge never moves back.
    if (held && (summary.through < held.through || (stale && summary.through === held.through))) return;
    const same = !!held && held.through === summary.through && held.asking?.at === summary.asking?.at && held.asking?.until === summary.asking?.until;
    if (!same) this.set({ summary });
    const asking = summary.asking;
    if (same && (!asking || this.askTimer !== undefined)) return;
    clearTimeout(this.askTimer);
    this.askTimer = undefined;
    if (!asking) return;
    // The wait ends on the host's clock: read again just after it, unless the timeline has left the screen (the
    // read that brings it back says the same). A read that still says it is asked (the host's clock is behind this
    // one) arms the next, further apart, so a clock that is far ahead asks a handful of times and no more.
    const left = same ? ASK_AGAIN_MS : Math.min(asking.until - asking.at, Math.max(0, asking.until - Date.now())) + ASK_SLACK_MS;
    this.askTimer = setTimeout(() => {
      this.askTimer = undefined;
      if (!this.resting) void this.head();
    }, left);
  }

  /**
   * His press on Summarize. Settles when the host has taken the order (it rejects with the host's words when it
   * refused); `outcome` is called once after that: true when the summary has landed (the archive's edge moved),
   * false when the host's wait ended with none, so the caller can say that nothing was archived. A press while one
   * is out joins it and sends nothing.
   *
   * An order whose answer was lost after it left may be with the master (the phone's rule, BoardTimelineReader):
   * no refusal. The press holds until a read asked after the loss gives the host's word, the next read at once and
   * every new session of the link (`useTimeline`); then a landing is his success, and anything else says nothing.
   */
  summarize(order: () => Promise<FeedSummary>, outcome: (written: boolean) => void): Promise<void> {
    this.pressing ??= this.press(order, outcome).finally(() => (this.pressing = null));
    return this.pressing;
  }

  private async press(order: () => Promise<FeedSummary>, outcome: (written: boolean) => void): Promise<void> {
    const was = this.state.summary?.through ?? 0;
    let answer: FeedSummary;
    try {
      answer = await order();
    } catch (err) {
      if (!mayHaveReached(err)) throw err;
      // A read out now says what stood before the order: only one asked after it settles the press.
      this.presses++;
      const word = new Promise<void>((resolve) => (this.heard = resolve));
      if (!this.resting) void this.head();
      await word;
      this.heard = null;
      this.watch(was, (written) => written && outcome(true));
      return;
    }
    this.presses++;
    this.took(answer);
    this.watch(was, outcome);
  }

  /** Calls `outcome` once the press is decided against the edge `was` it was made at. */
  private watch(was: number, outcome: (written: boolean) => void): void {
    const settle = (): boolean => {
      const now = this.state.summary;
      if ((now?.through ?? 0) > was) outcome(true);
      else if (!now?.asking) outcome(false);
      else return false;
      return true;
    };
    if (settle()) return;
    const off = this.subscribe(() => {
      if (settle()) off();
    });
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
      if (pages !== this.state.pages || this.state.loading || this.state.failed || this.state.stale || confirmed) this.set({ pages, loading: false, failed: false, stale: false });
    } catch {
      // A read that fails after one answered keeps what is held and says it may be behind; the next one settles it.
      this.set(first ? { loading: false, failed: true } : { stale: true });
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
    // A failed line stays while its Retry spins: only an answer clears it.
    this.set({ busy: true });
    return this.after(async () => {
      let olderFailed = false;
      try {
        const from = this.lines(this.state.pages);
        // Each page is kept as it arrives: a later one that fails takes none back.
        for (let asked = 0; this.state.pages.before != null && !this.resting && (wantsReach(this.state.pages, this.mark(), asked) || wantsMore(this.state.pages, this.lines(this.state.pages) - from, asked, EARLIER_LINES)); asked++) {
          this.set({ pages: withOlder(this.state.pages, await this.page(this.state.pages.before)) });
        }
      } catch {
        // What arrived stays, and the cursor with it: the row says the read failed, and its Retry goes on from there.
        olderFailed = true;
      }
      this.set({ busy: false, olderFailed });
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

/** A host that has no work log: it cannot parse the request (`bad request`) or names the method unknown. */
export const lacksLog = (err: unknown): boolean => /^bad request\b|\bunknown method\b/i.test(err instanceof Error ? err.message : String(err));

/** One store per board, kept with its batch's holder: the switch to Threads and back shows what was held and starts no second read beside one that is out. */
const STORES = new WeakMap<BatchHolder, { key: string; store: TimelineStore }>();

export function timelineOf(holder: BatchHolder, masterId: string, environmentId: string): TimelineStore {
  const key = `${environmentId}:${masterId}`;
  const kept = STORES.get(holder);
  if (kept?.key === key) return kept.store;
  // On One Docket's master page the account is the work log (`batch.log`, contract-log.ts): every line the timeline
  // answers and the lines only the log holds. The layout is chosen at launch. A host older than the log refuses the
  // read as a request it cannot parse: the board reads its timeline, as Classic does, for as long as this store lives.
  let older = !masterFacesPort.faces;
  const store = new TimelineStore(
    async (before) => {
      const link = registry.link(environmentId);
      if (!link) throw new Error("The master's host is not connected");
      const params = { masterId, ...(before !== undefined ? { before } : {}) };
      if (older) return link.request<BatchTimeline>("batch.timeline", params);
      // Keep head params bare (`{ masterId }`) for compatibility, and use `TIMELINE_PAGE_MAX`
      // on older/reach `batch.log` pages so catching up over a remote relay needs far fewer serial round-trips.
      const logParams = before !== undefined ? { ...params, limit: TIMELINE_PAGE_MAX } : params;
      try {
        return await link.request<BatchTimeline>("batch.log", logParams);
      } catch (err) {
        if (!lacksLog(err)) throw err;
        older = true;
        return link.request<BatchTimeline>("batch.timeline", params);
      }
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
 * whenever the batch moves, on each new session of the link, and every
 * BOARD_RENEW_MS. A log line moves nothing here (`movedSig`).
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
    // A new session of the link: what moved while it was down came in no push, and a Summarize whose answer it lost
    // waits on this read.
    const offOpen = registry.link(environmentId)?.onOpen(() => void store.head());
    const renew = window.setInterval(() => void store.head(), BOARD_RENEW_MS);
    return () => {
      offState();
      offStatus();
      offOpen?.();
      window.clearTimeout(timer);
      window.clearInterval(renew);
      store.rest();
    };
  }, [on, store, holder, environmentId]);
  return { store, state };
}

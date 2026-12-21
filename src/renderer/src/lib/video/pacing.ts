/**
 * When a decoded frame is drawn (docs/agents/live-video.md "The viewer"):
 * the hold that evens out uneven arrival, and what the presenter does at each
 * refresh when frames stand in line.
 *
 * Ported from screen-relay 0.1.2 (github.com/vercel-labs/screen-relay,
 * `viewer/main.ts`: `observeArrival`, `isDue`), licensed under the Apache
 * License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Changed
 * here: the arrival clock and presenter run as two DOM-free classes in a worker
 * and under test, drive has its own tighter hold limit, due frames draw on
 * decode, and superseded due frames are retired undrawn so only the newest due
 * frame paints.
 */

/** How far back the smallest arrival-minus-capture offset is searched, in ms. */
export const CLOCK_WINDOW_MS = 5000;
/** How far back arrival delays are measured to size the hold, in ms. */
export const JITTER_WINDOW_MS = 2000;
/** Share of recent arrivals the hold must cover. */
export const JITTER_QUANTILE = 0.95;
/** Longest watch hold in ms; caps arrival jitter buffering so watch stays responsive. */
export const MAX_HOLD_MS = 32;
/** Longest drive hold in ms; at most one 120 Hz frame so typing and pointer feel immediate. */
export const DRIVE_HOLD_MS = 8;
/** Milliseconds the hold shrinks per millisecond that passes once arrival is even again. */
export const HOLD_DECAY = 0.25;
/** Change in the offset, in ms, that restarts the clock. */
export const CLOCK_JUMP_MS = 500;

interface Sample {
  time: number;
  offset: number;
  late: number;
}

/**
 * The source stamps each frame with its capture time on a clock of its own.
 * The smallest recent difference between arrival and capture is the base a
 * frame is timed against; the hold is a high percentile of how much later
 * than that frames arrive, capped by the kind of stream, and decays at
 * `HOLD_DECAY` ms/ms once arrival is even again.
 */
export class ArrivalClock {
  holdMs = 0;
  private samples: Sample[] = [];
  private lows: Sample[] = [];

  constructor(private maxHoldMs = MAX_HOLD_MS) {}

  get base(): number | undefined {
    return this.lows[0]?.offset;
  }

  watch(): void {
    this.maxHoldMs = MAX_HOLD_MS;
  }

  /** One frame arrived: the base it is timed against. `timestampUs` is the source's capture time. */
  observe(timestampUs: number, arrivedMs: number): number {
    const offset = arrivedMs - timestampUs / 1000;
    const last = this.samples.at(-1);
    // an idle page or a long outage: the old clock says nothing about the new frames
    if (last && Math.abs(offset - last.offset) > CLOCK_JUMP_MS) this.reset();
    const previous = this.samples.at(-1)?.time ?? arrivedMs;
    const sample: Sample = { time: arrivedMs, offset, late: 0 };
    this.samples.push(sample);
    while (this.lows.length && this.lows[this.lows.length - 1].offset >= offset) this.lows.pop();
    this.lows.push(sample);
    while (this.samples[0].time < arrivedMs - CLOCK_WINDOW_MS) {
      if (this.lows[0] === this.samples[0]) this.lows.shift();
      this.samples.shift();
    }
    const base = this.lows[0].offset;
    sample.late = offset - base;
    const recent: number[] = [];
    for (let i = this.samples.length - 1; i >= 0 && this.samples[i].time >= arrivedMs - JITTER_WINDOW_MS; i--) recent.push(this.samples[i].late);
    recent.sort((a, b) => a - b);
    const target = Math.min(this.maxHoldMs, recent[Math.floor(JITTER_QUANTILE * (recent.length - 1))]);
    this.holdMs = target >= this.holdMs ? target : Math.max(target, this.holdMs - (arrivedMs - previous) * HOLD_DECAY);
    return base;
  }

  reset(): void {
    this.samples = [];
    this.lows = [];
    this.holdMs = 0;
  }
}

/** One decoded frame waiting for its refresh. */
export interface Decoded<F> {
  generation: number;
  sequence: number;
  /** the source's capture time, in microseconds */
  timestamp: number;
  /** when its bytes arrived, on the viewer's clock, in ms */
  arrived: number;
  /** the clock's base when it arrived */
  base: number;
  frame: F;
}

export interface PresenterHooks<F> {
  /** put the frame on every canvas; the presenter retires it right after */
  draw(item: Decoded<F>): void;
  /** the frame is done with, drawn or passed over: free it, and ack it with how long it waited here */
  retire(item: Decoded<F>, waitMs: number, drawn: boolean): void;
}

/**
 * The line of decoded frames. Every frame is retired in the order it came,
 * drawn or passed over, since the source credits only its oldest outstanding
 * frame. When multiple frames are due at once, superseded due frames are
 * retired undrawn and only the newest due frame is painted so bursts or
 * refresh stalls never leave stale frames queued.
 */
export class Presenter<F> {
  private readonly decoded: Decoded<F>[] = [];
  /** Superseded due frames retired undrawn during playback (excludes flush on close/resize). */
  dropped = 0;

  constructor(
    private readonly clock: ArrivalClock,
    private readonly hooks: PresenterHooks<F>,
  ) {}

  get waiting(): number {
    return this.decoded.length;
  }

  get nextDrawAt(): number | undefined {
    const head = this.decoded[0];
    return head && this.dueAt(head);
  }

  private dueAt(item: Decoded<F>): number {
    return item.timestamp / 1000 + item.base + this.clock.holdMs;
  }

  private due(item: Decoded<F>, now: number): boolean {
    return this.dueAt(item) <= now + 1e-6;
  }

  private dueCount(now: number): number {
    let count = 0;
    while (count < this.decoded.length && this.due(this.decoded[count], now)) count++;
    return count;
  }

  /** Draw the newest due frame as soon as it is due, including inside the decoder's callback. */
  push(item: Decoded<F>, now: number): boolean {
    this.decoded.push(item);
    return this.refresh(now);
  }

  /** Retire any superseded due frames undrawn in order, draw the newest due frame, and report if a future frame still waits. */
  refresh(now: number): boolean {
    const due = this.dueCount(now);
    if (due === 0) return this.decoded.length > 0;
    for (let i = 0; i < due - 1; i++) {
      const dropped = this.decoded.shift()!;
      this.dropped++;
      this.hooks.retire(dropped, now - dropped.arrived, false);
    }
    const newest = this.decoded.shift()!;
    this.hooks.draw(newest);
    this.hooks.retire(newest, now - newest.arrived, true);
    return this.decoded.length > 0;
  }

  /** True when every decoded frame waiting in line (if any) is already due at `now`. */
  allDue(now: number): boolean {
    return this.dueCount(now) === this.decoded.length;
  }

  /**
   * Retire every currently-due waiting frame undrawn in order, used when a newer already-due
   * frame is already decoding behind them. Callers check `allDue(now)` first so no frames are
   * dropped if a future frame prevents skipping.
   */
  dropDue(now: number): void {
    const due = this.dueCount(now);
    for (let i = 0; i < due; i++) {
      const dropped = this.decoded.shift()!;
      this.dropped++;
      this.hooks.retire(dropped, now - dropped.arrived, false);
    }
  }

  /** Record a decoded frame retired undrawn directly by the player because a newer pending frame is already due. */
  noteDropped(): void {
    this.dropped++;
  }

  /** Every waiting frame is retired undrawn, in order: the stream is going, and the source is owed its acks. */
  flush(now: number): void {
    for (const item of this.decoded.splice(0)) this.hooks.retire(item, now - item.arrived, false);
  }
}

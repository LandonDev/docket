import { encodeAck, encodeInput, encodePing, h264Codec, MESSAGE_TYPES, parseCursor, parseFrame, parseHeader, parsePong, SUBPROTOCOL, type CursorShape, type InputEvent } from "@server/shared/video/nsl1";
import { VideoSamples } from "@server/shared/video/samples";
import { ArrivalClock, DRIVE_HOLD_MS, Presenter, type Decoded } from "./pacing";

/**
 * One live stream in the viewer's worker (docs/agents/live-video.md "The
 * viewer"): its socket, its decoder, the line of decoded frames and the
 * canvases it draws on. Bytes come in as NSL1 frames, go through WebCodecs,
 * wait in the presenter until due, and are drawn on every canvas
 * shown; each frame is then acked with how long it waited here, drawn or
 * passed over, in the order it came.
 *
 * Nothing here names the DOM or the worker's globals: the socket, the
 * decoder and the clock are handed in, so the rules run under test.
 *
 * The checks on what arrives (a generation starts with a keyframe numbered
 * 1, sequences run without a gap, a decoder that says nothing for five
 * seconds) follow screen-relay 0.1.2's viewer (github.com/vercel-labs/
 * screen-relay, `viewer/main.ts`, Apache-2.0).
 */

/** Frames sent and not yet out of the decoder: past this the stream is broken. */
export const MAX_PENDING = 360;
/** The first frame, or the decoder's answer for the oldest frame, must come within this. */
export const STALL_MS = 5000;

/** Why a player stopped by itself; a socket's own close carries its code instead. */
export type PlayerFault = "unsupported" | "decode" | "wire" | "stalled" | "behind";

const BEHIND_MS = 250;
const BEHIND_FOR_MS = 500;
/** Longest unbroken span of pre-draw frame skips before forcing a draw (~1 frame at 60 Hz). */
const MAX_SKIP_RUN_MS = 16;
/** Draw gap that marks a stall or burst arrival rather than steady 30-60 Hz playback (~3 frames at 60 Hz). */
const STALL_SKIP_GAP_MS = 48;

export interface PlayerSocket {
  binaryType: string;
  readonly readyState: number;
  send(data: Uint8Array): void;
  close(code?: number): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: (() => void) | null;
}

export interface PlayerDecoder {
  configure(config: DecoderConfig): void;
  decode(chunk: { type: "key" | "delta"; timestamp: number; data: Uint8Array }): void;
  close(): void;
}

export interface DecoderConfig {
  codec: string;
  codedWidth: number;
  codedHeight: number;
  optimizeForLatency: true;
}

/** One canvas a stream is drawn on: the worker's half of a canvas element. */
export interface Surface<F> {
  /** the frame at the stream's own size, pixel for pixel */
  draw(frame: F, width: number, height: number): void;
}

export interface PlayerDeps<F extends { timestamp: number; close(): void }> {
  socket(url: string, protocols: string[]): PlayerSocket;
  decoder(init: { output(frame: F): void; error(error: Error): void }): PlayerDecoder;
  /** `VideoDecoder.isConfigSupported` */
  supported(config: DecoderConfig): Promise<boolean>;
  now(): number;
  /** a frame still waits: schedule its draw */
  wake(): void;
}

export interface PlayerEvents {
  /** a frame is on the canvases, the first of its size */
  drawn(width: number, height: number): void;
  cursor?(shape: CursorShape): void;
  arrived?(at: number, late: number): void;
  /** the stream is over: the socket's close code, or 0 with why the player gave up */
  closed(code: number, fault?: PlayerFault): void;
}

const OPEN = 1;

interface Waiting {
  generation: number;
  sequence: number;
  timestamp: number;
  arrived: number;
  base: number;
  width: number;
  height: number;
}

export class StreamPlayer<F extends { timestamp: number; close(): void }> {
  private readonly socket: PlayerSocket;
  private decoder: PlayerDecoder | null = null;
  private readonly clock: ArrivalClock;
  private behind: { since: number; base: number } | null = null;
  private readonly presenter: Presenter<F>;
  private readonly surfaces = new Set<Surface<F>>();
  /** frames in the decoder, by the number they went in under */
  private readonly pending = new Map<number, Waiting>();
  /** the size of each decoded frame still in line, by its sequence */
  private readonly sizes = new Map<number, { width: number; height: number }>();
  private generation = 0;
  private sequence = 0;
  private openedAt: number;
  private over = false;
  private readonly draws = new VideoSamples();
  private pingSequence = 0;
  private pingSentAt = 0;
  private pingPending = false;
  private pong: { at: number; roundTripMs: number; captureMs?: number } | null = null;
  private size: { width: number; height: number } | null = null;
  /** Timestamp of the most recent draw, used to anchor steady-backlog skip runs to the last draw. */
  private lastDrawAt = -Infinity;
  /** Start of the current unbroken pre-draw skip run, or null after any draw. */
  private skipSince: number | null = null;
  /** frames drawn since the stream opened */
  frames = 0;

  constructor(
    url: string,
    private readonly deps: PlayerDeps<F>,
    private readonly events: PlayerEvents,
    private drive = false,
  ) {
    this.clock = new ArrivalClock(drive ? DRIVE_HOLD_MS : undefined);
    this.presenter = new Presenter(this.clock, {
      draw: (item) => this.draw(item),
      retire: (item, waitMs) => {
        this.sizes.delete(item.sequence);
        item.frame.close();
        this.ack(item.generation, item.sequence, waitMs);
      },
    });
    this.openedAt = deps.now();
    const socket = deps.socket(url, [SUBPROTOCOL]);
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      this.openedAt = this.deps.now();
    };
    socket.onmessage = (event) => this.receive(event.data);
    socket.onclose = (event) => this.end(event.code);
    socket.onerror = () => undefined;
  }

  /** A canvas the stream is drawn on from the next frame. */
  show(surface: Surface<F>): void {
    this.surfaces.add(surface);
  }

  hide(surface: Surface<F>): void {
    this.surfaces.delete(surface);
  }

  /**
   * One of his input events, numbered for the source's connection. Nothing is sent before the first frame has said
   * that number, and the host passes it on only on a stream he drives.
   */
  input(event: InputEvent): void {
    if (this.over || !this.size || this.socket.readyState !== OPEN) return;
    try {
      this.socket.send(encodeInput(event, this.generation));
    } catch {
      // an event the wire does not take, or a socket that is going
    }
  }

  /** The relay's probe is independent of frames, so it also works while the picture is still. */
  ping(now: number): void {
    if (this.over || this.socket.readyState !== OPEN) return;
    this.pingSequence = (this.pingSequence + 1) >>> 0;
    this.pingSentAt = now;
    this.pingPending = true;
    try {
      this.socket.send(encodePing(this.pingSequence));
    } catch {
      this.pingPending = false;
    }
  }

  timing(now: number): { drawMs?: number; captureMs?: number; roundTripMs?: number } {
    const { captureMs, roundTripMs } = this.pong && now - this.pong.at < 5000 ? this.pong : {};
    return { drawMs: this.draws.median(), captureMs, roundTripMs };
  }

  get nextDrawAt(): number | undefined {
    return this.presenter.nextDrawAt;
  }

  /** Superseded due frames retired undrawn during playback. */
  get dropped(): number {
    return this.presenter.dropped;
  }

  watch(): void {
    this.drive = false;
    this.behind = null;
    this.clock.watch();
  }

  /** Draw the newest due frame and retire any superseded due frames. True when a future frame still waits. */
  refresh(now: number): boolean {
    return !this.over && this.presenter.refresh(now);
  }

  /** Called now and then: a stream whose first frame never came, or whose decoder went quiet, is given up on. */
  check(now: number): void {
    if (this.over) return;
    const oldest = this.pending.values().next().value;
    if (oldest ? now - oldest.arrived > STALL_MS : !this.sequence && now - this.openedAt > STALL_MS) this.fail("stalled");
  }

  /** The viewer is done with it: every waiting frame is acked, and the socket closes. */
  close(): void {
    if (this.over) return;
    this.presenter.flush(this.deps.now());
    this.over = true;
    this.release();
    this.socket.close(1000);
  }

  private receive(data: unknown): void {
    if (this.over) return;
    try {
      if (!(data instanceof ArrayBuffer)) throw new Error("not bytes");
      const { type } = parseHeader(data);
      if (type === MESSAGE_TYPES.pong) {
        const { sequence, captureMs } = parsePong(data);
        if (!this.pingPending || sequence !== this.pingSequence) return;
        this.pingPending = false;
        const at = this.deps.now();
        this.pong = { at, captureMs, roundTripMs: at - this.pingSentAt };
        return;
      }
      if (type === MESSAGE_TYPES.cursor) {
        if (!this.drive) return;
        const shape = parseCursor(data);
        if (shape.generation >= this.generation) this.events.cursor?.(shape);
        return;
      }
      const frame = parseFrame(data);
      if (this.generation && frame.generation < this.generation) throw new Error("a stale generation");
      if (frame.generation !== this.generation) {
        // a new encoder at the source: nothing of the old one is of use to the new
        this.presenter.flush(this.deps.now());
        this.resetDecoder();
        this.behind = null;
        this.lastDrawAt = -Infinity;
        this.skipSince = null;
        this.generation = frame.generation;
        this.sequence = 0;
        this.draws.clear();
        if (!frame.keyframe || frame.sequence !== 1) throw new Error("a generation must start with a keyframe");
      }
      if (frame.sequence !== this.sequence + 1 || this.pending.size >= MAX_PENDING) throw new Error("a frame out of order");
      this.sequence = frame.sequence;
      const arrived = this.deps.now();
      if (this.drive && this.fellBehind(frame.timestamp, arrived)) return this.fail("behind");
      const base = this.clock.observe(frame.timestamp, arrived);
      this.events.arrived?.(arrived, Math.max(0, arrived - frame.timestamp / 1000 - base - this.clock.holdMs));
      const waiting: Waiting = { generation: frame.generation, sequence: frame.sequence, timestamp: frame.timestamp, arrived, base, width: frame.width, height: frame.height };
      if (!this.decoder) {
        const config: DecoderConfig = { codec: h264Codec(frame.data), codedWidth: frame.width, codedHeight: frame.height, optimizeForLatency: true };
        void this.deps.supported(config).then(
          (ok) => (ok ? undefined : this.fail("unsupported")),
          () => this.fail("unsupported"),
        );
        this.decoder = this.makeDecoder();
        this.decoder.configure(config);
      }
      // a frame goes in under its sequence: the decoder hands it back under the same number
      this.pending.set(frame.sequence, waiting);
      this.decoder.decode({ type: frame.keyframe ? "key" : "delta", timestamp: frame.sequence, data: frame.data });
    } catch {
      this.fail("wire");
    }
  }

  private fellBehind(timestampUs: number, arrived: number): boolean {
    // Keep the low offset that started the wait, even if it ages out while frames are late.
    const base = this.behind?.base ?? this.clock.base;
    if (base === undefined || arrived - timestampUs / 1000 - base < BEHIND_MS) {
      this.behind = null;
      return false;
    }
    this.behind ??= { since: arrived, base };
    return arrived - this.behind.since >= BEHIND_FOR_MS;
  }

  /**
   * True when the decoder already holds a real backlog behind `sequence` at `now`: either at least
   * two newer due frames are waiting in `pending`, or a newer due frame has already been sitting in
   * the decoder (`now - arrived`) for at least `MAX_SKIP_RUN_MS`. Checking decoder residency rather
   * than network lateness ensures a single just-arrived frame in a 1-frame pipelined hardware
   * decoder never triggers skips even when RTT rises above `clock.base`.
   */
  private hasBacklogPending(sequence: number, now: number): boolean {
    const hold = this.clock.holdMs;
    let newerDue = 0;
    for (const [seq, w] of this.pending) {
      if (seq <= sequence) continue;
      if (w.timestamp / 1000 + w.base + hold <= now + 1e-6) {
        if (++newerDue >= 2 || now - w.arrived >= MAX_SKIP_RUN_MS) return true;
      }
    }
    return false;
  }

  private makeDecoder(): PlayerDecoder {
    const generation = this.generation;
    return this.deps.decoder({
      output: (frame) => {
        const waiting = generation === this.generation && !this.over ? this.pending.get(frame.timestamp) : undefined;
        if (!waiting) return frame.close();
        this.pending.delete(frame.timestamp);
        const now = this.deps.now();
        // If a real backlog of newer due frames is already in the decoder (e.g. jitter burst or
        // post-stall catch-up), retire this superseded frame undrawn in strict sequence order instead of
        // burning GPU/2D drawImage time on obsolete frames. Only start a skip run within one display
        // frame of the last draw (< MAX_SKIP_RUN_MS) or after a genuine stall gap (>= STALL_SKIP_GAP_MS),
        // so steady 30-60 Hz pipelines >= 2 frames deep never drop every other frame.
        const sameSize = this.size?.width === waiting.width && this.size?.height === waiting.height;
        const sinceDraw = now - this.lastDrawAt;
        const maySkip =
          this.skipSince !== null
            ? now - this.skipSince < MAX_SKIP_RUN_MS
            : sinceDraw < MAX_SKIP_RUN_MS || sinceDraw >= STALL_SKIP_GAP_MS;
        if (sameSize && maySkip && this.hasBacklogPending(waiting.sequence, now) && this.presenter.allDue(now)) {
          this.presenter.dropDue(now);
          this.presenter.noteDropped();
          if (this.skipSince === null) {
            this.skipSince = sinceDraw < MAX_SKIP_RUN_MS ? this.lastDrawAt : now;
          }
          frame.close();
          this.ack(waiting.generation, waiting.sequence, now - waiting.arrived);
          return;
        }
        this.sizes.set(waiting.sequence, { width: waiting.width, height: waiting.height });
        const item: Decoded<F> = { generation: waiting.generation, sequence: waiting.sequence, timestamp: waiting.timestamp, arrived: waiting.arrived, base: waiting.base, frame };
        if (this.presenter.push(item, now)) this.deps.wake();
      },
      error: () => {
        if (generation === this.generation) this.fail("decode");
      },
    });
  }

  private draw(item: Decoded<F>): void {
    const size = this.sizes.get(item.sequence);
    if (!size) return;
    this.lastDrawAt = this.deps.now();
    this.skipSince = null;
    for (const surface of this.surfaces) surface.draw(item.frame, size.width, size.height);
    this.frames++;
    this.draws.add(Math.max(0, this.deps.now() - item.arrived));
    if (this.size?.width === size.width && this.size.height === size.height) return;
    this.size = size;
    this.events.drawn(size.width, size.height);
  }

  private ack(generation: number, sequence: number, waitMs: number): void {
    if (this.socket.readyState !== OPEN) return;
    try {
      this.socket.send(encodeAck(generation, sequence, waitMs));
    } catch {
      // the socket is going: its close says so
    }
  }

  private resetDecoder(): void {
    // frames of the old encoder that never came out are owed nothing: the source starts its count again
    this.pending.clear();
    const old = this.decoder;
    this.decoder = null;
    try {
      old?.close();
    } catch {
      // closed by its own error
    }
  }

  private release(): void {
    this.resetDecoder();
    this.sizes.clear();
    this.surfaces.clear();
  }

  private fail(fault: PlayerFault): void {
    if (this.over) return;
    this.presenter.flush(this.deps.now());
    this.over = true;
    this.release();
    try {
      this.socket.close(1000);
    } catch {
      // closed already
    }
    this.events.closed(0, fault);
  }

  private end(code: number): void {
    if (this.over) return;
    this.presenter.flush(this.deps.now());
    this.over = true;
    this.release();
    this.events.closed(code);
  }
}

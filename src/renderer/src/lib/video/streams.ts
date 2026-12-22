import type { ServerPush } from "@server/shared/contract";
import type { CursorShape, InputEvent } from "@server/shared/video/nsl1";
import { VIDEO_MIN_EDGE, VIDEO_RETRIES, type VideoCloseFace, type VideoCopyAnswer, type VideoOpenAnswer, type VideoSizeAnswer, type VideoSizeParams } from "@server/shared/contract-video";
import { SIZE_REST_MS, sizeAskDue } from "@server/shared/video/guestSize";
import { registry } from "../connection/registry";
import { SCREEN_DRIVE_ENDED, SCREEN_DRIVE_FAILED, screenAskEdge, setScreenDriving, setScreenRefused } from "../screens";
import { SCREEN_FAILED, screenEnvOf, type ScreenRefusal } from "@server/shared/video/screen";
import type { GuestSizeAsk } from "../guestSize";
import { afterClose, RETRY_DELAYS_MS, streamUrl, type FromWorker, type StreamReading, type ToWorker } from "./messages";
import { REGROW, SHRINK, SHRINK_QUIET_MS } from "./support";

/**
 * The live streams of this window (docs/agents/live-video.md "The viewer").
 * One stream for each host and thread, however many places show it: the
 * browser canvas, the Computer section, a Computers tile and the full view
 * each put a canvas on the same stream, and the host runs one encoder for
 * the lot. A stream opens with the first place that wants it and closes a
 * moment after the last has gone, so a pane swapped for another does not
 * open it twice.
 *
 * This side asks `video.open`, hands the worker the socket's address, and
 * opens a dropped stream again with a fresh ticket (`afterClose`). The
 * worker (video.worker.ts) does the rest.
 */

export type StreamView =
  /** asked for, nothing drawn yet; the shape once the host has said it */
  | { status: "opening"; width?: number; height?: number }
  /** a frame is on the canvases */
  | { status: "live"; width: number; height: number }
  /** no video: what stands in its place */
  | { status: "over"; face: Exclude<VideoCloseFace, "again">; retry?: true }
  /** a whole screen the computer would not show: it has no 4 fps picture to give way to, so its reason is kept to say */
  | { status: "over"; face: "refused"; reason: ScreenRefusal };

export interface StreamWant {
  /** the long edge, in frame pixels, this place can show */
  edge: number;
  /** this place is the thread on screen: it takes the box's one display from another page */
  take: boolean;
  /** he drives this page: the stream is one his pointer and keys go down */
  drive?: boolean;
}

export interface StreamHandle {
  view(): StreamView;
  subscribe(fn: () => void): () => void;
  /** Draws the stream on a canvas, which is the worker's from then on: nothing else can draw on it. Returns the undo. */
  show(canvas: HTMLCanvasElement): () => void;
  /** frames drawn since the stream opened, and the rate of the last quarter second */
  onCount(fn: (frames: number, fps: number) => void): () => void;
  /** the agent's click, as shares of the picture */
  reading(): StreamReading | null;
  onReading(fn: (reading: StreamReading | null) => void): () => void;
  cursor(): CursorShape | null;
  onCursor(fn: (shape: CursorShape | null) => void): () => void;
  onClick(fn: (x: number, y: number) => void): () => void;
  /** one of his input events; it goes nowhere unless the host gave a stream he drives */
  input(event: InputEvent): void;
  /** The room or fixed size from this place, while it drives. */
  setGuestSize(ask: GuestSizeAsk | null): void;
  /** his clipboard's text into the page he drives, as a paste */
  paste(text: string): Promise<void>;
  /** the far clipboard's text after his copy in the page he drives (`video.copy`); null when it holds none */
  copy(): Promise<string | null>;
  /** updates the place's edge/take/drive in place without releasing the stream or detaching its canvas */
  update(want: StreamWant): void;
  /** opens a stream that is over once more */
  retry(): void;
  release(): void;
}

/** A stream nobody shows is kept this long, for the place that is about to show it. */
export const LINGER_MS = 1500;
/** `waitForDrive`: with no video viewer mounted for the computer (headless `/ui`, a bar alone), do not hang waiting for one. */
const NO_ENTRY_GRACE_MS = 250;
/** `waitForDrive`: how long a watching place has to turn to drive after the host confirmed, before it is taken as watch-only. */
const NO_PROMOTION_GRACE_MS = 1000;

/**
 * How long a stream nobody shows is kept: a whole screen's not past the task that released it (its place asks again in
 * the next microtask when only its size or drive changed), so three quick picks in Screens never hold three captures
 * and three signs (scripts/perf/budgets.ts P06); any other `LINGER_MS`.
 */
/** A whole screen's key: this window no longer drives it (lib/screens.ts keeps who drives a screen, as no host row does). */
function dropScreenDrive(key: string): void {
  const env = screenEnvOf(key);
  if (env) setScreenDriving(env, false);
}

export const lingerOf = (key: string): number => (screenEnvOf(key) ? 0 : LINGER_MS);

export interface StreamLink {
  readonly transport: { url: string } | null;
  request<T>(method: string, params?: unknown): Promise<T>;
  onPush(fn: (push: ServerPush) => void): () => void;
  onOpen(fn: () => void): () => void;
}

export interface WorkerLike {
  postMessage(message: ToWorker, transfer?: Transferable[]): void;
  onmessage: ((event: { data: FromWorker }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface StreamsDeps {
  link(host: string): StreamLink | null;
  worker(): WorkerLike;
  /** the worker's half of a canvas; null when the canvas cannot be handed over */
  offscreen(canvas: HTMLCanvasElement): OffscreenCanvas | null;
  /** tells when a canvas is gone for good */
  collected?(canvas: HTMLCanvasElement, fn: () => void): void;
}

interface Entry {
  /** the stream's number in the worker */
  id: number;
  host: string;
  key: string;
  wants: Map<object, StreamWant>;
  view: StreamView;
  /** the host's own id of the open stream, the edge it was asked at and the long edge it answered */
  opened: { stream: string; edge: number; take: boolean; drive: boolean; long: number; ready: boolean } | null;
  size: SizeState;
  /** times it was opened again since a frame was last drawn */
  tries: number;
  /** moves with every open: an answer to an older one is dropped */
  round: number;
  /** monotonic token sent to the worker on each `open`: stale worker events from a replaced socket are dropped */
  openId: number;
  /** true while a `video.open` RPC for `round` is in flight (prevents a closing previous socket from killing the swap) */
  opening: boolean;
  /** last failure reason when a drive open did not settle to live */
  driveError: string | null;
  /** set by `prepareDrive` while Take over waits for React's `update({ drive: true })` to trigger a fresh open */
  drivePending: boolean;
  listeners: Set<() => void>;
  counts: Set<(frames: number, fps: number) => void>;
  reading: StreamReading | null;
  readings: Set<(reading: StreamReading | null) => void>;
  cursor: CursorShape | null;
  cursors: Set<(shape: CursorShape | null) => void>;
  clicks: Set<(x: number, y: number) => void>;
  timer: ReturnType<typeof setTimeout> | null;
  linger: ReturnType<typeof setTimeout> | null;
  /** set while every place has shrunk below SHRINK: the stream is opened again, smaller, when it fires */
  shrink: ReturnType<typeof setTimeout> | null;
  offs: (() => void)[];
}

interface SizeState {
  places: Map<object, GuestSizeAsk>;
  place?: object;
  room: GuestSizeAsk | null;
  since: number;
  asked: GuestSizeAsk | null;
  timer?: ReturnType<typeof setTimeout>;
  pending?: true;
  unsupported?: true;
  inputs: number;
  elsewhere?: true;
  retryAt?: number;
}

const sameSetting = (a: GuestSizeAsk, b: GuestSizeAsk): boolean => a.mode === b.mode && a.detail === b.detail;
const sameSize = (a: GuestSizeAsk, b: GuestSizeAsk): boolean => sameSetting(a, b) && a.width === b.width && a.height === b.height;

const keyOf = (host: string, key: string): string => `${host}\n${key}`;

function refusalText(reason: ScreenRefusal): string {
  switch (reason) {
    case "permission":
      return "Screen Recording is off on that computer.";
    case "off":
    case "refused":
      return "That computer doesn't let this one watch its screen.";
    case "busy":
      return "The display is busy right now.";
    case "no-tools":
      return "Live video isn't set up on that computer.";
    case "unsupported":
      return "Update Docket on that computer.";
    default:
      return "The picture did not start.";
  }
}

/** The source answered at the edge asked for, so the edge is what sizes it: a window smaller than that, or the box's page, comes at its own size whatever is asked. */
const heldDown = (opened: { edge: number; long: number }): boolean => opened.long <= opened.edge && opened.long >= opened.edge - 2;

export class VideoStreams {
  private readonly entries = new Map<string, Entry>();
  private readonly byId = new Map<number, Entry>();
  private readonly surfaces = new WeakMap<HTMLCanvasElement, number>();
  /** which stream each handed-over canvas shows now */
  private readonly bound = new Map<number, number>();
  private worker: WorkerLike | null = null;
  private nextId = 1;
  private nextOpenId = 1;
  private nextSurface = 1;
  /** this machine cannot decode the stream, or the worker would not load: no stream is asked for again */
  private broken = false;

  constructor(private readonly deps: StreamsDeps) {}

  /**
   * A chord on the drive stream of a host's computer, from a control beside the picture (the Windows VM's keys
   * menu): each key down in order, then up in reverse. False when no drive stream of it is live here.
   */
  /** Opens a live stream again at what its places want now: a whole screen's Sharper changed. */
  reopen(host: string, key: string): void {
    const entry = this.entries.get(keyOf(host, key));
    if (entry?.wants.size && entry.view.status !== "over") this.open(entry);
  }

  press(host: string, key: string, keys: readonly number[]): boolean {
    const entry = this.entries.get(keyOf(host, key));
    if (!entry?.opened?.drive || entry.view.status !== "live" || !this.worker) return false;
    for (const k of keys) this.post({ t: "input", stream: entry.id, event: { type: "keyDown", key: k } });
    for (const k of [...keys].reverse()) this.post({ t: "input", stream: entry.id, event: { type: "keyUp", key: k } });
    if (keys.length && entry.opened.ready) this.sizeInput(entry);
    return true;
  }

  /** Clears stale drive failure state before Take over flips `drive: true` so `waitForDrive` never reads a prior refusal. */
  prepareDrive(host: string, key: string): void {
    const entry = this.entries.get(keyOf(host, key));
    if (!entry) return;
    // Only mark `drivePending` if no mounted place already wants `drive` (avoids masking an already-settled drive open).
    if (!this.want(entry).drive) {
      entry.driveError = null;
      entry.drivePending = true;
    }
  }

  /** Whether the stream for `(host, key)` is currently live with an active drive channel. */
  driveReady(host: string, key: string): boolean {
    const entry = this.entries.get(keyOf(host, key));
    return !!entry?.opened?.drive && entry.opened.ready && entry.view.status === "live";
  }

  /**
   * Waits until `(host, key)` has a live drive stream ready for input (or settles on a headless non-screen picture, or
   * fails with a plain reason). Used by the Take over state machine so a press never resolves before control works.
   */
  waitForDrive(host: string, key: string, timeoutMs: number): Promise<{ ok: true } | { ok: false; reason: string }> {
    const isScreen = screenEnvOf(key) !== null;
    const startedAt = Date.now();
    const check = (): { ok: true } | { ok: false; reason: string } | null => {
      const entry = this.entries.get(keyOf(host, key));
      if (!entry) return null;
      if (entry.opened?.drive && entry.opened.ready && entry.view.status === "live") return { ok: true };
      if (entry.drivePending) {
        // Pending means a place is about to ask for drive. One that no place holds (it lingers after its last place
        // left), or that only a watching place holds (the thread's Computer section), will never be asked: he holds
        // the wheel on the host and there is no drive stream to wait for, as with no entry at all.
        const waited = Date.now() - startedAt;
        if (waited < (entry.wants.size ? NO_PROMOTION_GRACE_MS : NO_ENTRY_GRACE_MS) || this.want(entry).drive) return null;
        entry.drivePending = false;
        return { ok: true };
      }
      if (entry.driveError) return { ok: false, reason: entry.driveError };
      if (entry.view.status === "over" && !entry.opening && !entry.timer) {
        // Non-screen (headless box browser): giving way to the 4 fps picture is valid and still drivable via preview.
        if (!isScreen && entry.view.face === "picture") return { ok: true };
        if (entry.view.face === "refused") return { ok: false, reason: refusalText(entry.view.reason) };
        if (entry.view.face === "permission") return { ok: false, reason: "Screen Recording is off on that computer." };
        return { ok: false, reason: "The picture did not start." };
      }
      return null;
    };
    const immediate = check();
    if (immediate) return Promise.resolve(immediate);
    return new Promise((resolve) => {
      let done = false;
      let unsub: (() => void) | null = null;
      let poll: ReturnType<typeof setInterval> | null = null;
      const finish = (res: { ok: true } | { ok: false; reason: string }): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (poll) clearInterval(poll);
        unsub?.();
        resolve(res);
      };
      const attach = (): void => {
        const res = check();
        if (res) return finish(res);
        const entry = this.entries.get(keyOf(host, key));
        if (!entry) {
          if (Date.now() - startedAt >= NO_ENTRY_GRACE_MS) finish({ ok: true });
          return;
        }
        if (!unsub) {
          const onChange = (): void => {
            const next = check();
            if (next) finish(next);
          };
          entry.listeners.add(onChange);
          unsub = () => entry.listeners.delete(onChange);
          onChange();
        }
      };
      poll = setInterval(attach, 25);
      const timer = setTimeout(() => {
        const entry = this.entries.get(keyOf(host, key));
        if (!entry) return finish({ ok: true });
        finish({ ok: false, reason: "The picture did not start in time." });
      }, Math.max(100, timeoutMs));
      attach();
    });
  }

  acquire(host: string, key: string, want: StreamWant): StreamHandle {
    const id = keyOf(host, key);
    let entry = this.entries.get(id);
    if (!entry) {
      entry = { id: this.nextId++, host, key, wants: new Map(), view: { status: "opening" }, opened: null, size: { places: new Map(), room: null, since: 0, asked: null, inputs: 0 }, tries: 0, round: 0, openId: 0, opening: false, driveError: null, drivePending: false, listeners: new Set(), counts: new Set(), reading: null, readings: new Set(), cursor: null, cursors: new Set(), clicks: new Set(), timer: null, linger: null, shrink: null, offs: [] };
      this.entries.set(id, entry);
      this.byId.set(entry.id, entry);
    }
    const mine = entry;
    const token = {};
    let currentWant = want;
    if (mine.linger) clearTimeout(mine.linger);
    mine.linger = null;
    // new, or kept with nobody showing it and over since: a place that shows it now is a reason to ask again
    const fresh = mine.wants.size === 0 && (mine.round === 0 || mine.view.status === "over");
    mine.wants.set(token, currentWant);
    if (!currentWant.drive && !this.want(mine).drive) this.resetSizeAsk(mine);
    if (fresh) {
      mine.tries = 0;
      this.open(mine);
    } else this.grown(mine);
    let released = false;
    return {
      view: () => mine.view,
      subscribe: (fn) => (mine.listeners.add(fn), () => void mine.listeners.delete(fn)),
      show: (canvas) => this.show(mine, canvas),
      onCount: (fn) => (mine.counts.add(fn), () => void mine.counts.delete(fn)),
      reading: () => mine.reading,
      onReading: (fn) => (mine.readings.add(fn), () => void mine.readings.delete(fn)),
      cursor: () => (currentWant.drive ? mine.cursor : null),
      onCursor: (fn) => {
        const wrapped = (shape: CursorShape | null): void => {
          if (currentWant.drive || shape === null) fn(currentWant.drive ? shape : null);
        };
        mine.cursors.add(wrapped);
        return () => void mine.cursors.delete(wrapped);
      },
      onClick: (fn) => (mine.clicks.add(fn), () => void mine.clicks.delete(fn)),
      input: (event) => {
        if (!mine.opened?.drive || mine.view.status !== "live" || !this.worker) return;
        this.post({ t: "input", stream: mine.id, event });
        if (!currentWant.drive || !mine.opened.ready || event.type === "releaseAll") return;
        const place = mine.size.places.get(token);
        if (place && token !== mine.size.place) {
          // Several canvases can show the same stream. Input chooses which room sizes it.
          mine.size.places.delete(token);
          mine.size.places.set(token, place);
          this.sizeRoom(mine);
        }
        this.sizeInput(mine);
      },
      setGuestSize: (ask) => {
        if (released || !currentWant.drive) return;
        if (ask) mine.size.places.set(token, ask);
        else if (!mine.size.places.delete(token)) return;
        this.sizeRoom(mine);
      },
      paste: async (text) => {
        const stream = mine.opened;
        if (!stream?.drive || !text) return;
        await this.deps.link(mine.host)?.request("video.paste", { stream: stream.stream, text });
      },
      copy: async () => {
        const stream = mine.opened;
        if (!stream?.drive) return null;
        const answer = await this.deps.link(mine.host)?.request<VideoCopyAnswer>("video.copy", { stream: stream.stream });
        return answer?.text ?? null;
      },
      update: (nextWant) => {
        if (released || this.entries.get(id) !== mine) return;
        const wasDrive = !!currentWant.drive;
        currentWant = nextWant;
        mine.wants.set(token, currentWant);
        if (wasDrive && !currentWant.drive) {
          if (mine.size.places.delete(token)) this.sizeRoom(mine);
          if (!this.want(mine).drive) {
            this.resetSizeAsk(mine);
            if (mine.opened?.drive) {
              mine.opened.drive = false;
              this.setCursor(mine, null);
              this.post({ t: "watch", stream: mine.id });
            }
          }
        }
        if (currentWant.drive && !wasDrive) {
          mine.driveError = null;
          mine.drivePending = false;
          mine.tries = 0;
          // On a fresh Take over rising edge, reopen even a previously refused/over entry so one earlier refusal never sticks.
          if (mine.view.status === "over" && !this.broken) {
            this.open(mine);
            return;
          }
        }
        this.grown(mine);
      },
      retry: () => {
        if (mine.view.status !== "over" || this.entries.get(id) !== mine) return;
        mine.driveError = null;
        mine.tries = 0;
        this.open(mine);
      },
      release: () => {
        if (released) return;
        released = true;
        mine.wants.delete(token);
        // nobody drives it from here any more: the host has made it a watch stream, and the next driver asks for a new one
        if (mine.opened?.drive && !this.want(mine).drive) {
          mine.opened.drive = false;
          this.setCursor(mine, null);
          this.post({ t: "watch", stream: mine.id });
        }
        if (mine.size.places.delete(token)) this.sizeRoom(mine);
        if (mine.wants.size && this.entries.get(id) === mine) this.shrunk(mine);
        if (mine.wants.size || this.entries.get(id) !== mine) return;
        mine.linger = setTimeout(() => this.drop(mine), lingerOf(mine.key));
      },
    };
  }

  /** Forget the last ask after handing back, so the next Take over asks for its starting room. */
  private resetSizeAsk(entry: Entry): void {
    entry.size.asked = null;
    entry.size.elsewhere = entry.size.retryAt = undefined;
  }

  private sizeRoom(entry: Entry): void {
    const size = entry.size;
    const last = [...size.places].at(-1);
    const room = last?.[1] ?? null;
    const was = size.room;
    size.place = last?.[0];
    size.room = room;
    if (was && room && sameSize(was, room)) return;
    size.since = Date.now();
    this.queueSize(entry);
  }

  private sizeInput(entry: Entry): void {
    const size = entry.size;
    size.inputs++;
    if (size.elsewhere === undefined || size.retryAt !== undefined) return;
    // Input travels through the worker on the video socket. Give it time to reach the host before the RPC.
    size.retryAt = Date.now() + SIZE_REST_MS;
    this.queueSize(entry);
  }

  private queueSize(entry: Entry): void {
    const size = entry.size;
    clearTimeout(size.timer);
    size.timer = undefined;
    const { room, asked, since, retryAt } = size;
    const opened = entry.opened;
    if (this.broken || !room || !opened?.drive || !opened.ready || size.pending || size.unsupported) return;
    if (size.elsewhere !== undefined && retryAt === undefined) return;
    const previous = retryAt === undefined && asked && sameSetting(asked, room) ? asked : null;
    const rest = room.mode === "fit" ? SIZE_REST_MS : 0;
    if (room.mode === "fit" ? !sizeAskDue(previous, room, rest) : previous && sameSize(previous, room)) return;
    const at = Math.max(since + rest, retryAt ?? 0);
    size.timer = setTimeout(() => {
      size.timer = undefined;
      const ask = size.room;
      const link = this.deps.link(entry.host);
      if (!ask || !link?.transport) return;
      const sentAfter = size.inputs;
      size.asked = ask;
      size.elsewhere = size.retryAt = undefined;
      size.pending = true;
      void link.request<VideoSizeAnswer>("video.size", { stream: opened.stream, ...ask } satisfies VideoSizeParams).then((answer) => {
        if (answer.ok) return;
        if (answer.reason === "unsupported") size.unsupported = true;
        if (answer.reason === "elsewhere" && size.asked === ask) {
          size.elsewhere = true;
          if (size.inputs > sentAfter) size.retryAt = Date.now() + SIZE_REST_MS;
        }
      }).catch(() => undefined).finally(() => {
        size.pending = undefined;
        this.queueSize(entry);
      });
    }, Math.max(0, at - Date.now()));
  }

  private want(entry: Entry): StreamWant {
    let edge = VIDEO_MIN_EDGE;
    let take = false;
    let drive = false;
    for (const w of entry.wants.values()) {
      edge = Math.max(edge, w.edge);
      take ||= w.take;
      drive ||= !!w.drive;
    }
    return { edge, take, drive };
  }

  /** A place joined a stream that is there already: it is opened again only when that gets the place more than it has. */
  private grown(entry: Entry): void {
    const want = this.want(entry);
    const opened = entry.opened;
    if (entry.view.status === "over") {
      // refused as busy when nobody asked to take the display, or transitioning into a Take over drive stream
      if (!this.broken && ((entry.view.face === "picture" && want.take && !(opened?.take ?? false)) || (want.drive && !(opened?.drive ?? false) && entry.view.face !== "refused" && entry.view.face !== "permission"))) this.open(entry);
      return;
    }
    // he took over: a watch stream is never turned into one that takes input, so a new one is asked for
    if (opened && want.drive && !opened.drive) return this.open(entry);
    // larger only when the edge we asked for is what held the picture down: the box's page comes at one size whatever is asked
    if (opened && want.edge > opened.edge * REGROW && heldDown(opened)) return this.open(entry);
    this.shrunk(entry);
  }

  /** Every place shows it far smaller than it was opened at: once that has held SHRINK_QUIET_MS, it is opened again at their size. */
  private shrunk(entry: Entry): void {
    const small = (): boolean => {
      const opened = entry.opened;
      return !!opened && entry.view.status !== "over" && heldDown(opened) && this.want(entry).edge < opened.edge * SHRINK;
    };
    if (!small()) {
      if (entry.shrink) clearTimeout(entry.shrink);
      entry.shrink = null;
      return;
    }
    entry.shrink ??= setTimeout(() => {
      entry.shrink = null;
      if (small() && entry.wants.size && this.entries.get(keyOf(entry.host, entry.key)) === entry) this.open(entry);
    }, SHRINK_QUIET_MS);
  }

  private set(entry: Entry, view: StreamView): void {
    // a whole screen has no 4 fps picture and no kept one: where another stream would give way, it stopped, with Retry
    if (view.status === "over" && (view.face === "picture" || view.face === "kept") && screenEnvOf(entry.key)) view = { status: "over", face: "stopped", retry: true };
    entry.view = view;
    // a whole screen's stream that ended (his Stop there, its switch off, the link gone) ends his drive of it from here
    if (view.status === "over") dropScreenDrive(entry.key);
    if (view.status === "over" && entry.reading) this.setReading(entry, null);
    for (const fn of [...entry.listeners]) fn();
  }

  private setReading(entry: Entry, reading: StreamReading | null): void {
    entry.reading = reading;
    for (const fn of [...entry.readings]) fn(reading);
  }

  private setCursor(entry: Entry, shape: CursorShape | null): void {
    if (entry.cursor === shape) return;
    entry.cursor = shape;
    for (const fn of [...entry.cursors]) fn(shape);
  }

  private open(entry: Entry, opts: { replaceLive?: boolean } = {}): void {
    const replaceLive = opts.replaceLive ?? true;
    this.setCursor(entry, null);
    const round = ++entry.round;
    entry.opening = true;
    entry.driveError = null;
    entry.drivePending = false;
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.shrink) clearTimeout(entry.shrink);
    clearTimeout(entry.size.timer);
    entry.timer = entry.shrink = null;
    const link = this.broken ? null : this.deps.link(entry.host);
    const rpcUrl = link?.transport?.url;
    if (!link || !rpcUrl) {
      entry.opening = false;
      return this.set(entry, { status: "over", face: "picture" });
    }
    if (!entry.offs.length) {
      entry.offs.push(
        link.onPush((push) => {
          if (push.push !== "computer-click" || push.preview !== entry.opened?.stream || push.width <= 0 || push.height <= 0) return;
          for (const fn of [...entry.clicks]) fn(push.at[0] / push.width, push.at[1] / push.height);
        }),
        // the stream went with the socket that asked for it: a new socket asks again
        link.onOpen(() => {
          if (!entry.wants.size || this.broken) return;
          entry.tries = 0;
          this.open(entry, { replaceLive: false });
        }),
      );
    }
    // Make-before-break on live swaps (watch->drive, Sharper, resize) keeps the existing stream & capture warm so
    // its `video.close` (4100) can never race ahead and kill this open; when reopening an already-closed socket,
    // close the old server stream up front to free its engine slot immediately.
    let prev = entry.opened;
    if (!replaceLive && prev) {
      entry.opened = null;
      void link.request("video.close", { stream: prev.stream }).catch(() => undefined);
      prev = null;
    }
    if (entry.view.status === "over") this.set(entry, { status: "opening" });
    const want = this.want(entry);
    const askParams = {
      threadId: entry.key,
      ...(entry.key.startsWith("vm:") || screenEnvOf(entry.key) ? { computer: entry.key } : {}),
      maxEdge: Math.max(VIDEO_MIN_EDGE, screenAskEdge(entry.key, want.edge)),
      ...(want.take ? { take: true } : {}),
      ...(want.drive ? { drive: true } : {}),
      accepts: want.drive ? ["cursor", "pong"] : ["pong"],
    };
    const closePrev = (superseded: { stream: string } | null, keepStream?: string): void => {
      if (superseded && superseded.stream !== keepStream) void link.request("video.close", { stream: superseded.stream }).catch(() => undefined);
    };
    /** Detach the worker from any earlier socket before failing/retrying so its closing `4100` cannot corrupt new state. */
    const severPrevWorker = (): void => {
      entry.openId = this.nextOpenId++;
      if (this.worker) this.post({ t: "close", stream: entry.id });
    };
    const requestOpen = async (): Promise<VideoOpenAnswer> => {
      const first = await link.request<VideoOpenAnswer>("video.open", askParams);
      // If all engine slots on the box were full solely because our own previous stream held one, close and await it, then retry once.
      if (!first.ok && first.reason === "busy" && prev && entry.round === round && this.byId.has(entry.id)) {
        const toClose = prev;
        prev = null;
        if (entry.opened === toClose) entry.opened = null;
        severPrevWorker();
        await link.request("video.close", { stream: toClose.stream }).catch(() => undefined);
        await new Promise((r) => setTimeout(r, 40));
        if (entry.round !== round || !this.byId.has(entry.id)) return first;
        return link.request<VideoOpenAnswer>("video.open", askParams);
      }
      return first;
    };
    void requestOpen()
      .then((answer) => {
        if (entry.round !== round || !this.byId.has(entry.id)) {
          if (answer.ok) void link.request("video.close", { stream: answer.stream }).catch(() => undefined);
          return;
        }
        entry.opening = false;
        entry.drivePending = false;
        // a refusal gives way to the picture, which says what there is to say (Screen Recording off, no window); a whole
        // screen has none, so its reason is kept for the words (`screenRefusedWords`)
        if (!answer.ok) {
          if (prev) severPrevWorker();
          if (entry.opened === prev) entry.opened = null;
          closePrev(prev);
          // only a whole screen's refusal ends his Take over: any other computer gives way to its picture, which
          // still takes his input (`waitForDrive` counts that as driving)
          if (want.drive && screenEnvOf(entry.key)) entry.driveError = refusalText(answer.reason);
          return this.set(entry, screenEnvOf(entry.key) ? { status: "over", face: "refused", reason: answer.reason } : { status: "over", face: "picture" });
        }
        // asked to drive, opened to watch: his Take over of that screen ended there, so this window stops saying he drives,
        // and its bar says it ended rather than going back to Take over with no word
        if (want.drive && answer.drive === false) {
          entry.driveError = SCREEN_DRIVE_ENDED;
          dropScreenDrive(entry.key);
          const env = screenEnvOf(entry.key);
          if (env) setScreenRefused(env, SCREEN_DRIVE_ENDED);
        }
        const drives = this.want(entry).drive;
        const drive = !!want.drive && !!drives && answer.drive !== false;
        const openId = this.nextOpenId++;
        entry.openId = openId;
        entry.opened = { stream: answer.stream, edge: want.edge, take: want.take, drive, long: Math.max(answer.width, answer.height), ready: false };
        if (!want.drive && drives) {
          closePrev(prev, answer.stream);
          return this.open(entry);
        }
        if (entry.view.status === "opening") this.set(entry, { status: "opening", width: answer.width, height: answer.height });
        this.post({ t: "open", stream: entry.id, openId, url: streamUrl(rpcUrl, answer.stream, answer.ticket), ...(drive ? { drive: true } : {}) });
        // Close the superseded server stream only AFTER the worker has switched to `openId`.
        closePrev(prev, answer.stream);
      })
      .catch((err: unknown) => {
        if (entry.round !== round || !this.byId.has(entry.id)) return;
        entry.opening = false;
        entry.drivePending = false;
        const msg = err instanceof Error ? err.message : String(err);
        const explicitRefusal = /^(forbidden|refused):/i.test(msg);
        const transient = !explicitRefusal && /unavailable:|did not answer|timed out|no answer|not connected|connection closed|socket closed/i.test(msg);
        if (transient && entry.tries < VIDEO_RETRIES && entry.wants.size) {
          // Sever any old worker socket before scheduling a retry so its close cannot cancel `entry.timer` or drop drive.
          if (prev) {
            severPrevWorker();
            if (entry.opened === prev) entry.opened = null;
            closePrev(prev);
            prev = null;
          }
          const delay = want.drive ? Math.min(250 * (entry.tries + 1), 1000) : RETRY_DELAYS_MS[Math.min(entry.tries, RETRY_DELAYS_MS.length - 1)];
          entry.tries++;
          const retryRound = ++entry.round;
          entry.timer = setTimeout(() => {
            entry.timer = null;
            if (entry.round === retryRound && entry.wants.size) this.open(entry);
          }, delay);
          return;
        }
        if (prev) severPrevWorker();
        if (entry.opened === prev) entry.opened = null;
        closePrev(prev);
        // as with a refused answer: a failed open ends his Take over only on a whole screen, or when the host said he
        // may not; any other computer gives way to its picture, which still takes his input
        if (want.drive && (explicitRefusal || screenEnvOf(entry.key))) {
          entry.driveError = explicitRefusal ? msg.replace(/^(forbidden|refused):\s*/i, "").trim() || "The computer refused the stream." : "The computer did not answer.";
        }
        // the computer tried to capture its screen and could not: the plate says that, with Retry, so the bar says only what
        // became of his Take over (true still once Retry brings the picture back)
        if (screenEnvOf(entry.key) && msg === `refused: ${SCREEN_FAILED}`) {
          if (want.drive) entry.driveError = SCREEN_DRIVE_FAILED;
          return this.set(entry, { status: "over", face: "refused", reason: "failed" });
        }
        // a host that does not know the call, or a socket that dropped: the picture says which
        this.set(entry, { status: "over", face: "picture" });
      });
  }

  private drop(entry: Entry): void {
    if (entry.wants.size) return;
    this.entries.delete(keyOf(entry.host, entry.key));
    this.byId.delete(entry.id);
    entry.round++;
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.shrink) clearTimeout(entry.shrink);
    clearTimeout(entry.size.timer);
    for (const off of entry.offs.splice(0)) off();
    for (const [surface, stream] of this.bound) if (stream === entry.id) this.bound.delete(surface);
    if (this.worker) this.post({ t: "close", stream: entry.id });
    const opened = entry.opened;
    entry.opened = null;
    if (opened) void this.deps.link(entry.host)?.request("video.close", { stream: opened.stream }).catch(() => undefined);
  }

  private show(entry: Entry, canvas: HTMLCanvasElement): () => void {
    let surface = this.surfaces.get(canvas);
    if (surface === undefined) {
      const offscreen = this.deps.offscreen(canvas);
      if (!offscreen) return () => undefined;
      const made = this.nextSurface++;
      surface = made;
      this.surfaces.set(canvas, made);
      this.post({ t: "surface", surface: made, canvas: offscreen }, [offscreen]);
      this.deps.collected?.(canvas, () => {
        this.bound.delete(made);
        if (this.worker) this.post({ t: "forget", surface: made });
      });
    }
    const id = surface;
    this.bound.set(id, entry.id);
    this.post({ t: "bind", surface: id, stream: entry.id });
    return () => {
      // another stream may have taken the canvas since
      if (this.bound.get(id) !== entry.id) return;
      this.bound.delete(id);
      this.post({ t: "bind", surface: id, stream: null });
    };
  }

  private post(message: ToWorker, transfer?: Transferable[]): void {
    if (!this.worker) {
      try {
        const worker = this.deps.worker();
        worker.onmessage = (event) => this.heard(event.data);
        worker.onerror = () => this.fail();
        this.worker = worker;
      } catch {
        return this.fail();
      }
    }
    this.worker.postMessage(message, transfer);
  }

  /** No video in this window from here on: every stream gives way to the picture. */
  private fail(): void {
    this.broken = true;
    for (const entry of this.entries.values()) {
      entry.round++;
      if (entry.timer) clearTimeout(entry.timer);
      clearTimeout(entry.size.timer);
      this.set(entry, { status: "over", face: "picture" });
    }
  }

  private heard(message: FromWorker): void {
    const entry = this.byId.get(message.stream);
    if (!entry) return;
    // Ignore stale messages from a superseded socket after a make-before-break swap.
    if (message.openId !== undefined && message.openId !== entry.openId) return;
    if (message.t === "cursor") {
      if (entry.opened?.drive) this.setCursor(entry, message.shape);
      return;
    }
    if (message.t === "drawn") {
      if (entry.opened && !entry.opened.ready) {
        entry.opened.ready = true;
        this.queueSize(entry);
      }
      entry.tries = 0;
      return this.set(entry, { status: "live", width: message.width, height: message.height });
    }
    if (message.t === "reading") {
      if (entry.opened?.ready) this.setReading(entry, message.reading);
      return;
    }
    if (message.t === "count") {
      for (const fn of [...entry.counts]) fn(message.frames, message.fps);
      return;
    }
    // A previous socket closing while its replacement `video.open` is already in flight must not abort the swap.
    if (entry.opening) return;
    this.setCursor(entry, null);
    if (message.fault === "unsupported") return this.fail();
    if (entry.opened) entry.opened.ready = false;
    if (entry.reading && message.link && entry.reading.link !== message.link) this.setReading(entry, { ...entry.reading, link: message.link });
    clearTimeout(entry.size.timer);
    const next = afterClose(message.code, message.fault, entry.tries);
    if (next.then === "over") {
      entry.round++;
      return this.set(entry, { status: "over", face: next.face, ...(next.retry ? { retry: true as const } : {}) });
    }
    // the last frame stays on the canvases while the stream is opened again
    if (!next.keepTries) entry.tries++;
    if (!next.delayMs && entry.wants.size) return this.open(entry, { replaceLive: false });
    const round = ++entry.round;
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (entry.round === round && entry.wants.size) this.open(entry, { replaceLive: false });
    }, next.delayMs);
  }
}

const gone = typeof FinalizationRegistry !== "undefined" ? new FinalizationRegistry<() => void>((fn) => fn()) : null;

/** The window's streams. */
export const videoStreams = new VideoStreams({
  link: (host) => registry.link(host) ?? null,
  worker: () => new Worker(new URL("./video.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike,
  offscreen: (canvas) => {
    try {
      return canvas.transferControlToOffscreen();
    } catch {
      // drawn on already, or handed over by something else
      return null;
    }
  },
  collected: (canvas, fn) => gone?.register(canvas, fn),
});

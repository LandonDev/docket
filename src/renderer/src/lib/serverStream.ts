import type { ServerTerminal, StreamOpenAnswer, TerminalDriver } from "@shared/contract-servers";
import { OutputLine, Turns } from "@shared/servers/turns";
import { decodeFrame, encodeFrame, newOutput, SERVER_STREAM_PATH, SERVER_STREAM_PROTOCOL, STREAM_ACK_EVERY, type StreamEnd, type StreamFrame } from "@shared/servers/wire";
import { serversErrorOf } from "@shared/servers/words";

/**
 * The window's end of a terminal on a server (docs/agents/servers.md "4. Terminal stream"): its own socket, opened again
 * by itself when it drops; output that joins the screen with no gap and nothing twice; the count of what was drawn, sent
 * back; and who drives. It names no DOM, so the rules run under test. `ServerTerminal.tsx` gives it an xterm to write to
 * while it is on screen, and takes it away when it is not: then what comes is kept, up to a limit, and drawn by nobody.
 */

/** What a stream writes to while its terminal is on screen: xterm's own two calls. */
export interface TerminalSink {
  write(bytes: Uint8Array, done: () => void): void;
  resize(cols: number, rows: number): void;
}

export type TerminalStatus =
  | { at: "opening" }
  | { at: "live" }
  /** the link dropped: the last screen stays, and it is asked for again */
  | { at: "again" }
  | { at: "ended"; end: StreamEnd }
  /** it did not open and will not by itself */
  | { at: "refused"; words: string };

export interface TerminalView {
  status: TerminalStatus;
  /** this window has the keyboard */
  mine: boolean;
  driver: TerminalDriver | null;
  /** nobody has it, and this window is about to: no Take over is offered for that moment */
  taking: boolean;
  /** the terminal's size, its driver's; null before the first screen */
  size: { cols: number; rows: number } | null;
}

/** How a shell ended, in his words. */
export const endWords = (end: StreamEnd): string => end.words ?? (end.code ? `The shell ended with code ${end.code}.` : "The shell ended.");

export interface StreamSocket {
  binaryType: string;
  readonly readyState: number;
  send(data: Uint8Array): void;
  close(code?: number): void;
  onopen: unknown;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: unknown;
}
export interface TerminalLink {
  readonly transport: { url: string } | null;
  request<T>(method: string, params?: unknown): Promise<T>;
  onOpen(fn: () => void): () => void;
}
export interface TerminalStreamDeps {
  link(): TerminalLink | null;
  socket(url: string, protocols: string[]): StreamSocket;
  /** the computer this window runs on and its own host's address, for a server that computer reaches itself */
  near?(): { env: string; url: string } | null;
  now?(): number;
  turns?: Turns;
}

const OPEN = 1;
/** Between tries, by how many failed in a row. The first is at once. */
const AGAIN_MS = [0, 500, 1_000, 2_000, 4_000, 8_000] as const;
/** A screen that shows nothing new for this long is asked whether it is still there. */
const BEAT_MS = 5_000;
const HIDDEN_BEAT_MS = 30_000;
/** After a sleep, or when the computer's link came back, the answer must come this fast. */
const PROMPT_MS = 1_500;
/** Drawn bytes are told this late at most. */
const ACK_MS = 100;
/** Kept for a terminal nobody sees; past it the screen is asked for whole when it shows. */
const HELD_MAX = 256 * 1024;
/** What he types while the link is down goes when it is back, unless it is older or longer than this. */
const TYPED_MS = 5_000;
const TYPED_MAX = 4 * 1024;
/** A paste goes in pieces, so a key after it is not behind one great message. */
const INPUT_PIECE = 32 * 1024;

/** The computer the server is reached from is away: a terminal that was open there is waited for. */
const AWAY: ReadonlySet<string> = new Set(["unreachable", "dropped", "timed-out"]);

const text = new TextEncoder();
/** A full reset and the new screen in one bite, and nothing painted until it is whole: no blank frame between. */
const BEFORE_SCREEN = "\x1bc\x1b[?2026h";
const AFTER_SCREEN = "\x1b[?2026l";

/** The window's terminals take turns with each other; the one he types in waits for none of them. */
const windowTurns = new Turns(2);

export function streamAddress(rpcUrl: string, stream: string, ticket: string): string {
  const url = new URL(rpcUrl);
  url.pathname = `${SERVER_STREAM_PATH}${encodeURIComponent(stream)}`;
  url.search = "";
  url.searchParams.set("ticket", ticket);
  return url.toString();
}

export class TerminalStream {
  private view: TerminalView;
  private readonly listeners = new Set<() => void>();
  private socket: StreamSocket | null = null;
  /** the stream's id at the service, and the one it had before the link dropped */
  private stream: string | null = null;
  private before: string | null = null;
  /** moves with every open: an answer to an older one is dropped */
  private round = 0;
  private tries = 0;
  private closed = false;
  /** the straight road did not open once: this terminal comes through home */
  private notNear = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private beat: ReturnType<typeof setTimeout> | null = null;
  private asked = 0;
  private answered = 0;
  private offLink: (() => void) | null = null;

  private sink: TerminalSink | null = null;
  private line: OutputLine | null = null;
  private focused = false;
  /** every byte before this is here */
  private have = 0;
  /** every byte before this is on the screen, and how much of that the service was told */
  private drawn = 0;
  private told = 0;
  private ackTimer: ReturnType<typeof setTimeout> | null = null;
  /** a whole screen is on its way into the xterm: what it parses counts as nothing until that is done */
  private painting = false;
  /** the xterm lacks something only a new screen gives it */
  private stale = true;
  private held: Uint8Array[] = [];
  private heldSize = 0;
  private typed: { bytes: Uint8Array[]; size: number; since: number } | null = null;
  /** this socket's service has said who drives: until then his keys wait, in the order he pressed them */
  private known = false;
  private readonly grabs = new Set<() => void>();
  private wanted: { cols: number; rows: number } | null = null;

  constructor(
    private readonly o: { terminalId: string; /** takes the keyboard when nobody has it */ drive: boolean },
    private readonly deps: TerminalStreamDeps,
  ) {
    this.view = { status: { at: "opening" }, mine: false, driver: null, taking: o.drive, size: null };
    void this.open();
  }

  read = (): TerminalView => this.view;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  // ── the screen ──────────────────────────────────────────────────────────

  /** Its xterm is on screen. `blank`: it holds nothing of this terminal yet. */
  show(sink: TerminalSink, blank: boolean): void {
    this.sink = sink;
    if (blank || !this.line) {
      this.line?.close();
      this.line = new OutputLine(this.turns, (b, done) => this.write(b, done), (n) => this.parsed(n));
      this.stale ||= blank;
    }
    this.line.first = this.focused;
    if (this.stale) this.redraw();
    else for (const bytes of this.held.splice(0)) this.line.push(bytes);
    this.dropHeld();
    this.pulse();
  }

  /** Nobody sees it: nothing is parsed from here on. `gone`: its xterm is no more. */
  hide(gone: boolean): void {
    if (gone) {
      this.line?.close();
      this.line = null;
      this.stale = true;
    }
    this.sink = null;
    this.pulse();
  }

  focus(on: boolean): void {
    this.focused = on;
    if (this.line) this.line.first = on;
  }

  private get turns(): Turns {
    return this.deps.turns ?? windowTurns;
  }

  private write(bytes: Uint8Array, done: () => void): void {
    if (this.sink) return this.sink.write(bytes, done);
    // hidden with a little still in line: it is asked for whole when it shows
    this.stale = true;
    done();
  }

  private redraw(): void {
    this.dropHeld();
    this.stale = true;
    this.say({ type: "redraw" });
  }
  private dropHeld(): void {
    this.held = [];
    this.heldSize = 0;
  }

  private screen(f: Extract<StreamFrame, { type: "screen" }>): void {
    this.set({ size: { cols: f.cols, rows: f.rows } });
    // back after a drop, with everything that screen stands for already here: his place in it and his selection stay
    if (!this.stale && f.seq <= this.have) return this.resized(f.cols, f.rows);
    this.have = f.seq;
    this.dropHeld();
    if (!this.sink || !this.line) {
      this.stale = true;
      return;
    }
    this.stale = false;
    this.painting = true;
    this.line.clear();
    this.line.mark(() => this.sink?.resize(f.cols, f.rows));
    this.line.push(text.encode(BEFORE_SCREEN + f.codes + AFTER_SCREEN));
    this.line.mark(() => {
      this.painting = false;
      this.drawn = f.seq;
      this.told = Math.min(this.told, f.seq);
      this.ack();
    });
  }

  /** In its place among the bytes; one that comes while nobody looks is in the screen asked for next. */
  private resized(cols: number, rows: number): void {
    if (!this.sink || !this.line) this.stale = true;
    else if (!this.stale) this.line.mark(() => (this.sink ? this.sink.resize(cols, rows) : (this.stale = true)));
  }

  private output(f: Extract<StreamFrame, { type: "output" }>): void {
    const got = newOutput(this.have, f);
    if (got === null) return;
    if (got === "gap") {
      if (this.sink) this.redraw();
      this.stale = true;
      return;
    }
    this.have = got.have;
    if (this.sink && this.line && !this.stale) return this.line.push(got.bytes);
    if (this.stale) return;
    this.held.push(got.bytes);
    this.heldSize += got.bytes.length;
    if (this.heldSize > HELD_MAX) {
      this.dropHeld();
      this.stale = true;
    }
  }

  private parsed(bytes: number): void {
    if (this.painting) return;
    this.drawn += bytes;
    if (this.drawn - this.told >= STREAM_ACK_EVERY) this.ack();
    else this.ackTimer ??= setTimeout(() => this.ack(), ACK_MS);
  }
  private ack(): void {
    if (this.ackTimer) clearTimeout(this.ackTimer);
    this.ackTimer = null;
    if (this.closed || this.stale) return;
    this.told = this.drawn;
    this.say({ type: "ack", upTo: this.drawn });
  }

  // ── his keys ────────────────────────────────────────────────────────────

  /** At once, on the terminal's own socket. A watcher's go nowhere: neither from here nor past the service. */
  type(data: string | Uint8Array): void {
    const bytes = typeof data === "string" ? text.encode(data) : data;
    const { at } = this.view.status;
    if (this.known && this.socket?.readyState === OPEN) {
      if (!this.view.mine) return;
      this.turns.typed();
      return this.input(bytes);
    }
    if (at === "ended" || at === "refused") return;
    const now = this.now();
    if (!this.typed || now - this.typed.since > TYPED_MS) this.typed = { bytes: [], size: 0, since: now };
    if (this.typed.size + bytes.length > TYPED_MAX) return;
    this.typed.bytes.push(bytes);
    this.typed.size += bytes.length;
  }
  private input(bytes: Uint8Array): void {
    for (let at = 0; at < bytes.length; at += INPUT_PIECE) this.say({ type: "input", bytes: bytes.subarray(at, at + INPUT_PIECE) });
  }

  /** The room this window has. Only the driver's shapes the terminal; it is remembered for when he takes over. */
  fit(cols: number, rows: number): void {
    this.wanted = { cols, rows };
    const { mine, size } = this.view;
    if (mine && (size?.cols !== cols || size.rows !== rows)) this.say({ type: "resize", cols, rows });
  }

  /** His press on Take over puts the caret in the terminal, wherever the press stands. */
  onTaken(fn: () => void): () => void {
    this.grabs.add(fn);
    return () => void this.grabs.delete(fn);
  }
  async press(take: boolean): Promise<void> {
    await this.drive(take);
    if (take) for (const fn of [...this.grabs]) fn();
  }

  /** Take over, or Hand back. */
  async drive(take: boolean): Promise<void> {
    const link = this.deps.link();
    if (!link || !this.stream) return;
    const t = await link.request<ServerTerminal>("servers.terminal.drive", { terminalId: this.o.terminalId, stream: this.stream, take });
    this.driven(t.driver?.who === "owner" && t.driver.stream === this.stream, t.driver);
  }

  private driven(mine: boolean, driver: TerminalDriver | null): void {
    // the keyboard this window had before its link dropped, held by a socket that is gone; or nobody's
    const left = driver?.who === "owner" && driver.stream === this.before;
    if (!mine && (left || (!driver && this.o.drive))) {
      this.before = null;
      this.known = false;
      this.set({ taking: true });
      void this.drive(true).catch(() => this.settled(false, driver));
      return;
    }
    this.settled(mine, driver);
  }
  private settled(mine: boolean, driver: TerminalDriver | null): void {
    const was = this.view.mine;
    this.known = true;
    this.set({ mine, driver, taking: false });
    if (mine) {
      this.before = null;
      if (!was && this.wanted) this.fit(this.wanted.cols, this.wanted.rows);
      const typed = this.typed;
      this.typed = null;
      if (typed && this.now() - typed.since <= TYPED_MS) for (const bytes of typed.bytes) this.input(bytes);
      return;
    }
    this.typed = null;
  }

  // ── the socket ──────────────────────────────────────────────────────────

  /** Asked again after a refusal, or now instead of after the wait. */
  retry(): void {
    if (this.closed || this.view.status.at === "live") return;
    this.tries = 0;
    this.set({ status: { at: this.view.size ? "again" : "opening" } });
    void this.open();
  }

  /** The computer woke, or its link came back: a socket that does not answer at once is given up. */
  check(): void {
    if (this.view.status.at === "live") this.ping(PROMPT_MS);
    else if (this.timer) this.retry();
  }

  close(): void {
    this.closed = true;
    this.round++;
    this.offLink?.();
    for (const t of [this.timer, this.beat, this.ackTimer]) if (t) clearTimeout(t);
    this.line?.close();
    this.sink = null;
    this.leave();
    this.listeners.clear();
    this.grabs.clear();
  }

  private async open(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const round = ++this.round;
    this.leave();
    const link = this.deps.link();
    this.offLink?.();
    this.offLink = link?.onOpen(() => this.check()) ?? null;
    const url = link?.transport?.url;
    if (!link || !url) return this.later();
    const near = this.notNear ? null : (this.deps.near?.() ?? null);
    let answer: StreamOpenAnswer;
    try {
      answer = await link.request<StreamOpenAnswer>("servers.terminal.attach", { terminalId: this.o.terminalId, drive: this.o.drive || this.view.mine, ...(near ? { near: near.env } : {}) });
    } catch (err) {
      if (round !== this.round) return;
      const said = err instanceof Error ? err.message : String(err);
      const own = serversErrorOf(said);
      if (own?.code === "ended") return this.set({ status: { at: "ended", end: { code: null, error: null, words: null } }, mine: false });
      // a link that dropped, or a service that restarts: neither says anything of the terminal
      if (own ? own.code === "service-away" || (AWAY.has(own.code) && this.view.size !== null) : !/^(forbidden|refused|unknown method)\b/i.test(said)) return this.later();
      return this.set({ status: { at: "refused", words: own?.words ?? "This terminal could not be opened." }, mine: false });
    }
    if (round !== this.round) return;
    if (this.stream && this.view.mine) this.before = this.stream;
    this.stream = answer.stream;
    const straight = near && answer.near;
    const socket = this.deps.socket(straight ? streamAddress(near.url, answer.near!.stream, answer.near!.ticket) : streamAddress(url, answer.stream, answer.ticket), [SERVER_STREAM_PROTOCOL]);
    let came = false;
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    socket.onmessage = (event) => {
      if (round !== this.round || !(event.data instanceof ArrayBuffer)) return;
      const f = decodeFrame(new Uint8Array(event.data));
      came = true;
      if (f) this.heard(f);
    };
    socket.onclose = () => {
      if (straight && !came) this.notNear = true;
      if (round === this.round && this.view.status.at !== "ended") this.later();
    };
    socket.onerror = () => {};
  }

  private heard(f: StreamFrame): void {
    this.answered = this.asked;
    switch (f.type) {
      case "screen": {
        this.tries = 0;
        this.set({ status: { at: "live" } });
        this.screen(f);
        return this.pulse();
      }
      case "output":
        return this.output(f);
      case "size":
        this.set({ size: { cols: f.cols, rows: f.rows } });
        return this.resized(f.cols, f.rows);
      case "driver":
        return this.driven(f.mine, f.driver);
      case "end":
        this.typed = null;
        this.set({ status: { at: "ended", end: f.end }, mine: false, driver: null });
        this.pulse();
    }
  }

  private later(): void {
    if (this.closed) return;
    this.leave();
    if (this.view.status.at !== "opening") this.set({ status: { at: "again" } });
    if (this.beat) clearTimeout(this.beat);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.open();
    }, AGAIN_MS[Math.min(this.tries++, AGAIN_MS.length - 1)]);
  }

  private leave(): void {
    const s = this.socket;
    this.socket = null;
    this.known = false;
    if (!s) return;
    s.onmessage = s.onclose = s.onopen = null;
    s.close();
  }

  /** A half-dead link says nothing: the socket is asked now and then, and one that does not answer is opened again. */
  private pulse(): void {
    if (this.beat) clearTimeout(this.beat);
    this.beat = null;
    if (this.closed || this.view.status.at !== "live") return;
    this.beat = setTimeout(() => this.ping(BEAT_MS), this.sink ? BEAT_MS : HIDDEN_BEAT_MS);
  }
  private ping(within: number): void {
    if (this.beat) clearTimeout(this.beat);
    const nonce = ++this.asked;
    this.say({ type: "ping", nonce });
    this.beat = setTimeout(() => {
      if (this.answered >= nonce) return this.pulse();
      this.round++;
      this.later();
    }, within);
  }

  private say(f: StreamFrame): void {
    if (this.socket?.readyState === OPEN) this.socket.send(encodeFrame(f));
  }
  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
  private set(patch: Partial<TerminalView>): void {
    const next = { ...this.view, ...patch };
    if (JSON.stringify(next) === JSON.stringify(this.view)) return;
    this.view = next;
    for (const fn of [...this.listeners]) fn();
  }
}

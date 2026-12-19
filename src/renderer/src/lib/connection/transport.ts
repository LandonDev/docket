import type { ServerFrame, ServerPush } from "@server/shared/contract";
import type { EventsPage, WireProfile } from "@server/shared/wire";
import { resumeAskOf, type ResumeAsk } from "@server/shared/resumeAsk";
import { PARTS_HELLO, ackText, readPart } from "@server/shared/answerParts";
import { windowText } from "@server/shared/windowProof";
import { kindsOf } from "@server/shared/computerKind";
import { frameRing } from "./frameRing";
import type { CloseReason, Hello } from "./types";

/** What the transport needs from a WebSocket; tests hand in a fake. */
export type SocketLike = {
  readyState: number;
  onopen: (() => void) | null;
  onclose: ((event?: { code?: number; reason?: string }) => void) | null;
  onerror: (() => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
};
export type SocketFactory = (url: string) => SocketLike;

export const HELLO_TIMEOUT_MS = 10_000;
/** How long a resume waits for the page its URL asked for (`given`) before it asks for it: a host that says
 *  `resume.push` sends it right after the hello, so this only bounds one that was lost. */
export const RESUME_PUSH_WAIT_MS = 8_000;

type ResumePush = Extract<ServerPush, { push: "resume" }>;

/** The resume a remote socket's URL asks for (src/shared/resumeAsk.ts). */
function askOfUrl(url: string, profile: WireProfile): ResumeAsk | null {
  if (profile !== "remote") return null;
  try {
    return resumeAskOf(new URL(url).searchParams);
  } catch {
    return null;
  }
}
/** Close codes the server uses when a credential stops being good. */
const UNAUTHORIZED_CODES = new Set([4401, 4403]);

/** An answer later than this marks the link slow (and a load on it). */
export const SLOW_MS = 8_000;

/** How long a request may wait for its answer. */
export type RequestOptions = {
  timeoutMs?: number;
  /** A person's click: the host runs it in its interactive lane (src/main/server/lane.ts). */
  lane?: "ui";
  /** Aborted, the request rejects at once with an AbortError, its answer is dropped, and the host is
   *  told (`request.cancel`): a bulk read leaves its queue or stops; anything else the host refuses. */
  signal?: AbortSignal;
};

/** A request its caller aborted (`RequestOptions.signal`). */
export function abortError(): Error {
  return Object.assign(new Error("aborted"), { name: "AbortError" });
}

/** A request whose answer did not come inside its deadline. */
export class TimeoutError extends Error {
  constructor(
    readonly method: string,
    readonly timeoutMs: number,
  ) {
    super(`${method} timed out after ${Math.round(timeoutMs / 1000)} s`);
    this.name = "TimeoutError";
  }
}

/** The socket was gone when the request went out, or went while it waited. */
export class ConnectionLostError extends Error {
  constructor(message: "not connected" | "connection closed") {
    super(message);
    this.name = "ConnectionLostError";
  }
}

/** The request left this window and its answer never came: a closed socket after the send, or the deadline. A socket
 *  that was down before the send ("not connected") sent nothing. The host may have done it, so the press is not
 *  refused (the phone's `TransportError.mayHaveReached`). */
export const mayHaveReached = (error: unknown): boolean =>
  error instanceof TimeoutError || (error instanceof ConnectionLostError && error.message === "connection closed");

/** The deadline of a read or a send; only these requests' answers can mark a host slow. */
export const READ_TIMEOUT_MS = 30_000;
const LONG_TIMEOUT_MS = 120_000;
/** Searches, git and the doctor walk disks or networks; everything else is a read or a send. */
const LONG_METHOD = /^(search|git|github|doctor)\.|\.search$/;
/** Writes that do real work on the host before they answer: a worktree, a
 *  merge and push, an account round trip, a package install, a thread move. */
const LONG_WRITES: Readonly<Record<string, number>> = {
  // the installer runs up to 30 minutes (binaries.ts INSTALL_LIMIT_MS)
  "providers.update": 31 * 60_000,
  "providers.install": 31 * 60_000,
  // a tool's installer runs up to 15 minutes there (hostTools.ts); gh's sign-in answers once gh printed its code
  "host.tools.install": 16 * 60_000,
  "host.gh.login": LONG_TIMEOUT_MS,
  "session.move": 600_000,
  "session.move.preview": LONG_TIMEOUT_MS,
  "session.create": LONG_TIMEOUT_MS,
  "workspace.create": LONG_TIMEOUT_MS,
  // The host clones one project at a time and replies once for the entire list.
  "project.cloneAll": 120 * 60_000,
  "project.create": LONG_TIMEOUT_MS,
  "project.mergeFrom": LONG_TIMEOUT_MS,
  "project.mergeInto": LONG_TIMEOUT_MS,
  "review.override": LONG_TIMEOUT_MS,
  "lsp.ensure": LONG_TIMEOUT_MS,
  "accounts.refresh": LONG_TIMEOUT_MS,
  "accounts.sync": LONG_TIMEOUT_MS,
  "accounts.setHome": LONG_TIMEOUT_MS,
  // agy is found, started, and checked or signed in on the host before these answer.
  "antigravity.accounts": LONG_TIMEOUT_MS,
  "antigravity.signIn.start": LONG_TIMEOUT_MS,
  "antigravity.signIn.code": LONG_TIMEOUT_MS,
  "antigravity.signOut": LONG_TIMEOUT_MS,
  "resources.remove": LONG_TIMEOUT_MS,
  "batch.archive": LONG_TIMEOUT_MS,
  "remote.environments.add": LONG_TIMEOUT_MS,
  // The box may start ONLYOFFICE before it answers the full editor's page.
  "work.sheets.switch": LONG_TIMEOUT_MS,
  // OneDrive downloads a cloud-only Teams file (up to ten minutes on the host); a copy carries one over the host link.
  "work.office.filesFetch": 660_000,
  "work.office.filesCopy": LONG_TIMEOUT_MS,
  "work.office.filesSearch": LONG_TIMEOUT_MS,
  // A capture copies its files and may start a thread before it answers.
  "work.capture.file": LONG_TIMEOUT_MS,
  // A wake answers once Windows is up (42 s on the owner's box in 1.0.382, past the read's 30 s): the keeper bounds it
  // (a sleep to wait out, then 5 min for Windows), so its answer is the wake's own, success or its true cause.
  "work.winvm.wake": 660_000,
};

/** The deadline a method gets by default: by its name, so an unknown method gets the read's 30 s. */
export function requestTimeoutMs(method: string, params?: unknown): number {
  if (method === "doctor.profile") {
    const seconds = (params as { seconds?: unknown } | undefined)?.seconds;
    if (typeof seconds === "number" && seconds > 0) return (seconds + 5) * 1000;
  }
  return LONG_WRITES[method] ?? (LONG_METHOD.test(method) ? LONG_TIMEOUT_MS : READ_TIMEOUT_MS);
}

export type TransportOptions = {
  socket?: SocketFactory;
  helloTimeoutMs?: number;
};

/** What this window says to be known as his window, and the one address it says it to: this computer's own server
 *  (src/shared/windowProof.ts). Held in memory alone. A socket to any other address never hears it. */
let windowProof: { url: string; secret: string } | null = null;
export function setWindowProof(url: string, secret: string | null): void {
  windowProof = secret ? { url, secret } : null;
}

const defaultSocket: SocketFactory = (url) => new WebSocket(url) as unknown as SocketLike;

/**
 * One socket to one host. `open()` resolves on the `hello` frame, which the
 * server sends first on every socket, so a resolved transport has an
 * identity before any request goes out. Requests correlate by id; pushes
 * stream to `onPush`; `close()` is synchronous and final, and every close,
 * ours or the network's, reaches `onClose` exactly once with its reason.
 */
export class Transport {
  state: "opening" | "open" | "closed" = "opening";
  hello: Hello | null = null;
  closeReason: CloseReason | null = null;
  /** Characters of every frame received, answers and pushes: what a catch-up paces by. */
  bytesIn = 0;
  /** When the last frame arrived (Date.now()); a probe waiting behind a long answer reads it. */
  lastFrameAt = 0;
  private ws: SocketLike | null = null;
  private nextId = 1;
  private pending = new Map<
    string,
    {
      method: string;
      /** A person's press (`lane: "ui"`): the heartbeat waits longer for its answer. */
      press: boolean;
      sentAt: number;
      timeoutMs: number;
      timer: ReturnType<typeof setTimeout>;
      resolve: (v: unknown) => void;
      reject: (e: Error) => void;
    }
  >();
  private answerListeners = new Set<(ms: number, timedOut: boolean, timeoutMs: number) => void>();
  private pushListeners = new Set<(push: ServerPush) => void>();
  private closeListeners = new Set<(reason: CloseReason) => void>();
  private helloWaiters: { resolve: (h: Hello) => void; reject: (e: Error) => void }[] = [];
  private helloTimer: ReturnType<typeof setTimeout> | null = null;
  /** Answers arriving in parts (src/shared/answerParts.ts), by id, and the part chars this socket holds. */
  private parts = new Map<string, { chars: number; bodies: string[] }>();
  private partChars = 0;
  /** The thread this socket's URL asked the host to resume, its page once pushed, and who waits for it. */
  private readonly resumeAsk: ResumeAsk | null;
  private resumed: ResumePush | null = null;
  private resumeClaimed = false;
  private resumeWaiters: ((push: ResumePush | null) => void)[] = [];

  constructor(
    readonly url: string,
    readonly profile: WireProfile,
    private readonly options: TransportOptions = {},
  ) {
    this.resumeAsk = askOfUrl(url, profile);
  }

  /**
   * The page this socket's URL asked for, when it asked for `sessionId` from `afterSeq` and the host pushes it
   * (`resume.push`): it resolves with the page, or null when the host refused it, the socket closed or the wait
   * ran out, and the caller asks as before. Null at once when there is none to wait for. Given once.
   */
  given(sessionId: string, afterSeq: number, waitMs = RESUME_PUSH_WAIT_MS): Promise<EventsPage | null> | null {
    const ask = this.resumeAsk;
    if (!ask || this.resumeClaimed || ask.sessionId !== sessionId || ask.afterSeq !== afterSeq) return null;
    if (this.state !== "open" || !this.hello?.features?.includes("resume.push")) return null;
    this.resumeClaimed = true;
    return new Promise((resolve) => {
      if (this.resumed) return resolve(this.resumed.page ?? null);
      const timer = setTimeout(() => resolve(null), waitMs);
      this.resumeWaiters.push((push) => {
        clearTimeout(timer);
        resolve(push?.page ?? null);
      });
    });
  }

  private settleResume(push: ResumePush | null): void {
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    for (const w of waiters) w(push);
  }

  /** Open the socket and wait for its hello. Rejects with the close reason's message. */
  open(): Promise<Hello> {
    if (this.state === "closed") return Promise.reject(new Error(this.closeReason?.message ?? "closed"));
    if (this.hello) return Promise.resolve(this.hello);
    return new Promise<Hello>((resolve, reject) => {
      this.helloWaiters.push({ resolve, reject });
      if (this.ws) return;
      const ws = (this.options.socket ?? defaultSocket)(this.url);
      this.ws = ws;
      this.helloTimer = setTimeout(
        () => this.close({ kind: "protocol", message: "no hello from the server" }),
        this.options.helloTimeoutMs ?? HELLO_TIMEOUT_MS,
      );
      ws.onopen = null;
      ws.onerror = null; // the close that follows carries the outcome
      ws.onclose = (event) => this.onSocketClose(ws, event);
      ws.onmessage = (e) => this.onMessage(e.data);
    });
  }

  /** One request; it rejects with a TimeoutError past its deadline, and a
   *  reply that comes later is dropped. */
  request<T>(method: string, params?: unknown, options: RequestOptions = {}): Promise<T> {
    if (this.state !== "open" || !this.ws) return Promise.reject(new ConnectionLostError("not connected"));
    const signal = options.signal;
    if (signal?.aborted) return Promise.reject(abortError());
    const id = String(this.nextId++);
    const timeoutMs = options.timeoutMs ?? requestTimeoutMs(method, params);
    return new Promise<T>((resolve, reject) => {
      const abort = (): void => {
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        // An answer arriving in parts for a request no one waits on is dropped with it.
        this.parts.delete(id);
        clearTimeout(p.timer);
        reject(abortError());
        // Fire and forget: the host's answer to the cancel itself matches no pending request.
        if (this.state === "open" && this.ws) this.ws.send(JSON.stringify({ id: String(this.nextId++), method: "request.cancel", params: { id } }));
      };
      const settle = <V>(done: (value: V) => void) => (value: V): void => {
        signal?.removeEventListener("abort", abort);
        done(value);
      };
      const timer = setTimeout(() => {
        this.parts.delete(id);
        if (!this.pending.delete(id)) return;
        signal?.removeEventListener("abort", abort);
        this.noteAnswer(timeoutMs, true, timeoutMs);
        reject(new TimeoutError(method, timeoutMs));
      }, timeoutMs);
      this.pending.set(id, { method, press: options.lane === "ui", sentAt: Date.now(), timeoutMs, timer, resolve: settle(resolve as (v: unknown) => void), reject: settle(reject) });
      signal?.addEventListener("abort", abort, { once: true });
      this.ws!.send(JSON.stringify(options.lane ? { id, method, params, lane: options.lane } : { id, method, params }));
    });
  }

  /** Every answer's time (ms) as it lands, and every timeout, with the
   *  request's deadline; the link's health reads these. */
  onAnswer(listener: (ms: number, timedOut: boolean, timeoutMs: number) => void): () => void {
    this.answerListeners.add(listener);
    return () => this.answerListeners.delete(listener);
  }

  private noteAnswer(ms: number, timedOut: boolean, timeoutMs: number): void {
    for (const l of this.answerListeners) l(ms, timedOut, timeoutMs);
  }

  /** Whether a person's press (sent in the `ui` lane) still waits on its reply. */
  pressPending(): boolean {
    for (const p of this.pending.values()) if (p.press) return true;
    return false;
  }

  /** Methods still waiting on a reply, oldest first. */
  pendingMethods(): string[] {
    const out: string[] = [];
    for (const p of this.pending.values()) out.push(p.method);
    return out;
  }

  onPush(listener: (push: ServerPush) => void): () => void {
    this.pushListeners.add(listener);
    return () => this.pushListeners.delete(listener);
  }

  onClose(listener: (reason: CloseReason) => void): () => void {
    if (this.state === "closed" && this.closeReason) listener(this.closeReason);
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  /** Close for our own reasons; the socket's later close event is ignored. */
  close(reason: CloseReason = { kind: "local", message: "closed" }): void {
    if (this.state === "closed") return;
    const ws = this.ws;
    this.finish(reason);
    try {
      ws?.close(1000, reason.kind);
    } catch {
      /* already closing */
    }
  }

  private onMessage(data: string): void {
    // The parse is part of the handling: a megabyte answer's JSON.parse is a long task of its own.
    const start = performance.now();
    this.bytesIn += data.length;
    this.lastFrameAt = Date.now();
    if (data.charCodeAt(0) === 35) return this.onPart(data);
    this.onFrame(data, start);
  }

  /** One part of a big answer: held until its last, which is handled as the whole; each is acked, kept or not.
   *  Only an answer this socket waits for is put together, its parts in order from offset 0; one out of order,
   *  or for a request that timed out, drops what was held of it. */
  private onPart(data: string): void {
    const part = readPart(data);
    if (!part) return;
    this.partChars += part.body.length;
    this.ws?.send(ackText(this.partChars));
    if (!this.pending.has(part.id)) return void this.parts.delete(part.id);
    const held = this.parts.get(part.id) ?? { chars: 0, bodies: [] as string[] };
    if (part.offset !== held.chars) return void this.parts.delete(part.id);
    held.bodies.push(part.body);
    held.chars += part.body.length;
    if (!part.last) return void this.parts.set(part.id, held);
    this.parts.delete(part.id);
    this.onFrame(held.bodies.join(""), performance.now());
  }

  private onFrame(data: string, start: number): void {
    let frame: ServerFrame;
    try {
      frame = JSON.parse(data) as ServerFrame;
    } catch {
      return;
    }
    if ("push" in frame) {
      if (frame.push === "hello") {
        if (this.hello) return;
        this.hello = {
          environmentId: frame.environmentId,
          contract: frame.contract,
          caps: frame.caps,
          ...(frame.key ? { key: frame.key } : {}),
          ...(frame.name ? { name: frame.name } : {}),
          ...(frame.build ? { build: frame.build } : {}),
          ...(frame.features ? { features: frame.features } : {}),
          ...(frame.hosts ? { kinds: kindsOf(frame.hosts) } : {}),
        };
        this.state = "open";
        this.clearHelloTimer();
        // Big content answers in parts, so the shown thread's rows never wait behind a whole one.
        if (this.profile === "remote" && frame.features?.includes("answer.parts")) this.ws?.send(PARTS_HELLO);
        // Every socket to this computer's own server says so anew, a reconnect's too.
        if (windowProof && this.url === windowProof.url) this.ws?.send(windowText(windowProof.secret));
        const waiters = this.helloWaiters;
        this.helloWaiters = [];
        for (const w of waiters) w.resolve(this.hello);
        return;
      }
      if (frame.push === "resume" && frame.sessionId === this.resumeAsk?.sessionId && !this.resumed) {
        this.resumed = frame;
        this.settleResume(frame);
      }
      for (const l of this.pushListeners) l(frame);
      frameRing.note("push", frame.push, start, performance.now());
      return;
    }
    const p = this.pending.get(frame.id);
    if (!p) return;
    this.pending.delete(frame.id);
    clearTimeout(p.timer);
    this.noteAnswer(Date.now() - p.sentAt, false, p.timeoutMs);
    if (frame.ok) p.resolve(frame.result);
    else p.reject(new Error(frame.error));
    frameRing.note("answer", p.method, start, performance.now());
  }

  private onSocketClose(ws: SocketLike, event?: { code?: number; reason?: string }): void {
    if (this.ws !== ws || this.state === "closed") return;
    const code = event?.code;
    const reason: CloseReason =
      code !== undefined && UNAUTHORIZED_CODES.has(code)
        ? { kind: "unauthorized", code, message: event?.reason || "the server refused this credential" }
        : code === 1000 || code === 1001
          ? { kind: "server", code, message: event?.reason || "the server closed the socket" }
          : {
              kind: "network",
              ...(code !== undefined ? { code } : {}),
              message: this.hello ? "the socket dropped" : "could not connect",
            };
    this.finish(reason);
  }

  private finish(reason: CloseReason): void {
    this.state = "closed";
    this.closeReason = reason;
    this.clearHelloTimer();
    const ws = this.ws;
    this.ws = null;
    if (ws) ws.onclose = ws.onmessage = ws.onerror = ws.onopen = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new ConnectionLostError("connection closed"));
    }
    this.pending.clear();
    this.parts.clear();
    this.answerListeners.clear();
    const waiters = this.helloWaiters;
    this.helloWaiters = [];
    for (const w of waiters) w.reject(new Error(reason.message));
    this.settleResume(null);
    for (const l of this.closeListeners) l(reason);
    this.closeListeners.clear();
    this.pushListeners.clear();
  }

  private clearHelloTimer(): void {
    if (this.helloTimer) clearTimeout(this.helloTimer);
    this.helloTimer = null;
  }
}

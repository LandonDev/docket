import type { ServerPush } from "@server/shared/contract";
import type { EventsPage, WireProfile } from "@server/shared/wire";
import { openStamps } from "../openStamps";
import { ConnectionLostError, READ_TIMEOUT_MS, SLOW_MS, TimeoutError, abortError, type RequestOptions, type Transport } from "./transport";

/** Waits between retries of a failed load or read: 1, 2, 4, 8, then 15 s. */
/** The box's refusal of a method a relayed lane does not carry (shared/contract-relay.ts `relayForbidden`), or the
 *  far host's own (devices/hostRules.ts `relayedRefusal`). */
export const NOT_RELAYED = /^forbidden: \S+ (does not relay to another host|is not carried by a relayed lane)$/;

export const RETRY_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

/** The wait before retry `attempt` (0-based); past the list it stays at the last. */
export function retryDelay(attempt: number): number {
  return RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)];
}

/** Reads that change nothing on the host: the link asks again when the
 *  socket drops or the answer is late. Writes are never replayed. */
export const SAFE_READS: ReadonlySet<string> = new Set([
  "session.events",
  "session.head",
  "session.tail",
  "session.list",
  "session.context",
  "notes.get",
  "batch.get",
  "batch.board",
  "fs.read",
]);

/** A failure of the socket rather than an answer from the host. */
export function isConnectionFailure(e: unknown): boolean {
  return e instanceof TimeoutError || e instanceof ConnectionLostError;
}

/** A read/load failure caused by a lost socket, timeout, or relay link drop (`linkDown:` from the box). */
export function isRetryableReadError(e: unknown): boolean {
  return isConnectionFailure(e) || (e instanceof Error && /^linkDown:/.test(e.message));
}

export type LinkRequestOptions = RequestOptions & {
  /** Ask again on a dropped socket or a timeout; defaults to true for SAFE_READS. */
  retry?: boolean;
};

/** How the host has been answering: `slowSince` is set by an answer later
 *  than SLOW_MS or a timeout of an ordinary request (a read or a send; a
 *  push or a search may take long on a healthy host) and cleared by the
 *  next answer inside SLOW_MS. */
export type LinkHealth = { slowSince: number | null; lastAnswerMs: number | null };

/**
 * What a store holds for one environment: a request path, the push
 * stream, and `onOpen` for every replacement session. The supervisor
 * swaps the transport behind it; the stores never see the swap except as
 * one `onOpen`, on which they re-list and re-subscribe.
 */
export type Link = {
  readonly environmentId: string;
  readonly connected: boolean;
  /** The wire profile the live socket opened with. */
  readonly profile: WireProfile;
  /** What the live socket's host can do beyond the contract (`HOST_FEATURES`). */
  readonly features?: readonly string[];
  /** Characters received over every socket this link has had; a catch-up paces by it. */
  readonly bytesIn?: number;
  request<T>(method: string, params?: unknown, options?: LinkRequestOptions): Promise<T>;
  onPush(listener: (push: ServerPush) => void): () => void;
  /** `first`: called ahead of the listeners without it, so its asks are the new socket's first frames. */
  onOpen(listener: () => void, options?: { first?: boolean }): () => void;
  onClose(listener: () => void): () => void;
  /** The page the live socket's URL asked the host to push (Transport.given), or null when there is none. */
  given?(sessionId: string, afterSeq: number): Promise<EventsPage | null> | null;
};

export class EnvLink implements Link {
  private session: Transport | null = null;
  private detach: (() => void)[] = [];
  private pushListeners = new Set<(push: ServerPush) => void>();
  private openListeners = new Set<() => void>();
  private firstOpenListeners = new Set<() => void>();
  private closeListeners = new Set<() => void>();
  private healthListeners = new Set<() => void>();
  private healthState: LinkHealth = { slowSince: null, lastAnswerMs: null };
  /** What the sockets before the live one received. */
  private bytesBefore = 0;
  /** Methods the box said a relayed lane does not carry (`relayForbidden`), with its words: refused here after, with
   *  no frame sent, for the link's life (an away.get, a macBridge.far.list asked at every open). */
  private unrelayed = new Map<string, string>();

  /** The box or the host behind this lane runs another build now: what it would not carry is asked again. */
  forgetUnrelayed(): void {
    this.unrelayed.clear();
  }

  constructor(
    readonly environmentId: string,
    private readonly defaultProfile: WireProfile,
    private readonly quietAway = false,
  ) {}

  get connected(): boolean {
    return this.session?.state === "open";
  }

  get profile(): WireProfile {
    return this.session?.profile ?? this.defaultProfile;
  }

  get features(): readonly string[] | undefined {
    return this.session?.hello?.features;
  }

  get bytesIn(): number {
    return this.bytesBefore + (this.session?.bytesIn ?? 0);
  }

  /** The transport behind the link, for the stall log and devtools. */
  get transport(): Transport | null {
    return this.session;
  }

  get health(): LinkHealth {
    return this.healthState;
  }

  /** Fires when the link turns slow or stops being slow. */
  onHealth(listener: () => void): () => void {
    this.healthListeners.add(listener);
    return () => this.healthListeners.delete(listener);
  }

  /**
   * One request on the live socket. A safe read that fails for the socket's
   * sake (it dropped, it was down, the answer was late) is asked again after
   * 1, 2, 4, 8 and 15 s, at once when a new socket opens first; then the
   * last failure stands. A host's own refusal is never retried.
   */
  async request<T>(method: string, params?: unknown, options: LinkRequestOptions = {}): Promise<T> {
    const retry = options.retry ?? SAFE_READS.has(method);
    for (let attempt = 0; ; attempt++) {
      if (options.signal?.aborted) throw abortError();
      try {
        return await this.once<T>(method, params, options);
      } catch (e) {
        if (!retry || options.signal?.aborted || !isRetryableReadError(e) || attempt >= RETRY_BACKOFF_MS.length) throw e;
        await this.nextChance(retryDelay(attempt), options.signal);
      }
    }
  }

  private once<T>(method: string, params: unknown, options: RequestOptions): Promise<T> {
    const refused = this.unrelayed.get(method);
    if (refused) return Promise.reject(new Error(refused));
    const session = this.session;
    if (!session || session.state !== "open") return Promise.reject(new ConnectionLostError("not connected"));
    if ((method === "session.create" || method === "session.send" || method === "queue.add") &&
      params && typeof params === "object" && session.hello?.features?.includes("away.history")) {
      const { quietAway } = this;
      if (quietAway || method !== "session.create") params = { ...params, quietAway };
    }
    return session
      .request<T>(method, params, {
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.lane ? { lane: options.lane } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      })
      .catch((e: unknown) => {
        if (e instanceof Error && NOT_RELAYED.test(e.message)) this.unrelayed.set(method, e.message);
        throw e;
      });
  }

  /** The backoff, cut short by a new socket or caller abort. */
  private nextChance(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        off();
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      const off = this.onOpen(done);
      signal?.addEventListener("abort", done, { once: true });
    });
  }

  pendingMethods(): string[] {
    return this.session?.pendingMethods() ?? [];
  }

  given(sessionId: string, afterSeq: number): Promise<EventsPage | null> | null {
    return this.session?.given(sessionId, afterSeq) ?? null;
  }

  onPush(listener: (push: ServerPush) => void): () => void {
    this.pushListeners.add(listener);
    return () => this.pushListeners.delete(listener);
  }

  onOpen(listener: () => void, options?: { first?: boolean }): () => void {
    const listeners = options?.first ? this.firstOpenListeners : this.openListeners;
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  onClose(listener: () => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  /** The supervisor's hook: a new live session, or none. */
  setSession(session: Transport | null): void {
    if (session === this.session) return;
    for (const off of this.detach) off();
    this.detach = [];
    this.bytesBefore += this.session?.bytesIn ?? 0;
    const had = this.session !== null;
    this.session = session;
    if (!session) {
      if (had) for (const l of this.closeListeners) l();
      return;
    }
    this.detach = [
      session.onPush((push) => {
        for (const l of this.pushListeners) l(push);
      }),
      session.onAnswer((ms, timedOut, timeoutMs) => this.noteAnswer(ms, timedOut, timeoutMs)),
      session.onClose(() => {
        if (this.session !== session) return;
        this.bytesBefore += session.bytesIn ?? 0;
        this.session = null;
        this.detach = [];
        for (const l of this.closeListeners) l();
      }),
    ];
    openStamps.linkOpened(this.environmentId);
    for (const l of [...this.firstOpenListeners, ...this.openListeners]) l();
  }

  private noteAnswer(ms: number, timedOut: boolean, timeoutMs: number): void {
    const late = timedOut || ms > SLOW_MS;
    // A long method's late answer says nothing about the host; its quick one does.
    if (late && timeoutMs > READ_TIMEOUT_MS) return;
    const wasSlow = this.healthState.slowSince !== null;
    this.healthState = {
      slowSince: late ? (this.healthState.slowSince ?? Date.now()) : null,
      lastAnswerMs: ms,
    };
    if (late !== wasSlow) for (const l of this.healthListeners) l();
  }
}

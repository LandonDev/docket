import type { WireProfile } from "@server/shared/wire";
import { kindsOf } from "@server/shared/computerKind";
import { isConnectionFailure } from "./link";
import { Transport } from "./transport";
import {
  IDLE_STATUS,
  isUnauthorizedMessage,
  type CloseReason,
  type Environment,
  type EnvironmentStatus,
  type Hello,
  type Route,
  type TransportState,
} from "./types";

/** Timers and randomness, injectable so tests run on fake time. */
export type Clock = {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  random(): number;
};

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  random: () => Math.random(),
};

export type Backoff = { baseMs: number; capMs: number; resetAfterMs: number; jitter: number };

/** 1 s doubling to a 5 min cap, ±25 % jitter, reset only after 30 s up. */
export const BACKOFF: Backoff = { baseMs: 1_000, capMs: 300_000, resetAfterMs: 30_000, jitter: 0.25 };
/** How often a session on a later route tries the earlier (better) ones. */
export const PREFLIGHT_MS = 2 * 60_000;
/** A probe fails after this long with nothing at all arriving on the socket (clears measured 5–6 s box stalls). */
export const PROBE_TIMEOUT_MS = 8_000;
/** A socket still delivering (its answer queued behind others) is given this long in all. */
export const PROBE_LIMIT_MS = 32_000;
/** A cheap read the probe sends over the live session. */
export const PROBE_METHOD = "workspace.list";
/** A visible window asks once when this long passes with no frame in. */
export const HEARTBEAT_MS = 10_000;
/** A heartbeat missed: this long after its ask, nothing at all came in. */
export const HEARTBEAT_MISS_MS = 5_000;
/** Misses in a row that close the socket and redial: a dead link is found 20 s after its last frame. */
export const HEARTBEAT_MISSES = 2;
/** Timer fire past its deadline by more than this means our own main thread stalled (a long task or throttling),
 *  not that the remote host went silent: grant one short drain window before counting a miss or closing. */
export const STALL_OVERSHOOT_MS = 1_000;
/** Short window after a local main-thread stall so queued incoming frames or a delayed ask can land. */
export const STALL_DRAIN_MS = 2_000;
/** Cap on consecutive local-stall drain windows so a dead socket after sleep/wake still closes promptly. */
export const STALL_MAX_GRACES = 2;
/** A foreground focus event skips probing a fresh socket that received a frame inside this window. */
export const FOREGROUND_FRESH_MS = HEARTBEAT_MS;
/** More misses allowed while a person's press is out (sent in the `ui` lane, or one of PRESS_METHODS): a host
 *  stalled for a few seconds should not lose that press's answer to our close. 35 s from the last frame. A
 *  window's own bookkeeping (a read mark, a focus) earns none: the dead-link row waited 35 s behind a read mark. */
export const HEARTBEAT_GRACE_MISSES = 3;
/** His decisions that go outside the `ui` lane: the Outbox's and the send-now presses. */
export const PRESS_METHODS = /^work\.outbox\.|\.sendNow$/;
/** The heartbeat's ask: answered from memory, with no effect, to any key (capability `read`). */
export const HEARTBEAT_METHOD = "away.get";
/**
 * A visible window's wait between dials that could not reach the host: the
 * link's return is met within this, not after a doubled backoff. A host that
 * answered and then pushed back (a close code of its own) keeps the backoff.
 */
export const VISIBLE_RETRY_MS = 2_000;
/**
 * A visible window's waits after the link went, the last held until VISIBLE_RETRY_MS takes over: a dial that
 * cannot reach the host dies in milliseconds at the ticket step, so a 2 s cycle left the link's return waiting
 * a second on average (the reconnect row's socketOpen, 1,032 ms in Round 2's baseline), and a ramp to 1 s still
 * left half of one.
 */
export const FAST_RETRY_MS = [250, 300] as const;
/** How long after the link went the fast waits hold; after it a cut that lasts is met every VISIBLE_RETRY_MS. */
export const FAST_RETRY_WINDOW_MS = 10_000;
/** The fast waits' jitter, smaller than the backoff's: many windows of one person, not a fleet. */
export const FAST_RETRY_JITTER = 0.1;
/**
 * A dial with another route behind it is given up past this with no hello: a LAN address away from home swallows
 * the connect, and the tunnel waited out the 10 s hello timeout.
 */
export const ROUTE_GIVE_UP_MS = 2_500;
/** A spare ticket dial on the sole/last route gets longer before giving up so a busy box does not waste a valid spare. */
export const SPARE_GIVE_UP_MS = 5_000;

/** After a wake or a return to the window (registry.ts RETURN_MS), a link with nothing in for this long gets a second socket beside it: a
 *  machine back from sleep holds sockets that are gone and still read open, and waited PROBE_TIMEOUT_MS for each. */
export const BESIDE_AFTER_MS = 1_000;
/** Each further link waits this much longer, so many computers never dial in one tick. */
export const BESIDE_STEP_MS = 150;
/** The silence is counted in slices this long; one that ends later than BESIDE_LATE_MS says the window itself was
 *  held up (or asleep), when nobody could have heard a frame, and counts for nothing. */
export const BESIDE_SLICE_MS = 250;
export const BESIDE_LATE_MS = 150;
/** A second dial that never reached the host (no network yet after the wake) is tried again after this. */
export const BESIDE_RETRY_MS = 2_000;
/** Short of a new wake, a link that dialled beside gets no other second dial for this long. */
export const BESIDE_AGAIN_MS = 30_000;

/** `foreground`: the window came forward after a moment; `return`: after RETURN_MS or more in the back or hidden. */
export type ProbeTrigger = "foreground" | "return" | "online" | "offline" | "retry" | "carrier" | "wake" | "unlock";
/** The probes that may dial beside; every other keeps PROBE_TIMEOUT_MS alone. */
const DIALS_BESIDE: ReadonlySet<ProbeTrigger> = new Set(["return", "wake", "unlock"]);

/** How a link came through a wake: its socket answered, a second one took over, its socket was closed on us, or the host refused. */
export type WokeAs = "alive" | "redialled" | "reset" | "refused";
/** The dial beside a silent session; `hello` once it reached the host. */
type Beside = { route: Route; transport: Transport | null; hello: Hello | null };

/** Transient close codes (contract-relay.ts RELAY_CLOSE_UNREACHABLE 4010 — shared with contract-devices.ts
 *  FAREWELL_CLOSE — and contract-devices.ts KIND_CHANGED_CLOSE 4020), kept inline so first paint imports no
 *  zod/Work (supervisor.test.ts pins them). RELAY_CLOSE_HOST_CLOSED (4011) is intentionally excluded because
 *  hosts also send 4011 on backpressure, which must stay exponential pushback. */
export const TRANSIENT_CLOSE_CODES: ReadonlySet<number> = new Set([4010, 4020]);

/** A close the host chose with a code that asks us to stay away (overloaded, backpressure 4011, policy, other 4xxx). */
export function isPushback(reason: CloseReason): boolean {
  const code = reason.code;
  if (code === undefined || TRANSIENT_CLOSE_CODES.has(code)) return false;
  return code === 1008 || code === 1011 || code === 1013 || code >= 4000;
}

/** The delay before attempt `attempt` (0-based, after that many failures). */
export function backoffDelay(attempt: number, random: number, b: Backoff = BACKOFF): number {
  const raw = Math.min(b.capMs, b.baseMs * 2 ** attempt);
  const jittered = raw * (1 - b.jitter + 2 * b.jitter * random);
  return Math.min(b.capMs, Math.max(0, Math.round(jittered)));
}

export type SupervisorOptions = {
  environment: Environment;
  /**
   * The URL to open for a route, asked again on every attempt: a key route
   * gets a fresh 30 s ticket from the main process. Throws `unauthorized: …`
   * when the credential is refused and `unavailable: …` when the host did
   * not answer; either moves the walk to the next route. `beside`: for a
   * second socket that may be dropped again, so it asks the host for nothing.
   */
  resolveUrl: (route: Route, beside?: boolean) => Promise<string>;
  profileFor: (route: Route) => WireProfile;
  transport?: (url: string, profile: WireProfile) => Transport;
  clock?: Clock;
  backoff?: Backoff;
  preflightMs?: number;
  probeTimeoutMs?: number;
  probeMethod?: string;
  heartbeatMs?: number;
  heartbeatMissMs?: number;
  /** False: no heartbeat at all (a relayed lane, whose carrier's own beat speaks for the path). */
  heartbeat?: boolean;
  visibleRetryMs?: number;
  onStatus?: (status: EnvironmentStatus) => void;
  /** The live session changed: a replacement transport, or null while none. */
  onSession?: (session: Transport | null) => void;
  /** After `wake`, once: how the link came through and how long until it first answered. */
  onWoke?: (as: WokeAs, ms: number) => void;
  /** A ticket minted ahead over the last session (spareTicket.ts): a key route dials it before asking resolveUrl. */
  spare?: { url(route: Route): string | null; spent(): void };
};

/**
 * One environment's connection owner. It walks the routes best-first, keeps
 * one session, retries involuntary losses on a jittered exponential backoff
 * that resets only after the session stays up, probes the live session on
 * foreground / online / explicit retry and reconnects only when the probe
 * fails, beats a heartbeat while the window is visible (a link that went
 * silent is closed and redialed after two missed asks), meets a link's
 * return within FAST_RETRY_MS while visible (VISIBLE_RETRY_MS once a cut lasts), preflights earlier routes while sitting on a later one, and never
 * retries a refused credential or a host that changed identity by itself.
 */
export class Supervisor {
  status: EnvironmentStatus = { ...IDLE_STATUS };
  session: Transport | null = null;
  environment: Environment;
  private readonly clock: Clock;
  private readonly backoff: Backoff;
  private retryTimer: unknown = null;
  private upTimer: unknown = null;
  private preflightTimer: unknown = null;
  private attempting: Promise<void> | null = null;
  private probing: Promise<void> | null = null;
  private beside: Beside | null = null;
  /** When a second dial last reached the host. */
  private besideAt = Number.NEGATIVE_INFINITY;
  /** The wake not yet told through `onWoke`. */
  private woke: { at: number; reset: boolean } | null = null;
  private heartbeatTimer: unknown = null;
  /** The heartbeat counts quiet from here at least: the session's adoption, or the window coming on
   *  screen (which probes on its own, so a beat then would be a second ask). */
  private quietFrom = 0;
  /** The window is on screen: only then does the heartbeat run and a failed dial retry soon. */
  private visible = false;
  private everOpened = false;
  private stopped = true;
  private online = true;
  /** The host answered with another environment's id: wait for an explicit retry. */
  private halted = false;
  /** The route the live session was opened over (its URL carries no ticket). */
  private liveRoute: Route | null = null;
  /** Bumps on stop/retry so a walk still in flight drops its result. */
  private generation = 0;
  /** When the link went (or the first dial failed), for the fast waits; null while a session is up. */
  private downSince: number | null = null;
  /** Fast waits taken since `downSince`. */
  private fastTries = 0;
  /** Transient 4xxx closes (4010/4020) since the last healthy session stayed up for `BACKOFF.resetAfterMs`. */
  private transientCloses = 0;
  /** The box says the host's link is down (a relayed lane, farHosts.ts): no dial until it says up or he presses Retry. */
  private paused = false;

  constructor(private readonly options: SupervisorOptions) {
    this.environment = options.environment;
    this.clock = options.clock ?? realClock;
    this.backoff = options.backoff ?? BACKOFF;
  }

  /** Begin connecting. */
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.halted = false;
    if (this.paused) this.set({ ...this.status, transport: this.pendingState() });
    else void this.attempt();
  }

  /**
   * The box says this host is out of reach (paused) or back. A relayed lane to a host the box has no link to is
   * refused at the box (HTTP 503) on every dial, a ticket minted for each: paused, nothing is dialled and the status
   * holds still. A live session is kept; one that closes waits. Back, it dials at once.
   */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (this.stopped || this.session) return;
    if (!paused) {
      // Back: a dial that still misses is met by the fast waits, as at the link's going.
      this.downSince = this.clock.now();
      this.fastTries = 0;
      this.transientCloses = 0;
      void this.probe("retry");
      return;
    }
    this.generation++;
    this.clearRetry();
    if (this.status.nextRetryAt !== null) this.set({ ...this.status, nextRetryAt: null });
  }

  /** Stop for good (the environment was removed): close the session, retry nothing. */
  stop(): void {
    this.stopped = true;
    this.transientCloses = 0;
    this.generation++;
    this.clearRetry();
    this.clearUp();
    this.clearPreflight();
    this.clearHeartbeat();
    this.dropBeside();
    this.woke = null;
    const session = this.session;
    this.session = null;
    this.liveRoute = null;
    session?.close({ kind: "local", message: "stopped" });
    this.set({ ...IDLE_STATUS, lastHello: this.status.lastHello });
    this.options.onSession?.(null);
  }

  /** The user asked: probe an open session, else try now, out of any state. */
  retry(): void {
    if (this.stopped) return;
    this.halted = false;
    this.transientCloses = 0;
    if (this.status.transport === "unauthorized" || this.status.transport === "offline")
      this.status = { ...this.status, attempts: 0 };
    void this.probe("retry");
  }

  /**
   * This machine woke (`slept`), or its screen was unlocked. A live session is asked at once, by a probe of its own:
   * one from before the sleep was timed by a clock that stopped. A dial from before it may hang on a path that is
   * gone, so it is given up and made again; a paused link's (he pressed Retry) is left to end by itself, as the probe
   * would make no new one. `step` is the link's place among those that may dial (BESIDE_STEP_MS).
   */
  wake(slept: boolean, step = 0): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.woke = { at: this.clock.now(), reset: !this.session };
    if (slept) {
      this.besideAt = Number.NEGATIVE_INFINITY;
      this.dropBeside();
      this.probing = null;
      if (!this.session && this.attempting && !this.halted && !this.paused) {
        this.generation++;
        this.attempting = null;
        this.downSince = this.clock.now();
        this.fastTries = 0;
        // No network: the next dial is the one its return makes.
        if (!this.online) this.set({ ...this.status, transport: "offline", nextRetryAt: null });
      }
    }
    return this.probe(slept ? "wake" : "unlock", step);
  }

  private tellWoke(as: WokeAs): void {
    const woke = this.woke;
    this.woke = null;
    if (woke) this.options.onWoke?.(as, this.clock.now() - woke.at);
  }

  /** The window came on screen or left it. A hidden window sends no heartbeat. */
  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    if (!visible) return this.clearHeartbeat();
    this.quietFrom = this.clock.now();
    if (this.session && !this.stopped) this.armHeartbeat(this.session);
  }

  /** The OS or browser said the network came or went. */
  setOnline(online: boolean): void {
    this.online = online;
    if (this.stopped) return;
    if (online) void this.probe("online");
    else if (this.session) void this.probe("offline");
    else {
      this.clearRetry();
      this.set({ ...this.status, transport: "offline", nextRetryAt: null });
    }
  }

  /**
   * Check the live session with one cheap request; only a failed probe
   * reconnects, and then at once. With no session, a pending retry fires now.
   */
  probe(trigger: ProbeTrigger, step = 0): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.status.transport === "unauthorized" && trigger !== "retry") return Promise.resolve();
    if (this.halted && trigger !== "retry") return Promise.resolve();
    if (this.paused && !this.session && trigger !== "retry") return Promise.resolve();
    if (!this.online && trigger !== "online" && trigger !== "retry") {
      if (this.session) return this.probeSession(this.session, trigger, step);
      return Promise.resolve();
    }
    if (this.session) return this.probeSession(this.session, trigger, step);
    this.clearRetry();
    return this.attempt();
  }

  /** The stores finished their re-list on the live session (or lost it). */
  markFresh(fresh: boolean): void {
    if (this.status.fresh === fresh) return;
    this.set({ ...this.status, fresh });
  }

  /** Routes or name changed: keep the session if its route survived. */
  update(environment: Environment): void {
    this.environment = environment;
    const live = this.session;
    if (!live) return;
    const index = environment.routes.findIndex((r) => r.url === this.liveRoute?.url);
    if (index < 0) {
      live.close({ kind: "replaced", message: "route removed" });
      this.lost(live, { kind: "replaced", message: "route removed" });
      void this.attempt();
      return;
    }
    this.set({ ...this.status, route: index });
    this.schedulePreflight(index, 1_000);
  }

  // ── attempts ───────────────────────────────────────────────────────

  private attempt(): Promise<void> {
    if (this.attempting) return this.attempting;
    const generation = ++this.generation;
    const walk: Promise<void> = this.walk(generation).finally(() => {
      if (this.attempting === walk) this.attempting = null;
    });
    this.attempting = walk;
    return walk;
  }

  private async walk(generation: number): Promise<void> {
    this.clearRetry();
    this.set({ ...this.status, transport: this.pendingState(), nextRetryAt: null });
    const routes = this.environment.routes;
    let unauthorized = 0;
    let lastError: string | null = routes.length ? null : "no routes";
    for (let i = 0; i < routes.length; i++) {
      const route = routes[i];
      const spareUrl = this.options.spare?.url(route);
      if (spareUrl) {
        const transport = this.open(spareUrl, route);
        try {
          const hello = await this.dial(transport, i < routes.length - 1 ? ROUTE_GIVE_UP_MS : SPARE_GIVE_UP_MS);
          this.options.spare?.spent();
          if (generation !== this.generation) {
            transport.close({ kind: "local", message: "superseded" });
            return;
          }
          this.adopt(transport, i, hello);
          return;
        } catch {
          // A host that refused the spare (it restarted, or the spare ran out) looks like a link still down from
          // here: either way the route is asked again with a fresh ticket, and the spare is never "unauthorized".
          if (transport.closeReason?.kind === "unauthorized") this.options.spare?.spent();
          if (generation !== this.generation) return;
        }
      }
      let url: string;
      try {
        url = await this.options.resolveUrl(route);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (isUnauthorizedMessage(message)) unauthorized++;
        lastError = message;
        continue;
      }
      if (generation !== this.generation) return;
      const transport = this.open(url, route);
      try {
        const hello = await this.dial(transport, i < routes.length - 1 ? ROUTE_GIVE_UP_MS : null);
        if (generation !== this.generation) {
          transport.close({ kind: "local", message: "superseded" });
          return;
        }
        if (!this.adopt(transport, i, hello)) return;
        return;
      } catch (err) {
        if (generation !== this.generation) return;
        const reason = transport.closeReason;
        if (reason?.kind === "unauthorized") unauthorized++;
        lastError = reason?.message ?? (err instanceof Error ? err.message : String(err));
      }
    }
    if (generation !== this.generation) return;
    if (unauthorized > 0) {
      this.tellWoke("refused");
      this.set({ ...this.status, transport: "unauthorized", lastError, nextRetryAt: null });
      return;
    }
    if (!this.online) {
      this.set({ ...this.status, transport: "offline", lastError, nextRetryAt: null });
      return;
    }
    if (this.paused) return this.hold(lastError);
    // No route reached a hello: nothing on the host was asked to do work, so a visible window may try again soon.
    this.scheduleRetry(lastError, this.visible);
  }

  /** Open `transport`; with `giveUpMs`, a dial with no hello by then closes as a network failure. */
  private dial(transport: Transport, giveUpMs: number | null): Promise<Hello> {
    if (giveUpMs === null) return transport.open();
    const timer = this.clock.setTimeout(() => transport.close({ kind: "network", message: "no answer in time" }), giveUpMs);
    return transport.open().finally(() => this.clock.clearTimeout(timer));
  }

  private open(url: string, route: Route): Transport {
    const profile = this.options.profileFor(route);
    return this.options.transport ? this.options.transport(url, profile) : new Transport(url, profile);
  }

  /** A hello arrived on `transport`: make it the session. False when the host is not who we saved. */
  private adopt(transport: Transport, index: number, hello: Hello): boolean {
    const route = this.environment.routes[index] ?? null;
    const expected = this.environment.credentialRef ? this.environment.id : null;
    if (expected && hello.environmentId !== expected) {
      const message = `host identity changed: expected ${expected}, got ${hello.environmentId}`;
      transport.close({ kind: "protocol", message });
      this.halted = true;
      this.set({ ...this.status, transport: "offline", lastError: message, nextRetryAt: null, lastHello: hello });
      return false;
    }
    const previous = this.session;
    if (this.beside?.transport === transport) this.beside = null;
    this.dropBeside();
    this.probing = null;
    this.session = transport;
    this.quietFrom = this.clock.now();
    this.liveRoute = route;
    this.everOpened = true;
    this.downSince = null;
    this.fastTries = 0;
    this.clearRetry();
    this.clearUp();
    transport.onClose((reason) => this.lost(transport, reason));
    // The computer was renamed while the link is up (src/main/hostLabel.ts): its hello's name is the one every row shows.
    transport.onPush((push) => {
      const said = this.status.lastHello;
      if (push.push === "host-name" && this.session === transport && said && said.name !== push.name) this.set({ ...this.status, lastHello: { ...said, name: push.name } });
      // The giver set a computer's kind (devices.kind) or a computer came or went: the box says its host list again.
      if (push.push === "presence" && this.session === transport && said) {
        const kinds = kindsOf(push.hosts);
        if (JSON.stringify(kinds) !== JSON.stringify(said.kinds ?? {})) this.set({ ...this.status, lastHello: { ...said, kinds } });
      }
    });
    this.upTimer = this.clock.setTimeout(() => {
      this.upTimer = null;
      if (this.session === transport) {
        this.transientCloses = 0;
        this.set({ ...this.status, attempts: 0 });
      }
    }, this.backoff.resetAfterMs);
    this.set({
      ...this.status,
      transport: "open",
      fresh: false,
      lastHello: hello,
      lastError: null,
      nextRetryAt: null,
      route: index,
    });
    this.tellWoke(this.woke?.reset ? "reset" : "redialled");
    this.options.onSession?.(transport);
    previous?.close({ kind: "replaced", message: "a better route answered" });
    this.schedulePreflight(index);
    this.armHeartbeat(transport);
    return true;
  }

  /** The session closed under us. Our own closes already moved on. */
  private lost(transport: Transport, reason: CloseReason): void {
    if (this.session !== transport) return;
    this.session = null;
    this.liveRoute = null;
    this.clearUp();
    this.clearPreflight();
    this.clearHeartbeat();
    this.status = { ...this.status, fresh: false, route: null };
    this.downSince = this.clock.now();
    this.fastTries = 0;
    this.probing = null;
    if (this.woke && reason.kind === "network") this.woke.reset = true;
    const beside = this.beside;
    this.beside = null;
    this.options.onSession?.(null);
    // The socket beside it already reached the host: it is the link now, with no dial after it.
    if (beside?.hello && beside.transport?.state === "open" && !this.stopped && reason.kind !== "replaced" && reason.kind !== "unauthorized") {
      const index = this.environment.routes.findIndex((r) => r.url === beside.route.url);
      if (index >= 0) return void this.adopt(beside.transport, index, beside.hello);
    }
    beside?.transport?.close({ kind: "local", message: "superseded" });
    if (this.stopped || reason.kind === "replaced") {
      this.emit();
      return;
    }
    if (reason.kind === "unauthorized") {
      this.tellWoke("refused");
      this.set({ ...this.status, transport: "unauthorized", lastError: reason.message, nextRetryAt: null });
      return;
    }
    if (!this.online) {
      this.set({ ...this.status, transport: "offline", lastError: reason.message, nextRetryAt: null });
      return;
    }
    if (this.paused) return this.hold(reason.message);
    if (reason.kind === "local") {
      // A failed probe closes with `local` and reconnects at once.
      this.set({ ...this.status, transport: this.pendingState(), lastError: reason.message, nextRetryAt: null });
      void this.attempt();
      return;
    }
    // The link went (no close of the host's choosing): a visible window meets its return soon.
    // Transient 4xxx closes (4010/4020) get at most FAST_RETRY_MS.length fast retries across short-lived opens
    // (until a session stays up for BACKOFF.resetAfterMs), then fall into exponential backoff so a relayed lane
    // whose hello precedes a 4010 close cannot loop at 250 ms forever.
    const transient = reason.code !== undefined && TRANSIENT_CLOSE_CODES.has(reason.code);
    const soon = this.visible && !isPushback(reason) && (!transient || this.transientCloses++ < FAST_RETRY_MS.length);
    this.scheduleRetry(reason.message, soon);
  }

  /**
   * The next try on the backoff. `soon` holds it to the fast waits (FAST_RETRY_MS) for FAST_RETRY_WINDOW_MS
   * after the link went, then to VISIBLE_RETRY_MS (jittered) at most.
   */
  private scheduleRetry(lastError: string | null, soon = false): void {
    const attempts = this.status.attempts + 1;
    const random = this.clock.random();
    const backoff = backoffDelay(attempts - 1, random, this.backoff);
    const now = this.clock.now();
    this.downSince ??= now;
    let delay = backoff;
    if (soon && now - this.downSince < FAST_RETRY_WINDOW_MS) {
      const fast = FAST_RETRY_MS[Math.min(this.fastTries++, FAST_RETRY_MS.length - 1)];
      delay = Math.round(fast * (1 - FAST_RETRY_JITTER + 2 * FAST_RETRY_JITTER * random));
    } else if (soon) {
      const cap = this.options.visibleRetryMs ?? VISIBLE_RETRY_MS;
      delay = Math.min(backoff, Math.round(cap * (1 - this.backoff.jitter + 2 * this.backoff.jitter * random)));
    }
    this.clearRetry();
    this.retryTimer = this.clock.setTimeout(() => {
      this.retryTimer = null;
      void this.attempt();
    }, delay);
    this.set({
      ...this.status,
      transport: this.pendingState(),
      lastError,
      attempts,
      nextRetryAt: this.clock.now() + delay,
    });
  }

  /** Paused: the state a retry would show, with no retry behind it. */
  private hold(lastError: string | null): void {
    this.set({ ...this.status, transport: this.pendingState(), lastError, nextRetryAt: null });
  }

  private pendingState(): TransportState {
    return this.everOpened ? "reconnecting" : "connecting";
  }

  // ── probes ─────────────────────────────────────────────────────────

  private probeSession(session: Transport, trigger: ProbeTrigger, step: number): Promise<void> {
    if (this.probing) {
      if (DIALS_BESIDE.has(trigger) && !this.beside) void this.dialBeside(session, step);
      return this.probing;
    }
    // Focus events fire constantly while switching windows: a fresh session that already received a frame recently
    // is alive without sending workspace.list across every linked computer.
    if (
      (trigger === "foreground" || trigger === "return" || trigger === "unlock") &&
      this.status.fresh &&
      session.lastFrameAt > 0 &&
      this.clock.now() - session.lastFrameAt < FOREGROUND_FRESH_MS
    ) {
      this.tellWoke("alive");
      return Promise.resolve();
    }
    let probing: Promise<void> | null = null;
    probing = (async () => {
      const ok = await this.withTimeout(
        session,
        session.request(this.options.probeMethod ?? PROBE_METHOD, undefined),
        this.options.probeTimeoutMs ?? PROBE_TIMEOUT_MS,
      );
      // Another probe (a wake's) or another socket speaks for the link now.
      if (this.probing !== probing || this.session !== session || session.state !== "open") return;
      if (ok) {
        this.dropBeside();
        this.tellWoke("alive");
        this.markFresh(true);
        return;
      }
      session.close({ kind: "local", message: `probe on ${trigger} failed` });
      this.lost(session, { kind: "local", message: `probe on ${trigger} failed` });
    })().finally(() => {
      if (this.probing === probing) this.probing = null;
    });
    this.probing = probing;
    if (DIALS_BESIDE.has(trigger)) void this.dialBeside(session, step);
    return probing;
  }

  private dropBeside(): void {
    const beside = this.beside;
    this.beside = null;
    beside?.transport?.close({ kind: "local", message: "superseded" });
  }

  /**
   * A second socket over the session's own route while the session says nothing. It takes over only when it has
   * answered the probe's own ask and the session, asked first, still has not: a host that stalled answers both in the
   * order it was asked, so a slow link keeps its socket. The session is closed after the new one is in place
   * (`adopt`), and until then a frame on it ends this. One dial reaches the host a wake; this machine's own server
   * gets none, since a loopback socket has no path to lose.
   */
  private async dialBeside(session: Transport, step: number): Promise<void> {
    const route = this.liveRoute;
    if (!route || route.kind === "loopback" || this.beside || this.clock.now() - this.besideAt < BESIDE_AGAIN_MS) return;
    const beside: Beside = { route, transport: null, hello: null };
    this.beside = beside;
    const before = session.bytesIn ?? 0;
    const silent = (): boolean => this.beside === beside && this.session === session && (session.bytesIn ?? 0) === before;
    const wait = (ms: number): Promise<void> => new Promise((resolve) => this.clock.setTimeout(resolve, ms));
    for (let left = BESIDE_AFTER_MS + step * BESIDE_STEP_MS; left > 0 || !this.online; ) {
      const slice = left > 0 ? Math.min(BESIDE_SLICE_MS, left) : BESIDE_SLICE_MS;
      const due = this.clock.now() + slice;
      await wait(slice);
      if (!silent()) break;
      if (this.clock.now() - due <= BESIDE_LATE_MS) left -= slice;
    }
    while (silent()) {
      try {
        const url = await this.options.resolveUrl(route, true);
        if (!silent()) break;
        const transport = this.open(url, route);
        beside.transport = transport;
        const hello = await transport.open();
        this.besideAt = this.clock.now();
        const expected = this.environment.credentialRef ? this.environment.id : null;
        // Another machine answers there now: the session's own deadline and the walk after it say so.
        if (!silent() || (expected && hello.environmentId !== expected)) break;
        beside.hello = hello;
        await transport.request(this.options.probeMethod ?? PROBE_METHOD, undefined).catch((err: unknown) => {
          if (isConnectionFailure(err)) throw err;
        });
        const index = this.environment.routes.findIndex((r) => r.url === route.url);
        if (silent() && index >= 0) this.adopt(transport, index, hello);
        break;
      } catch (err) {
        const refused = beside.transport?.closeReason?.kind === "unauthorized" || isUnauthorizedMessage(err instanceof Error ? err.message : String(err));
        const reached = beside.hello !== null;
        beside.transport?.close({ kind: "local", message: "superseded" });
        beside.transport = null;
        beside.hello = null;
        if (refused || reached) break;
        await wait(BESIDE_RETRY_MS);
      }
    }
    if (this.beside === beside) this.dropBeside();
    else if (beside.transport && beside.transport !== this.session) beside.transport.close({ kind: "local", message: "superseded" });
  }

  /**
   * Whether the probe's answer came. Its deadline is silence, not the
   * answer's lateness: the host answers a socket's frames in order, so a
   * probe behind a long answer waits while those bytes still arrive. Every
   * `ms` with frames received gives it another `ms`, up to PROBE_LIMIT_MS;
   * a socket that took nothing for `ms` is dead. A local main-thread stall
   * (timer firing > STALL_OVERSHOOT_MS late) grants a bounded drain window
   * so queued frames can dispatch before judging silence. A host error frame
   * (e.g. an asleep relayed Mac answering `unavailable:`) proves the socket
   * is alive; only a connection/timeout failure means dead.
   */
  private withTimeout(session: Transport, request: Promise<unknown>, ms: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const startedAt = this.clock.now();
      let seen = session.bytesIn ?? 0;
      let timer: unknown = null;
      let settled = false;
      let stallGraces = 0;
      const done = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        if (timer !== null) this.clock.clearTimeout(timer);
        timer = null;
        resolve(ok);
      };
      const arm = (waitMs: number): void => {
        const expectedAt = this.clock.now() + waitMs;
        timer = this.clock.setTimeout(() => {
          const overshoot = this.clock.now() - expectedAt;
          // Yield one macrotask so a frame queued while the window was busy dispatches first.
          timer = this.clock.setTimeout(() => {
            timer = null;
            if (settled) return;
            const now = session.bytesIn ?? 0;
            const nowAt = this.clock.now();
            const frameAt = session.lastFrameAt ?? 0;
            if (now > seen) {
              seen = now;
              stallGraces = 0;
              // Wait only the remaining silence window from the last frame so a stray frame right after probe start
              // cannot double the silence timeout to 2 × ms, clamped to the remaining PROBE_LIMIT_MS budget so an
              // actively streaming probe is never killed ~ms early.
              const silenceWait = frameAt > 0 && frameAt >= startedAt ? Math.max(0, ms - (nowAt - frameAt)) : ms;
              const remaining = PROBE_LIMIT_MS - (nowAt - startedAt);
              const nextWait = Math.min(silenceWait, remaining);
              if (nextWait > 0) {
                arm(nextWait);
                return;
              }
            }
            if (overshoot > STALL_OVERSHOOT_MS && stallGraces < STALL_MAX_GRACES) {
              stallGraces++;
              arm(STALL_DRAIN_MS);
            } else {
              done(false);
            }
          }, 0);
        }, waitMs);
      };
      arm(ms);
      request.then(
        () => done(true),
        (err: unknown) => done(!isConnectionFailure(err)),
      );
    });
  }

  // ── heartbeat ──────────────────────────────────────────────────────

  /**
   * While visible: when HEARTBEAT_MS pass with no frame in, one small ask;
   * HEARTBEAT_MISS_MS with nothing at all in after it is a miss, and a
   * second miss in a row closes the socket and redials at once. Any frame
   * (an answer, a push, part of a long answer) is the link alive. The host's
   * own ping finds a silent socket only at its third 30 s tick; a window
   * left on screen through a sleep or a Wi-Fi change waited 87 s for that.
   */
  private armHeartbeat(session: Transport, delay?: number): void {
    this.clearHeartbeat();
    if (!this.visible || this.stopped || this.session !== session || this.options.heartbeat === false) return;
    const every = this.options.heartbeatMs ?? HEARTBEAT_MS;
    const lastFrame = (): number => Math.max(session.lastFrameAt ?? 0, this.quietFrom);
    const quietFor = (): number => this.clock.now() - lastFrame();
    this.heartbeatTimer = this.clock.setTimeout(() => {
      this.heartbeatTimer = null;
      if (this.session !== session) return;
      const quiet = quietFor();
      if (quiet < every) return this.armHeartbeat(session, every - quiet);
      this.beat(session, 0);
    }, delay ?? Math.max(0, every - quietFor()));
  }

  private beat(session: Transport, misses: number, stallGraces = 0, waitMs?: number): void {
    const before = session.bytesIn ?? 0;
    const missMs = waitMs ?? this.options.heartbeatMissMs ?? HEARTBEAT_MISS_MS;
    if (waitMs === undefined) session.request(HEARTBEAT_METHOD, undefined).catch(() => undefined);
    const expectedAt = this.clock.now() + missMs;
    this.heartbeatTimer = this.clock.setTimeout(() => {
      const overshoot = this.clock.now() - expectedAt;
      // Judged one macrotask later: a window that was busy when the deadline passed may hold a frame not yet
      // dispatched, and that frame is the link alive.
      this.heartbeatTimer = this.clock.setTimeout(() => {
        this.heartbeatTimer = null;
        if (this.session !== session || session.state !== "open") return;
        if ((session.bytesIn ?? 0) !== before) return this.armHeartbeat(session);
        // If our own JS main thread was stalled past the deadline, allow a short drain window (with a fresh ask)
        // before counting this as remote silence; capped so a dead socket after sleep/wake still closes promptly.
        if (overshoot > STALL_OVERSHOOT_MS && stallGraces < STALL_MAX_GRACES) {
          session.request(HEARTBEAT_METHOD, undefined).catch(() => undefined);
          return this.beat(session, misses, stallGraces + 1, STALL_DRAIN_MS);
        }
        const allowed = HEARTBEAT_MISSES + (this.holdsUnrepeatable(session) ? HEARTBEAT_GRACE_MISSES : 0);
        if (misses + 1 < allowed) return this.beat(session, misses + 1);
        const message = "heartbeat: the link went silent";
        session.close({ kind: "local", message });
        this.lost(session, { kind: "local", message });
      }, 0);
    }, missMs);
  }

  /** A press of his is out on the session, which nothing sends again after a close: its answer is worth a longer wait. */
  private holdsUnrepeatable(session: Transport): boolean {
    return (session.pressPending?.() ?? false) || (session.pendingMethods?.() ?? []).some((m) => PRESS_METHODS.test(m));
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer !== null) this.clock.clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  // ── preflight ──────────────────────────────────────────────────────

  private schedulePreflight(index: number, delay = this.options.preflightMs ?? PREFLIGHT_MS): void {
    this.clearPreflight();
    if (index <= 0) return;
    this.preflightTimer = this.clock.setTimeout(() => {
      this.preflightTimer = null;
      void this.preflight();
    }, delay);
  }

  /** Try the routes ahead of the live one; the first that answers takes over. */
  private async preflight(): Promise<void> {
    const live = this.session;
    const liveIndex = this.status.route;
    if (!live || liveIndex === null || liveIndex <= 0 || this.stopped) return;
    const generation = this.generation;
    for (let i = 0; i < liveIndex; i++) {
      if (this.session !== live || generation !== this.generation) return;
      const route = this.environment.routes[i];
      let url: string;
      try {
        url = await this.options.resolveUrl(route);
      } catch {
        continue;
      }
      if (this.session !== live || generation !== this.generation) return;
      const transport = this.open(url, route);
      try {
        const hello = await transport.open();
        if (this.session !== live || generation !== this.generation) {
          transport.close({ kind: "local", message: "superseded" });
          return;
        }
        this.adopt(transport, i, hello);
        return;
      } catch {
        /* this route is still down; try the next */
      }
    }
    if (this.session === live) this.schedulePreflight(liveIndex);
  }

  // ── status ─────────────────────────────────────────────────────────

  private set(status: EnvironmentStatus): void {
    this.status = status;
    this.emit();
  }

  private emit(): void {
    this.options.onStatus?.(this.status);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) this.clock.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private clearUp(): void {
    if (this.upTimer !== null) this.clock.clearTimeout(this.upTimer);
    this.upTimer = null;
  }

  private clearPreflight(): void {
    if (this.preflightTimer !== null) this.clock.clearTimeout(this.preflightTimer);
    this.preflightTimer = null;
  }
}

import type { WireProfile } from "@server/shared/wire";
import { withResumeAsk, type ResumeAsk } from "@server/shared/resumeAsk";
import { nativePlatform, thisDesktopName } from "../native";
import { EnvLink } from "./link";
import { afterOpen } from "../tcserver/openPhase";
import { SpareTicket } from "./spareTicket";
import { realClock, Supervisor, type Clock, type ProbeTrigger, type WokeAs } from "./supervisor";
import type { Transport } from "./transport";
import { WAKE_LOOK_MS, WakeWatch, wakeLine, type Wake, type WakeNotice, type WokeLink } from "./wake";
import { IDLE_STATUS, type Environment, type EnvironmentStatus, type Hello, type Route } from "./types";

export const LOCAL_ENVIRONMENT_ID = "local";
/** contract-relay.ts `RELAY_HOST_QUERY`, kept here so the first paint loads no zod (registry.test.ts holds them equal). */
export const RELAY_HOST_QUERY = "host";
/** How long a key route waits for the primary link before its ticket mint fails as before. */
export const PRIMARY_WAIT_MS = 10_000;
export const WEB_ENVIRONMENT_ID = "web";
/** A wake's line is written once every link has answered, or this long after it: the rest read `none`. */
export const WAKE_LINE_MS = 30_000;
/** The window in front again after this long hidden or in the back is a person coming back: its links are asked as at
 *  a wake (Supervisor `dialBeside`). A quicker switch between apps keeps the plain probe. */
export const RETURN_MS = 60_000;

export type LinkEvent = "added" | "removed";

export type RegistryOptions = {
  /** The wire profile a route's socket opens with. */
  profileFor?: (environment: Environment, route: Route) => WireProfile;
  /** The URL to open for a route; a key route needs a fresh ticket every time. */
  resolveUrl?: (environment: Environment, route: Route, beside?: boolean) => Promise<string>;
  transport?: (url: string, profile: WireProfile) => Transport;
  clock?: Clock;
  /** What a cookie route's sign-in probe fetches with; the page's own fetch by default. */
  fetch?: typeof fetch;
};

type Entry = { environment: Environment; supervisor: Supervisor; link: EnvLink; offHealth: () => void; spare: SpareTicket; paused: boolean };

/**
 * Every environment this window talks to: its supervisor, its link and its
 * status. Adding an environment starts connecting and hands the stores a
 * link through `onLink`; an involuntary disconnect changes nothing here
 * (the registration and every store's data stay, the supervisor retries);
 * only an explicit `remove` stops the supervisor and tells the stores to
 * clear that environment. Statuses are one snapshot map for React.
 */
export class ConnectionRegistry {
  private entries = new Map<string, Entry>();
  private statusSnapshot: ReadonlyMap<string, EnvironmentStatus> = new Map();
  private slowSnapshot: ReadonlySet<string> = new Set();
  private environmentList: Environment[] = [];
  /** The environment machine-level work defaults to: `local` in the desktop window, `web` at /ui. */
  private primaryId = LOCAL_ENVIRONMENT_ID;
  /** The primary link handed out before its environment was added (boot
   *  asks preload for the port first); `add` adopts it, so listeners that
   *  attached early hear the first open. */
  private pendingPrimary: EnvLink | null = null;
  /** The window is on screen (installWindowHooks): every supervisor's heartbeat and retry pace read it. */
  private visible = false;
  private statusListeners = new Set<() => void>();
  private linkListeners = new Set<(link: EnvLink, event: LinkEvent) => void>();
  /** The thread a key's next dial asks the host to resume (the session store's `resumeHint`). */
  private resumeHint: ((environmentId: string) => ResumeAsk | null) | null = null;

  /** The wake whose links have not all answered yet. */
  private waking: { ends: Map<string, WokeLink>; finish: () => void } | null = null;
  private wakeListeners = new Set<(line: string) => void>();

  constructor(private readonly options: RegistryOptions = {}) {}

  /** What each key's dial asks the host to push after its hello: the thread on screen, from its cursor. */
  setResumeHint(hint: ((environmentId: string) => ResumeAsk | null) | null): void {
    this.resumeHint = hint;
  }

  environments(): Environment[] {
    return [...this.entries.values()].map((e) => e.environment);
  }

  /** The same array until an environment is added, updated or removed. */
  environmentsSnapshot(): Environment[] {
    return this.environmentList;
  }

  environment(id: string): Environment | undefined {
    return this.entries.get(id)?.environment;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  link(id: string): EnvLink | undefined {
    return this.entries.get(id)?.link;
  }

  links(): EnvLink[] {
    return [...this.entries.values()].map((e) => e.link);
  }

  /** The link for `id`, or a thrown error: callers name a known environment.
   *  The primary id always answers, with a link that opens once its
   *  environment is added. */
  linkOf(id: string): EnvLink {
    const link = this.link(id);
    if (link) return link;
    if (id === this.primaryId) return (this.pendingPrimary ??= new EnvLink(id, pageProfile()));
    throw new Error(`unknown environment: ${id}`);
  }

  /** Whether `linkOf(id)` answers: an added environment, or the primary before it is. */
  holds(id: string): boolean {
    return this.entries.has(id) || id === this.primaryId;
  }

  /** Name the primary environment before it is added (web mode does, at boot). */
  setPrimary(id: string): void {
    if (this.primaryId === id) return;
    this.primaryId = id;
    this.pendingPrimary = null;
  }

  get primaryEnvironmentId(): string {
    return this.primaryId;
  }

  /** This machine's own server in the desktop window, the page's host at /ui. */
  primary(): EnvLink {
    return this.linkOf(this.primaryId);
  }

  supervisor(id: string): Supervisor | undefined {
    return this.entries.get(id)?.supervisor;
  }

  /** Register and start connecting (`paused`: register only, see `setPaused`); an existing id takes the new routes and name. */
  add(environment: Environment, options: { paused?: boolean } = {}): EnvLink {
    const existing = this.entries.get(environment.id);
    if (existing) {
      this.update(environment);
      return existing.link;
    }
    const link =
      environment.id === this.primaryId && this.pendingPrimary
        ? this.pendingPrimary
        : new EnvLink(environment.id, this.defaultProfile(environment));
    if (link === this.pendingPrimary) this.pendingPrimary = null;
    const spare = new SpareTicket(this.options.clock);
    spare.setVisible(this.visible);
    const supervisor = this.createSupervisor(environment, link, spare);
    const paused = options.paused ?? false;
    const entry: Entry = { environment, supervisor, link, offHealth: link.onHealth(() => this.noteHealth()), spare, paused };
    this.entries.set(environment.id, entry);
    this.environmentList = this.environments();
    this.setStatus(environment.id, supervisor.status);
    for (const l of this.linkListeners) l(link, "added");
    supervisor.setVisible(this.visible);
    supervisor.setPaused(paused);
    supervisor.start();
    return link;
  }

  private createSupervisor(environment: Environment, link: EnvLink, spare: SpareTicket): Supervisor {
    // Only a saved key's socket can mint one (`remote.ticket`); the local and /ui links have no ticket to spare.
    // A lane through the box mints at the main process each time: its spare would be the box's own socket's.
    const keyed = environment.routes.some((r) => r.credential === "key") && !environment.via;
    // A key's dial names the thread on screen and its cursor (src/shared/resumeAsk.ts): the host pushes its page
    // right after the hello. Read at each dial, so the cursor is the one the store holds then.
    const hinted = (url: string): string => {
      const ask = this.resumeHint?.(environment.id);
      return ask ? withResumeAsk(url, ask) : url;
    };
    return new Supervisor({
      environment,
      spare: keyed
        ? {
            url: (route) => {
              const url = spare.url(route);
              return url && hinted(url);
            },
            spent: () => spare.spent(),
          }
        : undefined,
      resolveUrl: async (route, beside) => {
        const url = await this.resolveUrl(environment, route, beside);
        // A socket that may be dropped again asks for no thread: what the host pushed on it would be lost with it.
        return !beside && keyed && route.credential === "key" ? hinted(url) : url;
      },
      profileFor: (route) => this.profileFor(environment, route),
      transport: this.options.transport,
      clock: this.options.clock,
      // A relayed lane is a socket to the box beside the box's own: the box's heartbeat speaks for the path, and the
      // box closes the lane when the computer behind it goes (remote/relay.ts). Its own beat, every 10 s per computer,
      // was a refused away.get.
      heartbeat: !environment.via,
      onStatus: (status) => this.setStatus(environment.id, status),
      onWoke: (as, ms) => this.noteWoke(environment.id, as, ms),
      onSession: (session) => {
        link.setSession(session);
        // The box's socket went: each lane it carries is asked once, and one that does not answer is dialled again.
        if (!session) this.probeCarried(environment.id);
        // The spare's mint waits for the open's second phase (high priority so doctor.get never delays it).
        if (keyed) {
          if (!session) spare.setSession(null);
          else afterOpen(link, () => spare.setSession(session), { priority: "high" });
        }
      },
    });
  }

  update(environment: Environment): void {
    const entry = this.entries.get(environment.id);
    if (!entry) return;
    const keyChanged = entry.environment.keyId !== environment.keyId || entry.environment.credentialRef !== environment.credentialRef;
    entry.environment = environment;
    this.environmentList = this.environments();
    if (keyChanged) {
      // Keep the stores' link and data, but discard the old supervisor's
      // unauthorized state and any ticket request still in flight.
      entry.supervisor.stop();
      // A spare minted for the old key would open a socket as it.
      entry.spare.stop();
      entry.supervisor = this.createSupervisor(environment, entry.link, entry.spare);
      entry.supervisor.setVisible(this.visible);
      entry.supervisor.setPaused(entry.paused);
      entry.supervisor.start();
    } else {
      entry.supervisor.update(environment);
    }
    this.emit();
  }

  private probeCarried(boxId: string): void {
    for (const e of this.entries.values()) if (e.environment.via === boxId && e.supervisor.session) void e.supervisor.probe("carrier");
  }

  /** Forget an environment: its socket closes and the stores drop its data. */
  remove(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.supervisor.stop();
    entry.spare.stop();
    entry.offHealth();
    this.entries.delete(id);
    if (this.slowSnapshot.has(id)) this.noteHealth();
    this.environmentList = this.environments();
    const next = new Map(this.statusSnapshot);
    next.delete(id);
    this.statusSnapshot = next;
    for (const l of this.linkListeners) l(entry.link, "removed");
    this.emit();
  }

  /** A relayed lane whose host the box says is out of reach dials nothing until it is back (Supervisor.setPaused). */
  setPaused(id: string, paused: boolean): void {
    const entry = this.entries.get(id);
    if (!entry || entry.paused === paused) return;
    entry.paused = paused;
    entry.supervisor.setPaused(paused);
  }

  retry(id: string): void {
    this.entries.get(id)?.supervisor.retry();
  }

  retryAll(): void {
    for (const e of this.entries.values()) e.supervisor.retry();
  }

  /** Foreground, online: every supervisor probes its session. */
  probeAll(trigger: ProbeTrigger): void {
    for (const [e, step] of this.inTurn()) void e.supervisor.probe(trigger, step);
  }

  /** Every link, each with its place among those that may dial a second socket: a box before the computers behind it. */
  private inTurn(): [Entry, number][] {
    const all = [...this.entries.values()].sort((a, b) => Number(!!a.environment.via) - Number(!!b.environment.via));
    let step = 0;
    return all.map((e) => [e, isOwn(e.environment) ? 0 : step++]);
  }

  /** This machine woke, or its screen was unlocked: every link is asked at once, and one line says how each came through. */
  wake(wake: Wake): void {
    this.waking?.finish();
    const ends = new Map<string, WokeLink>();
    for (const e of this.entries.values())
      if (!isOwn(e.environment) && !e.paused) ends.set(e.environment.id, { kind: e.environment.via ? "far" : "box", as: "none", ms: null });
    const clock = this.options.clock ?? realClock;
    const waking = {
      ends,
      finish: () => {
        if (this.waking !== waking) return;
        this.waking = null;
        clock.clearTimeout(timer);
        const links = [...ends.values()];
        // An unlock that found every link up is no news.
        if (links.length === 0 || (!wake.slept && links.every((l) => l.as === "alive"))) return;
        for (const l of this.wakeListeners) l(wakeLine(wake, links));
      },
    };
    const timer = clock.setTimeout(waking.finish, WAKE_LINE_MS);
    this.waking = waking;
    for (const [e, step] of this.inTurn()) void e.supervisor.wake(wake.slept, step);
    if (ends.size === 0) waking.finish();
  }

  private noteWoke(id: string, as: WokeAs, ms: number): void {
    const end = this.waking?.ends.get(id);
    if (!end || end.as !== "none") return;
    end.as = as;
    end.ms = ms;
    if ([...this.waking!.ends.values()].every((l) => l.as !== "none")) this.waking!.finish();
  }

  /** One line for each wake, for the stall log. */
  onWakeLine(listener: (line: string) => void): () => void {
    this.wakeListeners.add(listener);
    return () => {
      this.wakeListeners.delete(listener);
    };
  }

  /** The window came on screen or left it: hidden, no supervisor sends a heartbeat. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    for (const e of this.entries.values()) {
      e.supervisor.setVisible(visible);
      e.spare.setVisible(visible);
    }
  }

  setOnline(online: boolean): void {
    for (const e of this.entries.values()) e.supervisor.setOnline(online);
  }

  markFresh(id: string, fresh: boolean): void {
    this.entries.get(id)?.supervisor.markFresh(fresh);
  }

  // ── status for React ───────────────────────────────────────────────

  statusOf(id: string): EnvironmentStatus {
    return this.statusSnapshot.get(id) ?? IDLE_STATUS;
  }

  /** Since when the environment's host has been slow to answer; null when it is not. */
  slowSince(id: string): number | null {
    return this.entries.get(id)?.link.health.slowSince ?? null;
  }

  /** The environments whose host is slow to answer (link health); one set per change. */
  slowEnvironments(): ReadonlySet<string> {
    return this.slowSnapshot;
  }

  private noteHealth(): void {
    const slow = new Set<string>();
    for (const [id, e] of this.entries) if (e.link.health.slowSince !== null) slow.add(id);
    this.slowSnapshot = slow;
    this.emit();
  }

  /** One stable map per change, for useSyncExternalStore. */
  statuses(): ReadonlyMap<string, EnvironmentStatus> {
    return this.statusSnapshot;
  }

  subscribe(listener: () => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /** The stores' hook: a link to attach to, or one to clear out. Fires for
   *  every existing link at once so a late subscriber catches up. */
  onLink(listener: (link: EnvLink, event: LinkEvent) => void): () => void {
    this.linkListeners.add(listener);
    for (const e of this.entries.values()) listener(e.link, "added");
    return () => {
      this.linkListeners.delete(listener);
    };
  }

  /** Window hooks: a window coming forward or the network returning probes
   *  every session; the network leaving pauses retries; the heartbeat runs
   *  while the page is visible. A wake probes too (wake.ts), said by the machine (`onNotice`) or seen in the clocks,
   *  which are read first at each of these events: a sleep's probe replaces the plain one. */
  installWindowHooks(win: Window = window, onNotice: (listener: (notice: WakeNotice) => void) => () => void = () => () => {}): () => void {
    const watch = new WakeWatch({ onWake: (wake) => this.wake(wake), visible: () => win.document.visibilityState === "visible" });
    const looks = setInterval(() => watch.look(true), WAKE_LOOK_MS);
    const offNotice = onNotice((notice) => watch.notice(notice));
    const now = (): number => (this.options.clock ?? realClock).now();
    let hiddenAt = win.document.visibilityState === "visible" ? null : now();
    let blurredAt: number | null = null;
    const front = (since: number | null): void => this.probeAll(since !== null && now() - since >= RETURN_MS ? "return" : "foreground");
    const onVisible = (): void => {
      const visible = win.document.visibilityState === "visible";
      this.setVisible(visible);
      watch.look();
      const since = hiddenAt;
      hiddenAt = visible ? null : (hiddenAt ?? now());
      if (visible) front(since);
    };
    // Focus moving into a frame of the window's own blurs it too, but the document keeps the focus.
    const onBlur = (): void => void setTimeout(() => {
      if (!win.document.hasFocus?.()) blurredAt ??= now();
    }, 0);
    const onFocus = (): void => {
      watch.look();
      const since = blurredAt;
      blurredAt = null;
      front(since);
    };
    const onOnline = (): void => {
      watch.look();
      this.setOnline(true);
    };
    const onOffline = (): void => this.setOnline(false);
    win.document.addEventListener("visibilitychange", onVisible);
    win.addEventListener("focus", onFocus);
    win.addEventListener("blur", onBlur);
    win.addEventListener("online", onOnline);
    win.addEventListener("offline", onOffline);
    if (win.navigator && win.navigator.onLine === false) this.setOnline(false);
    this.setVisible(win.document.visibilityState === "visible");
    return () => {
      clearInterval(looks);
      offNotice();
      win.document.removeEventListener("visibilitychange", onVisible);
      win.removeEventListener("focus", onFocus);
      win.removeEventListener("blur", onBlur);
      win.removeEventListener("online", onOnline);
      win.removeEventListener("offline", onOffline);
    };
  }

  /** Test seam: stop every supervisor and forget everything. */
  reset(): void {
    for (const id of [...this.entries.keys()]) this.remove(id);
  }

  // ── defaults ───────────────────────────────────────────────────────

  private profileFor(environment: Environment, route: Route): WireProfile {
    if (this.options.profileFor) return this.options.profileFor(environment, route);
    return route.kind === "loopback" && route.credential === "implicit" ? pageProfile() : "remote";
  }

  private defaultProfile(environment: Environment): WireProfile {
    const first = environment.routes[0];
    return first ? this.profileFor(environment, first) : "remote";
  }

  /** The primary link, once it is open (bounded): a saved host registered
   *  from the launch mirror ahead of this machine's server waits for the
   *  ticket mint instead of failing its first attempt into a backoff. */
  private async primaryOpen(timeoutMs = PRIMARY_WAIT_MS): Promise<EnvLink> {
    const link = this.primary();
    if (link.connected) return link;
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const off = link.onOpen(() => {
        off();
        if (timer) clearTimeout(timer);
        resolve();
      });
      timer = setTimeout(() => {
        off();
        resolve();
      }, timeoutMs);
    });
    return link;
  }

  private async resolveUrl(environment: Environment, route: Route, beside?: boolean): Promise<string> {
    if (this.options.resolveUrl) return this.options.resolveUrl(environment, route, beside);
    if (route.credential === "key") {
      if (!environment.credentialRef) throw new Error(`unauthorized: ${environment.name} has no saved key`);
      const waitFrom = Date.now();
      const primary = await this.primaryOpen();
      // The host logs the ask by leg (`ticket` in stalls.log); the wait for this machine's own link is the first.
      const minted = await primary.request<{ ticket: string }>("remote.environments.ticket", {
        id: environment.credentialRef,
        url: route.url,
        waitedMs: Date.now() - waitFrom,
      });
      const url = new URL(route.url);
      url.searchParams.set("ticket", minted.ticket);
      // The box's ticket opens a relayed lane to the computer it names (docs/box.md "The relay").
      if (environment.via) url.searchParams.set(RELAY_HOST_QUERY, environment.id);
      return url.toString();
    }
    if (route.credential === "cookie") await checkCookie(route.url, this.options.fetch ?? fetch);
    if (route.credential === "implicit" && this.profileFor(environment, route) === "remote") {
      const url = new URL(route.url);
      url.searchParams.set("profile", "remote");
      return url.toString();
    }
    return route.url;
  }

  private setStatus(id: string, status: EnvironmentStatus): void {
    // A linked computer is called what it calls itself: its hello's name (and any rename it pushes) over the one
    // saved here, which only waits for it. This window's own computer keeps the window's word for itself.
    const entry = this.entries.get(id);
    const said = status.lastHello?.name?.trim();
    if (entry && said && entry.environment.name !== said && id !== LOCAL_ENVIRONMENT_ID && id !== WEB_ENVIRONMENT_ID) {
      entry.environment = { ...entry.environment, name: said };
      this.environmentList = this.environments();
    }
    // A new build there may carry what the old one would not (EnvLink's refusals) and may have changed models/CLIs.
    const was = this.statusSnapshot.get(id)?.lastHello?.build;
    const now = status.lastHello?.build;
    const buildChanged = !!(entry && was && now && (was.version !== now.version || was.sha !== now.sha));
    if (buildChanged) {
      entry!.link.forgetUnrelayed();
      for (const e of this.entries.values()) if (e.environment.via === id) e.link.forgetUnrelayed();
    }
    const next = new Map(this.statusSnapshot);
    next.set(id, status);
    this.statusSnapshot = next;
    this.emit();
    if (buildChanged) for (const l of this.buildListeners) l(id);
  }

  private buildListeners = new Set<(environmentId: string) => void>();

  /** Fires when an environment answers with a different build version or commit than its previous hello. */
  onBuildChanged(listener: (environmentId: string) => void): () => void {
    this.buildListeners.add(listener);
    return () => {
      this.buildListeners.delete(listener);
    };
  }

  private emit(): void {
    for (const l of this.statusListeners) l();
  }
}

/** This machine's own server: a loopback socket has no path a sleep could take. */
const isOwn = (environment: Environment): boolean => !environment.via && environment.routes.every((r) => r.kind === "loopback");

/**
 * A cookie route's refusal is invisible to the page: the host answers the
 * socket upgrade 401 and the browser reports only a closed socket. So the
 * route asks `/api/hello` on its own origin first; a hello without `key`
 * means the host no longer knows the cookie (expired, revoked), which is
 * `unauthorized: signed out` (no retry); no answer is `unavailable` and the
 * backoff runs as for any dropped route.
 */
export async function checkCookie(socketUrl: string, fetchFn: typeof fetch): Promise<void> {
  const url = new URL(socketUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = "/api/hello";
  url.search = "";
  let answer: Response;
  try {
    answer = await fetchFn(url.toString(), { credentials: "same-origin", cache: "no-store" });
  } catch (err) {
    throw new Error(`unavailable: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!answer.ok) throw new Error(`unavailable: hello answered ${answer.status}`);
  const hello = (await answer.json().catch(() => null)) as { key?: unknown } | null;
  if (!hello?.key) throw new Error("unauthorized: signed out");
}

/** The port this machine's server answers on, read off the local link's live
 *  socket: the LSP and DAP tunnels open their own sockets there. Null while
 *  the local environment is not connected (or this is the /ui page). */
export function localServerPort(): number | null {
  const url = registry.link(LOCAL_ENVIRONMENT_ID)?.transport?.url;
  if (!url) return null;
  try {
    const port = new URL(url).port;
    return port ? Number(port) : null;
  } catch {
    return null;
  }
}

/** `?profile=remote` on the page URL asks the loopback socket for the remote shapes. */
export function pageProfile(): WireProfile {
  if (typeof location === "undefined") return "local";
  return new URLSearchParams(location.search).get("profile") === "remote" ? "remote" : "local";
}

/**
 * Environment zero: this machine's server on its loopback port, "This PC" on Windows, else "This Mac". It carries
 * this machine's platform, as a saved host's row carries its own: a Work workspace's "Computer use on <host>" rows
 * are drawn for the environments whose platform is a desktop's, this machine's own among them.
 */
export function localEnvironment(port: number, platform: string = typeof window === "undefined" ? "" : nativePlatform()): Environment {
  return {
    id: LOCAL_ENVIRONMENT_ID,
    name: thisDesktopName(),
    routes: [{ url: `ws://127.0.0.1:${port}`, kind: "loopback", credential: "implicit" }],
    credentialRef: null,
    ...(platform ? { platform } : {}),
  };
}

/** The page at /ui: exactly one environment, its own origin, the cookie on the upgrade. */
export function webEnvironment(socketUrl: string, name = "This host"): Environment {
  return {
    id: WEB_ENVIRONMENT_ID,
    name,
    routes: [{ url: socketUrl, kind: "tunnel", credential: "cookie" }],
    credentialRef: null,
  };
}

/** /ui's one host, named by its own hello once it has one ("The box"),
 *  never the page's address; null when there is nothing to change. */
export function webEnvironmentNamed(environment: Environment, hello: Hello | null | undefined): Environment | null {
  const name = hello?.name?.trim();
  return name && name !== environment.name ? { ...environment, name } : null;
}

/** A saved remote host as the main process lists it. */
export function savedEnvironment(saved: {
  keyId?: string;
  id: string;
  name: string;
  routes: { url: string; kind: Route["kind"] }[];
  platform?: string;
  /** A far computer the launch mirror kept (lib/farHosts.ts): the key is its box's. */
  via?: string;
}): Environment {
  return {
    id: saved.id,
    name: saved.name,
    routes: saved.routes.map((r) => ({ url: r.url, kind: r.kind, credential: "key" })),
    credentialRef: saved.via ?? saved.id,
    ...(saved.via ? { via: saved.via } : {}),
    ...(saved.keyId !== undefined ? { keyId: saved.keyId } : {}),
    ...(saved.platform ? { platform: saved.platform } : {}),
  };
}

/** The one registry of the window. */
export const registry = new ConnectionRegistry();

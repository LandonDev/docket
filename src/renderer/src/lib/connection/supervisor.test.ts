import { describe, expect, it } from "vitest";
import {
  BACKOFF,
  FAST_RETRY_MS,
  FAST_RETRY_WINDOW_MS,
  FOREGROUND_FRESH_MS,
  HEARTBEAT_GRACE_MISSES,
  HEARTBEAT_METHOD,
  HEARTBEAT_MISS_MS,
  HEARTBEAT_MISSES,
  HEARTBEAT_MS,
  PROBE_LIMIT_MS,
  PROBE_TIMEOUT_MS,
  ROUTE_GIVE_UP_MS,
  SPARE_GIVE_UP_MS,
  STALL_DRAIN_MS,
  STALL_MAX_GRACES,
  Supervisor,
  TRANSIENT_CLOSE_CODES,
  VISIBLE_RETRY_MS,
  backoffDelay,
  isPushback,
  type SupervisorOptions,
} from "./supervisor";
import { KIND_CHANGED_CLOSE } from "@server/shared/contract-devices";
import { RELAY_CLOSE_HOST_CLOSED, RELAY_CLOSE_UNREACHABLE } from "@server/shared/contract-relay";
import { FakeClock, FakeTransport, HELLO, flush } from "./testing";
import type { Environment, EnvironmentStatus } from "./types";

const ROUTES = {
  lan: { url: "ws://10.0.0.5:7677/ws", kind: "lan" as const, credential: "key" as const },
  tunnel: { url: "wss://box.example/ws", kind: "tunnel" as const, credential: "key" as const },
};

function harness(overrides: Partial<SupervisorOptions> = {}, environment?: Partial<Environment>) {
  const clock = new FakeClock();
  const transports: FakeTransport[] = [];
  const statuses: EnvironmentStatus[] = [];
  const sessions: (FakeTransport | null)[] = [];
  const tickets: string[] = [];
  const env: Environment = {
    id: "env_host",
    name: "box",
    routes: [ROUTES.lan, ROUTES.tunnel],
    credentialRef: "env_host",
    ...environment,
  };
  const supervisor = new Supervisor({
    environment: env,
    resolveUrl: async (route) => {
      tickets.push(route.url);
      return `${route.url}?ticket=t${tickets.length}`;
    },
    profileFor: () => "remote",
    transport: (url, profile) => {
      const t = new FakeTransport(url, profile);
      transports.push(t);
      return t.asTransport();
    },
    clock,
    onStatus: (s) => statuses.push(s),
    onSession: (s) => sessions.push(s as unknown as FakeTransport | null),
    ...overrides,
  });
  return { clock, transports, statuses, sessions, tickets, supervisor, env };
}

/** Fail every transport still opening, letting the walk move on to the next route. */
async function failAll(h: ReturnType<typeof harness>) {
  for (;;) {
    await flush();
    const t = h.transports.find((x) => x.state === "opening");
    if (!t) return;
    t.failOpen();
    await flush();
  }
}

/** Start, fail the first route, answer the second: a session on route 1. */
async function openOnTunnel(h: ReturnType<typeof harness>) {
  h.supervisor.start();
  await flush();
  h.transports[0].failOpen();
  await flush();
  h.transports[1].answerHello();
  await flush();
  return h.transports[1];
}

describe("backoffDelay", () => {
  it("doubles from 1 s and caps at 5 min, with ±25 % jitter", () => {
    expect(backoffDelay(0, 0.5)).toBe(1000);
    expect(backoffDelay(1, 0.5)).toBe(2000);
    expect(backoffDelay(3, 0.5)).toBe(8000);
    expect(backoffDelay(0, 0)).toBe(750);
    expect(backoffDelay(0, 1)).toBe(1250);
    expect(backoffDelay(20, 0.5)).toBe(BACKOFF.capMs);
    expect(backoffDelay(20, 1)).toBe(BACKOFF.capMs);
    expect(backoffDelay(8, 1)).toBe(BACKOFF.capMs); // 256 s × 1.25 clamps
  });
});

describe("Supervisor", () => {
  it("walks the routes best-first and sits on the first that answers", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    expect(h.tickets).toEqual([ROUTES.lan.url, ROUTES.tunnel.url]);
    expect(h.transports[1].url).toBe(`${ROUTES.tunnel.url}?ticket=t2`);
    expect(h.supervisor.session).toBe(live.asTransport());
    expect(h.supervisor.status).toMatchObject({ transport: "open", route: 1, lastHello: HELLO, attempts: 0, fresh: false });
    expect(h.sessions).toEqual([live]);
    expect(h.statuses[0].transport).toBe("connecting");
  });

  it("retries a dead host on a jittered exponential backoff capped at five minutes", async () => {
    const h = harness();
    h.supervisor.start();
    await flush();
    await failAll(h);
    expect(h.supervisor.status).toMatchObject({ transport: "connecting", attempts: 1, nextRetryAt: h.clock.now() + 1000 });
    const delays: number[] = [];
    for (let i = 0; i < 10; i++) {
      const wait = h.supervisor.status.nextRetryAt! - h.clock.now();
      delays.push(wait);
      await h.clock.advance(wait);
      await failAll(h);
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 64000, 128000, 256000, 300000]);
    expect(h.supervisor.status.attempts).toBe(11);
    expect(h.supervisor.status.lastError).toBe("could not connect");
  });

  it("jitter stays inside ±25 % of the step", async () => {
    const low = harness();
    low.clock.randomValue = 0;
    low.supervisor.start();
    await failAll(low);
    expect(low.supervisor.status.nextRetryAt! - low.clock.now()).toBe(750);
    const high = harness();
    high.clock.randomValue = 1;
    high.supervisor.start();
    await failAll(high);
    expect(high.supervisor.status.nextRetryAt! - high.clock.now()).toBe(1250);
  });

  it("resets the backoff only after a session stays up 30 s", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    // Lost after 5 s: the first retry waits 1 s, a second quick loss 2 s.
    await h.clock.advance(5_000);
    live.drop();
    await flush();
    expect(h.supervisor.status).toMatchObject({ transport: "reconnecting", attempts: 1 });
    expect(h.supervisor.status.nextRetryAt! - h.clock.now()).toBe(1000);
    await h.clock.advance(1000);
    h.transports[2].failOpen();
    await flush();
    h.transports[3].answerHello();
    await flush();
    expect(h.supervisor.status).toMatchObject({ transport: "open", attempts: 1 });
    await h.clock.advance(10_000);
    h.transports[3].drop();
    await flush();
    expect(h.supervisor.status.attempts).toBe(2);
    expect(h.supervisor.status.nextRetryAt! - h.clock.now()).toBe(2000);
    await h.clock.advance(2000);
    h.transports[4].failOpen();
    await flush();
    h.transports[5].answerHello();
    await flush();
    // Up for 30 s: the count clears, and the next loss waits 1 s again.
    await h.clock.advance(BACKOFF.resetAfterMs);
    expect(h.supervisor.status.attempts).toBe(0);
    h.transports[5].drop();
    await flush();
    expect(h.supervisor.status.nextRetryAt! - h.clock.now()).toBe(1000);
  });

  it("a probe that answers keeps the session and marks it fresh", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    const probe = h.supervisor.probe("foreground");
    await flush();
    expect(live.requests.map((r) => r.method)).toEqual(["workspace.list"]);
    live.requests[0].resolve([]);
    await probe;
    expect(h.supervisor.session).toBe(live.asTransport());
    expect(h.supervisor.status).toMatchObject({ transport: "open", fresh: true });
    expect(h.transports).toHaveLength(2);
  });

  it("a probe that times out reconnects at once, without a backoff wait", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    void h.supervisor.probe("foreground");
    await flush();
    await h.clock.advance(PROBE_TIMEOUT_MS);
    expect(live.state).toBe("closed");
    expect(live.closeReason?.message).toContain("probe on foreground failed");
    expect(h.sessions.at(-1)).toBeNull();
    // The new walk started with no timer in between.
    expect(h.transports).toHaveLength(3);
    expect(h.supervisor.status).toMatchObject({ transport: "reconnecting", nextRetryAt: null, attempts: 0 });
    h.transports[2].answerHello();
    await flush();
    expect(h.supervisor.status).toMatchObject({ transport: "open", route: 0 });
  });

  it("a probe behind a long answer waits while frames still arrive, up to the limit", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    void h.supervisor.probe("foreground");
    await flush();
    // The host is still sending a catch-up ahead of the probe's answer.
    for (let t = 0; t < 3; t++) {
      live.bytesIn += 1_000_000;
      await h.clock.advance(PROBE_TIMEOUT_MS);
      expect(live.state).toBe("open");
    }
    live.requests[0].resolve([]);
    await flush();
    expect(h.supervisor.session).toBe(live.asTransport());
    expect(h.transports).toHaveLength(2);
  });

  it("a probe whose socket keeps delivering but never answers fails at the limit", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    void h.supervisor.probe("foreground");
    await flush();
    for (let t = 0; t < PROBE_LIMIT_MS / PROBE_TIMEOUT_MS; t++) {
      live.bytesIn += 1_000;
      await h.clock.advance(PROBE_TIMEOUT_MS);
    }
    expect(live.state).toBe("closed");
    expect(live.closeReason?.message).toContain("probe on foreground failed");
  });

  it("with no session, a probe fires the pending retry now", async () => {
    const h = harness();
    h.supervisor.start();
    await failAll(h);
    expect(h.clock.pending).toEqual([1000]);
    void h.supervisor.probe("online");
    await flush();
    // The retry fired: what waits now is the new dial's give-up, the LAN route having the tunnel behind it.
    expect(h.clock.pending).toEqual([ROUTE_GIVE_UP_MS]);
    expect(h.transports).toHaveLength(3);
  });

  it("a refused credential stops automatic retries; only an explicit retry tries again", async () => {
    const h = harness({
      resolveUrl: async (route) => {
        if (route.kind === "lan") throw new Error("unavailable: no answer");
        throw new Error("unauthorized: box rejected the key");
      },
    });
    h.supervisor.start();
    await flush();
    expect(h.supervisor.status).toMatchObject({ transport: "unauthorized", nextRetryAt: null });
    expect(h.supervisor.status.lastError).toMatch(/^unauthorized/);
    expect(h.clock.pending).toEqual([]);
    await h.supervisor.probe("foreground");
    await h.supervisor.probe("online");
    expect(h.transports).toHaveLength(0);
    h.supervisor.retry();
    await flush();
    expect(h.supervisor.status.transport).toBe("unauthorized"); // still refused, but it did ask again
    expect(h.supervisor.status.attempts).toBe(0);
  });

  it("a server close with 4401 is unauthorized too", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    live.close({ kind: "unauthorized", code: 4401, message: "key revoked" });
    await flush();
    expect(h.supervisor.status).toMatchObject({ transport: "unauthorized", lastError: "key revoked", nextRetryAt: null });
    expect(h.clock.pending).toEqual([]);
  });

  it("preflights the better route while on a later one and switches when it answers", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    expect(h.clock.pending).toEqual([30_000, 120_000]);
    await h.clock.advance(120_000);
    expect(h.transports).toHaveLength(3);
    expect(h.transports[2].url).toBe(`${ROUTES.lan.url}?ticket=t3`);
    expect(h.supervisor.session).toBe(live.asTransport()); // the old session serves until the new one is up
    h.transports[2].answerHello();
    await flush();
    expect(h.supervisor.session).toBe(h.transports[2].asTransport());
    expect(h.supervisor.status).toMatchObject({ transport: "open", route: 0, attempts: 0 });
    expect(live.state).toBe("closed");
    expect(live.closeReason?.kind).toBe("replaced");
    expect(h.sessions.at(-1)).toBe(h.transports[2]);
    expect(h.supervisor.status.nextRetryAt).toBeNull();
    // On the best route there is nothing left to preflight.
    expect(h.clock.pending).toEqual([30_000]);
  });

  it("a failed preflight keeps the session and tries again later", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    await h.clock.advance(120_000);
    h.transports[2].failOpen();
    await flush();
    expect(h.supervisor.session).toBe(live.asTransport());
    expect(h.clock.pending).toContain(120_000);
  });

  it("a saved host that answers with another id is held offline until retried", async () => {
    const h = harness();
    h.supervisor.start();
    await flush();
    h.transports[0].answerHello({ ...HELLO, environmentId: "env_other" });
    await flush();
    expect(h.transports[0].state).toBe("closed");
    expect(h.supervisor.session).toBeNull();
    expect(h.supervisor.status).toMatchObject({ transport: "offline", nextRetryAt: null });
    expect(h.supervisor.status.lastError).toContain("expected env_host, got env_other");
    expect(h.clock.pending).toEqual([]);
    await h.supervisor.probe("online");
    expect(h.transports).toHaveLength(1);
    h.supervisor.retry();
    await flush();
    expect(h.transports).toHaveLength(2);
  });

  it("the local environment accepts whatever id its server reports", async () => {
    const h = harness({}, { id: "local", credentialRef: null, routes: [{ url: "ws://127.0.0.1:4000", kind: "loopback", credential: "implicit" }] });
    h.supervisor.start();
    await flush();
    h.transports[0].answerHello({ ...HELLO, environmentId: "env_mac" });
    await flush();
    expect(h.supervisor.status).toMatchObject({ transport: "open", lastHello: { environmentId: "env_mac" } });
  });

  it("offline pauses retries; online probes or attempts", async () => {
    const h = harness();
    h.supervisor.start();
    await failAll(h);
    h.supervisor.setOnline(false);
    expect(h.supervisor.status.transport).toBe("offline");
    expect(h.clock.pending).toEqual([]);
    await h.supervisor.probe("foreground");
    expect(h.transports).toHaveLength(2);
    h.supervisor.setOnline(true);
    await flush();
    expect(h.transports).toHaveLength(3); // the walk opens one route at a time
    h.transports[2].answerHello();
    await flush();
    expect(h.supervisor.status.transport).toBe("open");
    // An offline report with a session up probes it rather than dropping it.
    h.supervisor.setOnline(false);
    await flush();
    expect(h.transports[2].requests.map((r) => r.method)).toEqual(["workspace.list"]);
  });

  it("stop closes the session and schedules nothing", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    h.supervisor.stop();
    expect(live.state).toBe("closed");
    expect(live.closeReason?.kind).toBe("local");
    expect(h.supervisor.status).toMatchObject({ transport: "offline", route: null, lastHello: HELLO });
    expect(h.clock.pending).toEqual([]);
    expect(h.sessions.at(-1)).toBeNull();
  });

  it("update keeps a session whose route survived and drops one whose route went", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    h.supervisor.update({ ...h.env, routes: [ROUTES.tunnel] });
    expect(h.supervisor.session).toBe(live.asTransport());
    expect(h.supervisor.status.route).toBe(0);
    h.supervisor.update({ ...h.env, routes: [ROUTES.lan] });
    await flush();
    expect(live.state).toBe("closed");
    expect(h.transports).toHaveLength(3);
    expect(h.transports[2].url).toContain(ROUTES.lan.url);
  });

  it("markFresh is the stores' word and a lost session clears it", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    h.supervisor.markFresh(true);
    expect(h.supervisor.status.fresh).toBe(true);
    live.drop();
    await flush();
    expect(h.supervisor.status.fresh).toBe(false);
  });
});

/** One route: a session opened on it with nothing else scheduled but the 30 s reset. */
async function openOne(visible: boolean) {
  const h = harness({}, { routes: [ROUTES.tunnel] });
  h.supervisor.setVisible(visible);
  h.supervisor.start();
  await flush();
  h.transports[0].answerHello();
  await flush();
  const live = h.transports[0];
  live.receive(200, h.clock.now()); // the hello
  return { h, live };
}

const asks = (t: FakeTransport): number => t.requests.filter((r) => r.method === HEARTBEAT_METHOD).length;

describe("Supervisor: the computer's name", () => {
  it("a host-name push renames the hello every row reads, on the live session only", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    live.deliver({ push: "host-name", name: "Studio" });
    expect(h.supervisor.status.lastHello?.name).toBe("Studio");
    h.transports[0].deliver({ push: "host-name", name: "Old" });
    expect(h.supervisor.status.lastHello?.name).toBe("Studio");
  });

  it("a presence push keeps each computer's kind on the hello, and a push that changes nothing sets nothing", async () => {
    const h = harness();
    const live = await openOnTunnel(h);
    const host = (environmentId: string, kind?: "managed" | "admin") =>
      ({ environmentId, ...(kind ? { kind } : {}), ...(kind === "managed" ? { managed: { by: "Purdue", sector: "purdue" } } : {}) }) as never;
    live.deliver({ push: "presence", hosts: [host("env_pc", "managed"), host("env_mac")] } as never);
    expect(h.supervisor.status.lastHello?.kinds).toEqual({ env_pc: { kind: "managed", managed: { by: "Purdue", sector: "purdue" } } });
    const before = h.supervisor.status;
    live.deliver({ push: "presence", hosts: [host("env_pc", "managed"), host("env_mac")] } as never);
    expect(h.supervisor.status).toBe(before);
    live.deliver({ push: "presence", hosts: [host("env_pc", "admin")] } as never);
    expect(h.supervisor.status.lastHello?.kinds).toEqual({ env_pc: { kind: "admin" } });
  });
});

describe("Supervisor heartbeat (M6)", () => {
  it("a visible window finds a blackholed link and redials it within 20 s: two asks, one new socket", async () => {
    const { h, live } = await openOne(true);
    // Nothing comes in from here on: no bytes, no close.
    await h.clock.advance(HEARTBEAT_MS - 1);
    expect(asks(live)).toBe(0);
    await h.clock.advance(1);
    expect(asks(live)).toBe(1);
    await h.clock.advance(HEARTBEAT_MISS_MS);
    expect(asks(live)).toBe(2);
    expect(live.state).toBe("open");
    await h.clock.advance(HEARTBEAT_MISS_MS);
    // 20 s after the last frame: closed, and the redial already out, with no backoff wait.
    expect(live.state).toBe("closed");
    expect(live.closeReason?.message).toContain("heartbeat");
    expect(h.transports).toHaveLength(2);
    expect(h.tickets).toHaveLength(2);
    expect(h.supervisor.status).toMatchObject({ transport: "reconnecting", nextRetryAt: null });
  });

  it("a hidden window sends no heartbeat and keeps a silent socket", async () => {
    const { h, live } = await openOne(false);
    await h.clock.advance(100_000);
    expect(live.requests).toHaveLength(0);
    expect(live.state).toBe("open");
    expect(h.transports).toHaveLength(1);
  });

  it("hiding stops the heartbeat; coming back on screen starts it again, counted from then", async () => {
    const { h, live } = await openOne(true);
    await h.clock.advance(HEARTBEAT_MS);
    expect(asks(live)).toBe(1);
    h.supervisor.setVisible(false);
    await h.clock.advance(60_000);
    expect(asks(live)).toBe(1);
    expect(live.state).toBe("open");
    // Coming forward probes on its own (the registry's hook), so the next beat is a full quiet spell away.
    h.supervisor.setVisible(true);
    await h.clock.advance(HEARTBEAT_MS - 1);
    expect(asks(live)).toBe(1);
    await h.clock.advance(1);
    expect(asks(live)).toBe(2);
  });

  it("a link that keeps delivering is never asked; an answer to an ask keeps the socket", async () => {
    const { h, live } = await openOne(true);
    for (let i = 0; i < 20; i++) {
      await h.clock.advance(3_000);
      live.receive(500, h.clock.now());
    }
    expect(live.requests).toHaveLength(0);
    await h.clock.advance(HEARTBEAT_MS);
    expect(asks(live)).toBe(1);
    // The answer lands inside the miss window: alive, and the next ask waits another full quiet spell.
    await h.clock.advance(1_000);
    live.receive(40, h.clock.now());
    await h.clock.advance(HEARTBEAT_MISS_MS);
    expect(live.state).toBe("open");
    expect(asks(live)).toBe(1);
    await h.clock.advance(HEARTBEAT_MS - HEARTBEAT_MISS_MS);
    expect(asks(live)).toBe(2);
  });
});

describe("Supervisor heartbeat never cuts a healthy link (M6 review, finding 9)", () => {
  it("a frame dispatched after the miss deadline passed, before its check ran, keeps the socket", async () => {
    const { h, live } = await openOne(true);
    await h.clock.advance(HEARTBEAT_MS + HEARTBEAT_MISS_MS);
    expect(asks(live)).toBe(2);
    // The second deadline passes while the window is busy: its timer runs, and the check waits one macrotask.
    const clock = h.clock as unknown as { timers: { at: number; fn: () => void; id: number }[]; t: number };
    const due = clock.timers.filter((x) => x.at <= clock.t + HEARTBEAT_MISS_MS).sort((a, b) => a.at - b.at)[0]!;
    clock.t = due.at;
    clock.timers = clock.timers.filter((x) => x !== due);
    due.fn();
    expect(live.state).toBe("open");
    // The frame that was queued behind it is dispatched first.
    live.receive(64, h.clock.now());
    await h.clock.advance(0);
    expect(live.state).toBe("open");
    expect(h.transports).toHaveLength(1);
  });

  it("while a press is out it waits three misses more (35 s) before closing; with a read or a read mark out, 20 s", async () => {
    const held = await openOne(true);
    void held.live.request("work.outbox.decide", { ids: ["held_1"] }).catch(() => undefined);
    await held.h.clock.advance(HEARTBEAT_MS + HEARTBEAT_MISSES * HEARTBEAT_MISS_MS);
    expect(held.live.state).toBe("open");
    expect(asks(held.live)).toBe(HEARTBEAT_MISSES + 1);
    await held.h.clock.advance(HEARTBEAT_GRACE_MISSES * HEARTBEAT_MISS_MS - 1);
    expect(held.live.state).toBe("open");
    expect(asks(held.live)).toBe(HEARTBEAT_MISSES + HEARTBEAT_GRACE_MISSES);
    await held.h.clock.advance(1);
    expect(held.live.state).toBe("closed");
    // A window's own bookkeeping write (a read mark) and a read earn no grace: closed at 20 s.
    for (const method of ["session.events", "session.markRead"]) {
      const read = await openOne(true);
      void read.live.request(method, { sessionId: "s" }).catch(() => undefined);
      await read.h.clock.advance(HEARTBEAT_MS + HEARTBEAT_MISSES * HEARTBEAT_MISS_MS);
      expect(read.live.state).toBe("closed");
    }
    // A press sent in the ui lane earns it.
    const press = await openOne(true);
    press.live.uiPending = true;
    await press.h.clock.advance(HEARTBEAT_MS + HEARTBEAT_MISSES * HEARTBEAT_MISS_MS);
    expect(press.live.state).toBe("open");
  });
});

describe("Supervisor retry pace while visible (M6)", () => {
  it("a visible window's failed dials take the fast waits, then at most VISIBLE_RETRY_MS; a hidden one's double", async () => {
    const paced = async (visible: boolean): Promise<number[]> => {
      const h = harness();
      h.supervisor.setVisible(visible);
      h.supervisor.start();
      await failAll(h);
      const delays: number[] = [];
      for (let i = 0; i < 6; i++) {
        const wait = h.supervisor.status.nextRetryAt! - h.clock.now();
        delays.push(wait);
        await h.clock.advance(wait);
        await failAll(h);
      }
      return delays;
    };
    expect(await paced(true)).toEqual([250, 300, 300, 300, 300, 300]);
    expect(await paced(false)).toEqual([1000, 2000, 4000, 8000, 16000, 32000]);
  });

  it("the link's return after a long cut is met within VISIBLE_RETRY_MS, not a doubled backoff", async () => {
    const h = harness({}, { routes: [ROUTES.tunnel] });
    h.supervisor.setVisible(true);
    h.supervisor.start();
    await flush();
    h.transports[0].answerHello();
    await flush();
    // Cut: the socket drops and every dial fails for a minute.
    h.transports[0].drop();
    await flush();
    const cutEnds = h.clock.now() + 60_000;
    while (h.clock.now() < cutEnds) {
      await h.clock.advance(h.supervisor.status.nextRetryAt! - h.clock.now());
      await failAll(h);
    }
    expect(h.supervisor.status.attempts).toBeGreaterThan(20);
    // Back: the next dial is at most VISIBLE_RETRY_MS × 1.25 away.
    const wait = h.supervisor.status.nextRetryAt! - h.clock.now();
    expect(wait).toBeLessThanOrEqual(VISIBLE_RETRY_MS * 1.25);
    const dials = h.transports.length;
    await h.clock.advance(wait);
    expect(h.transports).toHaveLength(dials + 1);
    h.transports.at(-1)!.answerHello();
    await flush();
    expect(h.supervisor.status.transport).toBe("open");
  });

  it("a drop is met by the fast waits for FAST_RETRY_WINDOW_MS, then every VISIBLE_RETRY_MS", async () => {
    const h = harness({}, { routes: [ROUTES.tunnel] });
    h.supervisor.setVisible(true);
    h.supervisor.start();
    await flush();
    h.transports[0].answerHello();
    await flush();
    h.transports[0].drop();
    await flush();
    const droppedAt = h.clock.now();
    const waits: number[] = [];
    while (h.clock.now() - droppedAt < FAST_RETRY_WINDOW_MS + 5_000) {
      const wait = h.supervisor.status.nextRetryAt! - h.clock.now();
      waits.push(wait);
      await h.clock.advance(wait);
      await failAll(h);
    }
    expect(waits.slice(0, FAST_RETRY_MS.length)).toEqual([...FAST_RETRY_MS]);
    expect(waits.at(-1)).toBe(VISIBLE_RETRY_MS);
    // A session that comes back starts the fast waits over at its next drop.
    await h.clock.advance(h.supervisor.status.nextRetryAt! - h.clock.now());
    h.transports.at(-1)!.answerHello();
    await flush();
    h.transports.at(-1)!.drop();
    await flush();
    expect(h.supervisor.status.nextRetryAt! - h.clock.now()).toBe(FAST_RETRY_MS[0]);
  });

  it("paused (the box says the host is down), a visible window dials nothing and its status holds still; back, it dials at once", async () => {
    const h = harness({}, { routes: [ROUTES.tunnel] });
    h.supervisor.setVisible(true);
    h.supervisor.start();
    await flush();
    h.transports[0].answerHello();
    await flush();
    h.transports[0].drop();
    await failAll(h);
    h.supervisor.setPaused(true);
    expect(h.supervisor.status).toMatchObject({ transport: "reconnecting", nextRetryAt: null });
    const tickets = h.tickets.length;
    const statuses = h.statuses.length;
    // A minute on screen: no ticket, no dial, no status (it was a dial and two status changes every 2 s).
    await h.clock.advance(60_000);
    h.supervisor.setVisible(false);
    h.supervisor.setVisible(true);
    await h.supervisor.probe("foreground");
    expect(h.tickets).toHaveLength(tickets);
    expect(h.clock.pending).toEqual([]);
    expect(h.statuses).toHaveLength(statuses);
    // Back: one dial now, and a miss is met by the fast waits.
    h.supervisor.setPaused(false);
    await flush();
    expect(h.tickets).toHaveLength(tickets + 1);
    h.transports.at(-1)!.failOpen();
    await flush();
    expect(h.supervisor.status.nextRetryAt! - h.clock.now()).toBe(FAST_RETRY_MS[0]);
    await h.clock.advance(FAST_RETRY_MS[0]);
    h.transports.at(-1)!.answerHello();
    await flush();
    expect(h.supervisor.status.transport).toBe("open");
  });

  it("paused before it starts, it never dials and reads connecting; his Retry still dials once", async () => {
    const h = harness({}, { routes: [ROUTES.tunnel] });
    h.supervisor.setVisible(true);
    h.supervisor.setPaused(true);
    h.supervisor.start();
    await flush();
    expect(h.tickets).toEqual([]);
    expect(h.supervisor.status.transport).toBe("connecting");
    h.supervisor.retry();
    await failAll(h);
    expect(h.tickets).toHaveLength(1);
    expect(h.supervisor.status).toMatchObject({ transport: "connecting", nextRetryAt: null });
    expect(h.clock.pending).toEqual([]);
  });

  it("paused, a live session is kept; when it closes nothing is dialled", async () => {
    const h = harness({}, { routes: [ROUTES.tunnel] });
    h.supervisor.setVisible(true);
    h.supervisor.start();
    await flush();
    h.transports[0].answerHello();
    await flush();
    h.supervisor.setPaused(true);
    expect(h.supervisor.status.transport).toBe("open");
    h.transports[0].drop();
    await flush();
    expect(h.supervisor.status).toMatchObject({ transport: "reconnecting", nextRetryAt: null });
    await h.clock.advance(30_000);
    expect(h.transports).toHaveLength(1);
  });

  it("a host that pushed back (1013) keeps its backoff even when visible", async () => {
    const h = harness({}, { routes: [ROUTES.tunnel] });
    h.supervisor.start();
    await failAll(h);
    for (let i = 0; i < 4; i++) {
      await h.clock.advance(h.supervisor.status.nextRetryAt! - h.clock.now());
      await failAll(h);
    }
    await h.clock.advance(h.supervisor.status.nextRetryAt! - h.clock.now());
    h.transports.at(-1)!.answerHello();
    await flush();
    expect(h.supervisor.status).toMatchObject({ transport: "open", attempts: 5 });
    h.supervisor.setVisible(true);
    h.transports.at(-1)!.close({ kind: "network", code: 1013, message: "socket send queue exceeded 64 MiB" });
    await flush();
    expect(h.supervisor.status.nextRetryAt! - h.clock.now()).toBe(backoffDelay(5, 0.5));
  });

  it("dials a spare ticket first and adopts its hello with no ticket asked", async () => {
    let spent = 0;
    const h = harness({ spare: { url: (route) => `${route.url}?ticket=spare&spare=1`, spent: () => void spent++ } });
    h.supervisor.start();
    await flush();
    expect(h.transports[0].url).toBe(`${ROUTES.lan.url}?ticket=spare&spare=1`);
    h.transports[0].answerHello();
    await flush();
    expect(h.tickets).toEqual([]);
    expect(h.supervisor.session).toBe(h.transports[0].asTransport());
    expect(spent).toBe(1);
  });

  it("a spare that fails is followed by a fresh ticket on the same route, never unauthorized", async () => {
    let spent = 0;
    const h = harness({ spare: { url: (route) => `${route.url}?ticket=spare&spare=1`, spent: () => void spent++ } });
    h.supervisor.start();
    await flush();
    // The host restarted and forgot the spare: to the page its refusal is a dial that closed.
    h.transports[0].failOpen();
    await flush();
    expect(h.tickets).toEqual([ROUTES.lan.url]);
    expect(h.transports[1].url).toBe(`${ROUTES.lan.url}?ticket=t1`);
    h.transports[1].answerHello();
    await flush();
    expect(h.supervisor.status.transport).toBe("open");
    expect(spent).toBe(0);
    // A spare the host closed as unauthorized is spent, and the fresh ticket still follows.
    const g = harness({ spare: { url: (route) => `${route.url}?ticket=spare&spare=1`, spent: () => void spent++ } }, { routes: [ROUTES.tunnel] });
    g.supervisor.start();
    await flush();
    g.transports[0].failOpen({ kind: "unauthorized", code: 4401, message: "ticket refused" });
    await flush();
    g.transports[1].answerHello();
    await flush();
    expect(spent).toBe(1);
    expect(g.supervisor.status.transport).toBe("open");
  });

  it("gives up a dial with a later route behind it after ROUTE_GIVE_UP_MS, so a dead LAN never holds the tunnel 10 s", async () => {
    const h = harness();
    h.supervisor.start();
    await flush();
    expect(h.transports).toHaveLength(1);
    await h.clock.advance(ROUTE_GIVE_UP_MS - 1);
    expect(h.transports).toHaveLength(1);
    await h.clock.advance(1);
    expect(h.transports[0].closeReason).toMatchObject({ kind: "network" });
    expect(h.transports).toHaveLength(2);
    // The last route has nothing behind it: it waits out the transport's own hello timeout.
    await h.clock.advance(ROUTE_GIVE_UP_MS * 2);
    expect(h.transports[1].state).toBe("opening");
    h.transports[1].answerHello();
    await flush();
    expect(h.supervisor.status).toMatchObject({ transport: "open", route: 1 });
  });
});

describe("Supervisor false-drop and fast-recovery guards", () => {
  it("a 5 s main-thread stall during heartbeat grants a short drain window instead of closing a live socket", async () => {
    const { h, live } = await openOne(true);
    await h.clock.advance(HEARTBEAT_MS);
    expect(asks(live)).toBe(1);
    // Main thread blocks 7 s across the 5 s miss deadline (2 s overshoot > STALL_OVERSHOOT_MS).
    await h.clock.stall(HEARTBEAT_MISS_MS + 2_000);
    expect(live.state).toBe("open");
    // A fresh ask was sent for the drain window; answering within STALL_DRAIN_MS keeps the session.
    expect(asks(live)).toBe(2);
    await h.clock.advance(500);
    live.receive(64, h.clock.now());
    await h.clock.advance(STALL_DRAIN_MS);
    expect(live.state).toBe("open");
    expect(h.transports).toHaveLength(1);
  });

  it("a stall overshoot on a truly dead socket (e.g. wake from sleep) still closes promptly", async () => {
    const { h, live } = await openOne(true);
    await h.clock.advance(HEARTBEAT_MS);
    // Laptop slept 60 s across the miss deadline: one drain grace fires, then normal misses close the socket.
    await h.clock.stall(60_000);
    expect(live.state).toBe("open");
    await h.clock.advance(STALL_DRAIN_MS);
    expect(live.state).toBe("open");
    await h.clock.advance(HEARTBEAT_MISS_MS);
    expect(live.state).toBe("closed");
    expect(h.transports).toHaveLength(2);
  });

  it("a 5 s main-thread stall during a probe does not close a healthy socket, and repeated stalls are capped", async () => {
    const { h, live } = await openOne(true);
    void h.supervisor.probe("online");
    await flush();
    // Main thread stalls past PROBE_TIMEOUT_MS: grants STALL_DRAIN_MS so the reply can land.
    await h.clock.stall(PROBE_TIMEOUT_MS + 2_500);
    expect(live.state).toBe("open");
    live.requests[0].resolve([]);
    await flush();
    expect(live.state).toBe("open");
    expect(h.transports).toHaveLength(1);

    // Truly silent probe with repeated stall overshoots closes once STALL_MAX_GRACES is exhausted.
    void h.supervisor.probe("online");
    await flush();
    await h.clock.stall(PROBE_TIMEOUT_MS + 2_000);
    for (let i = 0; i < STALL_MAX_GRACES; i++) {
      expect(live.state).toBe("open");
      await h.clock.stall(STALL_DRAIN_MS + 2_000);
    }
    expect(live.state).toBe("closed");
  });

  it("a probe answered with a host wire error (e.g. asleep Mac) keeps the socket open", async () => {
    const { h, live } = await openOne(true);
    const probe = h.supervisor.probe("carrier");
    await flush();
    live.requests[0].reject(new Error("unavailable: the Mac is asleep"));
    await probe;
    expect(live.state).toBe("open");
    expect(h.supervisor.session).toBe(live.asTransport());
    expect(h.transports).toHaveLength(1);
  });

  it("skips a foreground probe on a fresh socket that received a frame recently, and still probes quiet or stale ones", async () => {
    const { h, live } = await openOne(true);
    h.supervisor.markFresh(true);
    await h.clock.advance(FOREGROUND_FRESH_MS - 1_000);
    await h.supervisor.probe("foreground");
    expect(live.requests).toHaveLength(0);
    // Once quiet for FOREGROUND_FRESH_MS, foreground probes normally.
    await h.clock.advance(1_000);
    const p1 = h.supervisor.probe("foreground");
    await flush();
    const probeReq1 = live.requests.find((r) => r.method === "workspace.list");
    expect(probeReq1).toBeDefined();
    probeReq1!.resolve([]);
    await p1;
    // Non-foreground triggers (online) still probe even when fresh and recent.
    live.requests.length = 0;
    live.receive(64, h.clock.now());
    const p2 = h.supervisor.probe("online");
    await flush();
    expect(live.requests.map((r) => r.method)).toEqual(["workspace.list"]);
    live.requests.shift()!.resolve([]);
    await p2;
  });

  it("treats relay unreachable (4010) and kind-changed (4020) as capped fast retries, while backpressure (4011) stays pushback", async () => {
    expect([...TRANSIENT_CLOSE_CODES].sort()).toEqual([RELAY_CLOSE_UNREACHABLE, KIND_CHANGED_CLOSE].sort());
    for (const code of [KIND_CHANGED_CLOSE, RELAY_CLOSE_UNREACHABLE]) {
      expect(isPushback({ kind: "network", code, message: "transient" })).toBe(false);
    }
    // 4011 is also sent on host backpressure, so it must stay exponential pushback.
    expect(isPushback({ kind: "network", code: RELAY_CLOSE_HOST_CLOSED, message: "backpressure" })).toBe(true);
    expect(isPushback({ kind: "network", code: 1013, message: "overloaded" })).toBe(true);
    const { h, live } = await openOne(true);
    // Repeated hello -> 4010 cycles get FAST_RETRY_MS.length fast retries, then fall into exponential backoff
    // (no infinite 250 ms storm when a relayed host sends hello then closes with 4010).
    let cur = live;
    const waits: number[] = [];
    for (let i = 0; i < FAST_RETRY_MS.length + 1; i++) {
      cur.close({ kind: "network", code: RELAY_CLOSE_UNREACHABLE, message: "host unreachable" });
      await flush();
      const wait = h.supervisor.status.nextRetryAt! - h.clock.now();
      waits.push(wait);
      await h.clock.advance(wait);
      cur = h.transports.at(-1)!;
      cur.answerHello();
      await flush();
    }
    expect(waits.slice(0, FAST_RETRY_MS.length)).toEqual(FAST_RETRY_MS.map(() => FAST_RETRY_MS[0]));
    expect(waits[FAST_RETRY_MS.length]).toBeGreaterThanOrEqual(BACKOFF.baseMs * 4);
    // Staying healthy for BACKOFF.resetAfterMs (with traffic keeping the heartbeat happy) resets the transient close budget.
    for (let t = 0; t < BACKOFF.resetAfterMs; t += 5_000) {
      await h.clock.advance(5_000);
      cur.receive(32, h.clock.now());
    }
    cur.close({ kind: "network", code: RELAY_CLOSE_UNREACHABLE, message: "host unreachable" });
    await flush();
    expect(h.supervisor.status.nextRetryAt! - h.clock.now()).toBe(FAST_RETRY_MS[0]);
  });

  it("an actively streaming probe runs all the way to PROBE_LIMIT_MS instead of closing ~8 s early", async () => {
    const { h, live } = await openOne(true);
    void h.supervisor.probe("online");
    await flush();
    // Feed frames every 4 s (half of PROBE_TIMEOUT_MS): socket stays open right up to PROBE_LIMIT_MS (32 s).
    for (let elapsed = 4_000; elapsed < PROBE_LIMIT_MS; elapsed += 4_000) {
      await h.clock.advance(4_000);
      live.receive(64, h.clock.now());
    }
    expect(live.state).toBe("open");
    await h.clock.advance(4_000);
    expect(live.state).toBe("closed");
  });

  it("gives a sole-route spare dial SPARE_GIVE_UP_MS before falling back to a fresh ticket", async () => {
    const h = harness(
      { spare: { url: (route) => `${route.url}?ticket=spare&spare=1`, spent: () => undefined } },
      { routes: [ROUTES.tunnel] },
    );
    h.supervisor.start();
    await flush();
    expect(h.transports).toHaveLength(1);
    await h.clock.advance(ROUTE_GIVE_UP_MS + 500);
    // Still waiting on the spare past 2.5 s (busy box), up to SPARE_GIVE_UP_MS.
    expect(h.transports).toHaveLength(1);
    expect(h.tickets).toEqual([]);
    await h.clock.advance(SPARE_GIVE_UP_MS - ROUTE_GIVE_UP_MS - 500);
    expect(h.transports[0].state).toBe("closed");
    expect(h.tickets).toEqual([ROUTES.tunnel.url]);
    expect(h.transports).toHaveLength(2);
  });

  it("a failed probe on a paused lane holds without dialing", async () => {
    const { h, live } = await openOne(true);
    h.supervisor.setPaused(true);
    void h.supervisor.probe("carrier");
    await flush();
    await h.clock.advance(PROBE_TIMEOUT_MS);
    expect(live.state).toBe("closed");
    expect(h.supervisor.status).toMatchObject({ transport: "reconnecting", nextRetryAt: null });
    expect(h.transports).toHaveLength(1);
    expect(h.tickets).toHaveLength(1);
  });

  it("a stray frame right after probe start does not double a blackhole probe timeout", async () => {
    const { h, live } = await openOne(true);
    void h.supervisor.probe("online");
    await flush();
    await h.clock.advance(50);
    live.receive(64, h.clock.now());
    // Silence for PROBE_TIMEOUT_MS after that stray frame: closes at ~8,050 ms, not 16,000 ms.
    await h.clock.advance(PROBE_TIMEOUT_MS - 1);
    expect(live.state).toBe("open");
    await h.clock.advance(1);
    expect(live.state).toBe("closed");
  });
});

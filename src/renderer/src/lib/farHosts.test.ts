import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostEntry } from "@server/shared/hostFacts";
import { ConnectionRegistry, localEnvironment, savedEnvironment } from "./connection/registry";
import { FakeClock, FakeTransport, HELLO, flush } from "./connection/testing";
import { IDLE_STATUS, type EnvironmentStatus, type Hello } from "./connection/types";
import { dropRows, ensureHostFeed, hostFactsStore, resetHostFactsForTest, takeAnswer, takeRow } from "./hostFacts";
import { markUsable, resetOpenPhase } from "./tcserver/openPhase";
import { planFarHosts, relayedEnvironment, startFarHosts } from "./farHosts";

const BOX = savedEnvironment({ id: "env_box", name: "The box", keyId: "k1", routes: [{ url: "wss://box.example/ws", kind: "tunnel" }] });
const LOCAL = localEnvironment(4000, "darwin");

const row = (environmentId: string, kind: HostEntry["kind"], link: HostEntry["link"] = "up"): HostEntry => ({
  environmentId,
  name: environmentId.replace("env_", ""),
  platform: "darwin",
  link,
  since: 0,
  screen: "unlocked",
  power: "awake",
  lastSeenAt: null,
  build: null,
  facts: {},
  ...(kind ? { kind } : {}),
});

const hello = (caps: string[], environmentId = "env_box"): Hello => ({ ...HELLO, environmentId, caps: caps as Hello["caps"] });
const status = (map: Record<string, Hello>) => (id: string): EnvironmentStatus => (map[id] ? { ...IDLE_STATUS, transport: "open", lastHello: map[id] } : IDLE_STATUS);
const GIVER = ["admin", "give", "read"];
const OWN = ["approve", "device", "operate", "read", "own"];
const GIVEN = ["approve", "device", "operate", "read"];
const LISTED = { env_box: { env_14: row("env_14", "giver"), env_mini: row("env_mini", "own"), env_pc: row("env_pc", "given"), env_purdue: row("env_purdue", "managed") } };

describe("planFarHosts", () => {
  it("adds every computer the box lists to the giver's window, but this one, each through the box", () => {
    const plan = planFarHosts([LOCAL, BOX], LISTED, { local: "env_14" }, status({ env_box: hello(GIVER) }));
    expect(plan.remove).toEqual([]);
    expect(plan.add.map((e) => e.id).sort()).toEqual(["env_mini", "env_pc", "env_purdue"]);
    expect(plan.add.find((e) => e.id === "env_mini")).toEqual({ id: "env_mini", name: "mini", routes: BOX.routes, credentialRef: "env_box", keyId: "k1", platform: "darwin", via: "env_box" });
  });

  it("gives an own computer's window the giver and the other own ones; a given or managed window, none", () => {
    const own = { env_box: { ...LISTED.env_box, env_studio: row("env_studio", "own") } };
    expect(planFarHosts([LOCAL, BOX], own, { local: "env_mini" }, status({ env_box: hello(OWN) })).add.map((e) => e.id).sort()).toEqual(["env_14", "env_studio"]);
    expect(planFarHosts([LOCAL, BOX], LISTED, { local: "env_pc" }, status({ env_box: hello(GIVEN) })).add).toEqual([]);
  });

  it("never relays a computer the window links to itself", () => {
    const direct = savedEnvironment({ id: "env_mini", name: "Mini", routes: [{ url: "wss://mini.lan/ws", kind: "lan" }] });
    expect(planFarHosts([LOCAL, BOX, direct], LISTED, { local: "env_14" }, status({ env_box: hello(GIVER) })).add.map((e) => e.id).sort()).toEqual(["env_pc", "env_purdue"]);
  });

  it("keeps what a box carried while it has not answered, and drops what its answer leaves out or a removed box carried", () => {
    const mini = relayedEnvironment(BOX, row("env_mini", "own"));
    const pc = relayedEnvironment(BOX, row("env_pc", "given"));
    expect(planFarHosts([LOCAL, BOX, mini, pc], {}, { local: "env_14" }, status({}))).toEqual({ add: [], remove: [] });
    expect(planFarHosts([LOCAL, BOX, mini, pc], { env_box: { env_mini: row("env_mini", "own") } }, {}, status({ env_box: hello(GIVER) }))).toEqual({ add: [], remove: ["env_pc"] });
    expect(planFarHosts([LOCAL, mini], {}, {}, status({})).remove).toEqual(["env_mini"]);
  });

  it("follows the box's routes and key, keeping the name its hello gave", () => {
    const mini = { ...relayedEnvironment(BOX, row("env_mini", "own")), name: "Studio mini" };
    const moved = savedEnvironment({ id: "env_box", name: "The box", keyId: "k2", routes: [{ url: "wss://box2.example/ws", kind: "tunnel" }] });
    const plan = planFarHosts([LOCAL, moved, mini], { env_box: { env_mini: row("env_mini", "own") } }, {}, status({ env_box: hello(GIVER) }));
    expect(plan.add).toEqual([{ ...mini, routes: moved.routes, keyId: "k2" }]);
  });
});

describe("startFarHosts", () => {
  let stop: (() => void) | null = null;
  afterEach(() => {
    stop?.();
    stop = null;
    resetHostFactsForTest();
  });

  it("joins the box's computers to the registry, keeps them through a blip, dials none the box says is down and one it says came back", async () => {
    const transports: FakeTransport[] = [];
    const clock = new FakeClock();
    const registry = new ConnectionRegistry({
      clock,
      resolveUrl: async (env, route) => `${route.url}?host=${env.id}`,
      transport: (url, profile) => {
        const t = new FakeTransport(url, profile);
        transports.push(t);
        return t.asTransport();
      },
    });
    registry.setVisible(true);
    registry.add(BOX);
    await flush();
    transports[0].answerHello(hello(GIVER));
    await flush();
    stop = startFarHosts(registry);
    takeRow("env_box", row("env_mini", "own", "down"));
    await flush();
    expect(registry.environment("env_mini")?.via).toBe("env_box");
    // Down when it joined: not one dial, however long the window stays on screen (keep the box socket alive).
    for (let i = 0; i < 12; i++) {
      await clock.advance(5_000);
      transports[0].receive(32, clock.now());
    }
    expect(transports.filter((t) => t.url.includes("host=env_mini"))).toHaveLength(0);
    expect(registry.statusOf("env_mini")).toMatchObject({ transport: "connecting", nextRetryAt: null });
    // The box's link dropped: rows clear, lastLinks stays, its computers stay, still quiet.
    transports[0].drop();
    dropRows("env_box");
    await clock.advance(10_000);
    expect(registry.has("env_mini")).toBe(true);
    expect(transports.filter((t) => t.url.includes("host=env_mini"))).toHaveLength(0);
    // The box reconnects: lastLinks still remembers env_mini was down so it stays quiet until hosts.facts says up.
    transports.filter((t) => t.url.includes("host=env_box")).at(-1)!.answerHello(hello(GIVER));
    await flush();
    expect(transports.filter((t) => t.url.includes("host=env_mini"))).toHaveLength(0);
    takeRow("env_box", row("env_mini", "own", "up"));
    await flush();
    const dials = transports.filter((t) => t.url.includes("host=env_mini"));
    expect(dials).toHaveLength(1);
    dials[0].answerHello(hello(GIVER, "env_mini"));
    await flush();
    expect(registry.statusOf("env_mini").transport).toBe("open");
    hostFactsStore.setState({ rows: { env_box: {} }, lastLinks: { env_box: {} } });
    expect(registry.has("env_mini")).toBe(false);
  });

  it("pauses relayed lanes while carrier is down, then immediately redials previously-up hosts on carrier reopen while keeping down ones paused", async () => {
    const transports: FakeTransport[] = [];
    const clock = new FakeClock();
    const registry = new ConnectionRegistry({
      clock,
      resolveUrl: async (env, route) => `${route.url}?host=${env.id}`,
      transport: (url, profile) => {
        const t = new FakeTransport(url, profile);
        transports.push(t);
        return t.asTransport();
      },
    });
    registry.setVisible(true);
    registry.add(BOX);
    await flush();
    transports[0].answerHello(hello(GIVER));
    await flush();
    stop = startFarHosts(registry);
    takeAnswer("env_box", {
      hosts: [row("env_mini", "own", "up"), row("env_mbp", "own", "down")],
      order: [],
    });
    await flush();
    const mini = (): FakeTransport[] => transports.filter((t) => t.url.includes("host=env_mini"));
    const mbp = (): FakeTransport[] => transports.filter((t) => t.url.includes("host=env_mbp"));
    expect(mini()).toHaveLength(1);
    expect(mbp()).toHaveLength(0);
    mini()[0].answerHello(hello(GIVER, "env_mini"));
    await flush();
    // Carrier drops: live relayed lane stays open until its probe fails, and once closed does NOT redial while box is down.
    transports[0].drop();
    dropRows("env_box");
    await flush();
    expect(mini()[0].state).toBe("open");
    await clock.advance(30_000);
    expect(mini()[0].state).toBe("closed");
    expect(mini()).toHaveLength(1);
    expect(mbp()).toHaveLength(0);
    // Box reconnects BEFORE hosts.facts answers: env_mini (last known up) immediately redials without waiting
    // 4-6 s behind hosts.facts, while env_mbp (last known down) stays paused until fresh facts say up.
    transports.filter((t) => t.url.includes("host=env_box")).at(-1)!.answerHello(hello(GIVER));
    await flush();
    expect(mini()).toHaveLength(2);
    expect(mbp()).toHaveLength(0);
    // Fresh hosts.facts reports env_mbp up: now it dials once.
    takeRow("env_box", row("env_mbp", "own", "up"));
    await flush();
    expect(mbp()).toHaveLength(1);
  });

  it("does not leave relayed lanes stuck paused if hosts.facts never answered or timed out on an open carrier", async () => {
    const transports: FakeTransport[] = [];
    const clock = new FakeClock();
    const registry = new ConnectionRegistry({
      clock,
      resolveUrl: async (env, route) => `${route.url}?host=${env.id}`,
      transport: (url, profile) => {
        const t = new FakeTransport(url, profile);
        transports.push(t);
        return t.asTransport();
      },
    });
    registry.setVisible(true);
    registry.add(BOX);
    const miniEnv = relayedEnvironment(BOX, row("env_mini", "own", "up"));
    registry.add(miniEnv, { paused: true });
    stop = startFarHosts(registry);
    await flush();
    // Carrier still connecting: mini stays paused.
    expect(transports.filter((t) => t.url.includes("host=env_mini"))).toHaveLength(0);
    // Carrier opens with no hosts.facts yet (e.g. cold boot, timeout, or older box): mini unpauses at once.
    transports[0].answerHello(hello(GIVER));
    await flush();
    expect(transports.filter((t) => t.url.includes("host=env_mini"))).toHaveLength(1);
  });

  it("hostFacts feed aborts an in-flight hosts.facts on socket close so retries never leak into phase 1 of the next socket", async () => {
    resetOpenPhase();
    markUsable();
    const { registry: globalReg } = await import("./connection/registry");
    const closes = new Set<() => void>();
    const subListeners = new Set<() => void>();
    const signals: Array<AbortSignal | undefined> = [];
    let envs: Environment[] = [BOX];
    const fakeTransport = { id: "t1" };
    const link = {
      environmentId: "env_box",
      connected: true,
      profile: "local" as const,
      transport: fakeTransport,
      request: (_method: string, _params?: unknown, options?: { signal?: AbortSignal }) => {
        signals.push(options?.signal);
        return new Promise(() => {});
      },
      onPush: () => () => {},
      onOpen: () => () => {},
      onClose: (fn: () => void) => {
        closes.add(fn);
        return () => closes.delete(fn);
      },
    };
    const envSpy = vi.spyOn(globalReg, "environmentsSnapshot").mockImplementation(() => envs);
    const getEnvSpy = vi.spyOn(globalReg, "environment").mockImplementation((id) => envs.find((e) => e.id === id));
    const linkSpy = vi.spyOn(globalReg, "link").mockImplementation((id) => (id === "env_box" ? (link as never) : undefined));
    const subSpy = vi.spyOn(globalReg, "subscribe").mockImplementation((fn) => {
      subListeners.add(fn);
      return () => subListeners.delete(fn);
    });
    try {
      ensureHostFeed();
      await new Promise((r) => setTimeout(r, 20));
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(false);
      // Socket drops while hosts.facts is in flight: its AbortSignal aborts immediately so EnvLink.request
      // cancels its retry loop instead of leaking into phase 1 of the replacement socket.
      for (const fn of [...closes]) fn();
      expect(signals[0]?.aborted).toBe(true);
      // Removing the carrier forgets its lastLinks too.
      takeRow("env_box", row("env_mini", "own", "down"));
      expect(hostFactsStore.getState().lastLinks.env_box?.env_mini).toBe("down");
      envs = [];
      for (const fn of [...subListeners]) fn();
      expect(hostFactsStore.getState().lastLinks.env_box).toBeUndefined();
    } finally {
      resetHostFactsForTest();
      resetOpenPhase();
      envSpy.mockRestore();
      getEnvSpy.mockRestore();
      linkSpy.mockRestore();
      subSpy.mockRestore();
    }
  });

  it("a computer the box says went down stops being dialled, after the dial already out", async () => {
    const transports: FakeTransport[] = [];
    const clock = new FakeClock();
    const registry = new ConnectionRegistry({
      clock,
      resolveUrl: async (env, route) => `${route.url}?host=${env.id}`,
      transport: (url, profile) => {
        const t = new FakeTransport(url, profile);
        transports.push(t);
        return t.asTransport();
      },
    });
    registry.setVisible(true);
    registry.add(BOX);
    await flush();
    transports[0].answerHello(hello(GIVER));
    await flush();
    stop = startFarHosts(registry);
    hostFactsStore.setState({ rows: { env_box: { env_mini: row("env_mini", "own", "up") } } });
    await flush();
    const mini = (): FakeTransport[] => transports.filter((t) => t.url.includes("host=env_mini"));
    expect(mini()).toHaveLength(1);
    mini()[0].answerHello(hello(GIVER, "env_mini"));
    await flush();
    hostFactsStore.setState({ rows: { env_box: { env_mini: row("env_mini", "own", "down") } } });
    mini()[0].drop();
    await flush();
    await clock.advance(60_000);
    expect(mini()).toHaveLength(1);
  });
});

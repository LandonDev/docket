import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostEntry } from "@server/shared/hostFacts";
import { ConnectionRegistry, localEnvironment, savedEnvironment } from "./connection/registry";
import { FakeClock, FakeTransport, HELLO, flush } from "./connection/testing";
import { IDLE_STATUS, type EnvironmentStatus, type Hello } from "./connection/types";
import { hostFactsStore, resetHostFactsForTest } from "./hostFacts";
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

  it("joins the box's computers to the registry, keeps them through a blip and dials one the box says came back", async () => {
    const transports: FakeTransport[] = [];
    const registry = new ConnectionRegistry({
      clock: new FakeClock(),
      resolveUrl: async (env, route) => `${route.url}?host=${env.id}`,
      transport: (url, profile) => {
        const t = new FakeTransport(url, profile);
        transports.push(t);
        return t.asTransport();
      },
    });
    registry.add(BOX);
    await flush();
    transports[0].answerHello(hello(GIVER));
    await flush();
    stop = startFarHosts(registry);
    hostFactsStore.setState({ rows: { env_box: { env_mini: row("env_mini", "own", "down") } } });
    await flush();
    expect(registry.environment("env_mini")?.via).toBe("env_box");
    // The box's link dropped: what it said is gone, its computers stay.
    hostFactsStore.setState({ rows: {} });
    expect(registry.has("env_mini")).toBe(true);
    const retry = vi.spyOn(registry, "retry");
    hostFactsStore.setState({ rows: { env_box: { env_mini: row("env_mini", "own", "down") } } });
    expect(retry).not.toHaveBeenCalled();
    hostFactsStore.setState({ rows: { env_box: { env_mini: row("env_mini", "own", "up") } } });
    expect(retry).toHaveBeenCalledWith("env_mini");
    hostFactsStore.setState({ rows: { env_box: {} } });
    expect(registry.has("env_mini")).toBe(false);
  });
});

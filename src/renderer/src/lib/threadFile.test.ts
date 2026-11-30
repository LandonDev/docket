import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MacBridgeThreadState } from "@server/shared/contract-macbridge";

const env = vi.hoisted(() => ({ known: new Map<string, { platform?: string }>(), threads: {} as Record<string, unknown>, loaded: null as unknown }));
vi.mock("./connection/registry", () => ({
  registry: { primaryEnvironmentId: "local", environment: (id: string) => env.known.get(id) },
}));
vi.mock("./macBridge", () => ({
  macBridgeStore: { getState: () => ({ threads: env.threads, localId: "env_thismac" }) },
  loadThreadBridge: vi.fn(async () => env.loaded),
}));

import { bridgeMacOf, openThreadFile } from "./threadFile";

const state = (macPeer: string | null): MacBridgeThreadState => ({ sessionId: "s1", macPeer, inherited: false, online: true, registered: [] });

beforeEach(() => {
  env.known = new Map([["env_box", { platform: "linux" }], ["env_othermac", { platform: "darwin" }]]);
  env.threads = {};
  env.loaded = null;
});

describe("bridgeMacOf", () => {
  it("names this machine when the bridge reaches this Mac, a saved Mac by its id, and nothing else", () => {
    expect(bridgeMacOf(state("env_thismac"), "env_thismac")).toBe("local");
    expect(bridgeMacOf(state("env_othermac"), "env_thismac")).toBe("env_othermac");
    expect(bridgeMacOf(state("env_unknown"), "env_thismac")).toBeUndefined();
    expect(bridgeMacOf(state(null), "env_thismac")).toBeUndefined();
    expect(bridgeMacOf(null, "env_thismac")).toBeUndefined();
  });
});

describe("openThreadFile", () => {
  it("opens a box file at once, with the thread's host", () => {
    const open = vi.fn();
    openThreadFile(open, { path: "/tmp/shot.png", line: 3 }, "env_box", "s1");
    expect(open).toHaveBeenCalledWith("/tmp/shot.png", { line: 3, column: undefined }, { environmentId: "env_box" });
  });

  it("asks the thread's bridge before it opens a Mac home's file a box thread named", async () => {
    env.loaded = state("env_thismac");
    const open = vi.fn();
    openThreadFile(open, { path: "/Users/landon/Downloads/a.csv" }, "env_box", "s1");
    expect(open).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith("/Users/landon/Downloads/a.csv", undefined, { environmentId: "env_box", bridgeMac: "local" }));
  });

  it("uses a bridge already read, and opens as before when there is none", async () => {
    env.threads = { s1: state("env_othermac") };
    const open = vi.fn();
    openThreadFile(open, { path: "/Users/landon/Desktop/x.png" }, "env_box", "s1");
    expect(open).toHaveBeenCalledWith("/Users/landon/Desktop/x.png", undefined, { environmentId: "env_box", bridgeMac: "env_othermac" });
    env.threads = {};
    const again = vi.fn();
    openThreadFile(again, { path: "/Users/landon/Desktop/x.png" }, "env_box", "s1");
    await vi.waitFor(() => expect(again).toHaveBeenCalledWith("/Users/landon/Desktop/x.png", undefined, { environmentId: "env_box" }));
  });

  it("never asks for a thread on a Mac", () => {
    const open = vi.fn();
    openThreadFile(open, { path: "/Users/landon/Desktop/x.png" }, "env_othermac", "s1");
    expect(open).toHaveBeenCalledWith("/Users/landon/Desktop/x.png", undefined, { environmentId: "env_othermac" });
  });
});

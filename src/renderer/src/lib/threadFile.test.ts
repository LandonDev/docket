import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MacBridgeThreadState } from "@server/shared/contract-macbridge";

const env = vi.hoisted(() => ({ known: new Map<string, { platform?: string }>() }));
vi.mock("./connection/registry", () => ({
  registry: { primaryEnvironmentId: "local", environment: (id: string) => env.known.get(id) },
}));

import { bridgeMacOf } from "./threadFile";

const state = (macPeer: string | null): MacBridgeThreadState => ({ sessionId: "s1", macPeer, inherited: false, online: true, registered: [] });

beforeEach(() => {
  env.known = new Map([["env_box", { platform: "linux" }], ["env_othermac", { platform: "darwin" }]]);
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

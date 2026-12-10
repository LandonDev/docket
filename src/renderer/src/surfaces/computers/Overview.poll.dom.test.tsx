// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import type { HostState } from "@shared/hostState";
import type { LoadHost } from "./hostLoads";

/**
 * What Overview reads (Overview.tsx `useOverview`): Load's reads of every computer (their poll is hostLoads.poll's),
 * this computer first, each one's state and drift folded into its sentence, the VM under the box that holds it, and
 * "Update ready" on this computer alone, never in the browser's /ui.
 */

let web = false;
let phase = "available";
const LOADS: LoadHost[] = [
  { id: "env_box", name: { name: "The box", own: false }, state: "out" },
  { id: "env_mini", name: { name: "Mac mini", own: false }, state: "waiting" },
  { id: "local", name: { name: "MacBook", own: true }, state: "waiting" },
];
const STATES: HostState[] = [
  { id: "env_box", name: "The box", own: false, platform: "linux", link: { is: "online" } },
  { id: "env_mini", name: "Mac mini", own: false, platform: "darwin", link: { is: "asleep" } },
  { id: "local", name: "MacBook", own: true, platform: "darwin", link: { is: "online" } },
];
const build = (release: number) => ({ lastHello: { build: { release, version: `1.0.${release}`, platform: "linux" } } });

vi.mock("./hostLoads", async (original) => ({ ...(await original<typeof import("./hostLoads")>()), useHostLoads: () => LOADS }));
vi.mock("../../lib/hostState", async (original) => ({ ...(await original<typeof import("../../lib/hostState")>()), useHostStates: () => STATES }));
vi.mock("../../lib/connection/status", async (original) => ({
  ...(await original<typeof import("../../lib/connection/status")>()),
  useEnvironmentStatuses: () => new Map([["env_box", build(510)], ["local", { lastHello: { build: { release: 512, version: "1.0.512", platform: "darwin" } } }]]),
}));
vi.mock("../../lib/setupRuns", () => ({ useSetupLines: (skip: boolean) => new Map(skip ? [] : [["env_mini", "Setting up, 7 of 12"]]) }));
vi.mock("../../lib/updateStore", () => ({ useUpdateSnapshot: () => ({ phase, currentVersion: "1.0.512" }) }));
vi.mock("../../lib/winvmWake", async (original) => ({ ...(await original<typeof import("../../lib/winvmWake")>()), useVmStates: () => ({ env_box: { state: "asleep", cannot: null, error: null } }) }));
vi.mock("../../lib/nativeWeb", async (original) => ({ ...(await original<typeof import("../../lib/nativeWeb")>()), isWebMode: () => web }));

const { useOverview } = await import("./Overview");
const { resetDeployDriftForTest } = await import("../../lib/deployDrift");

afterEach(() => {
  cleanup();
  web = false;
  phase = "available";
});

describe("Overview's computers", () => {
  it("puts this computer first, then the rest in his order", () => {
    const { result } = renderHook(() => useOverview());
    expect(result.current.map((h) => h.id)).toEqual(["local", "env_box", "env_mini"]);
  });

  it("folds each one's state into its sentence, the box's drift with it, and hangs the VM under the box", () => {
    resetDeployDriftForTest({ release: 512, version: "1.0.512" } as never);
    const { result } = renderHook(() => useOverview());
    const by = Object.fromEntries(result.current.map((h) => [h.id, h]));
    expect(by.local.facts).toEqual(["This Mac"]);
    expect(by.env_box.facts).toEqual(["2 releases behind"]);
    // a computer being set up says how far it got (src/shared/setupRun.ts runLine)
    expect(by.env_mini.facts).toEqual(["Asleep", "Setting up, 7 of 12"]);
    expect(by.env_box.vm).toEqual({ facts: ["Asleep"] });
    expect(by.env_mini.vm).toBeUndefined();
    // a Mac's drift is its update's business, not a line here
    expect(by.local.facts).not.toContain("0 releases behind");
  });

  it("says Update ready on this computer alone, while one is waiting, and never in /ui", () => {
    const first = renderHook(() => useOverview()).result.current;
    expect(first.find((h) => h.id === "local")?.end).toBe("Update ready");
    expect(first.find((h) => h.id === "env_box")?.end).toBeNull();
    phase = "current";
    expect(renderHook(() => useOverview()).result.current.find((h) => h.id === "local")?.end).toBeNull();
    phase = "ready";
    web = true;
    expect(renderHook(() => useOverview()).result.current.find((h) => h.id === "local")?.end).toBeNull();
  });
});

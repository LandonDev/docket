// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import type { BuildFacts } from "@server/shared/deployDrift";

const build = (release: number, platform = "linux"): BuildFacts => ({ release, version: `1.0.${release}`, sha: "a".repeat(40), platform });
const asked = vi.fn();
const link = { connected: true, onOpen: () => () => {}, onPush: () => () => {}, request: (method: string) => (asked(method), Promise.resolve({ release: 273, version: "1.0.273", fetchedAt: 1 })) };

vi.mock("./connection/status", () => ({
  useEnvironmentStatus: () => ({ transport: "open", fresh: true, lastHello: { build: build(270) }, lastError: null, nextRetryAt: null, route: 0, attempts: 0 }),
}));
vi.mock("./connection/registry", () => ({ LOCAL_ENVIRONMENT_ID: "local", registry: { link: () => link, onLink: () => () => {} } }));
vi.mock("./nativeWeb", () => ({ isWebMode: () => false }));

const { driftOf, resetDeployDriftForTest, useDeployDrift } = await import("./deployDrift");

afterEach(() => {
  cleanup();
  asked.mockClear();
  resetDeployDriftForTest();
});

describe("deploy drift", () => {
  it("starts the listener from its first reader, so a drift shows with no rail row to start it", async () => {
    const { result, rerender } = renderHook(() => useDeployDrift("env_box"));
    expect(asked).toHaveBeenCalledWith("deploy.master");
    await new Promise((r) => setTimeout(r, 0));
    rerender();
    expect(result.current.behind).toBe(3);
  });

  it("exposes behind, both versions and the kind", () => {
    expect(driftOf(build(270), { release: 273, version: "1.0.273", fetchedAt: 1 })).toEqual({
      behind: 3,
      deployedVersion: "1.0.270",
      masterVersion: "1.0.273",
      sha: "a".repeat(40),
      kind: "box",
      running: 270,
      master: 273,
    });
    expect(driftOf(undefined, null)).toMatchObject({ behind: null, deployedVersion: null, masterVersion: null, kind: "box" });
  });
});

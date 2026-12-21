// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SECTOR_DIRECTORY_FEATURE } from "@shared/capabilities";
import { registry } from "../../lib/connection";
import { useWorkspaces } from "./workspaces";

const workHosts = new Set(["env-1"]);
vi.mock("../../lib/workSwitch", async (original) => {
  const actual = await original<typeof import("../../lib/workSwitch")>();
  return { ...actual, useWorkHosts: () => workHosts };
});

function Probe() {
  const { identity } = useWorkspaces();
  return <output>{identity.tabs.length}</output>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useDirectories work.lifeos push filtering and sign-out clearing", () => {
  it("skips unchanged sectorGeneration pushes and clears stale sectors when LifeOS disconnects", async () => {
    let pushHandler!: (push: { push: string; status?: unknown }) => void;
    let resolveFirst!: (v: unknown) => void;
    const req = vi.fn(() => new Promise((r) => { resolveFirst = r; }));
    const fakeLink = {
      environmentId: "env-1",
      connected: true,
      transport: { hello: { features: [SECTOR_DIRECTORY_FEATURE] } },
      request: req,
      onOpen: () => () => {},
      onPush: (cb: typeof pushHandler) => {
        pushHandler = cb;
        return () => {};
      },
    };
    vi.spyOn(registry, "onLink").mockImplementation((cb) => {
      cb(fakeLink as never, "added");
      return () => {};
    });

    render(<Probe />);
    expect(req).toHaveBeenCalledTimes(1);

    // Same connected state & generation twice -> only first push with new signature re-reads, second is ignored.
    act(() => pushHandler({ push: "work.lifeos", status: { lifeos: { state: "connected" }, sectorGeneration: 1 } }));
    expect(req).toHaveBeenCalledTimes(2);
    act(() => pushHandler({ push: "work.lifeos", status: { lifeos: { state: "connected" }, sectorGeneration: 1 } }));
    expect(req).toHaveBeenCalledTimes(2);

    // Non-connected real LifeOS states ('signed-out', 'refused') clear stale sectors without re-querying and invalidate in-flight reads.
    act(() => pushHandler({ push: "work.lifeos", status: { lifeos: { state: "signed-out" }, sectorGeneration: 2 } }));
    expect(req).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveFirst({ ok: true, value: { rows: [{ key: "custom", label: "Custom" }] } });
      await Promise.resolve();
    });
    expect(req).toHaveBeenCalledTimes(2);
    act(() => pushHandler({ push: "work.lifeos", status: { lifeos: { state: "refused" }, sectorGeneration: 3 } }));
    expect(req).toHaveBeenCalledTimes(2);
  });
});

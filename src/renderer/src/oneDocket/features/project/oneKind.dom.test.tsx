// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import type { JobGroup } from "../../identity";
import { putOneKind, readOneKind, resetOneKindForTest, useOneKind } from "./oneKind";

const statusMap = new Map([["env-1", { transport: "open" as const }]]);
vi.mock("../../../lib/connection", async (original) => {
  const actual = await original<typeof import("../../../lib/connection")>();
  return { ...actual, useEnvironmentStatuses: () => statusMap };
});

const job = {
  key: "job:alpha",
  kind: "job",
  label: "Alpha",
  home: { environmentId: "env-1", id: "ws-1" },
  copies: [],
} as unknown as JobGroup;

function Probe() {
  return <output>{String(useOneKind(job))}</output>;
}

afterEach(() => {
  cleanup();
  resetOneKindForTest();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("oneKind freshness TTL and single-flight dedup", () => {
  it("deduplicates concurrent mounts, skips remount refetch within 30 s, and respects putOneKind", async () => {
    let resolveReq!: (v: { oneKind: boolean }) => void;
    const req = vi.fn(() => new Promise<{ oneKind: boolean }>((r) => { resolveReq = r; }));
    vi.spyOn(registry, "link").mockReturnValue({ request: req } as never);

    // Two concurrent mounts trigger only one in-flight request.
    const view = render(<><Probe /><Probe /></>);
    expect(req).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveReq({ oneKind: true });
      await Promise.resolve();
    });
    expect(readOneKind(job.key)).toBe(true);

    // Unmount and remount within 30 s skips the wire.
    view.unmount();
    const view2 = render(<Probe />);
    expect(req).toHaveBeenCalledTimes(1);
    view2.unmount();

    // Writing via putOneKind also refreshes the timestamp so a fresh mount skips the wire.
    resetOneKindForTest();
    putOneKind(job.key, false);
    render(<Probe />);
    expect(req).toHaveBeenCalledTimes(1);
  });
});

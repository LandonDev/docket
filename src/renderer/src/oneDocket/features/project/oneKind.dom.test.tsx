// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import type { JobGroup } from "../../identity";
import { putOneKind, readOneKind, resetOneKindForTest, useOneKind } from "./oneKind";

const statusMap = new Map<string, { transport: "open" | "closed" }>([["env-1", { transport: "open" }], ["env-2", { transport: "open" }]]);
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

function Probe({ target = job }: { target?: JobGroup }) {
  return <output>{String(useOneKind(target))}</output>;
}

afterEach(() => {
  cleanup();
  resetOneKindForTest();
  statusMap.set("env-1", { transport: "open" });
  statusMap.set("env-2", { transport: "open" });
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("oneKind freshness TTL and single-flight dedup", () => {
  it("deduplicates concurrent mounts, skips remount refetch within 30 s, refreshes on reconnect/home change, and respects putOneKind", async () => {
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

    // Link reconnect (closed -> open) bypasses the 30 s TTL and refreshes immediately.
    statusMap.set("env-1", { transport: "closed" });
    view2.rerender(<Probe />);
    statusMap.set("env-1", { transport: "open" });
    view2.rerender(<Probe />);
    expect(req).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveReq({ oneKind: false });
      await Promise.resolve();
    });

    // Changing the job's home computer/workspace bypasses the previous home's TTL.
    const moved = { ...job, home: { environmentId: "env-2", id: "ws-2" } } as unknown as JobGroup;
    view2.rerender(<Probe target={moved} />);
    expect(req).toHaveBeenCalledTimes(3);
    await act(async () => {
      resolveReq({ oneKind: true });
      await Promise.resolve();
    });
    view2.unmount();

    // Writing via putOneKind also refreshes the timestamp so a fresh mount skips the wire.
    resetOneKindForTest();
    putOneKind(job.key, false);
    render(<Probe />);
    expect(req).toHaveBeenCalledTimes(3);
  });
});

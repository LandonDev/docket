// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("lazy seat boundaries", () => {
  it("falls back to classic children without crashing when WorktreeControl throws", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("./WorktreeControl", () => ({
      WorktreeSeat: () => {
        throw new Error("chunk exploded");
      },
    }));
    const { draftPlacePort } = await import("../../../lib/draftPlacePort");
    const { bindWorktreeSeat } = await import("./bindWorktreeSeat");
    const release = bindWorktreeSeat();
    try {
      const Seat = draftPlacePort.Seat!;
      render(
        <Seat sessionId="s1" enabled master={false} onClose={() => {}}>
          <span>classic-branch-picker</span>
        </Seat>,
      );
      expect(await screen.findByText("classic-branch-picker")).toBeTruthy();
    } finally {
      release();
      vi.doUnmock("./WorktreeControl");
      errSpy.mockRestore();
    }
  });

  it("keeps ComputerRunning fallback when the chunk throws", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("../running/ComputerRunning", () => ({
      ComputerRunning: () => {
        throw new Error("computer running failed");
      },
    }));
    const { runningPort } = await import("../../../lib/runningPort");
    const { bindRunning } = await import("../running/bind");
    const release = bindRunning();
    try {
      const Computer = runningPort.parts!.Computer;
      render(<Computer environmentId="local" onOpenThread={() => {}} fallback={<span>legacy-load-list</span>} />);
      expect(await screen.findByText("legacy-load-list")).toBeTruthy();
    } finally {
      release();
      vi.doUnmock("../running/ComputerRunning");
      errSpy.mockRestore();
    }
  });
});

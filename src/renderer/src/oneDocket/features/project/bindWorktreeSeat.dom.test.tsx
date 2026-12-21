// @vitest-environment jsdom
import { useEffect, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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

  it("never remounts WorktreeSeat on parent re-render after a cold chunk load", async () => {
    let mounts = 0;
    let unmounts = 0;
    vi.doMock("./WorktreeControl", () => ({
      WorktreeSeat: ({ sessionId }: { sessionId: string }) => {
        const [clicks, setClicks] = useState(0);
        useEffect(() => {
          mounts += 1;
          return () => {
            unmounts += 1;
          };
        }, []);
        return (
          <button type="button" onClick={() => setClicks((c) => c + 1)}>
            worktree-{sessionId}-{clicks}
          </button>
        );
      },
    }));
    const { draftPlacePort } = await import("../../../lib/draftPlacePort");
    const { bindWorktreeSeat } = await import("./bindWorktreeSeat");
    const release = bindWorktreeSeat();
    try {
      const Seat = draftPlacePort.Seat!;
      const { rerender } = render(
        <Seat sessionId="s1" enabled master={false} onClose={() => {}}>
          <span>classic-branch-picker</span>
        </Seat>,
      );
      const btn = await screen.findByRole("button", { name: "worktree-s1-0" });
      fireEvent.click(btn);
      expect(screen.getByRole("button", { name: "worktree-s1-1" })).toBeTruthy();
      expect(mounts).toBe(1);
      expect(unmounts).toBe(0);

      // Next parent re-render after worktree.loaded() is populated keeps the same instance and state.
      rerender(
        <Seat sessionId="s1" enabled={false} master={false} onClose={() => {}}>
          <span>classic-branch-picker</span>
        </Seat>,
      );
      expect(screen.getByRole("button", { name: "worktree-s1-1" })).toBeTruthy();
      expect(mounts).toBe(1);
      expect(unmounts).toBe(0);
    } finally {
      release();
      vi.doUnmock("./WorktreeControl");
    }
  });

  it("commits WorktreeSeat synchronously without mounting fallback once preloaded", async () => {
    let fallbackMounts = 0;
    function FallbackProbe() {
      useState(() => ++fallbackMounts);
      return <span>classic-branch-picker</span>;
    }
    vi.doMock("./WorktreeControl", () => ({
      WorktreeSeat: () => <span>worktree-warm</span>,
    }));
    const prevIdle = globalThis.requestIdleCallback;
    globalThis.requestIdleCallback = ((cb: () => void) => {
      queueMicrotask(cb);
      return 1;
    }) as typeof globalThis.requestIdleCallback;
    const { resetPreloadQueue } = await import("../../../lib/lazyChunk");
    const { draftPlacePort } = await import("../../../lib/draftPlacePort");
    const { bindWorktreeSeat, warmWorktreeChunk } = await import("./bindWorktreeSeat");
    resetPreloadQueue();
    const release = bindWorktreeSeat();
    try {
      warmWorktreeChunk();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
      const Seat = draftPlacePort.Seat!;
      render(
        <Seat sessionId="s1" enabled master={false} onClose={() => {}}>
          <FallbackProbe />
        </Seat>,
      );
      expect(screen.getByText("worktree-warm")).toBeTruthy();
      expect(fallbackMounts).toBe(0);
    } finally {
      release();
      resetPreloadQueue();
      globalThis.requestIdleCallback = prevIdle;
      vi.doUnmock("./WorktreeControl");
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

  it("never remounts ComputerRunning on parent re-render after a cold chunk load", async () => {
    let mounts = 0;
    let unmounts = 0;
    vi.doMock("../running/ComputerRunning", () => ({
      ComputerRunning: ({ environmentId }: { environmentId: string }) => {
        const [expanded, setExpanded] = useState(false);
        useEffect(() => {
          mounts += 1;
          return () => {
            unmounts += 1;
          };
        }, []);
        return (
          <button type="button" onClick={() => setExpanded(true)}>
            running-{environmentId}-{String(expanded)}
          </button>
        );
      },
    }));
    const { runningPort } = await import("../../../lib/runningPort");
    const { bindRunning } = await import("../running/bind");
    const release = bindRunning();
    try {
      const Computer = runningPort.parts!.Computer;
      const { rerender } = render(
        <Computer environmentId="local" onOpenThread={() => {}} fallback={<span>legacy-load-list</span>} />,
      );
      fireEvent.click(await screen.findByRole("button", { name: "running-local-false" }));
      expect(screen.getByRole("button", { name: "running-local-true" })).toBeTruthy();
      expect(mounts).toBe(1);
      expect(unmounts).toBe(0);

      // Next parent re-render (e.g. LoadSection 5s poll) keeps ComputerRunning mounted with expanded state intact.
      rerender(<Computer environmentId="local" onOpenThread={() => {}} fallback={<span>legacy-load-list-2</span>} />);
      expect(screen.getByRole("button", { name: "running-local-true" })).toBeTruthy();
      expect(mounts).toBe(1);
      expect(unmounts).toBe(0);
    } finally {
      release();
      vi.doUnmock("../running/ComputerRunning");
    }
  });

  it("commits ComputerRunning synchronously without mounting fallback once preloaded", async () => {
    let fallbackMounts = 0;
    function FallbackProbe() {
      useState(() => ++fallbackMounts);
      return <span>legacy-load-list</span>;
    }
    vi.doMock("../running/RunningSection", () => ({
      RunningSection: () => <span>running-section</span>,
    }));
    vi.doMock("../running/ComputerRunning", () => ({
      ComputerRunning: () => <span>computer-running-warm</span>,
    }));
    const prevIdle = globalThis.requestIdleCallback;
    globalThis.requestIdleCallback = ((cb: () => void) => {
      queueMicrotask(cb);
      return 1;
    }) as typeof globalThis.requestIdleCallback;
    const { resetPreloadQueue } = await import("../../../lib/lazyChunk");
    const { runningPort } = await import("../../../lib/runningPort");
    const { bindRunning, warmRunningChunks } = await import("../running/bind");
    resetPreloadQueue();
    const release = bindRunning();
    try {
      warmRunningChunks();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
      const Computer = runningPort.parts!.Computer;
      render(<Computer environmentId="local" onOpenThread={() => {}} fallback={<FallbackProbe />} />);
      expect(screen.getByText("computer-running-warm")).toBeTruthy();
      expect(fallbackMounts).toBe(0);
    } finally {
      release();
      resetPreloadQueue();
      globalThis.requestIdleCallback = prevIdle;
      vi.doUnmock("../running/RunningSection");
      vi.doUnmock("../running/ComputerRunning");
    }
  });
});

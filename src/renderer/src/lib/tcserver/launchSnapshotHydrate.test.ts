import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LaunchSnapshot } from "@server/shared/launchSnapshot";

/**
 * The shown panes' chunks at launch (launchSnapshotHydrate.ts `launchPanesReady`): loaded before the first render,
 * while main is idle, for the threads on this window's active tab only, and never longer than the cap.
 */
const loads = vi.hoisted(() => ({ views: vi.fn(), work: vi.fn(), markdown: vi.fn() }));
vi.mock("../../surfaces/chunks", () => ({
  threadViewsChunk: { load: loads.views },
  workCanvasChunk: { load: loads.work },
}));
vi.mock("../../surfaces/markdownBody", () => ({ markdownBodyReady: loads.markdown }));

const { launchPaneNeeds, launchPanesReady } = await import("./launchSnapshotHydrate");
const { masterFacesPort } = await import("../threads/masterFacesPort");

const layout = (...ids: string[]) => ({
  tabs: [{ id: "t1", layout: { type: "split", children: ids.map((id) => ({ type: "leaf", id })) } }],
  activeTabId: "t1",
});
const thread = (id: string, meta: Record<string, unknown> = {}, rows = 1) => ({
  meta: { id, ...meta },
  rows: Array.from({ length: rows }, (_, i) => ({ sessionId: id, seq: i + 1, ts: 1, event: { type: "user-text", text: "q" } })),
  moreBefore: false,
});
const snapshot = (windows: Record<string, unknown>, threads: LaunchSnapshot["threads"]): LaunchSnapshot => ({
  v: 1,
  version: "1.0.0",
  workOn: false,
  mirror: null,
  windows,
  threads,
});

beforeEach(() => {
  for (const load of Object.values(loads)) load.mockReset().mockResolvedValue(undefined);
  masterFacesPort.preload = null;
});

describe("launchPaneNeeds", () => {
  it("asks nothing of the thread views for a plain chat", () => {
    expect(launchPaneNeeds(snapshot({ main: layout("a") }, [thread("a", { threadType: "chat" })]), "main")).toEqual({ views: false, master: false, work: false, markdown: true });
    expect(launchPaneNeeds(snapshot({ main: layout("a") }, [thread("a", { threadType: null }, 0)]), "main")).toEqual({ views: false, master: false, work: false, markdown: false });
  });

  it("asks for the thread views for a master or a non-chat thread, and the canvas for a Work thread", () => {
    expect(launchPaneNeeds(snapshot({ main: layout("a") }, [thread("a", { threadType: "chat", isMaster: true })]), "main")).toMatchObject({ views: true, master: true });
    for (const threadType of ["implementation", "planning", "project-plan", "research", "prototype", "orchestration"]) {
      expect(launchPaneNeeds(snapshot({ main: layout("a") }, [thread("a", { threadType })]), "main")).toMatchObject({ views: true, master: false });
    }
    expect(launchPaneNeeds(snapshot({ main: layout("a") }, [thread("a", { scope: "work" })]), "main").work).toBe(true);
  });

  it("reads only this window's active tab", () => {
    const snap = snapshot({ main: layout("a"), other: layout("b") }, [thread("a", { threadType: "chat" }, 0), thread("b", { threadType: "implementation", scope: "work" })]);
    expect(launchPaneNeeds(snap, "main")).toEqual({ views: false, master: false, work: false, markdown: false });
    expect(launchPaneNeeds(snap, "other")).toEqual({ views: true, master: false, work: true, markdown: true });
    expect(launchPaneNeeds(snap, "none")).toEqual({ views: false, master: false, work: false, markdown: false });
    expect(launchPaneNeeds(null, "main")).toEqual({ views: false, master: false, work: false, markdown: false });
  });
});

describe("launchPanesReady", () => {
  it("loads the thread views and the markdown renderer for an implementation thread, and settles once they are in", async () => {
    let land!: () => void;
    loads.views.mockReturnValue(new Promise<void>((resolve) => (land = resolve)));
    let settled = false;
    const ready = launchPanesReady(snapshot({ main: layout("a") }, [thread("a", { threadType: "implementation" })]), "main", 10_000).then(() => (settled = true));
    expect(loads.views).toHaveBeenCalledOnce();
    expect(loads.markdown).toHaveBeenCalledOnce();
    expect(loads.work).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(settled).toBe(false);
    land();
    await ready;
    expect(settled).toBe(true);
  });

  it("never loads the thread views for a plain chat", async () => {
    await launchPanesReady(snapshot({ main: layout("a") }, [thread("a", { threadType: "chat" })]), "main");
    expect(loads.views).not.toHaveBeenCalled();
    expect(loads.markdown).toHaveBeenCalledOnce();
  });

  it("gives up at the cap, and a failed chunk never holds the render", async () => {
    vi.useFakeTimers();
    try {
      loads.views.mockReturnValue(new Promise(() => {}));
      const ready = launchPanesReady(snapshot({ main: layout("a") }, [thread("a", { isMaster: true })]), "main", 600);
      vi.advanceTimersByTime(600);
      await expect(ready).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
    loads.work.mockRejectedValue(new Error("gone"));
    await expect(launchPanesReady(snapshot({ main: layout("a") }, [thread("a", { scope: "work" }, 0)]), "main")).resolves.toBeUndefined();
  });

  it("preloads master page chunks only when a master is on screen, chaining through extra when OneApp loads asynchronously", async () => {
    const preload = vi.fn().mockResolvedValue(undefined);
    masterFacesPort.preload = preload;
    // Ordinary implementation thread does NOT preload master chunks.
    await launchPanesReady(snapshot({ main: layout("a") }, [thread("a", { threadType: "implementation" })]), "main");
    expect(preload).not.toHaveBeenCalled();

    // Master thread chains through `extra` (OneApp chunk) to invoke `masterFacesPort.preload`.
    masterFacesPort.preload = null;
    let resolveOneApp!: () => void;
    const oneApp = new Promise<void>((r) => (resolveOneApp = r));
    const ready = launchPanesReady(snapshot({ main: layout("m") }, [thread("m", { isMaster: true })]), "main", 10_000, oneApp);
    expect(preload).not.toHaveBeenCalled();
    masterFacesPort.preload = preload;
    resolveOneApp();
    await ready;
    expect(preload).toHaveBeenCalledOnce();
  });
});

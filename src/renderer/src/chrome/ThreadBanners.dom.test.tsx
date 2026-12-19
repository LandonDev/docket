// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta } from "../lib/tcserver/types";

const { metas, notes, approvals } = vi.hoisted(() => ({
  metas: [] as SessionMeta[],
  approvals: new Map<string, unknown>(),
  notes: new Map<string, { text: string; updatedAt: number | null; path: string | null }>(),
}));
// The banner reads its metas through a filter (metaSelect.ts); the tests fill one list in place.
vi.mock("../lib/tcserver/metaSelect", () => ({
  useSessionMetasWhere: (keep: (m: SessionMeta) => boolean) => metas.filter(keep),
}));
vi.mock("../lib/tcserver/store", () => ({
  useSessionMetas: () => metas,
  usePendingApprovals: () => approvals,
  sessionFromMeta: (m: SessionMeta) => ({ harness: m.provider, model: m.model, modelSettings: {} }),
}));
const { killBackground, continueSession } = vi.hoisted(() => ({ killBackground: vi.fn(() => Promise.resolve()), continueSession: vi.fn(() => Promise.resolve()) }));
vi.mock("../lib/tcserver/commands", () => ({ resume: vi.fn(), interrupt: vi.fn(), continueSession, reasoningOf: () => "medium", killBackground }));
vi.mock("../lib/threadNotes", () => ({ useThreadNotes: (_env: string, id: string) => notes.get(id) }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { ThreadBanners } from "./ThreadBanners";

function meta(id: string, over: Partial<SessionMeta> = {}): SessionMeta {
  return {
    environmentId: "local", id, parentId: null, projectId: "p1", workspaceId: "w1", threadType: "implementation",
    planPath: null, provider: "claude", model: "m", reasoning: "medium", agentType: "implementer", title: id, cwd: "/a",
    status: "waiting", pinned: false, archived: false, permission: "supervised", fast: false, ultrafast: false,
    context1m: false, busySince: null, pausedAt: null, frozenActiveElapsed: null, nativeId: null, createdAt: 1, updatedAt: 2,
    ...over,
  } as SessionMeta;
}

afterEach(() => {
  cleanup();
  metas.length = 0;
  notes.clear();
  approvals.clear();
});

describe("the needs-you banner", () => {
  it("leaves out a thread a shown subagent hides, whatever its footer's state: its question is the toast's", async () => {
    const { subagentPort } = await import("../lib/subagentPort");
    metas.push(meta("root"), meta("other"));
    render(<ThreadBanners projectId="p1" activeSessionId="root" onOpen={() => {}} />);
    expect(screen.getByRole("alert").textContent).toBe("Needs youotherOpen");
    // The subagent shows in the root's chat place, folded or wide, no footer seated: the root is hidden, and asked by its toast.
    act(() => subagentPort.openSubagent("root", { id: "kid", environmentId: "local" }, {}));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Needs youotherOpen"));
    act(() => subagentPort.closeSubagent("root"));
    expect(screen.getByRole("alert").textContent).toBe("Needs youotherOpen");
  });

  it("carries the waiting thread's State line beside its title", () => {
    metas.push(meta("Notes feature"));
    notes.set("Notes feature", { text: "## State\n\n- [ ] blocked: which port for the panel?\n- next\n", updatedAt: 1, path: null });
    render(<ThreadBanners projectId="p1" onOpen={() => {}} />);
    const banner = screen.getByRole("alert");
    expect(banner.textContent).toBe("Needs youNotes featureblocked: which port for the panel?Open");
    expect(banner.textContent).not.toContain("·");
    expect(banner.querySelector('[data-slot="status-mark"]')?.getAttribute("data-state")).toBe("waiting");
  });

  it("says nothing extra without notes, and counts when several wait", () => {
    metas.push(meta("One"));
    const { unmount } = render(<ThreadBanners projectId="p1" onOpen={() => {}} />);
    expect(screen.getByRole("alert").textContent).toBe("Needs youOneOpen");
    unmount();
    metas.push(meta("Two"));
    notes.set("One", { text: "## State\n\n- stuck\n", updatedAt: 1, path: null });
    render(<ThreadBanners projectId="p1" onOpen={() => {}} />);
    expect(screen.getByRole("alert").textContent).toBe("Needs you2 threadsOpen first");
  });
});

describe("under One Docket's top", () => {
  it("says the open thread's own need first, and names the other threads the bars carry", async () => {
    const { needLinePort } = await import("../lib/threads/needLinePort");
    needLinePort.adds = {
      ownNeed: () => null,
      askQuiet: () => false,
      sendQuiet: () => false,
      Clear: () => null,
      Top: ({ sessionId }) => <div data-testid="top">{sessionId}</div>,
    };
    try {
      metas.push(meta("open"), meta("Ship"), meta("Docs"), meta("Fix"), meta("Port", { status: "error", treeCanContinue: true }), meta("Test", { status: "error", treeCanContinue: true }));
      render(<ThreadBanners projectId="p1" activeSessionId="open" onOpen={() => {}} />);
      const section = screen.getByRole("region", { name: "Thread alerts" });
      expect(section.firstElementChild).toBe(screen.getByTestId("top"));
      expect(screen.getByTestId("top").textContent).toBe("open");
      const [needs, failed] = screen.getAllByRole("alert");
      // Both forms are drawn; the row's width shows one (wide: "Ship, Docs and 1 more", narrow: "Ship and 2 more").
      expect(needs.textContent).toBe("Needs youShip, Docs and 1 more and 2 moreOpen first");
      expect(failed.textContent).toContain("Port and Test");
    } finally {
      needLinePort.adds = null;
    }
  });

  it("draws each title on its own, the joins muted, and a tail that is never cut and stays at a narrow width", async () => {
    const { needLinePort } = await import("../lib/threads/needLinePort");
    needLinePort.adds = { ownNeed: () => null, askQuiet: () => false, sendQuiet: () => false, Clear: () => null, Top: () => null };
    try {
      metas.push(meta("open"), meta("Port", { status: "error", treeCanContinue: true }), meta("Code and work", { status: "error", treeCanContinue: true }));
      render(<ThreadBanners projectId="p1" activeSessionId="open" onOpen={() => {}} />);
      const bar = screen.getByRole("alert");
      expect(bar.className).toContain("@container");
      const names = bar.querySelector("[data-named]")!;
      const parts = [...names.querySelectorAll("span.truncate, span.whitespace-pre")].map((e) => [e.textContent, e.className]);
      expect(parts.map(([t]) => t)).toEqual(["Port", " and ", "Code and work", " and 1 more"]);
      // Titles in full ink and cut on their own; the joins muted and never cut.
      expect(parts[0][1]).toContain("text-foreground");
      expect(parts[2][1]).toContain("truncate");
      expect(parts[1][1]).toMatch(/shrink-0.*text-muted-foreground/);
      // The second title and its join leave a narrow bar; the narrow tail shows there alone and does not shrink.
      expect(parts[1][1]).toContain("@max-[32rem]:hidden");
      expect(parts[2][1]).toContain("@max-[32rem]:hidden");
      const tail = bar.querySelector("[data-narrow]")!;
      expect(tail.className).toContain("@max-[32rem]:inline");
      expect(tail.className).toContain("shrink-0");
    } finally {
      needLinePort.adds = null;
    }
  });

  it("draws the top alone when no other thread needs him, and nothing in the old app", async () => {
    const { needLinePort } = await import("../lib/threads/needLinePort");
    const { container, unmount } = render(<ThreadBanners projectId="p1" activeSessionId="open" onOpen={() => {}} />);
    expect(container.textContent).toBe("");
    unmount();
    needLinePort.adds = { ownNeed: () => null, askQuiet: () => false, sendQuiet: () => false, Clear: () => null, Top: () => <div data-testid="top" /> };
    try {
      render(<ThreadBanners projectId="p1" activeSessionId="open" onOpen={() => {}} />);
      expect(screen.getByTestId("top")).toBeTruthy();
    } finally {
      needLinePort.adds = null;
    }
  });
});

describe("the needs-you banner beside the approval toasts", () => {
  it("says nothing of a thread whose approval a toast already carries", () => {
    metas.push(meta("Clean the build folder"));
    approvals.set("Clean the build folder", {});
    const { container } = render(<ThreadBanners projectId="p1" onOpen={() => {}} />);
    expect(container.textContent).not.toContain("Clean the build folder");
  });
});

describe("the stale-watching banner", () => {
  it("counts the stale watchers, leaves the fresh one and the thread on screen out, and Stop all stops each", async () => {
    const now = Date.now();
    const bg = (since: number) => ({ tasks: [], agents: [], batch: null, watchingSince: since });
    metas.push(
      meta("a", { status: "watching", background: bg(now - 40 * 60_000) }),
      meta("b", { status: "watching", background: bg(now - 90 * 60_000) }),
      meta("fresh", { status: "watching", background: bg(now - 5 * 60_000) }),
      meta("here", { status: "watching", background: bg(now - 60 * 60_000) }),
    );
    const onOpen = vi.fn();
    render(<ThreadBanners projectId="p1" activeSessionId="here" onOpen={onOpen} />);
    const banner = screen.getByRole("status");
    expect(banner.textContent).toBe("Watching2 threadsfor over 30 minStop allOpen");
    screen.getByText("Open").click();
    expect(onOpen).toHaveBeenCalledWith("b");
    screen.getByText("Stop all").click();
    await vi.waitFor(() => expect(killBackground).toHaveBeenCalledTimes(2));
    expect(killBackground.mock.calls.map((c) => (c as unknown as string[])[0]).sort()).toEqual(["a", "b"]);
  });

  it("renders nothing while every watcher is fresh", () => {
    metas.push(meta("fresh", { status: "watching", background: { tasks: [], agents: [], batch: null, watchingSince: Date.now() } }));
    const { container } = render(<ThreadBanners projectId="p1" onOpen={() => {}} />);
    expect(container.textContent).toBe("");
  });
});

describe("the paused and recovery banners", () => {
  it("say Paused with the subject and the batch, with Stop and Continue, and no wash", () => {
    metas.push(meta("Master", { status: "paused", treeHasPaused: true }), meta("Child", { status: "paused", treeHasPaused: true, masterId: "Master" }));
    render(<ThreadBanners projectId="p1" onOpen={() => {}} />);
    const banner = screen.getByRole("status");
    expect(banner.textContent).toBe("PausedMasterand 1 batch thread with itStopContinue");
    expect(banner.className).not.toMatch(/bg-|text-warning/);
    // Its facts sit 4px apart; the glyph keeps its 8px inside the mark.
    expect(banner.className.split(" ")).toContain("gap-1");
    expect(banner.className.split(" ")).not.toContain("gap-2");
  });

  it("says Failed with the thread and offers Continue beside the model chevron", () => {
    metas.push(meta("Search", { status: "error", treeCanContinue: true }));
    render(<ThreadBanners projectId="p1" onOpen={() => {}} />);
    const banner = screen.getByRole("alert");
    expect(banner.textContent).toBe("FailedSearchContinue");
    expect(screen.getByRole("button", { name: "Continue on another model" })).toBeTruthy();
  });

  it("the chevron opens Continue as on the thread's own model; its button continues; Escape closes", async () => {
    metas.push(meta("Search", { status: "error", treeCanContinue: true }));
    render(<ThreadBanners projectId="p1" onOpen={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Continue on another model" }));
    let popup = await screen.findByRole("dialog", { name: "Continue as" });
    fireEvent.click(within(popup).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(continueSession).toHaveBeenCalledWith("Search", { provider: "claude", model: "m", reasoning: "medium" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Continue as" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Continue on another model" }));
    popup = await screen.findByRole("dialog", { name: "Continue as" });
    fireEvent.keyDown(popup, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Continue as" })).toBeNull());
  });
});

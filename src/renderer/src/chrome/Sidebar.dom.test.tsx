// @vitest-environment jsdom
import { ArchiveDormantDialog } from "./ArchiveDormantDialog";
import { useDormantPick } from "../lib/archiveDormantThreads";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta, WorkspaceMeta } from "../lib/tcserver/types";

const ws = { id: "w1", name: "alpha", path: "/w/alpha", environmentId: "local", createdAt: 1 } as WorkspaceMeta;
const where = vi.hoisted(() => ({ pinned: false, cwd: "/w/alpha", workspaceId: "w1" as string | null, columns: [] as (string | null)[], loaded: true }));

vi.mock("../stores/project", () => ({
  useProject: (pick: (s: { projectCwd: string; selectedWorkspace: boolean; selectedProjectId: null }) => unknown) =>
    pick({ projectCwd: where.cwd, selectedWorkspace: where.pinned, selectedProjectId: null }),
  useProjectCwds: () => ({ activeTab: null, active: null, sidebarCwd: where.cwd, gitCwd: where.cwd }),
  useRailRecents: () => [],
  useSelectedWorkspaceId: () => where.workspaceId,
  useSelectedWorkspaceIds: () => (where.workspaceId ? [where.workspaceId] : null),
}));
vi.mock("../lib/tcserver/workspaces", () => ({
  useWorkspaces: () => [ws],
  useWorkspaceCatalog: () => ({ projects: [], workspaces: [ws], loaded: where.loaded }),
  workspaceStore: { getSnapshot: () => ({ projects: [], workspaces: [ws] }) },
  workspaceIdOf: () => "w1",
  workspaceLabelKey: (_: unknown, __: string, fallback: string) => fallback,
  WORK_CHATS: "~work",
}));
vi.mock("./ProjectRail", () => ({ ProjectRail: ({ cwd }: { cwd: string }) => <nav data-testid="rail" data-path={cwd} />, RailFoot: () => <div data-testid="foot" /> }));
vi.mock("./WorkspaceSessions", async () => {
  const { useState } = await import("react");
  return {
    // Records the scope each mounted column was born with.
    default: ({ workspaceId }: { workspaceId: string | null }) => {
      useState(() => where.columns.push(workspaceId));
      return <div data-testid="threads" />;
    },
  };
});
vi.mock("../lib/monaco/focusBoot", () => ({ warmProjectForCwd: () => Promise.resolve() }));
const { archive } = vi.hoisted(() => ({ archive: vi.fn(async (_id: string, _archived: boolean) => {}) }));
vi.mock("../lib/tcserver/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/tcserver/commands")>()),
  archive,
}));
// Every thread counts as seen.
vi.mock("../lib/sessionSeen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/sessionSeen")>()),
  loadLastSeen: () => ({}),
  seenFloor: () => Number.POSITIVE_INFINITY,
}));

import { sessionStore } from "../lib/tcserver/store";
import { shellStore } from "../stores/shell";
import { Sidebar } from "./Sidebar";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  archive.mockClear();
  sessionStore.reset();
});

const mount = (onNew = vi.fn()) =>
  render(
    <div className="app-shell">
      <Sidebar
        onSelectSession={() => {}}
        onOpenFile={() => {}}
        onSelectProject={() => {}}
        onOpenProject={() => {}}
        onSelectProjectCard={() => {}}
        onNewChat={() => {}}
        onNew={onNew}
      />
    </div>,
  );

describe("the workspace column", () => {
  it("is the workspace's threads under one header: its name, New thread and its menu, no tabs", async () => {
    const onNew = vi.fn();
    mount(onNew);
    expect(screen.getByRole("heading", { name: "alpha" })).toBeTruthy();
    expect(screen.getByTestId("threads")).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    expect(onNew).toHaveBeenCalledOnce();
    const menu = screen.getByRole("button", { name: "Workspace options" });
    expect(menu.getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(menu);
    const list = await screen.findByRole("menu", { name: "Workspace actions" });
    expect(within(list).getByText("New chat")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Workspace options" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps its thread list three rows tall at least, so a foot under a folded rail scrolls before it takes the list", () => {
    const { container } = mount();
    const list = container.querySelector<HTMLElement>("[data-column-list]")!;
    const classes = list.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["min-h-24", "flex-1", "overflow-y-auto"]));
    expect(classes).not.toContain("min-h-0");
  });

  it("names Work Chats' ⋯ by its column, not as a workspace's", () => {
    Object.assign(where, { cwd: "~work", workspaceId: null });
    try {
      mount();
      expect(screen.getByRole("heading", { name: "Work Chats" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Work Chats options" }).getAttribute("aria-haspopup")).toBe("menu");
      expect(screen.queryByRole("button", { name: "Workspace options" })).toBeNull();
    } finally {
      Object.assign(where, { cwd: "/w/alpha", workspaceId: "w1" });
    }
  });

  it("keeps a 40px content box under its hairline, as the title bar's rows do, so its controls sit on the strip's line", () => {
    mount();
    const header = screen.getByRole("heading", { name: "alpha" }).parentElement!;
    expect(header.className).toMatch(/\bbox-content\b/);
    expect(header.className).toMatch(/\bh-10\b/);
    expect(header.className).toMatch(/\bborder-b\b/);
  });

  it("with the rail collapsed its header is the column's top row: no Back, Forward or toggle row above it (they sit in the title bar)", () => {
    shellStore.setState({ projectRailOpen: false });
    try {
      mount();
      const header = screen.getByRole("heading", { name: "alpha" }).parentElement!;
      expect(header.parentElement!.firstElementChild).toBe(header);
      expect(screen.queryByRole("button", { name: /Back/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "Workspaces" })).toBeNull();
      expect(screen.getByTestId("foot")).toBeTruthy();
    } finally {
      shellStore.setState({ projectRailOpen: true });
    }
  });

  it("resizes from a focusable sash by 2% or Shift 10% and resets on double-click", () => {
    const { container } = mount();
    vi.spyOn(container.querySelector(".app-shell")!, "getBoundingClientRect").mockReturnValue({ width: 1000 } as DOMRect);
    const handle = screen.getByRole("separator", { name: "Resize sidebar" });
    const pane = handle.parentElement!;
    handle.focus();
    expect(document.activeElement).toBe(handle);
    expect(handle.tabIndex).toBe(0);
    expect(handle.getAttribute("aria-orientation")).toBe("vertical");
    expect(handle.className).toContain("focus-visible:bg-accent");
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(handle.getAttribute("aria-valuenow")).toBe("280");
    expect(pane.style.width).toBe("280px");
    fireEvent.keyDown(handle, { key: "ArrowRight", shiftKey: true });
    expect(handle.getAttribute("aria-valuenow")).toBe("380");
    expect(pane.style.width).toBe("380px");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(pane.style.width).toBe("360px");
    fireEvent.doubleClick(handle);
    expect(handle.getAttribute("aria-valuenow")).toBe("260");
    expect(pane.style.width).toBe("260px");
  });

  it("is headed Chats at the home", () => {
    where.cwd = "~";
    where.workspaceId = null;
    try {
      mount();
      expect(screen.getByRole("heading", { name: "Chats" })).toBeTruthy();
    } finally {
      where.cwd = "/w/alpha";
      where.workspaceId = "w1";
    }
  });

  it("waits for the catalog before it says a folder is outside every workspace, the column's rows in bones (R1-O3)", () => {
    where.cwd = "/w/elsewhere";
    where.workspaceId = null;
    where.loaded = false;
    try {
      const view = mount();
      const bones = document.querySelector("[data-column-bones] [data-region][data-bones] [skullet-loading]")!;
      expect(bones.querySelectorAll(".h-7")).toHaveLength(4);
      expect(document.querySelector("[data-column-list] [data-slot=spinner]")).toBeNull();
      expect(screen.queryByText("No project folder")).toBeNull();
      where.loaded = true;
      view.rerender(
        <div className="app-shell">
          <Sidebar onSelectSession={() => {}} onOpenFile={() => {}} onSelectProject={() => {}} onOpenProject={() => {}} onSelectProjectCard={() => {}} onNewChat={() => {}} onNew={() => {}} />
        </div>,
      );
      expect(screen.getByText("No project folder")).toBeTruthy();
      expect(document.querySelector("[data-column-bones]")).toBeNull();
    } finally {
      where.cwd = "/w/alpha";
      where.workspaceId = "w1";
      where.loaded = true;
    }
  });

    it("mounts one column per scope, so a switch never carries one workspace's folds and pages into another", () => {
    where.columns = [];
    const view = mount();
    where.cwd = "~";
    where.workspaceId = null;
    try {
      view.rerender(
        <div className="app-shell">
          <Sidebar onSelectSession={() => {}} onOpenFile={() => {}} onSelectProject={() => {}} onOpenProject={() => {}} onSelectProjectCard={() => {}} onNewChat={() => {}} onNew={() => {}} />
        </div>,
      );
      expect(where.columns).toEqual(["w1", null]);
    } finally {
      where.cwd = "/w/alpha";
      where.workspaceId = "w1";
    }
  });
});

describe("the workspace menu's Archive dormant", () => {
  const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
    ({ environmentId: "local", id, parentId: null, projectId: "p1", workspaceId: "w1", threadType: "chat", title: id, cwd: "/w/alpha", status: "idle", archived: false, pinned: false, busySince: null, createdAt: 1, updatedAt: 100, ...extra }) as SessionMeta;

  it("offers only roots and lets the user archive just masters", async () => {
    const metas = [
      meta("master", { isMaster: true }),
      meta("b-done", { threadType: "implementation", masterId: "master", status: "done" }),
      meta("b-busy", { threadType: "implementation", masterId: "master", status: "running" }),
      meta("plain"),
    ];
    for (const m of metas) sessionStore.injectPush({ push: "session", session: m }, "local");
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Workspace options" }));
    const list = await screen.findByRole("menu", { name: "Workspace actions" });
    fireEvent.click(within(list).getByRole("menuitem", { name: "Archive 2 dormant threads" }));
    render(<ArchiveDormantDialog {...useDormantPick.getState().pick!} />);
    const chats = await screen.findByRole("checkbox", { name: /Chats.*1/ });
    const masters = screen.getByRole("checkbox", { name: /Masters.*1/ });
    expect(screen.getByRole("button", { name: "Archive 2" })).toBeTruthy();
    fireEvent.click(chats);
    fireEvent.click(masters);
    expect(screen.getByRole("button", { name: "Archive 0" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(masters);
    fireEvent.click(screen.getByRole("button", { name: "Archive 1" }));
    await waitFor(() => expect(archive).toHaveBeenCalledTimes(1));
    expect(archive.mock.calls.map(([id]) => id)).toEqual(["master"]);
  });
});

it("does not select a replacement row by path while the chosen computer is gone", () => {
  where.pinned = true;
  where.workspaceId = null;
  try {
    mount();
    expect(screen.getByTestId("rail").getAttribute("data-path")).toBe("");
  } finally {
    where.pinned = false;
    where.workspaceId = "w1";
  }
});

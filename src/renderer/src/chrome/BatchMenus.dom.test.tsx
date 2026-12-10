// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { IDLE_STATUS, registry, type Environment, type EnvironmentStatus, type Link } from "../lib/connection";
import { sessionStore } from "../lib/tcserver/store";
import type { SessionMeta, WorkspaceMeta } from "../lib/tcserver/types";
import { workspaceStore } from "../lib/tcserver/workspaces";
import { resetThreadBatchForTests, useBatchPending } from "../lib/threadBatch";
import { batchMenuRows } from "../lib/threadBatchMenu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import { MenuRows } from "./menuBody";
import { ComputerMenu } from "../surfaces/computers/ComputerMenu";
import { ProjectRail, projectMenuExtraItems } from "./ProjectRail";
import { groupMenuRows } from "./TabGroupMenu";

afterEach(() => {
  cleanup();
  sessionStore.reset();
  workspaceStore.reset();
  resetThreadBatchForTests();
  localStorage.clear();
  vi.restoreAllMocks();
});

const noop = () => {};

describe("the fleet switches as menu rows", () => {
  it("project menu: Customize… first, a row with nothing to act on is inert, a live one picks", () => {
    const onPick = vi.fn();
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent aria-label="Workspace actions">
          <MenuRows
            kind="dropdown"
            items={groupMenuRows({ actions: false, extra: projectMenuExtraItems(false, true, { pause: 3, resume: 0, stop: 3, archiveDone: 0 }) })}
            onPick={onPick}
          />
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    expect(screen.getAllByRole("menuitem")[0]!.textContent).toBe("Customize…");
    expect(screen.getByRole("menuitem", { name: "Resume all" }).getAttribute("aria-disabled")).toBe("true");
    // Stop all loses nothing (Resume all follows it): the row keeps the menu's ink, only its confirm's verb is red (council M F6.1).
    expect(screen.getByRole("menuitem", { name: "Stop all…" }).getAttribute("data-variant")).toBe("default");
    expect(screen.getByRole("menuitem", { name: "Archive done…" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Pause all…" }));
    expect(onPick).toHaveBeenCalledWith("batch-pause");
  });

  it("the rows: Mark all read first, then the switches, zero rows disabled", () => {
    const onPick = vi.fn();
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent aria-label="Host actions">
          <MenuRows kind="dropdown" items={batchMenuRows({ pause: 0, resume: 2, stop: 0, archiveDone: 1 }, 4)} onPick={onPick} />
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const names = screen.getAllByRole("menuitem").map((el) => el.textContent);
    expect(names).toEqual(["Mark all read", "Pause all…", "Resume all", "Stop all…", "Archive done…"]);
    expect(screen.getByRole("menuitem", { name: "Pause all…" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("menuitem", { name: "Resume all" }).getAttribute("aria-disabled")).toBeNull();
    expect(screen.getAllByRole("menuitem").every((el) => el.querySelector("svg"))).toBe(true);
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark all read" }));
    expect(onPick).toHaveBeenCalledWith("read");
  });
});

// ── the rows as mounted: the rail's project menu and a host's row ─────────

const env = (id: string, name: string): Environment => ({ id, name, routes: [], credentialRef: null });
const HOSTS = [env("local", "This Mac"), env("env_box", "box")];
const MAC = "/Users/me/IdeaProjects/app";
const BOX = "/srv/agents/work/app";
const WORKSPACES = [
  { id: "w-mac", name: "app", path: MAC, git: true, createdAt: 1, environmentId: "local", linkId: "wl_app" },
  { id: "w-box", name: "app", path: BOX, git: true, createdAt: 1, environmentId: "env_box", linkId: "wl_app" },
] as WorkspaceMeta[];
const thread = (id: string, environmentId: string, workspaceId: string, status: SessionMeta["status"]): SessionMeta =>
  ({
    id,
    environmentId,
    workspaceId,
    parentId: null,
    projectId: null,
    threadType: "chat",
    title: id,
    cwd: WORKSPACES.find((w) => w.id === workspaceId)!.path,
    status,
    archived: false,
    pinned: false,
    busySince: null,
    createdAt: 1,
    updatedAt: 1,
  }) as SessionMeta;
const THREADS = [thread("mac-run", "local", "w-mac", "running"), thread("box-run", "env_box", "w-box", "running")];

const link = (environmentId: string): Link => ({
  environmentId,
  connected: true,
  profile: "local",
  request: <T,>(method: string) =>
    Promise.resolve(
      (method === "workspace.list"
        ? WORKSPACES.filter((w) => w.environmentId === environmentId)
        : method === "project.list"
          ? []
          : method === "session.list"
            ? THREADS.filter((t) => t.environmentId === environmentId)
            : null) as T,
    ),
  onPush: () => () => {},
  onOpen: () => () => {},
  onClose: () => () => {},
});

function Pending() {
  const pending = useBatchPending();
  return <output data-testid="pending">{pending ? JSON.stringify(pending) : ""}</output>;
}

/** Each host's link open, as the app has it when the verbs are offered; `down` names hosts whose link is not. */
async function mountTwoHosts(ui: React.ReactNode, down: readonly string[] = []) {
  // One object per host, as the registry keeps them: a snapshot read must return the same one each time.
  const statuses = new Map<string, EnvironmentStatus>(HOSTS.map((h) => [h.id, { ...IDLE_STATUS, transport: down.includes(h.id) ? "offline" : "open", fresh: true }]));
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue(HOSTS);
  vi.spyOn(registry, "environment").mockImplementation((id) => HOSTS.find((e) => e.id === id));
  vi.spyOn(registry, "statusOf").mockImplementation((id) => statuses.get(id) ?? IDLE_STATUS);
  vi.spyOn(registry, "statuses").mockReturnValue(statuses);
  for (const host of HOSTS) {
    workspaceStore.attach(link(host.id));
    sessionStore.attach(link(host.id));
  }
  await act(() => new Promise((r) => setTimeout(r, 0)));
  render(
    <>
      {ui}
      <Pending />
    </>,
  );
}

describe("the fleet switches as mounted", () => {
  it("the rail's project menu acts on every copy of a linked workspace", async () => {
    await mountTwoHosts(
      <ProjectRail cwd="~" recents={[{ path: MAC, openedAt: 2 }, { path: BOX, openedAt: 1 }]} onSelectProject={noop} onOpenProject={noop} />,
    );
    const options = screen.getAllByRole("button", { name: "Workspace options" });
    expect(options).toHaveLength(1);
    fireEvent.click(options[0]);
    expect((await screen.findByRole("menuitem", { name: "Resume all" })).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Pause all…" }));
    const pending = JSON.parse(screen.getByTestId("pending").textContent ?? "null");
    expect(pending).toMatchObject({ action: "pause", scope: { kind: "project", path: MAC, paths: [MAC, BOX], name: "app" } });
  });

  /** A computer's block on Overview, its menu over it (surfaces/computers/ComputerMenu.tsx). */
  const block = (
    <ComputerMenu onAddWorkspace={noop}>
      <div>
        <section data-menu-id="env_box" aria-label="box" tabIndex={0} />
      </div>
    </ComputerMenu>
  );
  const openBlock = async () => {
    fireEvent.contextMenu(screen.getByRole("region", { name: "box" }), { clientX: 10, clientY: 10 });
    await act(() => new Promise((r) => setTimeout(r, 0)));
  };

  it("a computer's menu on Overview runs them on that computer alone", async () => {
    await mountTwoHosts(block);
    await openBlock();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pause all…" }));
    const pending = JSON.parse(screen.getByTestId("pending").textContent ?? "null");
    expect(pending).toEqual({ action: "pause", scope: { kind: "host", environmentId: "env_box", name: "box" } });
  });

  // D5: with a host's link down its verbs are held, the link's words their reason; nothing is asked of it.
  it("holds a down computer's verbs with the link's words", async () => {
    await mountTwoHosts(block, ["env_box"]);
    await openBlock();
    const pause = await screen.findByRole("menuitem", { name: "Pause all…" });
    expect(pause.getAttribute("aria-disabled")).toBe("true");
    expect(pause.getAttribute("aria-description")).toBe("Box is offline");
    fireEvent.click(pause);
    expect(screen.getByTestId("pending").textContent).toBe("");
  });

  it("holds the project menu's switches while every copy's host is down", async () => {
    await mountTwoHosts(
      <ProjectRail cwd="~" recents={[{ path: MAC, openedAt: 2 }, { path: BOX, openedAt: 1 }]} onSelectProject={noop} onOpenProject={noop} />,
      ["local", "env_box"],
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Workspace options" })[0]);
    const pause = await screen.findByRole("menuitem", { name: "Pause all…" });
    expect(pause.getAttribute("aria-disabled")).toBe("true");
    expect(pause.getAttribute("aria-description")).toBe("This Mac is offline");
    fireEvent.click(pause);
    expect(screen.getByTestId("pending").textContent).toBe("");
  });
});

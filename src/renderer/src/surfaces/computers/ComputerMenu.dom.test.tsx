// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEGRADED_GRACE_MS, registry, type Environment, type EnvironmentStatus, type Link } from "../../lib/connection";
import { subscribeEnvironmentSwitch } from "../../lib/environmentSwitch";
import { sessionStore } from "../../lib/tcserver/store";
import type { SessionMeta } from "../../lib/tcserver/types";
import { resetThreadBatchForTests, useBatchPending } from "../../lib/threadBatch";
import { shell } from "../../stores/shell";
import { warmMenus } from "../../chrome/menuRows";
import { menuChunk } from "../chunks";
import { ComputerMenu, computerMenuRows, pickComputerRow, type ComputerMenuFacts } from "./ComputerMenu";
import { screenMachine } from "../../lib/screenMachines";
import { resetScreens, screensStore } from "../../lib/screens";

/**
 * A computer's menu on Overview (ComputerMenu.tsx), the rail's retired Hosts submenu moved: Switch to, Add workspace
 * here…, its fleet switches, the same over every computer, and Settings; held while the computer is away, cut to
 * Switch to and Settings for a key that may only read.
 */

// Each computer has one unread thread, named for it, so Mark all read has something to mark.
const seen = vi.hoisted(() => vi.fn());
vi.mock("../../lib/sessionSeen", async (original) => ({ ...(await original<typeof import("../../lib/sessionSeen")>()), markSessionsSeen: seen }));
vi.mock("../../lib/markRead", async (original) => ({
  ...(await original<typeof import("../../lib/markRead")>()),
  threadsToMarkReadOnHost: (_metas: unknown, id: string) => ({ ids: [`${id}-unread`], at: 5 }),
}));

// a desktop: Show screen is offered on one alone (lib/screenMachines.ts)
vi.mock("../../lib/computerSessions", async (original) => ({ ...(await original<typeof import("../../lib/computerSessions")>()), previewContext: () => ({ desktop: true, localId: null }) }));

beforeAll(async () => {
  await menuChunk.load();
  warmMenus();
});

const env = (id: string, name: string): Environment => ({ id, name, routes: [], credentialRef: null });
const LOCAL = env("local", "This Mac");
const BOX = env("env_box", "box");

const status = (transport: EnvironmentStatus["transport"], platform?: string): EnvironmentStatus => ({
  transport,
  fresh: true,
  lastHello: platform ? { environmentId: "x", contract: 1, caps: [], build: { platform } as never } : null,
  lastError: null,
  nextRetryAt: null,
  route: null,
  attempts: 0,
});

function hosts(environments: Environment[], statuses: Record<string, EnvironmentStatus>) {
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue(environments);
  vi.spyOn(registry, "environment").mockImplementation((id) => environments.find((e) => e.id === id));
  const map = new Map(environments.map((e) => [e.id, statuses[e.id] ?? status("open")] as const));
  vi.spyOn(registry, "statuses").mockReturnValue(map);
  vi.spyOn(registry, "statusOf").mockImplementation((id) => map.get(id) ?? status("offline"));
}

const meta = (id: string, environmentId: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ environmentId, id, parentId: null, projectId: null, workspaceId: null, threadType: "chat", title: id, cwd: "/tmp", status: "idle", archived: false, pinned: false, busySince: null, createdAt: 1, updatedAt: 1, ...extra }) as SessionMeta;

const flush = () => new Promise((r) => setTimeout(r, 0));

function listing(environmentId: string, metas: SessionMeta[]): Link {
  return {
    environmentId,
    connected: true,
    profile: "local",
    request: <T,>(method: string) => Promise.resolve((method === "session.list" ? metas : null) as T),
    onPush: () => () => {},
    onOpen: () => () => {},
    onClose: () => () => {},
  };
}

function Pending() {
  const pending = useBatchPending();
  return <output data-testid="pending">{pending ? `${pending.action}:${JSON.stringify(pending.scope)}` : ""}</output>;
}

/** Two computers' blocks under one menu, as Overview draws them. */
function Blocks({ onAdd = () => {} }: { onAdd?: (id: string) => void }) {
  return (
    <>
      <ComputerMenu onAddWorkspace={onAdd}>
        <div>
          <section data-menu-id="local" aria-label="This Mac" tabIndex={0} />
          <section data-menu-id="env_box" aria-label="box" tabIndex={0} />
          <section aria-label="Windows VM" tabIndex={0} />
        </div>
      </ComputerMenu>
      <Pending />
    </>
  );
}

async function openOn(name: string) {
  fireEvent.contextMenu(screen.getByRole("region", { name }), { clientX: 10, clientY: 10 });
  await act(flush);
}

const items = () => screen.getAllByRole("menuitem").map((el) => el.textContent);

beforeEach(() => resetThreadBatchForTests());
afterEach(() => {
  cleanup();
  seen.mockClear();
  sessionStore.reset();
  vi.restoreAllMocks();
});

describe("a computer's menu", () => {
  it("is Switch to, Add workspace here…, Mark all read, the fleet switches, Every computer, Settings", async () => {
    hosts([LOCAL, BOX], {});
    const onAdd = vi.fn();
    render(<Blocks onAdd={onAdd} />);
    await openOn("box");
    expect(items()).toEqual(["Switch to box", "Add workspace here…", "Mark all read", "Pause all…", "Resume all", "Stop all…", "Archive done…", "Every computer", "Settings"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Add workspace here…" }));
    expect(onAdd).toHaveBeenCalledWith("env_box");
  });

  it("opens on a computer's block alone: the Windows VM's has none", async () => {
    hosts([LOCAL, BOX], {});
    render(<Blocks />);
    await openOn("Windows VM");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("has no Every computer with one computer", () => {
    const facts: ComputerMenuFacts = {
      id: "local",
      name: "This Mac",
      current: "local",
      computers: 1,
      may: true,
      counts: { pause: 0, resume: 0, stop: 0, archiveDone: 0 },
      unread: 0,
      everyCounts: { pause: 0, resume: 0, stop: 0, archiveDone: 0 },
      everyUnread: 0,
      held: null,
    };
    const ids = computerMenuRows(facts).flatMap((row) => ("id" in row ? [row.id] : []));
    expect(ids).toEqual(["add", "read", "batch-pause", "batch-resume", "batch-stop", "batch-archiveDone", "settings"]);
  });

  it("offers Show screen on another Mac this window may watch, after Switch to, and its pick puts the screen in Screens", () => {
    const facts: ComputerMenuFacts = {
      id: "env_mini",
      name: "Mac mini",
      current: "local",
      computers: 2,
      may: false,
      counts: { pause: 0, resume: 0, stop: 0, archiveDone: 0 },
      unread: 0,
      everyCounts: { pause: 0, resume: 0, stop: 0, archiveDone: 0 },
      everyUnread: 0,
      held: null,
      screen: true,
    };
    const ids = (f: ComputerMenuFacts) => computerMenuRows(f).flatMap((row) => ("id" in row ? [row.id] : []));
    expect(ids(facts).slice(0, 2)).toEqual(["switch", "screen"]);
    expect(ids({ ...facts, screen: false })).not.toContain("screen");
    const open = vi.spyOn(shell, "openComputers").mockImplementation(() => undefined);
    pickComputerRow("screen", "env_mini", () => undefined);
    expect(screensStore.getState().pick).toBe("env_mini\nscreen:env_mini");
    expect(open).toHaveBeenCalledWith("screens");
    resetScreens();
  });

  // rail-05: every verb of its own goes to that computer, so a computer away holds them, its state the reason.
  it("holds a computer's own rows while it is away, its state the reason, once the link's grace from the drop ends", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      hosts([LOCAL, BOX], { local: status("open", "darwin"), env_box: status("reconnecting", "linux") });
      render(<Blocks />);
      fireEvent.contextMenu(screen.getByRole("region", { name: "box" }), { clientX: 10, clientY: 10 });
      await act(() => vi.advanceTimersByTimeAsync(0));
      // A blip holds nothing (council 5 F10.1).
      expect(screen.getByRole("menuitem", { name: "Add workspace here…" }).getAttribute("aria-disabled")).not.toBe("true");
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await act(() => vi.advanceTimersByTimeAsync(DEGRADED_GRACE_MS + 1));
      fireEvent.contextMenu(screen.getByRole("region", { name: "box" }), { clientX: 10, clientY: 10 });
      await act(() => vi.advanceTimersByTimeAsync(0));
      for (const name of ["Switch to box", "Add workspace here…", "Pause all…"]) {
        const row = screen.getByRole("menuitem", { name });
        expect(row.getAttribute("aria-disabled")).toBe("true");
        expect(row.getAttribute("aria-description")).toBe("Reconnecting to box…");
      }
      // Every computer is not that computer's alone, and Settings is this window's own page.
      expect(screen.getByRole("menuitem", { name: "Every computer" }).getAttribute("aria-disabled")).not.toBe("true");
      expect(screen.getByRole("menuitem", { name: "Settings" }).getAttribute("aria-disabled")).not.toBe("true");
    } finally {
      vi.useRealTimers();
    }
  });

  // D5: a key that may only read is offered no verb its computer would refuse.
  it("offers a read key's computer Switch to and its Settings page alone", async () => {
    const read = { ...status("open", "linux"), lastHello: { environmentId: "x", contract: 1, caps: ["read"], key: { id: "k", name: "Laptop" } } } as EnvironmentStatus;
    hosts([LOCAL, BOX], { local: status("open", "darwin"), env_box: read });
    render(<Blocks />);
    await openOn("box");
    expect(items().filter((name) => name !== "Every computer")).toEqual(["Switch to box", "Settings"]);
  });

  it("offers a screen of his own Macs and PCs, never of a given or managed computer, one the box names no kind for, or the box", () => {
    const MINI = env("env_mini", "Mac mini");
    const GAMING = env("env_gaming", "Gaming PC");
    const PURDUE = env("env_purdue", "Purdue PC");
    const LENT = env("env_lent", "Lent PC");
    const AIR = env("env_air", "MacBook Air");
    const box = status("open", "linux");
    box.lastHello = { ...box.lastHello!, caps: ["read", "operate", "approve", "give"], kinds: { env_mini: { kind: "admin" }, env_gaming: { kind: "own" }, env_purdue: { kind: "managed" }, env_lent: { kind: "given" } } as never };
    hosts([LOCAL, BOX, MINI, GAMING, PURDUE, LENT, AIR], { env_box: box, env_air: status("open", "darwin"), env_mini: status("open", "darwin"), env_gaming: status("open", "win32"), env_purdue: status("open", "win32"), env_lent: status("open", "win32") });
    expect(["local", "env_mini", "env_gaming", "env_purdue", "env_lent", "env_air", "env_box"].filter(screenMachine)).toEqual(["env_mini", "env_gaming"]);
  });

  it("has no Switch to on the computer on screen", async () => {
    hosts([LOCAL, BOX], {});
    render(<Blocks />);
    await openOn("This Mac");
    expect(screen.queryByRole("menuitem", { name: /^Switch to/ })).toBeNull();
  });

  it("switches the window to another computer", async () => {
    hosts([LOCAL, BOX], {});
    const switched = vi.fn();
    const off = subscribeEnvironmentSwitch(switched);
    render(<Blocks />);
    await openOn("box");
    fireEvent.click(screen.getByRole("menuitem", { name: "Switch to box" }));
    expect(switched).toHaveBeenCalledWith("env_box");
    off();
  });

  it("asks the fleet switches' confirm scoped to the computer, a switch with nothing to act on disabled", async () => {
    hosts([LOCAL, BOX], {});
    sessionStore.attach(listing("env_box", [meta("run", "env_box", { status: "running" })]));
    await act(flush);
    render(<Blocks />);
    await openOn("box");
    expect(screen.getByRole("menuitem", { name: "Resume all" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Stop all…" }));
    expect(screen.getByTestId("pending").textContent).toBe('stop:{"kind":"host","environmentId":"env_box","name":"box"}');
  });

  it("asks the same switches over every computer from Every computer", async () => {
    hosts([LOCAL, BOX], {});
    sessionStore.attach(listing("env_box", [meta("run", "env_box", { status: "running" })]));
    await act(flush);
    render(<Blocks />);
    await openOn("This Mac");
    fireEvent.click(screen.getByRole("menuitem", { name: "Every computer" }));
    await act(flush);
    const every = await screen.findByRole("menu", { name: "Every computer's threads" });
    fireEvent.click(within(every).getByRole("menuitem", { name: "Pause all…" }));
    expect(screen.getByTestId("pending").textContent).toBe('pause:{"kind":"all"}');
  });

  it.each([
    ["box", "computer:env_box"],
    ["This Mac", "here"],
  ])("opens the pressed computer's own page in Settings (%s)", async (name, page) => {
    hosts([LOCAL, BOX], {});
    const open = vi.spyOn(shell, "openSettings").mockImplementation(() => {});
    render(<Blocks />);
    await openOn(name);
    fireEvent.click(screen.getByRole("menuitem", { name: "Settings" }));
    expect(open).toHaveBeenCalledWith(page);
  });

  it("marks that computer's threads read, or every computer's from Every computer", async () => {
    hosts([LOCAL, BOX], {});
    render(<Blocks />);
    await openOn("box");
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark all read" }));
    expect(seen.mock.calls).toEqual([[["env_box-unread"], 5]]);
    seen.mockClear();
    await openOn("box");
    fireEvent.click(screen.getByRole("menuitem", { name: "Every computer" }));
    await act(flush);
    const every = await screen.findByRole("menu", { name: "Every computer's threads" });
    fireEvent.click(within(every).getByRole("menuitem", { name: "Mark all read" }));
    expect(seen.mock.calls).toEqual([
      [["local-unread"], 5],
      [["env_box-unread"], 5],
    ]);
  });
});

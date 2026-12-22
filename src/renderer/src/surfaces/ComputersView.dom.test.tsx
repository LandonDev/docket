// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComputerTile } from "../lib/computers";
import { closeFullWindow, fullWindowTarget, toggleFullScreen } from "../lib/fullWindow";
import { closePopOut, popOutTarget, requestStage } from "../lib/popOut";
import { registry } from "../lib/connection/registry";
import { DEGRADED_GRACE_MS, degradedNow } from "../lib/connection/degraded";
import { awayWords, ComputersPage, PICTURE_STOPPED, screenAwayPlate, computersState, ComputersView, LOST_TRIES, lostPlate, PICK_A_COMPUTER, pictureFrame, RestingVmPicture, Stage, tileLine } from "./ComputersView";
import fixtures from "./ComputersView.fixtures";
import type { BarReading } from "./threads/computer/ComputerBar";
import { tile } from "./threads/computer/FullWindow.fixtures";
import { restingVmTiles } from "../lib/winvmWake";
import { HAND_BACK_AFTER_MS, resetDriveHold } from "../lib/driveHold";
import { pickScreen, resetScreens, screenRowKey, screenTile, screensStore, setScreenDriving } from "../lib/screens";
import { resetTakeOver } from "../lib/takeOver";
import { tileKey } from "../lib/computers";
import { hostState, type HostLink, type HostState } from "@shared/hostState";
import { shellStore } from "../stores/shell";

const h = vi.hoisted(() => ({
  tiles: [] as ComputerTile[],
  // whole screens drawn from the window's own stage record, as lib/computerTiles.ts draws them: env → name
  screens: {} as Record<string, string>,
  // the computers Screens lists (lib/screenMachines.ts), and every computer's state in his order
  machines: [] as string[],
  hosts: [] as HostState[],
  desktop: true,
  streams: [] as { key: string; take: boolean | undefined; run: boolean }[],
  // each stream a place holds now, by its key, and every acquire there has been
  open: new Map<string, number>(),
  acquires: [] as string[],
  ended: null as string | null,
  refused: null as string | null,
  retried: 0,
  readings: {} as Record<string, BarReading>,
}));
const lock = vi.hoisted(() => ({ locked: false }));
vi.mock("../lib/screens", async (original) => ({ ...(await original<typeof import("../lib/screens")>()), useScreenLocked: (env: string) => !!env && lock.locked }));
vi.mock("../lib/computerTiles", async (original) => {
  const screens = await import("../lib/screens");
  return {
    ...(await original<typeof import("../lib/computerTiles")>()),
    useComputers: () => {
      const state = screens.useScreensState();
      const shown = Object.entries(h.screens);
      return shown.length ? [...h.tiles, ...shown.map(([env, name]) => screens.screenTile(env, name, state))] : h.tiles;
    },
  };
});
vi.mock("../lib/screenMachines", async (original) => ({ ...(await original<typeof import("../lib/screenMachines")>()), useScreenMachines: () => h.machines }));
vi.mock("../lib/hostState", async (original) => ({ ...(await original<typeof import("../lib/hostState")>()), useHostStates: () => h.hosts, useHostState: (id: string | null | undefined) => h.hosts.find((x) => x.id === id) ?? null }));
vi.mock("../lib/computerSessions", async (original) => ({ ...(await original<typeof import("../lib/computerSessions")>()), previewContext: () => ({ desktop: h.desktop, localId: null }) }));
vi.mock("./threads/computer/Viewport", async (original) => {
  const actual = await original<typeof import("./threads/computer/Viewport")>();
  const { useEffect } = await import("react");
  return {
    ...actual,
    // the stream itself is the viewport tests' business: here, what a tile asks of it
    useLiveStream: (entry: { previewKey?: string } | null, run: boolean, _box: unknown, _measure: unknown, opts?: { take?: boolean; read?: boolean }) => {
      h.streams.push({ key: entry?.previewKey ?? "", take: opts?.take, run });
      // what videoStreams would hold: one acquire while the place runs, released as it goes
      const held = entry?.previewKey ?? "";
      useEffect(() => {
        if (!run || !held) return;
        h.acquires.push(held);
        h.open.set(held, (h.open.get(held) ?? 0) + 1);
        return () => {
          const n = (h.open.get(held) ?? 1) - 1;
          if (n) h.open.set(held, n);
          else h.open.delete(held);
        };
      }, [held, run]);
      const state = h.refused ? { status: "ended", reason: "refused", refused: h.refused } : h.ended ? { status: "ended", reason: h.ended } : { status: "live", app: "Chromium", window: "Concur", width: 1280, height: 800, drawn: true };
      return { state, retry: () => void h.retried++, canvas: { current: null }, ring: { current: null }, mode: "video", reading: opts?.read ? h.readings[entry?.previewKey ?? ""] : null };
    },
  };
});
// the window's own buttons belong to the frame's tests
vi.mock("../chrome/WindowControls", () => ({ WindowControls: () => null }));
vi.mock("../chrome/TitleBar", () => ({ OverlayNav: () => null }));

beforeEach(() => {
  h.tiles = [];
  h.screens = {};
  h.machines = [];
  h.hosts = [];
  h.open.clear();
  h.acquires.length = 0;
  resetScreens();
  resetTakeOver();
  h.desktop = true;
  h.streams.length = 0;
  h.ended = null;
  h.refused = null;
  h.retried = 0;
  h.readings = {};
});
afterEach(() => {
  resetTakeOver();
  resetDriveHold();
  cleanup();
  vi.restoreAllMocks();
});

/** One computer on the stage, its bar in the header, with no picture drawn: what the bar holds. */
const staged = (t: ComputerTile, onOpenSession: (thread: string, host: string) => void = () => undefined, picture?: React.ReactNode) =>
  render(<ComputersPage tiles={[t]} remembered={tileKey(t, [t])} onOpenSession={onOpenSession} pictureOf={() => picture ?? null} size={{ width: 1200, height: 800 }} />);
/** The Windows VM's row, which comes to the stage as the page opens only as his remembered pick. */
const VM = "box\nvm:windows";
const bar = (): HTMLElement => document.querySelector<HTMLElement>('[data-slot="computer-bar"]')!;

describe("the Computers page", () => {
  it("keeps the same picture through Take over: one call, and the page's tile, box and canvas stay as its row moves to the pane's thread", async () => {
    const { computerSessionsStore } = await import("../lib/computerSessions");
    const calls: { method: string; params: unknown }[] = [];
    const base = tile();
    vi.spyOn(registry, "link").mockImplementation(
      () =>
        ({
          request: async (method: string, params: unknown) => {
            calls.push({ method, params });
            if (method === "computer.drive") {
              computerSessionsStore.setState({
                byHost: { box: [{ ...base.entry.row, threadId: "t1", running: null, driver: "owner" }] },
                serviceByHost: {},
              });
            }
          },
        }) as never,
    );
    const page = (): React.ReactElement => <ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />;
    // a subagent's thread drives the page of the pane t1
    h.tiles = [tile({ id: "box\nsub", pane: "t1", entry: { ...base.entry, row: { ...base.entry.row, threadId: "sub" }, previewKey: "sub" } })];
    const view = render(page());
    const article = screen.getByRole("article");
    const face = document.querySelector<HTMLElement>('[data-face="live"]')!;
    const canvas = face.querySelector("canvas")!;
    expect(canvas.className).not.toContain("invisible");
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    // what the host lists once the session is stopped: the page under the pane's own thread, his
    h.tiles = [tile({ id: "box\nt1", pane: "t1", driving: true, doing: null, entry: { ...base.entry, row: { ...base.entry.row, threadId: "t1", running: null, driver: "owner" }, previewKey: "t1" } })];
    view.rerender(page());
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Hand back" })).not.toBeNull());
    // one call: the host hands him the wheel, then stops the agent's session itself
    expect(calls).toEqual([{ method: "computer.drive", params: { computer: "browser:t1", driver: "owner" } }]);
    expect(screen.getByRole("article")).toBe(article);
    expect(document.querySelector('[data-face="live"]')).toBe(face);
    expect(face.querySelector("canvas")).toBe(canvas);
    // still playing: the stream of the pane's page runs on it, and its frame is not hidden
    expect(h.streams.at(-1)).toMatchObject({ key: "t1", run: true });
    expect(canvas.className).not.toContain("invisible");
    expect(screen.getByText("You are driving")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    computerSessionsStore.setState({ byHost: {}, serviceByHost: {} });
  });

  it("uses the selected picture’s live readings in the stage bar", async () => {
    const live = tile();
    h.tiles = [live];
    h.readings[live.entry.previewKey!] = { delayMs: 31, fps: 48, picture: { width: 1280, height: 800 }, link: "good" };
    const page = () => <ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />;
    const view = render(page());
    const delay = screen.getByRole("button", { name: "Delay 31 ms, details" });
    fireEvent.click(delay);
    expect(await screen.findByText("48 a second")).not.toBeNull();
    expect(screen.getByText("1280 × 800")).not.toBeNull();
    h.readings = {};
    view.rerender(page());
    expect(screen.queryByRole("button", { name: "Delay 31 ms, details" })).toBeNull();
  });

  it("draws every fixture: one stage at most, a row for each listed thing, or the one empty state", () => {
    for (const fixture of fixtures) {
      const view = render(<ComputersPage {...fixture.props} />);
      const rows = (fixture.props.groups ?? []).flatMap((g) => g.rows).length;
      // before the box answers the list is its sample's three rows, in bones
      if (fixture.props.state?.kind === "reading") expect(view.getByLabelText("Loading computers").querySelectorAll("[data-screen-row]"), fixture.name).toHaveLength(3);
      else expect(view.container.querySelectorAll("[data-screen-row]").length, fixture.name).toBe(rows);
      expect(view.container.querySelectorAll('[data-slot="computer-tile"]').length, fixture.name).toBeLessThanOrEqual(1);
      if (!fixture.props.tiles.length && fixture.props.state?.kind !== "reading") expect(view.container.textContent, fixture.name).toContain("Nothing is being driven");
      view.unmount();
    }
  });
  /** Council round 1, sitting E (R1-E20): "Nothing is being driven" before any computer answered and while one was away. */
  it("waits in the stage's shape until a connected computer answers, names computers away, and is idle only once all have", () => {
    expect(computersState([{ name: "The box", linked: true, read: false }, { name: "This Mac", linked: true, read: true }])).toEqual({ kind: "reading" });
    expect(computersState([{ name: "The box", linked: false, read: false }])).toEqual({ kind: "away", names: [{ name: "The box" }] });
    expect(computersState([{ name: "The box", linked: true, read: true }, { name: "Studio", linked: false, read: false }])).toEqual({ kind: "idle", away: [{ name: "Studio" }] });
    // A computer away carries its one state: asleep says so, not plain offline.
    expect(computersState([{ name: "Mac mini", linked: false, read: false, word: "Asleep", sentence: "Mac mini is asleep" }])).toEqual({ kind: "away", names: [{ name: "Mac mini", word: "Asleep", sentence: "Mac mini is asleep" }] });
    expect(computersState([])).toEqual({ kind: "idle", away: [] });
    expect(awayWords([{ name: "The box" }, { name: "This Mac" }, { name: "Studio" }])).toBe("The box, This Mac and Studio are offline");
    expect(awayWords([{ name: "Studio" }, { name: "Mac mini", word: "Asleep", sentence: "Mac mini is asleep" }])).toBe("Studio is offline and Mac mini is asleep");
    const shown = render(<ComputersPage tiles={[]} onOpenSession={() => undefined} state={{ kind: "reading" }} />);
    expect(screen.getByLabelText("Loading computers")).not.toBeNull();
    expect(screen.queryByText("Nothing is being driven")).toBeNull();
    shown.rerender(<ComputersPage tiles={[]} onOpenSession={() => undefined} state={{ kind: "away", names: [{ name: "The box" }] }} />);
    expect(screen.getByText("The box is offline")).not.toBeNull();
    expect(screen.queryByText("Nothing is being driven")).toBeNull();
    shown.rerender(<ComputersPage tiles={[]} onOpenSession={() => undefined} state={{ kind: "idle", away: [{ name: "The box", word: "Signed out", sentence: "The box no longer lets this computer in" }] }} />);
    expect(screen.getByText("Nothing is being driven")).not.toBeNull();
    expect(screen.getByText("The box no longer lets this computer in.")).not.toBeNull();
  });

  it("says nothing is being driven, with one line and no action", () => {
    render(<ComputersPage tiles={[]} onOpenSession={() => undefined} />);
    expect(screen.getByText("Nothing is being driven")).not.toBeNull();
    expect(screen.getByText("A browser or an app an agent is using shows here, live.")).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("puts the list beside the stage on the right, 176 to 240px and 16px from it, and under it on a page under 640px", () => {
    const tiles = Array.from({ length: 3 }, (_, i) => tile({ id: `box\nt${i}`, title: `Thread ${i}`, computer: `browser:t${i}`, pane: `t${i}` }));
    const layout = (width: number) => {
      const view = render(<ComputersPage tiles={tiles} onOpenSession={() => undefined} pictureOf={() => null} size={{ width, height: 860 }} />);
      const grid = view.container.querySelector<HTMLElement>('[data-slot="computer-tiles"]')!;
      const found = { strip: grid.dataset.strip, columns: grid.style.gridTemplateColumns, gap: grid.className.includes("gap-4"), list: grid.lastElementChild!.querySelector('[data-slot="screen-list"]') !== null };
      view.unmount();
      return found;
    };
    // the list is the grid's second cell: on the right, the stage's picture keeps the bar's left edge
    expect(layout(1200)).toEqual({ strip: "side", columns: "minmax(0, 1fr) 210px", gap: true, list: true });
    expect(layout(700).columns).toBe("minmax(0, 1fr) 176px");
    expect(layout(2400).columns).toBe("minmax(0, 1fr) 240px");
    expect(layout(520)).toEqual({ strip: "below", columns: "minmax(0, 1fr)", gap: true, list: true });
  });
  it("puts a row on the stage at its press, remembers it, and lets nothing move there by itself while he watches", () => {
    const row = tile().entry.row;
    const older = tile({ id: "box\na", title: "Older", computer: "browser:a", pane: "a", entry: { ...tile().entry, row: { ...row, threadId: "a", lastCallAt: 1 } } });
    const newer = tile({ id: "box\nb", title: "Newer", computer: "browser:b", pane: "b", entry: { ...tile().entry, row: { ...row, threadId: "b", lastCallAt: 9 } } });
    const page = (tiles: ComputerTile[]) => <ComputersPage tiles={tiles} onOpenSession={() => undefined} pictureOf={() => null} size={{ width: 1200, height: 860 }} />;
    const view = render(page([older, newer]));
    const staged = (): string | null => view.container.querySelector("[data-stage]")?.getAttribute("aria-label") ?? null;
    const current = (): string[] => [...view.container.querySelectorAll("[aria-current=true]")].map((el) => el.textContent ?? "");
    // as the page opens, the one that acted last
    expect(staged()).toBe("Newer");
    expect(current()).toEqual(["Newer"]);
    // a row is one button; Enter or Space picks, as any button's
    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    expect(staged()).toBe("Older");
    expect(current()).toEqual(["Older"]);
    expect(screensStore.getState().pick).toBe("box\na\nbrowser");
    // the newer one acting again, and a card waiting on a newcomer, leave his pick where it is
    const asking = tile({ id: "local\nc", title: "Asks", computer: "window:c", browser: false, entry: { ...tile().entry, host: "local", row: { ...row, threadId: "c", lastCallAt: 0, asking: { line: "Allow Frame.io to be used?" } } } });
    view.rerender(page([older, { ...newer, entry: { ...newer.entry, row: { ...row, threadId: "b", lastCallAt: 50 } } }, asking]));
    expect(staged()).toBe("Older");
    // its row goes: the stage asks for a pick, nothing else comes to it
    view.rerender(page([newer, asking]));
    expect(staged()).toBeNull();
    expect(screen.getByText(PICK_A_COMPUTER)).not.toBeNull();
    view.unmount();
    // one that waits on him takes the stage when he opens the page, before his remembered pick
    resetScreens({ pick: "box\nb\nbrowser" });
    render(page([newer, asking]));
    expect(document.querySelector("[data-stage]")!.getAttribute("aria-label")).toBe("Asks");
  });

  it("opens on his remembered pick while it is listed, and with none of either on Pick a computer, asking no stream", () => {
    h.machines = ["env_pro", "env_mini"];
    h.hosts = [hostState({ id: "env_pro", name: "MacBook Pro 16" }), hostState({ id: "env_mini", name: "Mac mini" })];
    h.tiles = [screenTile("env_pro", "MacBook Pro 16", screensStore.getState()), screenTile("env_mini", "Mac mini", screensStore.getState())];
    const view = render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    expect(screen.getByText(PICK_A_COMPUTER)).not.toBeNull();
    expect(document.querySelector("[data-stage]")).toBeNull();
    expect(h.acquires).toEqual([]);
    view.unmount();
    pickScreen("env_mini");
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    expect(document.querySelector("[data-stage]")!.getAttribute("aria-label")).toBe("Mac mini");
    expect([...h.open.keys()]).toEqual(["screen:env_mini"]);
  });
  it("pops the stage's computer out, and puts the computer he came back from on the stage", () => {
    const row = tile().entry.row;
    const a = tile({ id: "box\na", title: "First", computer: "browser:a", pane: "a", entry: { ...tile().entry, row: { ...row, threadId: "a", lastCallAt: 9 } } });
    const b = tile({ id: "box\nb", title: "Second", computer: "browser:b", pane: "b", entry: { ...tile().entry, row: { ...row, threadId: "b", lastCallAt: 1 } } });
    h.tiles = [a, b];
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Pop out" }));
    expect(popOutTarget()).toMatchObject({ host: "box", threadId: "a" });
    act(() => closePopOut());
    act(() => requestStage({ host: "box", threadId: "b" }));
    expect(document.querySelector("[data-stage]")!.getAttribute("aria-label")).toBe("Second");
  });

  it("the header is the stage's bar: its thread, what it is doing and where, as one comma sentence; its title goes to the thread; the page's name stays its heading", () => {
    const opened: [string, string][] = [];
    staged(tile(), (thread, host) => opened.push([thread, host]));
    expect(screen.getByRole("heading", { name: "Computers" }).className).toContain("sr-only");
    // the picture has the stage alone: no caption under it
    expect(screen.getByRole("article").querySelector('[data-slot="computer-bar"]')).toBeNull();
    const facts = bar().querySelector('[data-slot="facts"]')!;
    expect([...facts.children].map((c) => c.textContent)).toEqual(["Clicking Submit in Chromium", "the box"]);
    fireEvent.click(within(bar()).getByRole("button", { name: "File the March expense report" }));
    expect(opened).toEqual([["t1", "box"]]);
    // a page he drives reads so, in the foreground
    cleanup();
    staged(tile({ driving: true, doing: null }));
    expect(tileLine(tile({ driving: true, doing: "stale" }))).toBe("You are driving");
    expect(screen.getByText("You are driving").className).toContain("text-foreground");
    // between calls there is only where it runs
    cleanup();
    staged(tile({ doing: null }));
    expect([...bar().querySelector('[data-slot="facts"]')!.children].map((c) => c.textContent)).toEqual(["The box"]);
    // nothing driven: the header says the page's name
    cleanup();
    render(<ComputersPage tiles={[]} onOpenSession={() => undefined} />);
    expect(screen.getByRole("heading", { name: "Computers" }).className).not.toContain("sr-only");
  });

  it("gives the Windows VM he drives one quiet Keys menu beside Hand back, and the browser none", async () => {
    const pressed: unknown[] = [];
    vi.spyOn(await import("../lib/computerVideo"), "pressKeys").mockImplementation(async (...args) => (pressed.push(args), true));
    const base = tile();
    const vmTile = tile({ browser: false, computer: "vm:windows", driving: true, doing: null, entry: { ...base.entry, previewHost: "box", previewKey: "vm:windows" } });
    staged(vmTile);
    const keys = screen.getByRole("button", { name: "Keys" });
    expect(keys.getAttribute("data-variant")).toBe("ghost");
    expect(screen.getByRole("button", { name: "Hand back" }).getAttribute("data-variant")).toBe("default");
    fireEvent.click(keys);
    expect((await screen.findAllByRole("menuitem")).map((m) => m.textContent)).toEqual(["Windows key", "Ctrl+Alt+Del", "Alt+Tab"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Ctrl+Alt+Del" }));
    await act(async () => {});
    expect(pressed).toEqual([["box", "vm:windows", [224, 226, 76]]]);
    cleanup();
    staged(tile({ driving: true, doing: null }));
    expect(screen.queryByRole("button", { name: "Keys" })).toBeNull();
  });

  it("shows the stage's controls always: Take over only where the computer takes input, Stop unless it is idle, and Hand back alone while he drives", () => {
    staged(tile());
    const controls = bar().querySelector<HTMLElement>('[data-slot="computer-controls"]')!;
    // never behind a hover
    expect(controls.parentElement!.className).not.toContain("opacity-0");
    expect(within(controls).getByRole("button", { name: "Take over" }).getAttribute("data-variant")).toBe("secondary");
    expect(within(controls).getByRole("button", { name: "Stop File the March expense report" })).not.toBeNull();
    cleanup();
    // a Mac's own window takes no input; the Windows VM does
    staged(tile({ browser: false, computer: "window:t1" }));
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    cleanup();
    staged(tile({ browser: false, computer: "vm:windows" }));
    expect(screen.getByRole("button", { name: "Take over" })).not.toBeNull();
    cleanup();
    // ...unless it has no window of its own (its tools are missing): its 4 fps picture alone
    staged(tile({ browser: false, computer: "vm:windows", pictureOnly: true }));
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    cleanup();
    // an idle page has nothing to stop
    staged(tile({ idle: true, doing: null }));
    expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull();
    cleanup();
    staged(tile({ driving: true, doing: null }));
    const back = screen.getByRole("button", { name: "Hand back" });
    expect(back.getAttribute("data-variant")).toBe("default");
    expect(back.hasAttribute("data-hand-back")).toBe(true);
    expect(back.querySelector("kbd")).not.toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).not.toContain("Take over");
  });

  it("plays the stage's stream alone, taking the box's display, and opens full screen on a click of the stage's picture, from where it is", () => {
    h.tiles = [tile(), tile({ id: "box\nt2", computer: "browser:t2", pane: "t2", entry: { ...tile().entry, previewKey: "t2", row: { ...tile().entry.row, threadId: "t2", lastCallAt: 0 } } })];
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    expect(h.streams.findLast((s) => s.key === "t1")).toMatchObject({ take: true, run: true });
    // the other is a row: no picture, no stream
    expect(h.streams.some((s) => s.key === "t2")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Live view of Expense report in Chromium" }));
    expect(fullWindowTarget()).toEqual({ host: "box", threadId: "t1", name: "Live view of Expense report in Chromium", from: { x: 0, y: 0, width: 0, height: 0 } });
    closeFullWindow();
    // ⌃⌘F takes the stage's computer full screen, with no place to grow from
    toggleFullScreen();
    expect(fullWindowTarget()).toEqual({ host: "box", threadId: "t1", name: "Live view of Expense report in Chromium" });
    closeFullWindow();
  });

  /** scripts/perf/budgets.ts P06: the streams the view holds at rest, and what a pick costs. */
  it("holds one stream with five computers listed, none with nothing picked, and one after three quick picks", () => {
    const names: Record<string, string> = { env_pro: "MacBook Pro 16", env_mini: "Mac mini", env_gaming: "Gaming PC", env_studio: "Studio", env_air: "MacBook Air" };
    h.machines = Object.keys(names);
    h.hosts = h.machines.map((id) => hostState({ id, name: names[id]! }));
    h.tiles = h.machines.map((id) => screenTile(id, names[id]!, screensStore.getState()));
    const view = render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    expect(screen.getAllByRole("button", { name: /^(MacBook|Mac mini|Gaming|Studio)/ })).toHaveLength(5);
    expect(h.acquires).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Mac mini" }));
    expect([...h.open]).toEqual([["screen:env_mini", 1]]);
    fireEvent.click(screen.getByRole("button", { name: "Gaming PC" }));
    fireEvent.click(screen.getByRole("button", { name: "Studio" }));
    fireEvent.click(screen.getByRole("button", { name: "MacBook Air" }));
    expect([...h.open]).toEqual([["screen:env_air", 1]]);
    expect(h.acquires).toEqual(["screen:env_mini", "screen:env_gaming", "screen:env_studio", "screen:env_air"]);
    // Stop watching: the pick is cleared, the stage asks for one, and nothing streams
    fireEvent.click(screen.getByRole("button", { name: "Stop watching" }));
    expect(screensStore.getState().pick).toBeNull();
    expect(screen.getByText(PICK_A_COMPUTER)).not.toBeNull();
    expect(h.open.size).toBe(0);
    // leaving the view releases what it held
    fireEvent.click(screen.getByRole("button", { name: "Mac mini" }));
    view.unmount();
    expect(h.open.size).toBe(0);
  });

  it("lists his computers in his order with each one's word, the VM where its box stands, then what is driven under its label", () => {
    h.machines = ["env_pro", "env_gaming"];
    h.hosts = [hostState({ id: "env_pro", name: "MacBook Pro 16" }), hostState({ id: "box", name: "The box", platform: "linux" }), hostState({ id: "env_gaming", name: "Gaming PC", link: { transport: "offline" } })];
    const row = tile().entry.row;
    const asking = tile({ id: "box\nt6", title: "Trailer review round 3", computer: "browser:t6", pane: "t6", entry: { ...tile().entry, row: { ...row, threadId: "t6", lastCallAt: 2, asking: { line: "Allow Frame.io to be used?" } } } });
    h.tiles = [tile(), asking, screenTile("env_pro", "MacBook Pro 16", screensStore.getState()), screenTile("env_gaming", "Gaming PC", screensStore.getState())];
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    const lists = [screen.getByRole("list", { name: "Computers" }), screen.getByRole("list", { name: "Being driven" })];
    expect(screen.getAllByRole("list")).toEqual(lists);
    // the box's own screen is not listed: its VM is, where the box stands; a VM with no state yet is absent
    expect(within(lists[0]!).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["MacBook Pro 16", "Gaming PC, Offline"]);
    // the card's thread has the stage: its row wears it, with the amber mark and no word
    const staged = within(lists[1]!).getByRole("button", { name: "Trailer review round 3" });
    expect(staged.getAttribute("aria-current")).toBe("true");
    expect(staged.querySelector('[data-slot="status-mark"]')!.getAttribute("data-state")).toBe("waiting");
    expect(within(lists[1]!).getAllByRole("button").map((b) => b.textContent)).toEqual(["Trailer review round 3", "File the March expense report"]);
    expect(screen.getByText("Being driven").className).toContain("text-muted-foreground");
  });
  it("says a picture stopped on a plate with Retry as its press, as every face of the stage, and keeps the bar's controls", () => {
    h.tiles = [tile()];
    h.ended = "error";
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    const plate = document.querySelector<HTMLElement>('[data-slot="computer-plate"]')!;
    expect(within(plate).getByText("The preview stopped")).not.toBeNull();
    expect(document.querySelector('[data-slot="computer-line"]')).toBeNull();
    fireEvent.click(within(plate).getByRole("button", { name: "Retry" }));
    expect(h.retried).toBe(1);
    expect(screen.getByRole("button", { name: "Take over" })).not.toBeNull();
    // a stream that ended because the window closed has nothing to try again
    cleanup();
    h.ended = "ended";
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows a whole screen he picked as a screen, and a locked one as one Locked plate, asking no stream", () => {
    pickScreen("env_mini");
    h.machines = ["env_mini"];
    h.hosts = [hostState({ id: "env_mini", name: "Mac mini" })];
    h.tiles = [screenTile("env_mini", "Mac mini", screensStore.getState())];
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    expect(h.streams.at(-1)).toMatchObject({ run: true });
    expect(document.querySelector('[data-slot="computer-plate"]')).toBeNull();
    cleanup();
    h.streams.length = 0;
    lock.locked = true;
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    const plate = document.querySelector<HTMLElement>('[data-slot="computer-plate"]')!;
    expect(plate.textContent).toBe("Locked");
    expect(h.streams.every((s) => !s.run)).toBe(true);
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    lock.locked = false;
  });
  it("says why a whole screen the computer would not show has no picture, with no Retry", () => {
    pickScreen("env_mini");
    h.machines = ["env_mini"];
    h.hosts = [hostState({ id: "env_mini", name: "Mac mini" })];
    h.tiles = [screenTile("env_mini", "Mac mini", screensStore.getState())];
    h.refused = "permission";
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    const plate = document.querySelector<HTMLElement>('[data-slot="computer-plate"]')!;
    expect(plate.textContent).toContain("Screen Recording is off on Mac mini");
    expect(plate.textContent).toContain("Turn it on for Docket in System Settings there");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
  it("draws one muted line in place of a picture this desktop may not draw, naming the machine", () => {
    h.tiles = [tile({ shownOn: "Studio", where: "Studio", browser: false })];
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    expect(screen.getByText("Shown on Studio only")).not.toBeNull();
    // the machine is named once: the caption under it does not say it again
    expect(document.body.textContent!.match(/Studio/g)).toHaveLength(1);
    expect(h.streams).toEqual([]);
  });

  it("is a region named Computers; its title press closes the page and goes to the thread; the browser /ui draws the list and no picture", () => {
    h.tiles = [tile()];
    const closed = vi.fn();
    const opened = vi.fn();
    const view = render(<ComputersView onClose={closed} onToggleSidebar={() => undefined} onOpenSession={opened} />);
    expect(screen.getByRole("region", { name: "Computers" })).not.toBeNull();
    fireEvent.click(within(bar()).getByRole("button", { name: "File the March expense report" }));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenCalledWith("t1", "box");
    view.unmount();
    h.desktop = false;
    h.streams.length = 0;
    render(<ComputersView onClose={closed} onToggleSidebar={() => undefined} onOpenSession={opened} />);
    expect(screen.getByRole("navigation", { name: "Screens" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Live view/ })).toBeNull();
    expect(h.streams).toEqual([]);
  });
});

describe("the Windows VM in every state", () => {
  it("lays its stage out in the page's measured room when its tile comes after the first paint (1.0.382's sliver)", async () => {
    // the body measures 1200 by 800; its VM tile arrives from the keeper's state, after the empty page painted
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
    vi.spyOn(registry, "link").mockReturnValue({ request: () => new Promise(() => undefined) } as never);
    const page = (tiles: ComputerTile[]) => <ComputersPage tiles={tiles} remembered={VM} onOpenSession={() => undefined} />;
    const view = render(page([]));
    view.rerender(page(restingVmTiles({ box: { state: "asleep", cannot: null, error: null } }, [], () => "The box")));
    await act(async () => {});
    // 16px in on every side, less the list's 210 and its 16px gap, in the VM's 16:10: 942 wide, never 0
    expect(document.querySelector<HTMLElement>('[data-stage] [data-slot="computer-picture-room"]')!.style.width).toBe("942px");
  });

  // the VM comes to the stage as the page opens as his remembered pick
  beforeEach(() => resetScreens({ pick: VM }));
  const view = (): React.ReactElement => <ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />;
  const state = (s: string, cannot: string | null = null) => ({ state: s, step: null, error: null, cannot, sleepAfter: "30m", since: 1 });
  function host(answer: () => unknown) {
    const calls: string[] = [];
    let opened: (() => void) | null = null;
    vi.spyOn(registry, "link").mockImplementation(
      () =>
        ({
          request: async (method: string) => (calls.push(method), method === "work.winvm.state" ? answer() : null),
          onPush: () => () => undefined,
          onOpen: (fn: () => void) => ((opened = fn), () => undefined),
        }) as never,
    );
    return { calls, reopen: () => opened?.() };
  }

  it("as his remembered pick it waits asleep, since when, with Wake in the bar; his press on its row wakes it with one waiting line and no Wake", async () => {
    const { workSwitch } = await import("../lib/workSwitch");
    vi.spyOn(workSwitch, "hosts").mockReturnValue(new Set(["box"]));
    const since = new Date(2026, 10, 24, 13, 14).getTime();
    const box = host(() => ({ ...state("asleep"), since }));
    vi.spyOn(Date, "now").mockReturnValue(since + 60_000);
    render(view());
    const tile = await screen.findByRole("article", { name: "Windows VM" });
    await act(async () => {});
    // a remembered pick never wakes it: the box's minutes are his to spend
    expect(box.calls).not.toContain("work.winvm.wake");
    expect(within(tile).getByRole("status").textContent).toBe("Asleep");
    expect(within(tile).getByText(/^Since 1:14/)).not.toBeNull();
    expect(within(bar()).getByRole("button", { name: "Wake" })).not.toBeNull();
    // his press on its row this visit wakes it
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-slot="screen-list"]')!).getByRole("button", { name: "Windows VM" }));
    await act(async () => {});
    expect(box.calls.filter((m) => m !== "work.winvm.still")).toEqual(["work.winvm.state", "work.winvm.wake"]);
    expect(within(tile).getByRole("status").textContent).toBe("Waking the Windows VM");
    // the box keeps the picture's 16:10 so nothing moves when it comes
    expect((tile.querySelector('[data-face="plate"]') as HTMLElement).style.aspectRatio).toBe("1280 / 800");
    // its bar is the header's: Take over wakes it and takes over, one press; no Wake beside it
    expect(within(bar()).getByRole("button", { name: "Take over" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /Wake/ })).toBeNull();
    // the caption says where it runs; its state is said once, in the box
    expect(within(tile).queryByText(/^Asleep/)).toBeNull();
  });

  it("says where to set it up when it is not, and offers no Take over; a host that cannot have one shows nothing", async () => {
    const { workSwitch } = await import("../lib/workSwitch");
    vi.spyOn(workSwitch, "hosts").mockReturnValue(new Set(["box"]));
    host(() => state("none"));
    render(view());
    const tile = await screen.findByRole("article", { name: "Windows VM" });
    expect(within(tile).getByRole("status").textContent).toBe("The Windows VM is not set up");
    // no picture to keep: the plate stands on the bare box; the bar's one press goes to Settings
    expect(tile.querySelector('[data-slot="computer-wash"]')).toBeNull();
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open Settings" })).not.toBeNull();
    cleanup();
    host(() => state("none", "The Windows VM runs on the box."));
    render(view());
    await act(async () => {});
    expect(screen.queryByRole("article", { name: "Windows VM" })).toBeNull();
  });

  it("after his own Sleep the stage waits for his Wake: the desk washed back, Asleep since when, and Wake in the bar", async () => {
    const { workSwitch } = await import("../lib/workSwitch");
    vi.spyOn(workSwitch, "hosts").mockReturnValue(new Set(["box"]));
    const since = new Date(2026, 10, 24, 13, 14).getTime();
    const box = host(() => ({ ...state("asleep"), since, heldAsleep: true }));
    vi.spyOn(registry, "linkOf").mockReturnValue({ request: async (m: string) => (box.calls.push(m), null) } as never);
    vi.spyOn(Date, "now").mockReturnValue(since + 60_000);
    render(view());
    const tile = await screen.findByRole("article", { name: "Windows VM" });
    await act(async () => {});
    expect(box.calls).not.toContain("work.winvm.wake");
    expect(within(tile).getByRole("status").textContent).toBe("Asleep");
    expect(within(tile).getByText(/^Since 1:14/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Wake" }));
    await act(async () => {});
    expect(box.calls).toContain("work.winvm.wake");
  });

  it("shows the picture it slept on, washed back under its plate, where the host kept one", async () => {
    vi.spyOn(registry, "link").mockReturnValue({ request: async (m: string) => (m === "work.winvm.still" ? { still: { data: "AAAA", width: 1920, height: 1200, at: 5 } } : null) } as never);
    render(<RestingVmPicture host="box" vm={{ state: "asleep", cannot: null, error: null, since: 5 }} place={{ stage: false }} />);
    await act(async () => {});
    expect(document.querySelector<HTMLImageElement>('[data-slot="computer-plate"] img')!.src).toBe("data:image/jpeg;base64,AAAA");
    expect(document.querySelector('[data-slot="computer-wash"]')!.className).toContain("bg-background/80");
  });

  it("counts a wake against the usual one", async () => {
    vi.spyOn(Date, "now").mockReturnValue(10_000);
    render(<RestingVmPicture host="nohost" vm={{ state: "waking", cannot: null, error: null, since: 4_000, wakeMs: 13_200 }} place={{ stage: false }} />);
    expect(screen.getByRole("status").textContent).toBe("Waking the Windows VM");
    expect(screen.getByText("6 s of about 13")).not.toBeNull();
  });

  it("says the keeper's own work in its words, with no count and no press: a restart, a move to live resize", () => {
    render(<RestingVmPicture host="nohost" vm={{ state: "waking", cannot: null, error: null, step: "Restarting Windows", since: 1, wakeMs: 13_000 }} place={{ stage: true, room: { width: 800, height: 500 } }} />);
    expect(screen.getByRole("status").textContent).toBe("Restarting Windows");
    expect(screen.queryByText(/ s of about /)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("off the stage waits: asleep, no wake asked", async () => {
    const calls: string[] = [];
    render(<RestingVmPicture host="box" vm={{ state: "asleep", cannot: null, error: null }} place={{ stage: false }} wake={async () => void calls.push("wake")} />);
    await act(async () => {});
    expect(calls).toEqual([]);
    expect(screen.getByText("Asleep")).not.toBeNull();
  });

  it("says a failed wake, and Retry asks again", async () => {
    let tries = 0;
    render(<RestingVmPicture host="box" vm={{ state: "asleep", cannot: null, error: null }} place={{ stage: true, room: { width: 800, height: 500 } }} pressed wake={async () => void (tries++, (() => { throw new Error("no door"); })())} />);
    await act(async () => {});
    expect(screen.getByRole("status").textContent).toBe("Couldn't wake the Windows VM");
    expect(screen.getByText("no door")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => {});
    expect(tries).toBe(2);
  });

  it("asks no wake for a key that may not wake the VM, and holds a failed wake's Retry while the host is away", async () => {
    const calls: string[] = [];
    const room = { stage: true, room: { width: 800, height: 500 } };
    // a key that may only read: the host could only refuse a wake, so none is asked and the VM reads asleep
    vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { environmentId: "box", contract: 3, caps: ["read"], key: { id: "k", name: "A paired laptop" } } } as never);
    render(<RestingVmPicture host="box" vm={{ state: "asleep", cannot: null, error: null }} place={room} pressed wake={async () => void calls.push("wake")} />);
    await act(async () => {});
    expect(calls).toEqual([]);
    expect(screen.getByRole("status").textContent).toBe("Asleep");
    cleanup();
    vi.restoreAllMocks();
    // a wake that failed, then the host's link drops past its grace: Retry stays, held with the link's words
    vi.useFakeTimers();
    try {
      const status = vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: null } as never);
      vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([{ id: "box", name: "The box", routes: [], credentialRef: null }] as never);
      const failing = async (): Promise<void> => {
        calls.push("wake");
        throw new Error("no door");
      };
      const vm = { state: "asleep" as const, cannot: null, error: null };
      const shown = render(<RestingVmPicture host="box" vm={vm} place={room} pressed wake={failing} />);
      await act(async () => {});
      expect(calls).toEqual(["wake"]);
      status.mockReturnValue({ transport: "reconnecting", lastHello: null } as never);
      shown.rerender(<RestingVmPicture host="box" vm={vm} place={room} pressed wake={failing} />);
      await act(async () => {
        vi.advanceTimersByTime(DEGRADED_GRACE_MS + 100);
      });
      const retry = screen.getByRole("button", { name: "Retry" });
      expect(retry.hasAttribute("disabled")).toBe(true);
      expect(retry.closest("[data-held]")).not.toBeNull();
      expect(calls).toEqual(["wake"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("on a build with no helper, asks no wake on the stage and says the cause once, with no press (the page looped on 2026-11-25)", async () => {
    const calls: string[] = [];
    const blocked = "This update left out the Windows VM's helper. Redeploy the box from master.";
    render(<RestingVmPicture host="box" vm={{ state: "asleep", cannot: null, error: null, blocked }} place={{ stage: true, room: { width: 800, height: 500 } }} pressed wake={async () => void calls.push("wake")} />);
    await act(async () => {});
    expect(calls).toEqual([]);
    expect(screen.getByRole("status").textContent).toBe("Can't wake the Windows VM");
    expect(screen.getAllByText(blocked)).toHaveLength(1);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("every face of a whole screen (the plan's table, one case a row)", () => {
  const nine = new Date(2026, 11, 17, 9, 14).getTime();
  /** Mac mini on the stage as his remembered pick, in the state `link` says (`at`: he is at it). */
  function staged(link: HostLink = { is: "online" }, at = false): void {
    pickScreen("env_mini");
    h.machines = ["env_mini"];
    h.hosts = [{ ...hostState({ id: "env_mini", name: "Mac mini" }), link, ...(at ? { at } : {}) }];
    h.tiles = [screenTile("env_mini", "Mac mini", screensStore.getState())];
    render(<ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
  }
  const plate = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-stage] [data-slot="computer-plate"]');
  const asked = (): boolean => h.streams.some((s) => s.run);

  it("up, nobody at it: the picture, and its stream asked", () => {
    staged();
    expect(plate()).toBeNull();
    expect(asked()).toBe(true);
    expect(screen.getByRole("button", { name: "Take over" })).not.toBeNull();
  });

  it("he is at it: still the picture, and Take over is offered for that computer to judge", () => {
    staged({ is: "online" }, true);
    expect(plate()).toBeNull();
    expect(asked()).toBe(true);
    expect(screen.getByRole("button", { name: "Take over" })).not.toBeNull();
  });

  it("offline: Offline, since when, no stream asked and no Take over", () => {
    vi.spyOn(Date, "now").mockReturnValue(nine + 60_000);
    staged({ is: "offline", since: nine });
    expect(within(plate()!).getByRole("status").textContent).toBe("Offline");
    expect(within(plate()!).getByText(/^Since 9:14/)).not.toBeNull();
    expect(asked()).toBe(false);
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    expect(within(plate()!).queryByRole("button")).toBeNull();
  });

  it("asleep: Asleep, no stream asked and no press", () => {
    staged({ is: "asleep" });
    expect(plate()!.textContent).toBe("Asleep");
    expect(asked()).toBe(false);
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
  });

  it("its key refused: Mac mini no longer lets this computer in, no stream asked", () => {
    staged({ is: "refused" });
    expect(plate()!.textContent).toBe("Mac mini no longer lets this computer in");
    expect(asked()).toBe(false);
  });

  it("an old Docket there: why, what to do, and Open Updates as the one press", () => {
    shellStore.setState({ computersView: "screens" });
    h.refused = "unsupported";
    staged();
    expect(within(plate()!).getByRole("status").textContent).toBe("Mac mini can't show its screen");
    expect(within(plate()!).getByText("Update Docket there")).not.toBeNull();
    expect(within(plate()!).getAllByRole("button").map((b) => b.textContent)).toEqual(["Open Updates"]);
    fireEvent.click(within(plate()!).getByRole("button", { name: "Open Updates" }));
    expect(shellStore.getState().computersView).toBe("updates");
  });

  it("a capture that failed: the screen's own title, why, and Retry as the one press", () => {
    h.refused = "failed";
    staged();
    expect(within(plate()!).getByRole("status").textContent).toBe("Mac mini can't show its screen");
    expect(within(plate()!).getByText("The screen capture did not start")).not.toBeNull();
    expect(within(plate()!).getAllByRole("button").map((b) => b.textContent)).toEqual(["Retry"]);
    fireEvent.click(within(plate()!).getByRole("button", { name: "Retry" }));
    expect(h.retried).toBe(1);
  });

  it("its watch switch off, or the giver not turned on: who forbids it and where to change it, no press", () => {
    for (const reason of ["off", "refused"]) {
      h.refused = reason;
      staged();
      expect(within(plate()!).getByRole("status").textContent).toBe("Mac mini doesn't let this computer watch its screen");
      expect(within(plate()!).getByText("Change it on Mac mini, in Settings, Computer use")).not.toBeNull();
      expect(within(plate()!).queryByRole("button")).toBeNull();
      cleanup();
    }
  });

  it("stopped there (his Stop on the sign): The picture stopped, and Retry asks again", () => {
    h.ended = "closed";
    staged();
    expect(within(plate()!).getByRole("status").textContent).toBe(PICTURE_STOPPED);
    fireEvent.click(within(plate()!).getByRole("button", { name: "Retry" }));
    expect(h.retried).toBe(1);
  });

  it("says each away state in its one wording, and nothing for a state with a face of its own", () => {
    const mini = hostState({ id: "env_mini", name: "Mac mini" });
    expect(screenAwayPlate({ ...mini, link: { is: "offline", since: null } })).toEqual({ title: "Offline", detail: null });
    expect(screenAwayPlate({ ...mini, link: { is: "offline", since: null, why: "no-network" } })).toEqual({ title: "Offline", detail: "This computer is offline" });
    for (const link of [{ is: "online" }, { is: "locked" }, { is: "trying", first: false, retryAt: null }] as HostLink[]) expect(screenAwayPlate({ ...mini, link })).toBeNull();
    expect(screenAwayPlate(null)).toBeNull();
  });
});

describe("the Windows VM as his remembered pick", () => {
  it("takes the stage when its state comes after the view settled on the other rows", () => {
    const mini = screenTile("env_mini", "Mac mini", screensStore.getState());
    const page = (tiles: ComputerTile[]) => <ComputersPage tiles={tiles} remembered={VM} onOpenSession={() => undefined} pictureOf={() => null} size={{ width: 1200, height: 800 }} />;
    const view = render(page([mini]));
    // the Mac's row came first: the stage waits for his pick, asking nothing
    expect(screen.getByText(PICK_A_COMPUTER)).not.toBeNull();
    view.rerender(page([mini, ...restingVmTiles({ box: { state: "asleep", cannot: null, error: null } }, [], () => "The box")]));
    expect(document.querySelector("[data-stage]")!.getAttribute("aria-label")).toBe("Windows VM");
  });

  it("never comes back by itself once the stage held something or he stopped watching", () => {
    const mini = screenTile("env_mini", "Mac mini", screensStore.getState());
    const vmRow = restingVmTiles({ box: { state: "asleep", cannot: null, error: null } }, [], () => "The box");
    const page = (tiles: ComputerTile[]) => <ComputersPage tiles={tiles} remembered={VM} onOpenSession={() => undefined} pictureOf={() => null} size={{ width: 1200, height: 800 }} />;
    const view = render(page([mini]));
    fireEvent.click(screen.getByRole("button", { name: "Mac mini" }));
    expect(document.querySelector("[data-stage]")!.getAttribute("aria-label")).toBe("Mac mini");
    fireEvent.click(screen.getByRole("button", { name: "Stop watching" }));
    expect(screen.getByText(PICK_A_COMPUTER)).not.toBeNull();
    view.rerender(page([mini, ...vmRow]));
    expect(document.querySelector("[data-stage]")).toBeNull();
  });
});

describe("a whole screen he drives", () => {
  /** Mac mini and the MacBook Pro listed, Mac mini on the stage, as his remembered pick. */
  function two() {
    h.screens = { env_mini: "Mac mini", env_pro: "MacBook Pro 16" };
    h.machines = ["env_mini", "env_pro"];
    h.hosts = [hostState({ id: "env_mini", name: "Mac mini" }), hostState({ id: "env_pro", name: "MacBook Pro 16" })];
    pickScreen("env_mini");
  }
  const page = () => <ComputersView onClose={() => undefined} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />;

  it("is handed back 1.5 s after he picks another computer, and the stage he moved to holds nothing of it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const calls: { method: string; params: unknown }[] = [];
      vi.spyOn(registry, "link").mockReturnValue({ request: async (method: string, params: unknown) => void calls.push({ method, params }) } as never);
      two();
      setScreenDriving("env_mini", true);
      render(page());
      expect(within(bar()).getByText("You are driving")).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "MacBook Pro 16" }));
      expect(document.querySelector("[data-stage]")!.getAttribute("aria-label")).toBe("MacBook Pro 16");
      await act(async () => void vi.advanceTimersByTime(HAND_BACK_AFTER_MS - 1));
      expect(calls).toEqual([]);
      await act(async () => void vi.advanceTimersByTime(1));
      expect(calls).toEqual([{ method: "computer.drive", params: { computer: "screen:env_mini", driver: "agent" } }]);
      expect(screensStore.getState().driving).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops saying You are driving once the window hears his Take over ended there (lib/video/streams.ts)", () => {
    two();
    setScreenDriving("env_mini", true);
    render(page());
    expect(within(bar()).getByText("You are driving")).not.toBeNull();
    expect(within(bar()).getByRole("button", { name: "Hand back" })).not.toBeNull();
    // his Stop on that Mac ended the stream: the stream store drops the drive, and the bar follows
    act(() => setScreenDriving("env_mini", false));
    expect(within(bar()).queryByText("You are driving")).toBeNull();
    expect(within(bar()).getByRole("button", { name: "Take over" })).not.toBeNull();
  });

  it("comes back from the pop-out to the stage by its key, as his pick, and full screen takes it by the same key", () => {
    two();
    pickScreen("env_pro");
    requestStage({ host: "env_mini", threadId: "screen:env_mini" });
    render(page());
    expect(document.querySelector("[data-stage]")!.getAttribute("aria-label")).toBe("Mac mini");
    expect(screensStore.getState().pick).toBe(screenRowKey("env_mini"));
    fireEvent.click(within(bar()).getByRole("button", { name: "Pop out" }));
    expect(popOutTarget()).toMatchObject({ host: "env_mini", threadId: "screen:env_mini" });
    act(() => closePopOut());
    toggleFullScreen();
    expect(fullWindowTarget()).toEqual({ host: "env_mini", threadId: "screen:env_mini", name: "Live view of Mac mini" });
    closeFullWindow();
  });
});

describe("driving from the page", () => {
  const vmTile = (over: Partial<ComputerTile> = {}): ComputerTile => {
    const base = tile();
    return tile({ browser: false, computer: "vm:windows", driving: true, doing: null, entry: { ...base.entry, previewHost: "box", previewKey: "vm:windows" }, ...over });
  };

  it("gives the keyboard back to the picture after a pick from the Keys menu", async () => {
    vi.spyOn(await import("../lib/computerVideo"), "pressKeys").mockResolvedValue(true);
    staged(vmTile(), undefined, <div role="application" tabIndex={0} aria-label="Live view of Windows VM" />);
    fireEvent.click(screen.getByRole("button", { name: "Keys" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Windows key" }));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(document.activeElement).toBe(screen.getByRole("application"));
  });

  it("hands the computer back by itself when the stage that shows it goes, and not when he handed back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const calls: { method: string; params: unknown }[] = [];
    vi.spyOn(registry, "link").mockReturnValue({ request: async (method: string, params: unknown) => void calls.push({ method, params }) } as never);
    const view = render(<Stage tile={vmTile()} />);
    view.unmount();
    await act(async () => void vi.advanceTimersByTime(1500));
    expect(calls).toEqual([{ method: "computer.drive", params: { computer: "vm:windows", driver: "agent" } }]);
    // handed back with its own button (the row says so): nothing more is sent when the stage goes
    calls.length = 0;
    const again = render(<Stage tile={vmTile()} />);
    again.rerender(<Stage tile={vmTile({ driving: false })} />);
    again.unmount();
    await act(async () => void vi.advanceTimersByTime(3000));
    expect(calls).toEqual([]);
    vi.useRealTimers();
  });
  it("keeps a stray Escape from closing the page while he drives: it is the computer's key then", () => {
    const closed = vi.fn();
    h.tiles = [vmTile()];
    const view = render(<ComputersView onClose={closed} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(closed).not.toHaveBeenCalled();
    h.tiles = [vmTile({ driving: false })];
    view.rerender(<ComputersView onClose={closed} onToggleSidebar={() => undefined} onOpenSession={() => undefined} />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("fills the stage with the VM's screen in its shape, and holds a window's picture to twice its pixels, drawn crisp", () => {
    const room = (): HTMLElement => document.querySelector<HTMLElement>('[data-slot="computer-picture-room"]')!;
    const view = render(<ComputersPage tiles={[vmTile({ driving: false })]} remembered={VM} onOpenSession={() => undefined} size={{ width: 3200, height: 1800 }} />);
    // the room is 3168 by 1768, all of the page 16px in: the screen takes its full height
    expect(room().style.width).toBe("2828px");
    expect(room().className).not.toContain("pixelated");
    view.unmount();
    render(<ComputersPage tiles={[tile()]} onOpenSession={() => undefined} size={{ width: 3200, height: 1800 }} />);
    expect(room().style.width).toBe("2560px");
    expect(room().className).toContain("[image-rendering:pixelated]");
    expect(screen.getByRole("button", { name: "Full screen" })).not.toBeNull();
  });

  it("waits out the link's grace, then waits for the host in the picture's own box, with no stream asked for, no Retry and the bar's presses held in place", async () => {
    // An earlier test's page read the box's one state while it was down (its words on the empty page): the drop starts now.
    degradedNow("box", { transport: "open" } as never);
    vi.useFakeTimers();
    try {
      vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", {}]]) as never);
      vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([{ id: "box", name: "The box", routes: [], credentialRef: null }] as never);
      const status = vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "reconnecting" } as never);
      const tree = () => <ComputersPage tiles={[vmTile({ driving: false })]} remembered={VM} vms={{ box: { state: "awake", cannot: null, error: null } }} onOpenSession={() => undefined} size={{ width: 1200, height: 800 }} />;
      const shown = render(tree());
      // a blip inside the link's grace: the picture and its stream stay, every press live
      expect(document.querySelector('[data-face="plate"]')).toBeNull();
      expect(h.streams.at(-1)!.run).toBe(true);
      expect(screen.getByRole("button", { name: "Take over" }).hasAttribute("disabled")).toBe(false);
      await act(async () => {
        vi.advanceTimersByTime(DEGRADED_GRACE_MS + 100);
      });
      expect(screen.getByRole("status").textContent).toMatch(/^Reconnecting to /);
      // past it, the bar's presses stay in place, held, the link's words their tip
      for (const name of ["Take over", "Windows VM"]) {
        expect(within(bar()).getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
        expect(within(bar()).getByRole("button", { name }).closest("[data-held]")).not.toBeNull();
      }
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(h.streams.at(-1)!.run).toBe(false);
      // the box keeps the picture's size
      expect((document.querySelector('[data-face="plate"]') as HTMLElement).style.aspectRatio).toBe("1280 / 800");
      status.mockReturnValue({ transport: "open" } as never);
      shown.rerender(tree());
      expect(screen.getByRole("button", { name: "Take over" }).hasAttribute("disabled")).toBe(false);
      expect(within(bar()).getByRole("button", { name: "Windows VM" }).hasAttribute("disabled")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says a lost link's tries, then that the picture stopped, with Retry", async () => {
    // Council round 5, sitting E (Opus): the host mid-line as every link line says it, never "to The box".
    expect(lostPlate("The box", 1)).toMatchObject({ title: "Reconnecting to the box…", detail: "Try 2 of 5", spin: true, retry: false });
    expect(lostPlate("Studio", 0).title).toBe("Reconnecting to Studio…");
    expect(lostPlate("The box", LOST_TRIES)).toMatchObject({ title: "The picture stopped", retry: true });
    vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", {}]]) as never);
    vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([{ id: "box", name: "The box", routes: [], credentialRef: null }] as never);
    vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "reconnecting", attempts: 5 } as never);
    const retried = vi.spyOn(registry, "retry").mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      render(<ComputersPage tiles={[vmTile({ driving: false })]} remembered={VM} onOpenSession={() => undefined} size={{ width: 1200, height: 800 }} />);
      await act(async () => {
        vi.advanceTimersByTime(DEGRADED_GRACE_MS + 100);
      });
    } finally {
      vi.useRealTimers();
    }
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retried).toHaveBeenCalledWith("box");
  });

  it("sizes every face of a picture by one rule: the stream's frame, else the last one seen, else the VM's 1280 by 800", () => {
    expect(pictureFrame("box\nbrowser:t9", null, false)).toBeNull();
    expect(pictureFrame("box\nvm:x", null, true)).toEqual({ width: 1280, height: 800 });
    expect(pictureFrame("box\nvm:x", { width: 1920, height: 1200 }, true)).toEqual({ width: 1920, height: 1200 });
    // the stream ended or the link dropped: the box keeps the size it had
    expect(pictureFrame("box\nvm:x", null, true)).toEqual({ width: 1920, height: 1200 });
  });
});


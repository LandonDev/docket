// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENU_TREE, inAppMenus } from "@shared/menuTree";
import { MenuBar, acceleratorLabel, rowsOf } from "./MenuBarView";
import { IS_MAC } from "../lib/platform";
import { useNativeMenuState } from "../lib/nativeMenuState";
import { shellStore } from "../stores/shell";
import { asWebPage } from "../test/webMode";

afterEach(cleanup);

function tapAlt(): void {
  act(() => {
    fireEvent.keyDown(window, { key: "Alt" });
    fireEvent.keyUp(window, { key: "Alt" });
  });
}

const menuButton = (label: string) => within(screen.getByRole("menubar", { name: "Menu bar" })).getByRole("menuitem", { name: label });
/** The open menu's own rows, not the bar's titles. */
const openRows = async () => within(await screen.findByRole("menu")).findAllByRole("menuitem");

describe("MenuBar", () => {
  it("draws nothing until a lone Alt opens it", () => {
    const { container } = render(<MenuBar onCommand={() => {}} />);
    expect(container.firstChild).toBeNull();
    tapAlt();
    expect(menuButton("File")).toBeTruthy();
  });

  it("opens File, Edit, View, Go and Threads", () => {
    render(<MenuBar onCommand={() => {}} />);
    tapAlt();
    const bar = screen.getByRole("menubar", { name: "Menu bar" });
    expect(within(bar).getAllByRole("menuitem").map((b) => b.textContent)).toEqual(["File", "Edit", "View", "Go", "Threads"]);
  });

  it("lists a menu's rows from the tree with their keys", async () => {
    render(<MenuBar onCommand={() => {}} />);
    tapAlt();
    fireEvent.click(menuButton("Go"));
    const go = inAppMenus(MENU_TREE).find((m) => m.label === "Go")!;
    const expected = go.items.flatMap((i) => (i.kind === "item" ? [i.label] : []));
    const rows = await openRows();
    expect(rows).toHaveLength(expected.length);
    rows.forEach((row, i) => expect(row.textContent).toMatch(new RegExp(`^${expected[i].replace(/[.…]/g, "\\$&")}`)));
    expect(rows[0].textContent).toContain(acceleratorLabel("CmdOrCtrl+K"));
  });

  it("sends a pick to onCommand and closes", async () => {
    const onCommand = vi.fn();
    render(<MenuBar onCommand={onCommand} />);
    tapAlt();
    fireEvent.click(menuButton("Threads"));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Mark All Read/ }));
    expect(onCommand).toHaveBeenCalledWith("mark_all_read");
    expect(screen.queryByRole("menubar")).toBeNull();
  });

  it("greys Print… and Export… until a Work editor on screen answers them", async () => {
    const { workCommands } = await import("../lib/appCommands");
    render(<MenuBar onCommand={() => {}} />);
    tapAlt();
    fireEvent.click(menuButton("File"));
    const row = async (name: RegExp) => within(await screen.findByRole("menu")).getByRole("menuitem", { name }) as HTMLButtonElement;
    const greyed = (el: HTMLButtonElement) => el.disabled || el.getAttribute("aria-disabled") === "true";
    expect(greyed(await row(/Print…/))).toBe(true);
    expect(greyed(await row(/Export…/))).toBe(true);
    // Print… shows no key here: ⌘P is Go to File's until the caret is in an editor.
    expect((await row(/Print…/)).textContent).toBe("Print…");
    let off = (): void => {};
    act(() => void (off = workCommands.offer("export")));
    expect(greyed(await row(/Export…/))).toBe(false);
    expect(greyed(await row(/Print…/))).toBe(true);
    act(() => off());
    expect(greyed(await row(/Export…/))).toBe(true);
  });

  it("greys a disabled row", async () => {
    render(<MenuBar onCommand={() => {}} disabled={["open_notes"]} />);
    tapAlt();
    fireEvent.click(menuButton("Go"));
    const notes = within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Notes/ }) as HTMLButtonElement;
    expect(notes.disabled || notes.getAttribute("aria-disabled") === "true").toBe(true);
  });
});

describe("MenuBar from the keyboard", () => {
  it("focuses its first title when a lone Alt opens it, with one tab stop", () => {
    render(<MenuBar onCommand={() => {}} />);
    tapAlt();
    expect(document.activeElement).toBe(menuButton("File"));
    const tabbable = within(screen.getByRole("menubar")).getAllByRole("menuitem").filter((el) => el.tabIndex === 0);
    expect(tabbable.map((el) => el.textContent)).toEqual(["File"]);
  });

  it("moves between the titles with Left and Right, wrapping, and Home and End", () => {
    render(<MenuBar onCommand={() => {}} />);
    tapAlt();
    fireEvent.keyDown(menuButton("File"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(menuButton("Edit"));
    expect(menuButton("Edit").tabIndex).toBe(0);
    expect(menuButton("File").tabIndex).toBe(-1);
    fireEvent.keyDown(menuButton("Edit"), { key: "ArrowLeft" });
    fireEvent.keyDown(menuButton("File"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(menuButton("Threads"));
    fireEvent.keyDown(menuButton("Threads"), { key: "Home" });
    expect(document.activeElement).toBe(menuButton("File"));
    fireEvent.keyDown(menuButton("File"), { key: "End" });
    expect(document.activeElement).toBe(menuButton("Threads"));
  });

  it("closes on Escape with no menu open, or on Alt again, and gives the focus back", () => {
    render(
      <>
        <input aria-label="Field" />
        <MenuBar onCommand={() => {}} />
      </>,
    );
    const field = screen.getByRole("textbox", { name: "Field" });
    field.focus();
    tapAlt();
    expect(document.activeElement).toBe(menuButton("File"));
    fireEvent.keyDown(menuButton("File"), { key: "Escape" });
    expect(screen.queryByRole("menubar")).toBeNull();
    expect(document.activeElement).toBe(field);
    tapAlt();
    expect(document.activeElement).toBe(menuButton("File"));
    tapAlt();
    expect(screen.queryByRole("menubar")).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it("goes when the focus leaves the bare bar, and the focus stays where it went", () => {
    render(
      <>
        <button>Before</button>
        <button>Elsewhere</button>
        <MenuBar onCommand={() => {}} />
      </>,
    );
    const windowFocused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    act(() => screen.getByRole("button", { name: "Before" }).focus());
    tapAlt();
    expect(document.activeElement).toBe(menuButton("File"));
    // The window losing the focus (another app in front) keeps the bar.
    windowFocused.mockReturnValue(false);
    act(() => menuButton("File").blur());
    expect(screen.getByRole("menubar")).toBeTruthy();
    windowFocused.mockReturnValue(true);
    act(() => menuButton("File").focus());
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    act(() => elsewhere.focus());
    expect(screen.queryByRole("menubar")).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    // The next Alt opens the bar again, on File.
    tapAlt();
    expect(document.activeElement).toBe(menuButton("File"));
    windowFocused.mockRestore();
  });

  it("stays while the focus moves between its titles", () => {
    render(<MenuBar onCommand={() => {}} />);
    tapAlt();
    fireEvent.keyDown(menuButton("File"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(menuButton("Edit"));
    expect(screen.getByRole("menubar")).toBeTruthy();
  });

  it("opens a title's menu from the keyboard", async () => {
    render(<MenuBar onCommand={() => {}} />);
    tapAlt();
    fireEvent.keyDown(menuButton("File"), { key: "ArrowRight" });
    fireEvent.click(document.activeElement!);
    expect(await screen.findByRole("menu")).toBeTruthy();
    expect(menuButton("Edit").getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps the bar when Escape closes an open menu and the focus goes back to its title", async () => {
    const windowFocused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    render(<MenuBar onCommand={() => {}} />);
    tapAlt();
    fireEvent.click(menuButton("File"));
    const menu = await screen.findByRole("menu");
    await act(async () => {
      fireEvent.keyDown(menu, { key: "Escape" });
    });
    await act(async () => {});
    expect(screen.getByRole("menubar")).toBeTruthy();
    windowFocused.mockRestore();
  });
});

describe("MenuBar while a menu is open", () => {
  it("opens the neighbour menu with Left and Right, wrapping, from inside the open menu", async () => {
    render(<MenuBar onCommand={() => {}} />);
    tapAlt();
    fireEvent.click(menuButton("File"));
    const file = await screen.findByRole("menu");
    fireEvent.keyDown(within(file).getAllByRole("menuitem")[0], { key: "ArrowRight" });
    expect(menuButton("Edit").getAttribute("aria-expanded")).toBe("true");
    expect(menuButton("File").getAttribute("aria-expanded")).not.toBe("true");
    expect(menuButton("Edit").tabIndex).toBe(0);
    const edit = await screen.findByRole("menu", { name: "Edit menu" });
    fireEvent.keyDown(within(edit).getAllByRole("menuitem")[0], { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByRole("menu", { name: "File menu" }), { key: "ArrowLeft" });
    expect(menuButton("Threads").getAttribute("aria-expanded")).toBe("true");
  });

  it("gives the focus back to where it was before a pick's command runs", async () => {
    let focusedAtCommand: Element | null = null;
    render(
      <>
        <input aria-label="Field" />
        <MenuBar onCommand={() => (focusedAtCommand = document.activeElement)} />
      </>,
    );
    const field = screen.getByRole("textbox", { name: "Field" });
    field.focus();
    tapAlt();
    fireEvent.click(menuButton("Threads"));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Mark All Read/ }));
    expect(focusedAtCommand).toBe(field);
    expect(screen.queryByRole("menubar")).toBeNull();
    expect(document.activeElement).toBe(field);
  });
});

describe("MenuBar on the /ui page off a Mac", () => {
  // The page has no `window.api` (lib/nativeWeb.ts `isWebMode`), so no native bar to send the state to.
  let restore = (): void => {};
  beforeEach(() => void (restore = asWebPage()));
  afterEach(() => restore());
  function Window() {
    useNativeMenuState({ dockOpen: false, dockUsable: true });
    return <MenuBar onCommand={() => {}} />;
  }

  it("names a toggle by what its press does: the sidebar open reads Hide Sidebar, closed Show Sidebar", async () => {
    const was = shellStore.getState().projectRailOpen;
    try {
      shellStore.setState({ projectRailOpen: true });
      render(<Window />);
      tapAlt();
      fireEvent.click(menuButton("View"));
      const rows = (await openRows()).map((r) => r.textContent ?? "");
      expect(rows.some((r) => r.startsWith("Hide Sidebar"))).toBe(true);
      expect(rows.some((r) => r.startsWith("Show Sidebar"))).toBe(false);
      cleanup();
      shellStore.setState({ projectRailOpen: false });
      render(<Window />);
      tapAlt();
      fireEvent.click(menuButton("View"));
      expect((await openRows()).some((r) => (r.textContent ?? "").startsWith("Show Sidebar"))).toBe(true);
    } finally {
      shellStore.setState({ projectRailOpen: was });
    }
  });

  it("follows a toggle that changes while its menu is open (⌃B with View open), and keeps the focused row", async () => {
    const was = shellStore.getState().projectRailOpen;
    try {
      shellStore.setState({ projectRailOpen: false });
      render(<Window />);
      tapAlt();
      fireEvent.click(menuButton("View"));
      const sidebar = () => (within(screen.getByRole("menu")).getAllByRole("menuitem") as HTMLElement[]).find((r) => /^(Show|Hide) Sidebar/.test(r.textContent ?? ""))!;
      await screen.findByRole("menu");
      const row = sidebar();
      expect(row.textContent).toMatch(/^Show Sidebar/);
      act(() => row.focus());
      // The sidebar opens under the open menu: the row's name changes with it, in the same row, the focus still on it.
      act(() => shellStore.setState({ projectRailOpen: true }));
      await waitFor(() => expect(sidebar().textContent).toMatch(/^Hide Sidebar/));
      expect(sidebar()).toBe(row);
      expect(document.activeElement).toBe(row);
      expect(screen.getByRole("menu")).toBeTruthy();
    } finally {
      shellStore.setState({ projectRailOpen: was });
    }
  });
});

describe("MenuBar in a Windows desktop window", () => {
  const run = vi.fn();
  afterEach(() => {
    run.mockClear();
    delete (window as { api?: unknown }).api;
  });

  it("lists Help, and sends main's own rows to main, never to the page's command map", async () => {
    (window as { api?: unknown }).api = { menu: { run } };
    const onCommand = vi.fn();
    render(<MenuBar place="desktop" onCommand={onCommand} />);
    tapAlt();
    const bar = screen.getByRole("menubar", { name: "Menu bar" });
    expect(within(bar).getAllByRole("menuitem").map((b) => b.textContent)).toEqual(["File", "Edit", "View", "Go", "Threads", "Help"]);
    fireEvent.click(menuButton("Help"));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Show Logs/ }));
    expect(run).toHaveBeenCalledWith("show_logs");
    expect(onCommand).not.toHaveBeenCalled();
  });

  it("sends a page's row to the command map, and greys Open File… while no Work file page is on screen", async () => {
    (window as { api?: unknown }).api = { menu: { run } };
    const onCommand = vi.fn();
    render(<MenuBar place="desktop" onCommand={onCommand} />);
    tapAlt();
    fireEvent.click(menuButton("File"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: /Open File…/ }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(menu).getByRole("menuitem", { name: /New Window/ }));
    expect(onCommand).toHaveBeenCalledWith("new_window");
    expect(run).not.toHaveBeenCalled();
  });
});

describe("rowsOf", () => {
  it("ticks Away for the workspace in front as a checkbox row, and nothing else", () => {
    const threads = inAppMenus(MENU_TREE).find((m) => m.label === "Threads")!;
    const row = (id: string, checked: Record<string, boolean>, off: string[] = []) => rowsOf(threads, new Set(off), checked).find((r) => r.kind === "item" && r.id === id);
    expect(row("away", { away: true })).toMatchObject({ label: "Away in This Workspace", checked: true });
    expect(row("away", {})).toMatchObject({ checked: false });
    expect(row("away_all", { away: true }, ["away_all"])).toMatchObject({ label: "Away in All Workspaces", disabled: true });
    expect(row("away_end", {})).toMatchObject({ label: "End Away in All Workspaces" });
    const others = rowsOf(threads, new Set(), { away: true }).filter((r) => r.kind === "item" && r.id !== "away");
    for (const row of others) expect(row).not.toHaveProperty("checked");
  });
});

describe("acceleratorLabel", () => {
  it("writes the keys the way the platform does", () => {
    expect(acceleratorLabel("CmdOrCtrl+Shift+F")).toBe(IS_MAC ? "⌘⇧F" : "Ctrl+Shift+F");
    expect(acceleratorLabel("CmdOrCtrl+Alt+Left")).toBe(IS_MAC ? "⌘⌥←" : "Ctrl+Alt+←");
  });
});

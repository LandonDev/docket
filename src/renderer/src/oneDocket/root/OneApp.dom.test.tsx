// @vitest-environment jsdom
import { useLayoutEffect } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ShellParts } from "../../shell/AppShell";
import type { FrameProps } from "../frame/Mount";

const rail = vi.hoisted(() => ({
  onSelectSession: vi.fn(async () => {}),
  onOpenChats: vi.fn(),
  onOpenWorkChats: vi.fn(),
  onNew: vi.fn(),
  onGoBack: vi.fn(),
}));
vi.mock("../../shell/AppShell", () => ({
  AppShell: ({ Layout }: { Layout: React.ComponentType<ShellParts> }) =>
    <Layout {...({ rail, titleBar: { label: "Thread menu" }, overlays: { open: false }, panes: <main><textarea /></main> } as unknown as ShellParts)} />,
  ShellBody: ({ panes, titleBar }: { panes: React.ReactNode; titleBar: { label: string } }) =>
    <><button>{titleBar.label}</button>{panes}</>,
}));
const settings = vi.hoisted(() => ({
  settingsOpen: false, settingsSection: "general", selectSettingsSection: vi.fn(), closeSettings: vi.fn(),
}));
vi.mock("../../stores/shell", () => ({
  shell: { ...settings, closeOverlays: vi.fn() },
  useShell: (read: (s: typeof settings) => unknown) => read(settings),
}));
vi.mock("../../surfaces/chunks", async (original) => ({
  ...(await original<typeof import("../../surfaces/chunks")>()),
  settingsChunk: {
    surface: (name: string) => ({ section, onSelect, onClose }: {
      section: string; onSelect: (page: string) => void; onClose: () => void;
    }) => (
      <nav aria-label={name}>
        {section}
        <button onClick={() => onSelect("appearance")}>Appearance</button>
        <button onClick={onClose}>Back</button>
      </nav>
    ),
  },
}));
vi.mock("../../lib/workSwitch", () => ({ openWorkView: vi.fn() }));
vi.mock("../frame/Frame", () => ({
  default: ({ actions, park, setActivityOpen }: FrameProps) => (
    <>
      <button onClick={() => actions.chats()}>Chats</button>
      <button onClick={() => actions.workChats()}>Chats across jobs</button>
      <button onClick={() => actions.thread("a", 18, 73)}>Thread</button>
      <button onClick={() => park(true)}>Overview</button>
      <button onClick={() => { park(false); setActivityOpen(true); }}>Activity</button>
      <button onClick={() => setActivityOpen(false)}>Close</button>
    </>
  ),
}));

import OneApp from "./OneApp";

afterEach(cleanup);

it("mounts the pane on the first commit, before the boot splash leaves", () => {
  const firstCommit = vi.fn();
  function BootGate() {
    useLayoutEffect(() => { firstCommit(!!document.querySelector("main textarea")); }, []);
    return <OneApp />;
  }
  render(<BootGate />);
  expect(firstCommit).toHaveBeenCalledWith(true);
});

it("routes both chat doors and a thread through the rail and keeps the same pane under covers", () => {
  const { container } = render(<OneApp />);
  const pane = screen.getByRole("textbox");
  fireEvent.change(pane, { target: { value: "draft" } });
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  press("Chats");
  press("Chats across jobs");
  press("Thread");
  expect(rail.onOpenChats).toHaveBeenCalledOnce();
  expect(rail.onOpenWorkChats).toHaveBeenCalledOnce();
  expect(rail.onSelectSession).toHaveBeenCalledWith("a", 18, { choice: 73 });
  for (const name of ["Overview", "Activity"]) {
    press(name);
    expect(pane.closest("[data-parked]")).toBeTruthy();
  }
  press("Close");
  expect(screen.getByDisplayValue("draft")).toBe(pane);
  expect(pane.closest("[data-parked]")).toBeNull();
  expect(container.querySelector("[data-native-navigation],.sidebar-glass")).toBeNull();
});

it("keeps the title bar and gives the Settings list the existing page and Back actions", () => {
  const { rerender } = render(<OneApp />);
  const menu = screen.getByRole("button", { name: "Thread menu" });
  expect(screen.queryByRole("navigation")).toBeNull();
  settings.settingsOpen = true;
  rerender(<OneApp />);
  expect(screen.getByRole("navigation", { name: "SettingsNav" }).textContent).toContain("general");
  fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
  expect(settings.selectSettingsSection).toHaveBeenCalledWith("appearance");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(settings.closeSettings).toHaveBeenCalledOnce();
  settings.settingsOpen = false;
  rerender(<OneApp />);
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.getByRole("button", { name: "Thread menu" })).toBe(menu);
});

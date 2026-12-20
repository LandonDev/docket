// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Perms = { available: boolean; screen: boolean; ax: boolean };

const state = vi.hoisted(() => ({
  perms: null as Perms | null,
  settings: { enabled: false, destination: "automatic", sound: true, onDouble: "aim", key: null as string | null },
  key: { get: vi.fn(async () => ({ key: null as string | null, held: false, error: null as string | null, available: true })), set: vi.fn(async (key: string | null) => ({ key, held: key !== null, error: null as string | null, available: true })) },
  status: { loaded: true, loadError: null as string | null, writeError: null as null | { key: string; message: string } },
  load: vi.fn(async () => {}),
  set: vi.fn(),
  refresh: vi.fn(async (_prompt?: boolean) => ({})),
}));

vi.mock("../components/choice-select", async () => await import("../components/choice-select-body"));
vi.mock("../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("../lib/native", async (original) => ({ ...(await original<typeof import("../lib/native")>()), openUrl: vi.fn() }));
vi.mock("../lib/appshots", () => ({
  useAppshotSettings: () => state.settings,
  useAppshotSettingsStatus: () => state.status,
  loadAppshotSettings: () => state.load(),
  useAppshotPermissions: () => state.perms,
  setAppshotSettings: (patch: unknown) => state.set(patch),
  aimKey: { get: () => state.key.get(), set: (key: string | null) => state.key.set(key) },
  refreshAppshotPermissions: (prompt?: boolean) => state.refresh(prompt),
}));

const { AppshotsPage } = await import("./AppshotsSettings");

beforeEach(() => {
  state.perms = null;
  state.status = { loaded: true, loadError: null, writeError: null };
  state.load.mockClear();
  state.set.mockClear();
  state.refresh.mockClear();
});
afterEach(cleanup);

describe("Appshots page", () => {
  it("says it needs macOS when the helper is missing", () => {
    state.perms = { available: false, screen: false, ax: false };
    render(<AppshotsPage />);
    expect(screen.getByText("Capture needs macOS")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("is four rows in their order, with no grant row while the grants are unknown or granted", () => {
    render(<AppshotsPage />);
    expect([...document.querySelectorAll("[data-slot=page-row]")].map((row) => row.getAttribute("data-setting"))).toEqual(["appshots.on", "appshots.key", "appshots.into", "appshots.sound"]);
    cleanup();
    state.perms = { available: true, screen: true, ax: true };
    render(<AppshotsPage />);
    expect(screen.queryByText("Granted")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Grant/ })).toBeNull();
  });

  it("shows a grant only while it is missing, with why in amber and Grant… opening its System Settings pane", async () => {
    state.perms = { available: true, screen: true, ax: false };
    render(<AppshotsPage />);
    const row = document.querySelector('[data-setting="computer.accessibility"]') as HTMLElement;
    expect(row.hasAttribute("data-shown")).toBe(true);
    expect(screen.getByText("Capture cannot hear the double ⌘ without it").className).toContain("text-warning");
    expect(document.querySelector('[data-setting="computer.screen"]')).toBeNull();
    const { openUrl } = await import("../lib/native");
    fireEvent.click(screen.getByRole("button", { name: "Grant…" }));
    expect(openUrl).toHaveBeenCalledWith(expect.stringContaining("Privacy_Accessibility"));
  });

  it("asks for a missing grant when the double ⌘ turns on, and saves what it does", async () => {
    state.perms = { available: true, screen: true, ax: false };
    render(<AppshotsPage />);
    state.refresh.mockClear();
    const choose = async (name: string) => {
      await act(async () => {
        fireEvent.click(screen.getByRole("combobox", { name: "A double ⌘" }));
      });
      const option = await screen.findByRole("option", { name });
      await act(async () => {
        fireEvent.pointerDown(option, { pointerType: "mouse" });
        fireEvent.click(option);
      });
    };
    // off until now (`enabled: false`): the row reads Does nothing
    expect(screen.getByRole("combobox", { name: "A double ⌘" }).textContent).toContain("Does nothing");
    await choose("Takes the window at once");
    expect(state.set).toHaveBeenCalledWith({ enabled: true, onDouble: "shot" });
    expect(state.refresh).toHaveBeenCalledWith(true);
  });

  it("turns the double ⌘ off without touching what it does when on", async () => {
    state.perms = { available: true, screen: true, ax: true };
    state.settings = { ...state.settings, enabled: true };
    render(<AppshotsPage />);
    expect(screen.getByRole("combobox", { name: "A double ⌘" }).textContent).toContain("Marks what you point at");
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "A double ⌘" }));
    });
    const option = await screen.findByRole("option", { name: "Does nothing" });
    await act(async () => {
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.click(option);
    });
    expect(state.set).toHaveBeenCalledWith({ enabled: false });
    state.settings = { ...state.settings, enabled: false };
  });

  it("records a key of his own for Capture and keeps it through main", async () => {
    state.perms = { available: true, screen: true, ax: true };
    render(<AppshotsPage />);
    await act(async () => {});
    const row = document.querySelector('[data-setting="appshots.key"]') as HTMLElement;
    const button = row.querySelector("button")!;
    expect(button.textContent).toBe("Off");
    fireEvent.click(button);
    await act(async () => {
      fireEvent.keyDown(button, { key: "c", code: "KeyC", ctrlKey: true, altKey: true });
    });
    expect(state.key.set).toHaveBeenCalledWith("Control+Alt+C");
  });

  it("saves the destination", async () => {
    state.perms = { available: true, screen: true, ax: true };
    render(<AppshotsPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "Add the window to" }));
    });
    const option = await screen.findByRole("option", { name: "A new chat" });
    await act(async () => {
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.click(option);
    });
    expect(state.set).toHaveBeenCalledWith({ destination: "new-chat" });
  });

  it("holds the settings in their shape until the host answers, so no default is shown or saved", () => {
    state.status = { loaded: false, loadError: null, writeError: null };
    render(<AppshotsPage />);
    expect(screen.queryByRole("switch", { name: "Shutter sound" })).toBeNull();
    expect(document.querySelectorAll("[data-slot=page-row-skeleton]")).toHaveLength(4);
  });

  it("says why the load failed, and Retry asks again", () => {
    state.status = { loaded: false, loadError: "not connected", writeError: null };
    render(<AppshotsPage />);
    expect(screen.getByText("Not connected.").className).toContain("text-destructive");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.load).toHaveBeenCalled();
  });

  it("puts a failed write's reason under the row that changed", () => {
    state.status = { loaded: true, loadError: null, writeError: { key: "sound", message: "host refused" } };
    render(<AppshotsPage />);
    const row = screen.getByRole("switch", { name: "Shutter sound" }).closest("[data-slot=page-row]");
    expect(row?.textContent).toContain("host refused");
  });
});

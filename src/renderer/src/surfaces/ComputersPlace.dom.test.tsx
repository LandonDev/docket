// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { within, act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { OverviewHost } from "./computers/Overview";

/**
 * The Computers place (docs/DESIGN.md "Computers"): one header with the view choice and, on Overview, Add a computer…;
 * Screens is today's page with the choice kept at its start; the view he picks is the one it opens on next.
 */

let web = false;
vi.mock("../lib/nativeWeb", async (original) => ({ ...(await original<typeof import("../lib/nativeWeb")>()), isWebMode: () => web }));
const HOSTS: OverviewHost[] = [{ id: "local", name: "MacBook", platform: "darwin", state: "out", facts: ["This Mac"] }];
vi.mock("./computers/Overview", async (original) => ({ ...(await original<typeof import("./computers/Overview")>()), useOverview: () => HOSTS }));
vi.mock("./ComputersView", async (original) => ({
  ...(await original<typeof import("./ComputersView")>()),
  ComputersView: ({ lead }: { lead: React.ReactNode }) => <div data-testid="screens">{lead}</div>,
}));
vi.mock("./computers/UpdatesView", () => ({ UpdatesView: ({ header }: { header: (end: unknown) => unknown }) => <div data-testid="updates">{header(<button>Update all…</button>) as never}</div> }));
vi.mock("./settings/computers/AddComputer", () => ({ AddComputerDialog: ({ onClose }: { onClose: () => void }) => <div role="dialog" aria-label="Add a computer"><button onClick={onClose}>Close</button></div> }));

const { ComputersPlace } = await import("./ComputersPlace");
const { shell, shellStore } = await import("../stores/shell");

beforeEach(() => {
  web = false;
  shellStore.setState({ computersViewOpen: true, computersView: "overview" });
});
afterEach(cleanup);

const draw = () => {
  const onClose = vi.fn();
  render(<ComputersPlace onClose={onClose} onToggleSidebar={() => {}} onOpenSession={() => {}} onAddWorkspace={() => {}} />);
  return { onClose };
};

describe("the Computers place", () => {
  it("opens on Overview with its name, the view choice and Add a computer…", () => {
    draw();
    expect(screen.getByRole("heading", { name: "Computers" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "View" }).textContent).toBe("OverviewScreensSyncUpdates");
    expect(screen.getByRole("region", { name: "Computers" }).querySelector("[data-overview-host=local]")?.textContent).toContain("This Mac");
    fireEvent.click(screen.getByRole("button", { name: "Add a computer…" }));
    expect(screen.getByRole("dialog", { name: "Add a computer" })).toBeTruthy();
  });

  it("goes to Updates on his pick, with Update all… at the header's end", () => {
    draw();
    fireEvent.click(screen.getByRole("button", { name: "Updates" }));
    expect(shellStore.getState().computersView).toBe("updates");
    expect(within(screen.getByTestId("updates")).getByRole("button", { name: "Update all…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a computer…" })).toBeNull();
  });

  it("goes to Screens on his pick, the choice still at the header's start, and keeps it", () => {
    draw();
    fireEvent.click(screen.getByRole("button", { name: "Screens" }));
    expect(shellStore.getState().computersView).toBe("screens");
    const screens = screen.getByTestId("screens");
    expect(screens.querySelector('[aria-label="View"]')).not.toBeNull();
    act(() => shell.showComputersView("overview"));
    expect(screen.queryByTestId("screens")).toBeNull();
  });

  it("opens this computer's line on Threads on this Mac, where its Load section is, and another's on its own page", () => {
    const open = vi.spyOn(shell, "openSettings").mockImplementation(() => {});
    HOSTS.push({ id: "env_box", name: "The box", platform: "linux", state: "out", facts: [] });
    try {
      draw();
      fireEvent.click(screen.getByRole("button", { name: /MacBook/ }));
      expect(open).toHaveBeenLastCalledWith("here");
      fireEvent.click(screen.getByRole("button", { name: /The box/ }));
      expect(open).toHaveBeenLastCalledWith("computer:env_box");
    } finally {
      HOSTS.pop();
      open.mockRestore();
    }
  });

  it("gives each computer's block its menu", () => {
    draw();
    expect(screen.getByRole("region", { name: "MacBook" }).getAttribute("data-menu-id")).toBe("local");
  });

  it("adds no computer from the browser's /ui", () => {
    web = true;
    draw();
    expect(screen.queryByRole("button", { name: "Add a computer…" })).toBeNull();
  });

  it("closes on Escape", () => {
    const { onClose } = draw();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

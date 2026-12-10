// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  render(<ComputersPlace onClose={onClose} onToggleSidebar={() => {}} onOpenSession={() => {}} />);
  return { onClose };
};

describe("the Computers place", () => {
  it("opens on Overview with its name, the view choice and Add a computer…", () => {
    draw();
    expect(screen.getByRole("heading", { name: "Computers" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "View" }).textContent).toBe("OverviewScreens");
    expect(screen.getByRole("region", { name: "Computers" }).querySelector("[data-overview-host=local]")?.textContent).toContain("This Mac");
    fireEvent.click(screen.getByRole("button", { name: "Add a computer…" }));
    expect(screen.getByRole("dialog", { name: "Add a computer" })).toBeTruthy();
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

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * A computer's page in the Computers place (plan-CX-KHTVYn5-u J1c): what Settings' Other computers group held, under
 * "‹ Computers" with the computer's name said once, as the page's title. Back and Escape return to the view; a row
 * asked for by its map id is scrolled to and held, as in Settings.
 */

let web = false;
vi.mock("../../lib/nativeWeb", async (original) => ({ ...(await original<typeof import("../../lib/nativeWeb")>()), isWebMode: () => web }));
vi.mock("../../lib/connection", async (original) => ({
  ...(await original<typeof import("../../lib/connection")>()),
  useEnvironments: () => [{ id: "local", name: "MacBook" }, { id: "env_box", name: "The box" }],
}));
// The page's sections are ComputerPage's and Winvm's own, tested there: here, where they are drawn.
vi.mock("../settings/computers/ComputerPage", () => ({
  ComputerLine: ({ environmentId }: { environmentId: string }) => <span data-line={environmentId}>Connected.</span>,
  OtherComputerPage: ({ environmentId }: { environmentId: string }) => (
    <section data-computer-page={environmentId}>
      <div data-setting="pc.port">Port</div>
    </section>
  ),
}));
vi.mock("../settings/computers/Winvm", () => ({ WinvmPage: () => <section data-winvm-page="" />, useWinvmKnown: () => {} }));
vi.mock("../settings/computers/MaySheet", () => ({ MaySheetHost: () => <div data-may-sheet-host="" /> }));
vi.mock("../settings/computers/AddComputerHost", () => ({ AddComputerHost: () => <div data-add-computer-host="" /> }));
vi.mock("./Overview", async (original) => ({ ...(await original<typeof import("./Overview")>()), useOverview: () => [] }));

const { ComputerDetail } = await import("./ComputerDetail");
const { ComputersPlace } = await import("../ComputersPlace");
const { shell, shellStore } = await import("../../stores/shell");
const { requestSettings } = await import("../../lib/monaco/debugTab");

beforeEach(() => {
  web = false;
  shellStore.setState({ computersViewOpen: true, computersView: "overview", computerPage: null });
});
afterEach(cleanup);

const draw = (page: "winvm" | `computer:${string}`) => {
  const onBack = vi.fn();
  const onClose = vi.fn();
  render(<ComputerDetail page={page} onBack={onBack} onClose={onClose} onToggleSidebar={() => {}} />);
  return { onBack, onClose };
};

describe("a computer's page in the Computers place", () => {
  it("draws another computer's page under its name, said once, with its line, and the hosts its rows open", () => {
    draw("computer:env_box");
    expect(screen.getByRole("heading", { level: 1, name: "The box" })).toBeTruthy();
    expect(document.querySelector("[data-line=env_box]")?.textContent).toBe("Connected.");
    expect(document.querySelector("[data-computer-page=env_box]")).not.toBeNull();
    // The header is the press back, never the computer's name again.
    expect(screen.getByRole("button", { name: "Back to Computers" }).textContent).toBe("Computers");
    expect(screen.getAllByText("The box")).toHaveLength(1);
    expect(document.querySelector("[data-add-computer-host]")).not.toBeNull();
    expect(document.querySelector("[data-may-sheet-host]")).not.toBeNull();
  });

  it("goes back to the view on its header's press and on Escape", () => {
    const { onBack, onClose } = draw("computer:env_box");
    fireEvent.click(screen.getByRole("button", { name: "Back to Computers" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says a computer this window no longer reaches is no longer linked, and draws none of its rows", () => {
    draw("computer:env_gone");
    expect(screen.getByRole("heading", { level: 1, name: "Computer" })).toBeTruthy();
    expect(screen.getByText("This window is no longer linked to that computer.")).toBeTruthy();
    expect(document.querySelector("[data-computer-page]")).toBeNull();
  });

  it("draws the Windows VM's page, and no sheet of what a computer may do at /ui", () => {
    web = true;
    draw("winvm");
    expect(screen.getByRole("heading", { level: 1, name: "Windows VM" })).toBeTruthy();
    expect(document.querySelector("[data-winvm-page]")).not.toBeNull();
    expect(document.querySelector("[data-may-sheet-host]")).toBeNull();
  });

  it("opens from Settings at the row a search hit asked for, and holds it found", async () => {
    // As App hears the ask (its OPEN_SETTINGS_EVENT listener): Settings is opened on the page.
    act(() => {
      requestSettings("computer:env_box", "pc.port");
      shell.openSettings("computer:env_box");
    });
    expect(shellStore.getState()).toMatchObject({ settingsOpen: false, computersViewOpen: true, computerPage: "computer:env_box" });
    render(<ComputersPlace onClose={() => {}} onToggleSidebar={() => {}} onOpenSession={() => {}} onAddWorkspace={() => {}} />);
    await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    expect(document.querySelector('[data-setting="pc.port"]')?.hasAttribute("data-found")).toBe(true);
  });

  it("stands over the view while open, and Back shows the view again", () => {
    act(() => shell.openComputerPage("computer:env_box"));
    render(<ComputersPlace onClose={() => {}} onToggleSidebar={() => {}} onOpenSession={() => {}} onAddWorkspace={() => {}} />);
    expect(screen.queryByRole("group", { name: "View" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Computers" }));
    expect(shellStore.getState().computerPage).toBeNull();
    expect(screen.getByRole("group", { name: "View" })).toBeTruthy();
  });
});

// @vitest-environment jsdom
/** The bar over a selection on the board: the count, the fleet switches over it, Clear. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { SelectionBar } from "./SelectionBar";

afterEach(cleanup);

const draw = (ui: React.ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>);
const COUNTS = { pause: 2, resume: 0, stop: 3, archiveDone: 1 };
const bar = () => screen.getByRole("toolbar", { name: "4 selected" });
const switches = () => [...document.querySelectorAll<HTMLButtonElement>("[data-switch]")];
const classes = (el: Element | null | undefined) => (el?.className ?? "").split(/\s+/);

describe("the selection bar", () => {
  it("says how many are selected, then the four switches in the fleet's order as words, then Clear at its end", () => {
    draw(<SelectionBar count={4} counts={COUNTS} onAction={() => {}} onClear={() => {}} />);
    expect(bar().querySelector("[data-selected-count]")?.textContent).toBe("4 selected");
    expect(switches().map((b) => [b.getAttribute("data-switch"), b.textContent])).toEqual([
      ["pause", "Pause"],
      ["resume", "Resume"],
      ["stop", "Stop"],
      ["archiveDone", "Archive done"],
    ]);
    const clear = screen.getByRole("button", { name: "Clear" });
    expect(clear.parentElement?.lastElementChild).toBe(clear);
  });

  it("is the Files place's bar: it floats 12px over the list's foot, 40px, radius 12, at the popover's depth, and arrives with no motion", () => {
    draw(<SelectionBar count={4} counts={COUNTS} onAction={() => {}} onClear={() => {}} />);
    expect(classes(bar())).toEqual(expect.arrayContaining(["absolute", "inset-x-0", "bottom-3", "pointer-events-none"]));
    const shell = bar().firstElementChild!;
    expect(classes(shell)).toEqual(expect.arrayContaining(["h-10", "rounded-xl", "bg-popover", "shadow-overlay", "ring-1", "pointer-events-auto"]));
    expect(classes(bar()).concat(classes(shell)).some((c) => c.startsWith("transition") || c.startsWith("starting:"))).toBe(false);
    // The count is the bar's lead, in the foreground; Clear is the quiet word.
    expect(classes(bar().querySelector("[data-selected-count]"))).toEqual(expect.arrayContaining(["text-[13px]", "font-medium", "text-foreground"]));
    expect(classes(screen.getByRole("button", { name: "Clear" }))).toContain("text-muted-foreground");
  });

  it("rests a switch with nothing to act on, and a press names its switch", () => {
    const onAction = vi.fn();
    draw(<SelectionBar count={4} counts={COUNTS} onAction={onAction} onClear={() => {}} />);
    expect(switches().map((b) => b.disabled)).toEqual([false, true, false, false]);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive done" }));
    expect(onAction.mock.calls.map(([action]) => action)).toEqual(["stop", "archiveDone"]);
  });

  it("holds every switch while the hosts of the selection are away; Clear stays", () => {
    const onAction = vi.fn();
    const onClear = vi.fn();
    draw(<SelectionBar count={4} counts={COUNTS} held="The box is offline" onAction={onAction} onClear={onClear} />);
    expect(switches().every((b) => b.disabled)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("under 30rem of list the switches are one Actions menu between the count and Clear, each still named", async () => {
    const onAction = vi.fn();
    draw(<SelectionBar count={4} counts={COUNTS} onAction={onAction} onClear={() => {}} />);
    // The container decides which of the two shows: the words from 30rem, the menu under it.
    expect(classes(bar().querySelector("[data-selection-verbs]"))).toEqual(expect.arrayContaining(["hidden", "@[30rem]/board-bulk:flex"]));
    expect(classes(bar().querySelector("[data-selection-menu]"))).toEqual(expect.arrayContaining(["inline-flex", "@[30rem]/board-bulk:hidden"]));
    fireEvent.click(within(bar().querySelector<HTMLElement>("[data-selection-menu]")!).getByRole("button", { name: /Actions/ }));
    const menu = await screen.findByRole("menu", { name: "Actions" });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Pause…", "Resume", "Stop…", "Archive done…"]);
    fireEvent.click(within(menu).getByText("Stop…"));
    expect(onAction.mock.calls.map(([action]) => action)).toEqual(["stop"]);
  });
});

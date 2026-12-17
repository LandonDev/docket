// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screenRows, type ScreenGroup } from "../../lib/computers";
import { screenTile } from "../../lib/screens";
import { tile } from "../threads/computer/FullWindow.fixtures";
import { ScreenList, ScreenListBones } from "./ScreenList";

const platforms = vi.hoisted((): Record<string, string> => ({ env_pro: "darwin", env_gaming: "win32", box: "linux" }));
vi.mock("../../lib/hostPlatform", async (original) => ({ ...(await original<typeof import("../../lib/hostPlatform")>()), useHostPlatform: (id: string | undefined) => (id ? platforms[id] : undefined) }));

afterEach(cleanup);

const none = { sharp: {}, driving: {} };
const row = tile().entry.row;
const asking = tile({ id: "box\nt6", title: "Trailer review round 3", computer: "browser:t6", pane: "t6", entry: { ...tile().entry, row: { ...row, threadId: "t6", lastCallAt: 2, asking: { line: "Allow Frame.io to be used?" } } } });
const groups = (): ScreenGroup[] =>
  screenRows(
    [
      { id: "env_pro", name: "MacBook Pro 16", screen: true },
      { id: "box", name: "The box", screen: false },
      { id: "env_gaming", name: "Gaming PC", screen: true },
    ],
    { env_gaming: { id: "env_gaming", name: "Gaming PC", own: false, link: { is: "asleep" } } },
    { box: { state: "asleep", cannot: null, error: null } },
    [tile(), asking, screenTile("env_pro", "MacBook Pro 16", none)],
  );
const buttons = (list: HTMLElement) => within(list).getAllByRole("button");

describe("Screens' list", () => {
  it("lists the computers in his order with the VM where its box stands, then what is driven under its label, the one that acted last first", () => {
    render(<ScreenList groups={groups()} current={null} onPick={() => undefined} />);
    const [computers, driven] = screen.getAllByRole("list");
    expect(buttons(computers!).map((b) => b.getAttribute("aria-label"))).toEqual(["MacBook Pro 16", "Windows VM, Asleep", "Gaming PC, Asleep"]);
    expect(within(driven!).getByText("Being driven")).not.toBeNull();
    expect(buttons(driven!).map((b) => b.textContent)).toEqual(["Trailer review round 3", "File the March expense report"]);
    // each row's glyph: a Mac's laptop, the VM's screen, a PC's desktop, the box's page
    expect([...document.querySelectorAll("[data-glyph]")].map((g) => g.getAttribute("data-glyph"))).toEqual(["mac", "screen", "pc", "page", "page"]);
  });

  it("has no label and no second group with nothing driven", () => {
    render(<ScreenList groups={screenRows([{ id: "env_pro", name: "MacBook Pro 16", screen: true }], {}, {}, [])} current={null} onPick={() => undefined} />);
    expect(screen.getAllByRole("list")).toHaveLength(1);
    expect(screen.queryByText("Being driven")).toBeNull();
  });

  it("says one muted word at a row's end when it is not simply up, none on the staged row, and the waiting mark before a session's title", () => {
    render(<ScreenList groups={groups()} current={"env_gaming\nscreen:env_gaming"} onPick={() => undefined} />);
    const vm = screen.getByRole("button", { name: "Windows VM, Asleep" });
    expect(within(vm).getByText("Asleep").className).toContain("text-muted-foreground");
    // the stage says the staged one's state: its row wears the selected fill and no word
    const staged = screen.getByRole("button", { name: "Gaming PC" });
    expect(staged.getAttribute("aria-current")).toBe("true");
    expect(staged.className).toContain("bg-muted");
    expect(within(staged).queryByText("Asleep")).toBeNull();
    expect(screen.getAllByRole("button").filter((b) => b.getAttribute("aria-current"))).toHaveLength(1);
    const waits = screen.getByRole("button", { name: "Trailer review round 3" });
    expect(waits.querySelector('[data-slot="status-mark"]')!.getAttribute("data-state")).toBe("waiting");
    expect(screen.getByRole("button", { name: "File the March expense report" }).querySelector('[data-slot="status-mark"]')).toBeNull();
    expect(within(screen.getByRole("button", { name: "File the March expense report" })).queryByText(/./, { selector: ".text-xs" })).toBeNull();
  });

  it("picks on a press, Enter or Space as any button, and never as the arrow keys move", () => {
    const picks: string[] = [];
    render(<ScreenList groups={groups()} current={null} onPick={(key) => picks.push(key)} />);
    const pro = screen.getByRole("button", { name: "MacBook Pro 16" });
    expect(pro.getAttribute("type")).toBe("button");
    fireEvent.click(pro);
    expect(picks).toEqual(["env_pro\nscreen:env_pro"]);
    pro.focus();
    fireEvent.keyDown(pro, { key: "ArrowDown" });
    fireEvent.keyDown(pro, { key: "ArrowUp" });
    expect(picks).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Windows VM, Asleep" }));
    expect(picks.at(-1)).toBe("box\nvm:windows");
  });

  it("steps a row's fill at once: no transition and no scale on press", () => {
    render(<ScreenList groups={groups()} current={null} onPick={() => undefined} />);
    for (const b of screen.getAllByRole("button")) {
      expect(b.className).toContain("transition-none");
      expect(b.className).not.toMatch(/scale-/);
    }
  });

  it("draws its bones from a sample of three rows", () => {
    const view = render(<ScreenListBones />);
    expect(view.container.querySelectorAll("[data-screen-row]")).toHaveLength(3);
  });
});

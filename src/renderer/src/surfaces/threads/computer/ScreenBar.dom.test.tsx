// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pickScreen, resetScreens, screenTiles, screensStore } from "../../../lib/screens";
import { ComputerBar } from "./ComputerBar";

const lock = vi.hoisted(() => ({ locked: false }));
vi.mock("../../../lib/screens", async (original) => ({ ...(await original<typeof import("../../../lib/screens")>()), useScreenLocked: (env: string) => !!env && lock.locked }));

afterEach(() => {
  cleanup();
  resetScreens();
  localStorage.clear();
  lock.locked = false;
});

const screenTile = () => {
  pickScreen("env_mini");
  return screenTiles(screensStore.getState(), () => "Mac mini")[0]!;
};
const names = (): string[] => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");

describe("a whole screen's bar", () => {
  it("names its computer, no thread, says it is the whole screen, and offers Sharper, Take over and Close", () => {
    render(<ComputerBar tile={screenTile()} onOpenSession={() => undefined} />);
    expect(screen.getByText("Mac mini")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mac mini" })).toBeNull();
    expect(document.querySelector('[data-slot="computer-bar-words"]')!.textContent).toContain("Whole screen");
    expect(names()).toEqual(["Sharper", "Take over", "Close"]);
  });

  it("keeps Sharper with the screen, and Close takes the tile away", () => {
    render(<ComputerBar tile={screenTile()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sharper" }));
    expect(screensStore.getState().sharp).toEqual({ env_mini: true });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screensStore.getState().pick).toBeNull();
    expect(screensStore.getState().sharp).toEqual({ env_mini: true });
  });

  it("offers no Take over while its computer is locked", () => {
    lock.locked = true;
    render(<ComputerBar tile={screenTile()} />);
    expect(names()).toEqual(["Sharper", "Close"]);
  });
});

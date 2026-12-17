// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pickScreen, resetScreens, screenTile, screensStore } from "../../../lib/screens";
import { ComputerBar } from "./ComputerBar";

const lock = vi.hoisted(() => ({ locked: false }));
vi.mock("../../../lib/screens", async (original) => ({ ...(await original<typeof import("../../../lib/screens")>()), useScreenLocked: (env: string) => !!env && lock.locked }));

afterEach(() => {
  cleanup();
  resetScreens();
  localStorage.clear();
  lock.locked = false;
});

const mini = () => screenTile("env_mini", "Mac mini", screensStore.getState());
const names = (): string[] => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");

describe("a whole screen's bar", () => {
  it("names its computer, no thread, says it is the whole screen, and offers Sharper, Take over and, on the stage, Stop watching", () => {
    render(<ComputerBar tile={mini()} onOpenSession={() => undefined} onStopWatching={() => undefined} />);
    expect(screen.getByText("Mac mini")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mac mini" })).toBeNull();
    expect(document.querySelector('[data-slot="computer-bar-words"]')!.textContent).toContain("Whole screen");
    expect(names()).toEqual(["Sharper", "Take over", "Stop watching"]);
  });

  it("keeps Sharper with the screen, and Stop watching clears the pick and tells the stage", () => {
    pickScreen("env_mini");
    const stopped = vi.fn();
    render(<ComputerBar tile={mini()} onStopWatching={stopped} />);
    fireEvent.click(screen.getByRole("button", { name: "Sharper" }));
    expect(screensStore.getState().sharp).toEqual({ env_mini: true });
    fireEvent.click(screen.getByRole("button", { name: "Stop watching" }));
    expect(screensStore.getState().pick).toBeNull();
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(screensStore.getState().sharp).toEqual({ env_mini: true });
  });

  it("has no Stop watching off the stage: the pop-out and full screen have their own way out", () => {
    render(<ComputerBar tile={mini()} />);
    expect(names()).toEqual(["Sharper", "Take over"]);
  });

  it("offers no Take over while its computer is locked", () => {
    lock.locked = true;
    render(<ComputerBar tile={mini()} onStopWatching={() => undefined} />);
    expect(names()).toEqual(["Sharper", "Stop watching"]);
  });
});

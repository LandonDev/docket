// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screenDriveRefusal } from "@server/shared/video/screen";
import { SCREEN_REFUSED_MS, pickScreen, resetScreens, screenTile, screensStore, useScreensState } from "../../../lib/screens";
import { ComputerBar } from "./ComputerBar";

const drive = vi.hoisted(() => ({ takeOver: vi.fn<() => Promise<void>>(), toast: vi.fn() }));
vi.mock("../../../lib/computers", async (original) => ({ ...(await original<typeof import("../../../lib/computers")>()), takeOver: () => drive.takeOver() }));
vi.mock("@renderer/components/ui/toaster", async (original) => ({ ...(await original<typeof import("@renderer/components/ui/toaster")>()), loadToast: async () => ({ error: drive.toast }) }));

const lock = vi.hoisted(() => ({ locked: false }));
vi.mock("../../../lib/screens", async (original) => ({ ...(await original<typeof import("../../../lib/screens")>()), useScreenLocked: (env: string) => !!env && lock.locked }));

afterEach(() => {
  cleanup();
  resetScreens();
  localStorage.clear();
  lock.locked = false;
  drive.takeOver.mockReset();
  drive.toast.mockReset();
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

/** The bar as the stage draws it: its tile read again from the store at each change. */
function Staged({ small = false }: { small?: boolean }) {
  const state = useScreensState();
  return <ComputerBar tile={screenTile("env_mini", "Mac mini", state)} onStopWatching={small ? undefined : () => undefined} small={small} />;
}

const line = (): string => document.querySelector("[data-bar-sentence]")?.textContent ?? "";
const take = (): HTMLButtonElement => screen.getByRole("button", { name: /Take over/ }) as HTMLButtonElement;

describe("a refused Take over", () => {
  it("says why on the bar's line in the computer's place, the way through when it is in use, and no toast", async () => {
    let refuse: (err: Error) => void = () => undefined;
    drive.takeOver.mockImplementation(() => new Promise((_, no) => (refuse = no)));
    render(<Staged />);
    fireEvent.click(take());
    // one press is one press: busy, held until the answer
    expect(take().disabled).toBe(true);
    fireEvent.click(take());
    expect(drive.takeOver).toHaveBeenCalledTimes(1);
    await act(async () => refuse(new Error(screenDriveRefusal.here("Mac mini"))));
    expect(line()).toBe("In use. Try again after 2 idle minutes, or allow Take over in Settings there");
    expect(line()).not.toContain("Whole screen");
    expect(document.querySelector("[data-bar-sentence] .text-foreground")).toBeTruthy();
    expect(drive.toast).not.toHaveBeenCalled();
    expect(take().disabled).toBe(false);
  });

  it("reads an older computer's in-use words the same way", async () => {
    drive.takeOver.mockRejectedValue(new Error("You're using Mac mini right now. To take over anyway, allow it on Mac mini in Settings → Computer use."));
    render(<Staged />);
    await act(async () => fireEvent.click(take()));
    expect(line()).toMatch(/^In use\. Try again after 2 idle minutes/);
  });

  it("says any other refusal as the computer said it, and takes it away at the next press", async () => {
    drive.takeOver.mockRejectedValueOnce(new Error(screenDriveRefusal.watch("Mac mini")));
    render(<Staged />);
    await act(async () => fireEvent.click(take()));
    expect(line()).toBe("Mac mini doesn't let this computer watch its screen");
    drive.takeOver.mockReturnValueOnce(new Promise(() => undefined));
    act(() => fireEvent.click(take()));
    expect(line()).toBe("Whole screen");
  });

  it("goes after the in-use rule's two minutes", async () => {
    vi.useFakeTimers();
    try {
      drive.takeOver.mockRejectedValue(new Error(screenDriveRefusal.here("Mac mini")));
      render(<Staged />);
      await act(async () => fireEvent.click(take()));
      expect(line()).toMatch(/^In use\./);
      act(() => vi.advanceTimersByTime(SCREEN_REFUSED_MS));
      expect(line()).toBe("Whole screen");
    } finally {
      vi.useRealTimers();
    }
  });

  it("is a toast in the pop-out, whose bar has no line", async () => {
    drive.takeOver.mockRejectedValue(new Error(screenDriveRefusal.here("Mac mini")));
    render(<Staged small />);
    await act(async () => fireEvent.click(take()));
    expect(drive.toast).toHaveBeenCalledWith("Couldn't take over", { description: `Mac mini: ${screenDriveRefusal.here("Mac mini")}` });
    expect(screensStore.getState().refused).toEqual({});
  });
});

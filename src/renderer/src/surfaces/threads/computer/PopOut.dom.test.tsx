// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComputerTile } from "../../../lib/computers";
import { closePopOut, openPopOut, popOutTarget } from "../../../lib/popOut";
import { streamOf, tile } from "./FullWindow.fixtures";
import { LEFT_AFTER_MS, PopOut, PopOutView, mirrorDocument } from "./PopOut";

const h = vi.hoisted(() => ({ tile: null as ComputerTile | null, streams: [] as { key: string; run: boolean }[], shapes: [] as number[], told: null as ((state: { on: boolean; popOut: boolean }) => void) | null }));
vi.mock("../../../lib/computerTiles", async (original) => ({ ...(await original<typeof import("../../../lib/computerTiles")>()), useComputer: () => h.tile }));
vi.mock("../../../lib/native", async (original) => ({ ...(await original<typeof import("../../../lib/native")>()), setPopOutShape: (r: number) => void h.shapes.push(r), onWindowFullScreen: (fn: (state: { on: boolean; popOut: boolean }) => void) => ((h.told = fn), () => void (h.told = null)) }));
vi.mock("./Viewport", async (original) => {
  const actual = await original<typeof import("./Viewport")>();
  return {
    ...actual,
    useLiveStream: (entry: { previewKey?: string } | null, run: boolean) => {
      h.streams.push({ key: entry?.previewKey ?? "", run });
      return { state: { status: "live", app: "Chromium", window: "Concur", width: 1280, height: 800, drawn: true }, retry: () => undefined, canvas: { current: null }, ring: { current: null }, mode: "video", drive: null };
    },
  };
});

const noop = (): void => undefined;
beforeEach(() => {
  h.tile = null;
  h.streams.length = 0;
  h.shapes.length = 0;
});
afterEach(() => {
  act(() => closePopOut());
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A window.open stand-in: a real document of its own, and what was done to it. */
function childWindow() {
  // a document with a window of its own, as the child window's is
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  const closed = { n: 0 };
  const listeners = new Map<string, () => void>();
  const w = { document: doc, close: () => void closed.n++, addEventListener: (t: string, fn: () => void) => listeners.set(t, fn), removeEventListener: (t: string) => listeners.delete(t) } as unknown as Window;
  return { w, doc, closed, fire: (t: string) => listeners.get(t)?.() };
}

describe("the pop-out's body", () => {
  const view = (over: Partial<Parameters<typeof PopOutView>[0]> = {}) => <PopOutView tile={tile()} stream={streamOf({ status: "live", app: "Chromium", window: "Concur", width: 1280, height: 800, drawn: true })} name="Live view" onBack={noop} onClose={noop} {...over} />;

  it("is the picture and one bar: the title, Take over and Stop, Back to the page and Close", () => {
    const back = vi.fn();
    const close = vi.fn();
    render(view({ onBack: back, onClose: close }));
    const bar = document.querySelector<HTMLElement>('[data-slot="pop-out-bar"]')!;
    expect(bar.hasAttribute("data-tauri-drag-region")).toBe(true);
    expect(within(bar).getByText("File the March expense report")).not.toBeNull();
    expect(within(bar).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Take over", "Stop File the March expense report", "Back to the page", "Close"]);
    fireEvent.click(screen.getByRole("button", { name: "Back to the page" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect([back.mock.calls.length, close.mock.calls.length]).toEqual([1, 1]);
  });

  it("offers Retry on a picture that stopped, as the page and full screen do, and none where retrying cannot help", () => {
    const retry = vi.fn();
    const v = render(view({ stream: { ...streamOf({ status: "ended", reason: "error" }), retry } }));
    expect(screen.getByText("The preview stopped")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
    v.rerender(view({ stream: { ...streamOf({ status: "failed", message: "gone" }), retry } }));
    expect(screen.getByRole("button", { name: "Retry" })).not.toBeNull();
    v.rerender(view({ stream: { ...streamOf({ status: "ended", reason: "window-closed" }), retry } }));
    expect(screen.getByText("The window closed")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    // a screen whose capture failed says that beside its Retry, not the words of a screen it may not see
    v.rerender(view({ stream: { ...streamOf({ status: "ended", reason: "refused", refused: "failed" }), retry } }));
    expect(screen.getByText("The screen capture did not start")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).not.toBeNull();
    v.rerender(view({ stream: { ...streamOf({ status: "ended", reason: "refused", refused: "off" }), retry } }));
    expect(screen.getByText("This screen can't be shown here")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    v.rerender(view({ tile: null, stream: { ...streamOf({ status: "ended", reason: "error" }), retry } }));
    expect(screen.getByText("Nothing is driving this now")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("opens the live delay details in the pop-out’s document", async () => {
    const { doc } = childWindow();
    const stream = streamOf({ status: "live", app: "Chromium", window: "Concur", width: 1280, height: 800, drawn: true });
    render(view({ stream: { ...stream, reading: { delayMs: 31, fps: 48, link: "good" } } }), { container: doc.body });
    fireEvent.click(within(doc.body).getByRole("button", { name: "Delay 31 ms, details" }));
    const details = await within(doc.body).findByRole("dialog", { name: "Delay" });
    expect(within(details).getByText("48 a second")).not.toBeNull();
  });

  it("fits its picture as the stage does: a screen fills the room, a window's stops at twice its pixels and is drawn crisp", () => {
    const picture = (): HTMLElement => document.querySelector<HTMLElement>('[data-slot="pop-out-picture"]')!;
    const v = render(view({ tile: tile({ computer: "vm:windows" }), room: { width: 3200, height: 1764 }, dpr: 2 }));
    expect([picture().style.width, picture().style.height]).toEqual(["2822px", "1763px"]);
    expect(picture().className).not.toContain("pixelated");
    v.rerender(view({ room: { width: 3200, height: 1764 }, dpr: 2 }));
    expect([picture().style.width, picture().style.height]).toEqual(["1280px", "800px"]);
    expect(picture().className).toContain("[image-rendering:pixelated]");
  });

  it("its bar is above the picture, with Keys while he drives the Windows VM and Full screen on its own display", () => {
    const full = vi.fn();
    render(view({ tile: tile({ computer: "vm:windows", browser: false, driving: true, doing: null }), onFullScreen: full }));
    const pop = document.querySelector<HTMLElement>('[data-slot="pop-out"]')!;
    expect([...pop.children].map((c) => c.getAttribute("data-slot") ?? c.firstElementChild?.getAttribute("data-slot"))).toEqual(["pop-out-bar", "pop-out-picture"]);
    const bar = document.querySelector<HTMLElement>('[data-slot="pop-out-bar"]')!;
    expect(within(bar).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Keys", "Hand back", "Back to the page", "Full screen", "Close"]);
    fireEvent.click(within(bar).getByRole("button", { name: "Full screen" }));
    expect(full).toHaveBeenCalledTimes(1);
  });

  it("sits on matte in full screen, its bar on its own ground", () => {
    render(view({ full: true, room: { width: 1728, height: 1081 } }));
    expect(document.querySelector<HTMLElement>('[data-slot="pop-out"]')!.className).toContain("bg-matte");
    expect(document.querySelector<HTMLElement>('[data-slot="pop-out-bar"]')!.className).toContain("bg-background");
  });

  it("offers Hand back alone while he drives, nothing to stop on an idle page, and no Take over on a person's own window", () => {
    const v = render(view({ tile: tile({ driving: true, doing: null }) }));
    expect(screen.getByRole("button", { name: "Hand back" }).hasAttribute("data-hand-back")).toBe(true);
    expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull();
    v.rerender(view({ tile: tile({ idle: true }) }));
    expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull();
    v.rerender(view({ tile: tile({ browser: false, computer: "window:t1" }) }));
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    v.rerender(view({ tile: null }));
    expect(screen.getByText("Nothing is driving this now")).not.toBeNull();
  });
});

describe("the pop-out's look", () => {
  it("wears the main window's stylesheets and theme, and follows a change of theme and a stylesheet added later", async () => {
    const { doc } = childWindow();
    const style = document.createElement("style");
    style.textContent = ".x{}";
    document.head.appendChild(style);
    document.documentElement.className = "theme-light";
    const stop = mirrorDocument(document, doc);
    expect(doc.head.querySelectorAll("style").length).toBeGreaterThan(0);
    expect(doc.documentElement.className).toBe("theme-light");
    document.documentElement.className = "";
    const late = document.createElement("style");
    late.textContent = ".late{}";
    document.head.appendChild(late);
    await act(async () => {});
    expect(doc.documentElement.className).toBe("");
    expect([...doc.head.querySelectorAll("style")].some((s) => s.textContent === ".late{}")).toBe(true);
    stop();
    style.remove();
    late.remove();
  });
});

describe("the pop-out, live", () => {
  it("opens one child window under the frame name main lets through, draws its computer there on the shared stream, and closes it", () => {
    h.tile = tile();
    const child = childWindow();
    const open = vi.spyOn(window, "open").mockReturnValue(child.w);
    render(<PopOut onBack={noop} />);
    act(() => openPopOut({ host: "box", threadId: "t1", name: "Live view of Expense report in Chromium" }));
    expect(open).toHaveBeenCalledWith("about:blank", "tc-popout");
    expect(child.doc.body.querySelector('[data-slot="pop-out"]')).not.toBeNull();
    expect(child.doc.title).toBe("File the March expense report");
    expect(h.streams.at(-1)).toEqual({ key: "t1", run: true });
    // the window takes any size he drags it to: no shape is asked of it
    expect(h.shapes).toEqual([]);
    act(() => closePopOut());
    expect(child.closed.n).toBe(1);
  });

  it("follows its own window's full screen, not the main window's", () => {
    h.tile = tile();
    const child = childWindow();
    vi.spyOn(window, "open").mockReturnValue(child.w);
    render(<PopOut onBack={noop} />);
    act(() => openPopOut({ host: "box", threadId: "t1", name: "Live view" }));
    const full = (): string | undefined => child.doc.body.querySelector<HTMLElement>('[data-slot="pop-out"]')!.dataset.full;
    act(() => h.told?.({ on: true, popOut: false }));
    expect(full()).toBeUndefined();
    act(() => h.told?.({ on: true, popOut: true }));
    expect(full()).toBe("true");
    act(() => h.told?.({ on: false, popOut: true }));
    expect(full()).toBeUndefined();
  });

  it("closes when its computer has left, and when the window went by itself", () => {
    vi.useFakeTimers();
    h.tile = tile();
    const child = childWindow();
    vi.spyOn(window, "open").mockReturnValue(child.w);
    const v = render(<PopOut onBack={noop} />);
    act(() => openPopOut({ host: "box", threadId: "t1", name: "Live view" }));
    h.tile = null;
    v.rerender(<PopOut onBack={noop} />);
    act(() => vi.advanceTimersByTime(LEFT_AFTER_MS - 1));
    expect(popOutTarget()).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(popOutTarget()).toBeNull();
    // the system closed it (the main window went)
    h.tile = tile();
    act(() => openPopOut({ host: "box", threadId: "t1", name: "Live view" }));
    act(() => child.fire("pagehide"));
    expect(popOutTarget()).toBeNull();
  });

  it("Back to the page hands the page its computer and closes the pop-out", () => {
    h.tile = tile();
    const child = childWindow();
    vi.spyOn(window, "open").mockReturnValue(child.w);
    const back = vi.fn();
    render(<PopOut onBack={back} />);
    act(() => openPopOut({ host: "box", threadId: "t1", name: "Live view" }));
    // a click in the child's own document reaches React through the portal's container
    fireEvent.click(within(child.doc.body).getByRole("button", { name: "Back to the page" }));
    expect(back).toHaveBeenCalledWith({ host: "box", threadId: "t1" });
    expect(popOutTarget()).toBeNull();
  });

  it("finds a whole screen by its key, and Back to the page hands the page that key, with no Stop watching of its own", async () => {
    const { screenTile } = await import("../../../lib/screens");
    h.tile = screenTile("env_mini", "Mac mini", { sharp: {}, driving: {} });
    const child = childWindow();
    vi.spyOn(window, "open").mockReturnValue(child.w);
    const back = vi.fn();
    render(<PopOut onBack={back} />);
    act(() => openPopOut({ host: "env_mini", threadId: "screen:env_mini", name: "Live view of Mac mini" }));
    expect(h.streams.at(-1)).toEqual({ key: "screen:env_mini", run: true });
    const body = within(child.doc.body);
    expect(body.queryByRole("button", { name: "Stop watching" })).toBeNull();
    fireEvent.click(body.getByRole("button", { name: "Back to the page" }));
    expect(back).toHaveBeenCalledWith({ host: "env_mini", threadId: "screen:env_mini" });
  });
});


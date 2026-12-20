// @vitest-environment jsdom
/**
 * A page in Resources: the reader gives it the column it was drawn for and the dialog's inset on its own ground,
 * fills the room with it or, for a taller page, sizes the frame to it so the dialog scrolls it, and a tile draws
 * the same room small. The frame is the
 * same sandboxed document as everywhere else: nothing here loosens it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HTML_RENDER_COLUMN_WIDTH } from "@shared/htmlRenderReference";
import { KIT_PAGE_POLICY } from "@shared/pageKit/render";
import { KIT_SCRIPT_HASH } from "@shared/pageKit/runtime";
vi.mock("../../../lib/hostState", async (real) => ({
  ...(await real<object>()),
  hostStateNow: (id: string) =>
    id === "box1" ? { own: false, name: "The box", link: { is: "offline" } } : id === "box2" ? { own: false, name: "The box", link: { is: "online" } } : null,
}));

import { ANSWER_WAIT_MS, PAGE_COLUMN, PAGE_INSET, PAGE_ROOM, PageReader, PageThumb, REACH_WAIT_MS, showPage } from "./page";

const page = { environmentId: "local", sessionId: "sess", pageId: "page1234567890ab", title: "Build times", made: "Ship it, 8:20 AM", kit: false };
const sizeChanged = (height: number) => ({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height } });
const say = (frame: HTMLIFrameElement, data: unknown) => act(() => window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })));

afterEach(async () => {
  const close = screen.queryByRole("button", { name: "Close" });
  if (close) {
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
  cleanup();
});

const frameOf = (): HTMLIFrameElement => document.querySelector<HTMLIFrameElement>("[data-page-room] iframe")!;

/** jsdom lays nothing out: the dialog's scroller is `scroller` tall, the room's padding 36px over and under, and
 * the frame's box fills the room unless it has a height of its own. */
function lay(scroller: number): void {
  const box = frameOf().parentElement!;
  const define = (el: HTMLElement, name: string, get: () => number) => Object.defineProperty(el, name, { configurable: true, get });
  define(box.parentElement!.parentElement!, "clientHeight", () => scroller);
  define(box, "clientHeight", () => (box.style.height ? parseFloat(box.style.height) : scroller - 36));
}

describe("PageReader", () => {
  it("heads the page with its title and who made it, once, in the room's width on the page's ground", () => {
    render(<PageReader />);
    act(() => showPage(page));
    const dialog = screen.getByRole("dialog");
    expect(screen.getByRole("heading", { name: "Build times" })).toBeTruthy();
    expect(dialog.textContent).toContain("Ship it, 8:20 AM");
    expect(dialog.className).toContain("bg-background");
    expect(dialog.className).toContain(`sm:max-w-[min(${PAGE_ROOM}px,calc(100%-2rem))]`);
    const room = dialog.querySelector<HTMLElement>("[data-page-room]")!;
    expect(room.style.padding).toBe(`16px ${PAGE_INSET}px 20px`);
    expect(PAGE_COLUMN).toBe(HTML_RENDER_COLUMN_WIDTH);
    expect(PAGE_ROOM).toBe(808);
  });

  it("frames the stored page as everywhere else: the same sandbox, its own URL, nothing added", () => {
    render(<PageReader />);
    act(() => showPage(page));
    const frame = frameOf();
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(frame.getAttribute("src")).toMatch(/^tempcode-asset:\/\/page\/sess\/page1234567890ab\.html\?host=local#tc-theme=/);
    for (const name of ["csp", "allow", "srcdoc", "credentialless"]) expect(frame.hasAttribute(name)).toBe(false);
    // The kit's own policy, which its pages carry in the file, stays as it was.
    expect(KIT_PAGE_POLICY.replace(KIT_SCRIPT_HASH, "HASH")).toBe(
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'HASH'; base-uri 'none'; form-action 'none'",
    );
  });

  it("holds the window's height, as the markdown reader does, so loading or growing never moves the dialog", () => {
    render(<PageReader />);
    act(() => showPage(page));
    expect(screen.getByRole("dialog").className).toContain("h-[calc(100vh-4rem)]");
  });

  it("shows one bone until the page reports its size, the frame filling the room", () => {
    render(<PageReader />);
    act(() => showPage(page));
    lay(800);
    const frame = frameOf();
    const box = frame.parentElement!;
    expect(box.style.opacity).toBe("0");
    const region = screen.getByRole("dialog").querySelector("[data-page-room] [data-region]");
    expect(region).not.toBeNull();
    expect(region!.querySelectorAll("[data-bone]")).toHaveLength(1);
    fireEvent.load(frame);
    expect(box.style.opacity).toBe("0");
    say(frame, sizeChanged(400));
    expect(box.style.opacity).toBe("1");
    expect(box.style.height).toBe("");
    expect(box.className).toContain("flex-1");
    expect(screen.getByRole("dialog").querySelector("[data-page-room] [data-region]")).toBeNull();
  });

  it("gives a page taller than the room its height, and the room back when it is not", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage(page));
    lay(800);
    const box = frameOf().parentElement!;
    act(() => window.dispatchEvent(new MessageEvent("message", { data: sizeChanged(3000), source: window })));
    expect(box.style.height).toBe("");
    say(frameOf(), sizeChanged(2999.4));
    expect(box.style.height).toBe("3000px");
    expect(box.style.opacity).toBe("1");
    say(frameOf(), sizeChanged(500));
    expect(box.style.height).toBe("");
    expect(box.className).toContain("flex-1");
    // Grown again later, and shrunk again: the room comes back each time.
    act(() => void vi.advanceTimersByTime(1_000));
    say(frameOf(), sizeChanged(900));
    expect(box.style.height).toBe("900px");
    act(() => void vi.advanceTimersByTime(1_000));
    say(frameOf(), sizeChanged(470));
    expect(box.style.height).toBe("");
    vi.useRealTimers();
    expect(box.className).toContain("flex-1");
  });

  it("sizes a page again when the dialog's room changes: a report before the dialog's height is not kept", () => {
    const watched: { target: Element; fire: () => void }[] = [];
    const Real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(private readonly f: ResizeObserverCallback) {}
      observe(target: Element) { watched.push({ target, fire: () => this.f([], this as unknown as ResizeObserver) }); }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      render(<PageReader />);
      act(() => showPage(page));
      lay(0);
      const box = frameOf().parentElement!;
      say(frameOf(), sizeChanged(470));
      expect(box.style.height).toBe("470px");
      lay(800);
      const room = watched.find((w) => w.target === box.parentElement!.parentElement);
      act(() => room!.fire());
      expect(box.style.height).toBe("");
    } finally {
      globalThis.ResizeObserver = Real;
    }
  });

  it("stops a page whose height answers each resize of its frame with a taller one, by a margin or a ratio", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage(page));
    lay(800);
    const box = frameOf().parentElement!;
    say(frameOf(), sizeChanged(764 + 48));
    expect(box.style.height).toBe("812px");
    act(() => void vi.advanceTimersByTime(16));
    say(frameOf(), sizeChanged(812 + 48));
    expect(box.style.height).toBe("812px");
    // 120vh: each answer is the same ratio over its frame.
    act(() => void vi.advanceTimersByTime(1_000));
    say(frameOf(), sizeChanged(500));
    act(() => void vi.advanceTimersByTime(1_000));
    say(frameOf(), sizeChanged(764 * 1.2));
    expect(box.style.height).toBe("917px");
    act(() => void vi.advanceTimersByTime(16));
    say(frameOf(), sizeChanged(917 * 1.2));
    expect(box.style.height).toBe("917px");
    vi.useRealTimers();
  });

  it("follows a page that grows by another step right after a resize: its pictures decoding, a table built", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage(page));
    lay(800);
    const box = frameOf().parentElement!;
    say(frameOf(), sizeChanged(1000));
    expect(box.style.height).toBe("1000px");
    act(() => void vi.advanceTimersByTime(60));
    say(frameOf(), sizeChanged(3200));
    expect(box.style.height).toBe("3200px");
    vi.useRealTimers();
  });

  it("gives a page that follows its frame its margin again after the room grows", () => {
    vi.useFakeTimers();
    const watched: { target: Element; fire: () => void }[] = [];
    const Real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(private readonly f: ResizeObserverCallback) {}
      observe(target: Element) { watched.push({ target, fire: () => this.f([], this as unknown as ResizeObserver) }); }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      render(<PageReader />);
      act(() => showPage(page));
      lay(800);
      const box = frameOf().parentElement!;
      say(frameOf(), sizeChanged(764 + 48));
      expect(box.style.height).toBe("812px");
      act(() => void vi.advanceTimersByTime(1_000));
      lay(1000);
      act(() => watched.find((w) => w.target === box.parentElement!.parentElement)!.fire());
      expect(box.style.height).toBe("");
      say(frameOf(), sizeChanged(964 + 48));
      expect(box.style.height).toBe("1012px");
      say(frameOf(), sizeChanged(1012 + 48));
      expect(box.style.height).toBe("1012px");
    } finally {
      globalThis.ResizeObserver = Real;
      vi.useRealTimers();
    }
  });

  it("follows the same step twice, apart in time", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage(page));
    lay(800);
    const box = frameOf().parentElement!;
    for (const height of [1200, 1500, 1800]) {
      say(frameOf(), sizeChanged(height));
      expect(box.style.height).toBe(`${height}px`);
      act(() => void vi.advanceTimersByTime(1_000));
    }
    vi.useRealTimers();
  });

  it("says a frame that never loads cannot be reached, and Retry frames it again", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage(page));
    const first = frameOf();
    act(() => void vi.advanceTimersByTime(REACH_WAIT_MS));
    expect(screen.getByRole("alert").textContent).toBe("This page cannot be reached right now.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(frameOf()).not.toBe(first);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("dialog").querySelector("[data-page-room] [data-region]")).not.toBeNull();
    vi.useRealTimers();
  });

  it("says a page here that loads with no page in it is gone, with nothing to retry", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage(page));
    fireEvent.load(frameOf());
    act(() => void vi.advanceTimersByTime(ANSWER_WAIT_MS));
    expect(screen.getByRole("alert").textContent).toBe("This page is gone.");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(frameOf().parentElement!.style.opacity).toBe("0");
    vi.useRealTimers();
  });

  it("names another computer that does not answer for its page, with Retry", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage({ ...page, environmentId: "box1" }));
    fireEvent.load(frameOf());
    act(() => void vi.advanceTimersByTime(ANSWER_WAIT_MS));
    expect(screen.getByRole("alert").textContent).toBe("The box did not answer.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    vi.useRealTimers();
  });

  it("says another computer's page is gone when that computer is online and sends an empty frame", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage({ ...page, environmentId: "box2" }));
    fireEvent.load(frameOf());
    act(() => void vi.advanceTimersByTime(ANSWER_WAIT_MS));
    expect(screen.getByRole("alert").textContent).toBe("This page is gone.");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    vi.useRealTimers();
  });

  it("closes on the page's own Escape", async () => {
    render(<PageReader />);
    act(() => showPage(page));
    say(frameOf(), { jsonrpc: "2.0", method: "tc/escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("PageThumb", () => {
  it("draws the reader's room at the tile's width: the same inset round the same column", () => {
    const { container } = render(<PageThumb environmentId="local" sessionId="sess" pageId="page1234567890ab" title="Build times" width={404} />);
    const room = container.querySelector<HTMLElement>("[data-page-thumb]")!;
    expect(room.style.width).toBe(`${PAGE_ROOM}px`);
    expect(room.style.padding).toBe(`${PAGE_INSET}px`);
    expect(room.style.transform).toBe("scale(0.5)");
    expect(room.className).toContain("bg-background");
    const frame = room.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
  });
});

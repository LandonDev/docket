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
import { PAGE_COLUMN, PAGE_INSET, PAGE_ROOM, PageReader, PageThumb, REACH_WAIT_MS, showPage } from "./page";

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

/** jsdom lays nothing out: the dialog's scroller is `scroller` tall, the room's padding 36px, and the frame's box
 * fills the room unless it has a height of its own. */
function lay(scroller: number): void {
  const box = frameOf().parentElement!;
  const room = box.parentElement!;
  const boxHeight = () => (box.style.height ? parseFloat(box.style.height) : scroller - 36);
  const define = (el: HTMLElement, name: string, get: () => number) => Object.defineProperty(el, name, { configurable: true, get });
  define(room.parentElement!, "clientHeight", () => scroller);
  define(box, "clientHeight", boxHeight);
  define(box, "offsetHeight", boxHeight);
  define(room, "offsetHeight", () => boxHeight() + 36);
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
    expect(room.style.paddingInline).toBe(`${PAGE_INSET}px`);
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

  it("shows bones until the frame loads, the frame filling the room", () => {
    render(<PageReader />);
    act(() => showPage(page));
    const frame = frameOf();
    const box = frame.parentElement!;
    expect(box.style.opacity).toBe("0");
    expect(screen.getByRole("dialog").querySelector("[data-page-room] [data-region]")).not.toBeNull();
    fireEvent.load(frame);
    expect(box.style.opacity).toBe("1");
    expect(box.className).toContain("flex-1");
    expect(screen.getByRole("dialog").querySelector("[data-page-room] [data-region]")).toBeNull();
  });

  it("gives a page taller than the room its height, and the room back when it is not", () => {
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
  });

  it("stops a page whose height follows its frame's at the first repeated step", () => {
    render(<PageReader />);
    act(() => showPage(page));
    lay(800);
    const box = frameOf().parentElement!;
    say(frameOf(), sizeChanged(764 + 48));
    expect(box.style.height).toBe("812px");
    say(frameOf(), sizeChanged(812 + 48));
    expect(box.style.height).toBe("812px");
  });

  it("says a page that never loads is out of reach", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage(page));
    act(() => void vi.advanceTimersByTime(REACH_WAIT_MS));
    expect(screen.getByRole("dialog").textContent).toContain("This page is out of reach.");
    fireEvent.load(frameOf());
    expect(screen.getByRole("dialog").textContent).not.toContain("out of reach");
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

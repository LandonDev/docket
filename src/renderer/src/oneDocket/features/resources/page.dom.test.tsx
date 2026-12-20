// @vitest-environment jsdom
/**
 * A page in Resources: the reader gives it the column it was drawn for and the dialog's inset on its own ground,
 * sizes the frame to the page so the dialog scrolls it, and a tile draws the same room small. The frame is the
 * same sandboxed document as everywhere else: nothing here loosens it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HTML_RENDER_COLUMN_WIDTH } from "@shared/htmlRenderReference";
import { KIT_PAGE_POLICY } from "@shared/pageKit/render";
import { KIT_SCRIPT_HASH } from "@shared/pageKit/runtime";
import { PAGE_COLUMN, PAGE_INSET, PAGE_ROOM, PageReader, PageThumb, showPage } from "./page";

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

  it("shows bones until the page says its height, then sizes the frame to it so the dialog scrolls the page", () => {
    render(<PageReader />);
    act(() => showPage(page));
    const frame = frameOf();
    const box = frame.parentElement!;
    expect(box.style.opacity).toBe("0");
    expect(screen.getByRole("dialog").querySelector("[data-bones], [data-region]")).not.toBeNull();
    act(() => window.dispatchEvent(new MessageEvent("message", { data: sizeChanged(3000), source: window })));
    expect(box.style.opacity).toBe("0");
    say(frame, sizeChanged(2999.4));
    expect(box.style.height).toBe("3000px");
    expect(box.style.opacity).toBe("1");
    expect(screen.getByRole("dialog").querySelector("[data-page-room] [data-region]")).toBeNull();
  });

  it("fills the reader with a page that never says its height", () => {
    vi.useFakeTimers();
    render(<PageReader />);
    act(() => showPage(page));
    act(() => void vi.advanceTimersByTime(4000));
    const box = frameOf().parentElement!;
    expect(box.className).toContain("h-[70vh]");
    expect(box.style.height).toBe("");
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

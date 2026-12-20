// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HTML_RENDER_MAX_HEIGHT } from "@shared/htmlRender";
import { SCHEME_CHANGE_EVENT } from "../lib/appearance";
import { HtmlRenderDocument, HtmlRenderRow } from "./HtmlRenderFrame";
import * as clipboard from "../lib/clipboard";
import * as lightbox from "../chrome/lightboxStore";

const reference = {
  sessionId: "sess",
  pageId: "page1234567890ab",
  title: "Chart",
  height: HTML_RENDER_MAX_HEIGHT,
  heights: [
    [320, 500],
    [768, 410],
  ] as const,
};

const sizeChanged = (height: number) => ({
  jsonrpc: "2.0",
  method: "ui/notifications/size-changed",
  params: { height },
});

afterEach(() => {
  // Without vitest globals the library never auto-unmounts, and React's
  // scheduler then touches `window` after jsdom is torn down.
  cleanup();
  document.documentElement.classList.remove("theme-light");
});

describe("HtmlRenderRow", () => {
  it("mounts a sandboxed frame at the measured height for the column, never same-origin", () => {
    const { container } = render(<HtmlRenderRow reference={reference} />);
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(frame.getAttribute("src")).toMatch(/^tempcode-asset:\/\/page\/sess\/page1234567890ab\.html#tc-theme=/);
    expect(frame.getAttribute("title")).toBe("Chart");
    const box = container.firstElementChild as HTMLElement;
    expect(box.style.height).toBe("410px");
  });

  it("follows a size-changed message from its own window and ignores one from elsewhere", () => {
    const { container } = render(<HtmlRenderRow reference={reference} />);
    const frame = container.querySelector("iframe")!;
    const box = container.firstElementChild as HTMLElement;
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: sizeChanged(777), source: window }));
    });
    expect(box.style.height).toBe("410px");
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { data: sizeChanged(777), source: frame.contentWindow }),
      );
    });
    expect(box.style.height).toBe("777px");
  });

  it("posts the theme into the page on a scheme change and keeps the src", () => {
    const { container } = render(<HtmlRenderRow reference={reference} />);
    const frame = container.querySelector("iframe")!;
    const src = frame.getAttribute("src");
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    act(() => {
      document.documentElement.classList.add("theme-light");
      window.dispatchEvent(new CustomEvent(SCHEME_CHANGE_EVENT, { detail: "light" }));
    });
    expect(post).toHaveBeenCalled();
    const message = post.mock.calls.at(-1)![0] as { method: string; params: { theme: string } };
    expect(message.method).toBe("ui/notifications/host-context-changed");
    expect(message.params.theme).toBe("light");
    expect(frame.getAttribute("src")).toBe(src);
  });
});

describe("HtmlRenderDocument", () => {
  const escape = { jsonrpc: "2.0", method: "tc/escape" };
  it("calls onEscape for a tc/escape from its own page only", () => {
    const onEscape = vi.fn();
    const { container } = render(<HtmlRenderDocument src="tempcode-asset://page/s/p.html" title="Page" onEscape={onEscape} />);
    const frame = container.querySelector("iframe")!;
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: escape, source: window }));
    });
    expect(onEscape).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: sizeChanged(300), source: frame.contentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: escape, source: frame.contentWindow }));
    });
    expect(onEscape).toHaveBeenCalledTimes(1);
  });
});

describe("a kit page's asks", () => {
  const copy = { jsonrpc: "2.0", id: "tc-kit-1", method: "tc/copy", params: { text: "bun run gate" } };
  const picture = {
    jsonrpc: "2.0",
    id: "tc-kit-2",
    method: "tc/open-picture",
    params: { pictures: [{ src: "data:image/png;base64,AAAA", name: "At rest" }, { src: "data:image/png;base64,BBBB", name: "Open" }], index: 1, rect: { x: 10, y: 20, width: 100, height: 50 } },
  };
  const mount = (kit = true) => {
    const { container } = render(<HtmlRenderDocument src="tempcode-asset://page/s/p.html" title="Page" kit={kit} />);
    const frame = container.querySelector("iframe")!;
    const answers = vi.spyOn(frame.contentWindow!, "postMessage");
    return { frame, answers };
  };

  it("copies a code block and opens pictures only when he pressed in this frame, and answers either way", async () => {
    const copied = vi.spyOn(clipboard, "copyText").mockResolvedValue();
    const opened = vi.spyOn(lightbox, "openLightbox").mockImplementation(() => {});
    const { frame, answers } = mount();
    // Not focused: nothing happens, and the page hears no.
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: copy, source: frame.contentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: picture, source: frame.contentWindow }));
    });
    expect(copied).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    expect(answers.mock.calls.map(([m]) => (m as { error?: unknown }).error !== undefined)).toEqual([true, true]);
    // Pressed: the frame has focus.
    frame.focus();
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: copy, source: frame.contentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: picture, source: frame.contentWindow }));
    });
    expect(copied).toHaveBeenCalledWith("bun run gate");
    expect(opened).toHaveBeenCalledTimes(1);
    const [items, index] = opened.mock.calls[0]!;
    expect(items.map((i) => [i.name, i.src])).toEqual([["At rest", "data:image/png;base64,AAAA"], ["Open", "data:image/png;base64,BBBB"]]);
    expect(index).toBe(1);
    expect(answers.mock.calls.slice(2).map(([m]) => (m as { id: string; result?: unknown }).result !== undefined)).toEqual([true, true]);
    copied.mockRestore();
    opened.mockRestore();
  });

  it("answers no to a page that is no kit page, even on his press: a free page's own script could ask", async () => {
    const copied = vi.spyOn(clipboard, "copyText").mockResolvedValue();
    const opened = vi.spyOn(lightbox, "openLightbox").mockImplementation(() => {});
    const { frame, answers } = mount(false);
    frame.focus();
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: copy, source: frame.contentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: picture, source: frame.contentWindow }));
    });
    expect(copied).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    expect(answers.mock.calls.map(([m]) => (m as { error?: unknown }).error !== undefined)).toEqual([true, true]);
    copied.mockRestore();
    opened.mockRestore();
  });

  it("ignores an ask from another window, and a picture that is no picture's data", () => {
    const opened = vi.spyOn(lightbox, "openLightbox").mockImplementation(() => {});
    const { frame } = mount();
    frame.focus();
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: picture, source: window }));
      window.dispatchEvent(new MessageEvent("message", { data: { ...picture, params: { pictures: [{ src: "https://example.com/x.png" }] } }, source: frame.contentWindow }));
    });
    expect(opened).not.toHaveBeenCalled();
    opened.mockRestore();
  });
});

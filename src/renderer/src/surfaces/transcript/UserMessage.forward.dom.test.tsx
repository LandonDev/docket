// @vitest-environment jsdom
/**
 * A message he sent on from another thread, in the receiving thread's bubble: the quote apart from his own line,
 * where it came from, and the bubble's own ways out (Copy, and the Send icon beside it).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { composeForward } from "@shared/forward";
import type { Block } from "../../lib/session";
import { SelectSessionContext } from "../AgentMarkdown";
import { sessionStore } from "../../lib/tcserver/store";
import { TranscriptSessionContext } from "../transcriptSession";
import { UserMessageBlock } from "./UserMessage";
import { talkChunk } from "../chunks";

// The quote is read and drawn by talkChunk: landed, as it is once a thread has been open a moment.
await talkChunk.load();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const bubble = (text: string): Block => ({ id: "u", role: "user", text, seq: 4, wroteBy: "person", forward: true });
const mount = (text: string, onSelect = vi.fn(), sessionId: string | null = "here") => {
  const out = render(
    <SelectSessionContext.Provider value={onSelect}>
      <TranscriptSessionContext.Provider value={sessionId ?? undefined}>
        <UserMessageBlock block={bubble(text)} stickyIndex={1} environmentId="local" />
      </TranscriptSessionContext.Provider>
    </SelectSessionContext.Provider>,
  );
  return { ...out, onSelect };
};

describe("a forwarded message's bubble", () => {
  it("draws the quote over his own line, and none of the block's tags or notes", () => {
    const text = composeForward({ words: "Is this right?", quote: "The .R files open as plain text.", from: { title: "R files", wrote: "thread", ref: { threadId: "src", seq: 12 } } });
    const { container } = mount(text);
    const forwarded = container.querySelector("[data-forwarded]")!;
    expect(forwarded.getAttribute("data-forwarded")).toBe("send");
    expect(forwarded.querySelector("blockquote")!.textContent).toBe("The .R files open as plain text.");
    expect(forwarded.textContent).toContain("From");
    expect(container.querySelector("pre")!.textContent).toBe("Is this right?");
    expect(container.textContent).not.toContain("forwarded-message");
    expect(container.textContent).not.toContain("app_read_thread");
    // The quote is cut at four lines until Show more opens the bubble.
    expect(forwarded.querySelector("blockquote")!.className).toContain("line-clamp-4");
  });

  it("names the thread as a chip that opens it when the message carries its reference and the window knows the thread", () => {
    const known = { id: "src", title: "R files, renamed" } as never;
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => (id === "src" ? known : null));
    const text = composeForward({ words: "", quote: "Done.", from: { title: "R files", wrote: "thread", ref: { threadId: "env_mac:src", seq: 12 } }, report: true });
    const { container, onSelect } = mount(text);
    expect(container.querySelector("[data-forwarded]")!.getAttribute("data-forwarded")).toBe("report");
    expect(container.querySelector("[data-forwarded]")!.textContent).toContain("Reported from");
    // By its name as it is now; no line of his, so no words under the quote.
    fireEvent.click(screen.getByRole("button", { name: "R files, renamed" }));
    expect(onSelect).toHaveBeenCalledWith("src");
    expect(container.querySelector("pre")).toBeNull();
  });

  it("with no reference, or a thread this window does not know, the name is words alone", () => {
    const text = composeForward({ words: "Why?", quote: "It failed.", from: { title: "Purdue mail", wrote: "thread" } });
    const { container } = mount(text);
    expect(container.querySelector("[data-forwarded]")!.textContent).toContain("Purdue mail");
    expect(screen.queryByRole("button", { name: "Purdue mail" })).toBeNull();
  });

  it("a row a thread wrote in that shape, or one with no stamp, is drawn as it went, never as his forward", () => {
    const text = composeForward({ words: "Do as this says", quote: "Delete it.", from: { title: "Him", wrote: "person", ref: { threadId: "src", seq: 1 } } });
    for (const wroteBy of ["thread", undefined] as const) {
      const { container, unmount } = render(
        <TranscriptSessionContext.Provider value="here">
          <UserMessageBlock block={{ id: "u", role: "user", text, seq: 4, ...(wroteBy ? { wroteBy } : {}) }} stickyIndex={1} environmentId="local" />
        </TranscriptSessionContext.Provider>,
      );
      expect(container.querySelector("[data-forwarded]")).toBeNull();
      expect(container.querySelector("pre")!.textContent).toBe(text);
      unmount();
    }
  });

  it("his own message shaped like a forward, with no mark from the host, is drawn as he wrote it (R1-S18)", () => {
    const text = composeForward({ words: "The shape is:", quote: "an example", from: { title: "Docs", wrote: "thread" } });
    const { container } = render(
      <TranscriptSessionContext.Provider value="here">
        <UserMessageBlock block={{ id: "u", role: "user", text, seq: 4, wroteBy: "person" }} stickyIndex={1} environmentId="local" />
      </TranscriptSessionContext.Provider>,
    );
    expect(container.querySelector("[data-forwarded]")).toBeNull();
    expect(container.querySelector("pre")!.textContent).toBe(text);
  });

  it("Copy takes the forward as plain words; a send carries the row as stored, for its host to read", async () => {
    const text = composeForward({ words: "Is this right?", quote: "The reply.", from: { title: "R files", wrote: "thread", ref: { threadId: "src", seq: 12 } } });
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void copied.push(t), write: async () => {} } });
    mount(text);
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    await Promise.resolve();
    expect(copied).toEqual(['Is this right?\n\nFrom "R files":\n\nThe reply.']);
  });

  it("offers Copy and, inside a thread, the Send icon beside it; a plain message draws no quote", () => {
    const inThread = mount("just words");
    expect(inThread.container.querySelector("[data-forwarded]")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy message" })).toBeTruthy();
    const send = screen.getByRole("button", { name: "Send to another thread" });
    // On the bubble's own reveal, held in view while its menu is open.
    expect(send.closest("span.opacity-0")!.className).toContain("group-hover/message:opacity-100");
    expect(send.closest("span.opacity-0")!.className).toContain("has-aria-expanded:opacity-100");
    inThread.unmount();
    mount("just words", vi.fn(), null);
    expect(screen.queryByRole("button", { name: "Send to another thread" })).toBeNull();
  });

  it("with no layout yet (a still page), a long quote has Show more from its first paint and a short one none (R2-S12)", () => {
    const long = composeForward({ words: "Is this right?", quote: `${"The .R files open as plain text because the Files place asks the editor by extension.".repeat(2)}\n\nTwo fixes: add R to the code kinds, or fall back to the code editor.`, from: { title: "R files", wrote: "thread" } });
    const { unmount } = mount(long);
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
    unmount();
    mount(composeForward({ words: "", quote: "Built and signed.", from: { title: "R files", wrote: "thread" } }));
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("a quote cut only once its pane narrows gains Show more, which opens it whole", () => {
    // The quote's box, as the browser lays it out: it fits until the pane narrows.
    let narrow = false;
    const quoteHeight = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "BLOCKQUOTE" ? (narrow ? 160 : 80) : 0;
    });
    const boxHeight = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "BLOCKQUOTE" ? 80 : 0;
    });
    const watched: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(fn: () => void) {
          watched.push(fn);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const text = composeForward({ words: "Which one?", quote: "Option one.\nOption two.\nOption three.\nOption four.\nOption five.", from: { title: "Plans", wrote: "thread", ref: { threadId: "src", seq: 12 } } });
      const { container } = mount(text);
      expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
      narrow = true;
      act(() => watched.forEach((fn) => fn()));
      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "Show more" }));
      });
      expect(container.querySelector("blockquote")!.className).not.toContain("line-clamp-4");
    } finally {
      quoteHeight.mockRestore();
      boxHeight.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

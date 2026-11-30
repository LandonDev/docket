// @vitest-environment jsdom
/**
 * Coming back to a thread on the real streamdown pipeline (the dom project
 * stubs streamdown out, so this runs in the node project with jsdom per
 * file): a reply that settled while the tab was parked is drawn whole on the
 * first paint after the reader returns, with no reveal step and no fade; a
 * reply still streaming then shows what has arrived and streams on from
 * there.
 */
import "../test/domSetup";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../lib/session";

vi.mock("../lib/sounds", () => ({ playCue: () => {} }));

(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
(globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
if (typeof Element.prototype.scrollTo !== "function") Element.prototype.scrollTo = () => {};
Object.defineProperty(HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return this.classList.contains("agent-transcript") ? 600 : 0;
  },
});

import { parseMarkdownBlocks } from "../lib/markdownPipeline";
import { resetMarkdownParse } from "../lib/markdownParse";
import { transcriptRenderCache } from "../lib/renderCache";
import { installScrollActivity, SCROLLING_ATTR } from "../lib/scrollActivity";
import fixture from "./CodeBlock.shiki.fixture.json";
import { REVEAL } from "../lib/ease";
import { AgentTranscript } from "./AgentTranscript";
import { setEditorConfigForTest } from "../lib/editorConfig";

const FAKE = ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] as const;

const REPLY = "The gateway picks the account with the most room left and keeps a sticky thread on its own account while the cache is warm";
const user = (id: string, seq: number): Block => ({ id, role: "user", text: `Ask ${id}`, seq });
const answer = (id: string, seq: number, text: string, streaming = false): Block => ({ id, role: "assistant", text, seq, streaming });
const first = [user("u0", 1), answer("a0", 2, "Hello there")];

function view(blocks: Block[], visible: boolean, busy = false) {
  return <AgentTranscript sessionId="s" blocks={blocks} busy={busy} visible={visible} />;
}

/** The reply's paragraph, by its opening words. */
const reply = (container: HTMLElement): HTMLElement | undefined =>
  Array.from(container.querySelectorAll<HTMLElement>(".agent-markdown")).find((el) => el.textContent?.startsWith("The gateway"));

describe("AgentTranscript: returning to a thread", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: [...FAKE] });
    setEditorConfigForTest(null);
  });
  afterEach(() => {
    cleanup();
    resetMarkdownParse();
    transcriptRenderCache.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("a settled thread left and opened again, parked or remounted, draws its last reply whole", () => {
    const settled = [...first, user("u1", 3), answer("a1", 4, REPLY)];
    const parked = render(view(settled, true));
    parked.rerender(view(settled, false));
    parked.rerender(view(settled, true));
    expect(reply(parked.container)?.textContent).toBe(REPLY);
    expect(parked.container.querySelector("[data-reveal-step], .stream-step, .z-fade-in")).toBeNull();
    parked.unmount();
    // The tab left the warm set: the pane mounts again on the loaded rows.
    const again = render(view(settled, true));
    expect(reply(again.container)?.textContent).toBe(REPLY);
    expect(again.container.querySelector("[data-reveal-step], .stream-step, .z-fade-in")).toBeNull();
  });

  it("restores a settled tab's offset without showing its scrollbar thumb", () => {
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1000);
    const uninstall = installScrollActivity(document);
    try {
      const tab = render(view(first, true));
      const scroller = tab.container.querySelector<HTMLElement>(".agent-transcript")!;
      scroller.dispatchEvent(new Event("scroll"));
      expect(scroller.hasAttribute(SCROLLING_ATTR)).toBe(false);
      tab.rerender(view(first, false));
      scroller.scrollTop = 200;
      tab.rerender(view(first, true));
      expect(scroller.scrollTop).toBe(1000);
      scroller.dispatchEvent(new Event("scroll"));
      expect(scroller.hasAttribute(SCROLLING_ATTR)).toBe(false);
    } finally {
      uninstall();
      height.mockRestore();
    }
  });

  it("draws highlighted code on a returning tab without another Shiki request", async () => {
    const highlight = vi.fn((_code: string, _lang: string) => fixture.html);
    vi.stubGlobal("Worker", class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      postMessage(msg: { id: number; text: string } | { id: number; code: string; lang: string } | { cancel: number }) {
        if ("cancel" in msg) return;
        setTimeout(() => {
          const answer = "text" in msg
            ? { blocks: parseMarkdownBlocks(msg.text) }
            : { html: highlight(msg.code, msg.lang) };
          this.onmessage?.({ data: { id: msg.id, ...answer } });
        }, 10);
      }
      terminate() {}
    });

    const blocks = [...first, user("u1", 3), answer("a1", 4, "```ts\n" + fixture.code + "\n```")];
    const tab = render(view(blocks, true));
    await act(() => vi.advanceTimersByTimeAsync(20));
    await act(() => vi.advanceTimersByTimeAsync(20));
    expect(highlight.mock.calls).toEqual([[fixture.code, "ts"]]);
    const html = tab.container.querySelector("pre.shiki")!.innerHTML;

    // The tab leaves the warm set, then comes back on the same transcript rows.
    tab.unmount();
    const returned = render(view(blocks, true));
    expect(returned.container.querySelector("pre.shiki")?.innerHTML).toBe(html);
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(highlight).toHaveBeenCalledTimes(1);
  });

  it("a reply that settled while the tab was parked is drawn whole at once, with no reveal step", () => {
    const { container, rerender } = render(view(first, true));
    // The reader leaves; the next turn streams and settles while they are away.
    rerender(view(first, false));
    rerender(view([...first, user("u1", 3), answer("a1", 4, REPLY.slice(0, 40), true)], false, true));
    rerender(view([...first, user("u1", 3), answer("a1", 4, REPLY)], false));
    act(() => vi.advanceTimersByTime(5000));
    // They come back: the first paint carries the whole reply.
    rerender(view([...first, user("u1", 3), answer("a1", 4, REPLY)], true));
    expect(reply(container)?.textContent).toBe(REPLY);
    expect(container.querySelector("[data-reveal-step], .stream-step")).toBeNull();
    expect(container.querySelector(".z-fade-in")).toBeNull();
    // And nothing plays afterwards.
    act(() => vi.advanceTimersByTime(REVEAL.stepMs * 3));
    expect(reply(container)?.textContent).toBe(REPLY);
    expect(container.querySelector("[data-reveal-step], .stream-step")).toBeNull();
  });

  it("a reply still streaming when the reader comes back shows what arrived, then streams on", () => {
    const { container, rerender } = render(view(first, true));
    rerender(view(first, false));
    // Up to a word's end: the reveal holds a word still arriving.
    const arrived = REPLY.slice(0, REPLY.indexOf(" and ") + 1);
    rerender(view([...first, user("u1", 3), answer("a1", 4, arrived, true)], false, true));
    rerender(view([...first, user("u1", 3), answer("a1", 4, arrived, true)], true, true));
    expect(reply(container)?.textContent?.trim()).toBe(arrived.trim());
    // What comes next reveals in steps, once the lead it holds has passed.
    rerender(view([...first, user("u1", 3), answer("a1", 4, REPLY, true)], true, true));
    for (let n = 0; n < 4; n++) act(() => vi.advanceTimersByTime(REVEAL.stepMs));
    const shown = reply(container)?.textContent ?? "";
    expect(shown.startsWith(arrived.trim())).toBe(true);
    expect(shown.length).toBeGreaterThan(arrived.trim().length);
    expect(container.querySelector("[data-reveal-step]")).not.toBeNull();
  });
});

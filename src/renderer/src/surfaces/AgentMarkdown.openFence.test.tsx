// @vitest-environment jsdom
/**
 * What a streaming reply asks of the markdown parser, counted in characters, on the real streamdown pipeline (the dom
 * project stubs streamdown out, so this runs in the node project with jsdom per file).
 */
import "../test/domSetup";

if (typeof Element.prototype.scrollTo !== "function") {
  Element.prototype.scrollTo = () => {};
}
import { act, cleanup, render } from "@testing-library/react";
import type { Processor } from "unified";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const work = vi.hoisted(() => ({ chars: 0 }));
vi.mock("../lib/remarkGfmRead", async (original) => {
  const read = (await original<typeof import("../lib/remarkGfmRead")>()).default;
  return {
    default: function counted(this: Processor, options?: Parameters<typeof read>[0]) {
      read.call(this, options);
      const inner = this.parser!;
      this.parser = (doc, file) => {
        work.chars += doc.length;
        return inner(doc, file);
      };
    },
  };
});
vi.mock("../lib/highlight", () => ({
  highlight: () => Promise.resolve(null),
  highlightGrown: () => Promise.resolve(null),
  highlightCached: () => undefined,
  keepHighlight: () => {},
}));

import { AgentMarkdown } from "./AgentMarkdown";
import { markdownBodyReady } from "./markdownBody";

beforeEach(async () => {
  await markdownBodyReady();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("reads an open code fence's text no further than its first line", async () => {
  const head = "Here is the file:\n\n```ts\n";
  let text = head;
  const view = render(<AgentMarkdown text={text} streaming revealFromStart />);
  for (let i = 0; i < 100; i++) {
    text += `const value${i} = read("k${i}");\n`;
    view.rerender(<AgentMarkdown text={text} streaming revealFromStart />);
    await act(() => vi.advanceTimersByTimeAsync(100));
  }
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  expect(view.container.querySelectorAll(".line")).toHaveLength(100);
  // Whole at every step was over 100,000 characters for these 2,900.
  expect(work.chars).toBeLessThan(500);
});

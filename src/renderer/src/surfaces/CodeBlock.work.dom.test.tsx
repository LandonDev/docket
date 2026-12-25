// @vitest-environment jsdom
/**
 * What a streaming fence asks of the highlight worker, counted: the lines shiki tokenises and the asks out at once.
 * The real worker module answers, over a stand-in for the page's Worker.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const work = vi.hoisted(() => ({ lines: 0 }));
vi.mock("shiki", async (original) => {
  const shiki = await original<typeof import("shiki")>();
  return {
    ...shiki,
    createHighlighter: async (...args: Parameters<typeof shiki.createHighlighter>) => {
      const real = await shiki.createHighlighter(...args);
      const counted = (run: (code: string, ...rest: never[]) => unknown) => (code: string, ...rest: never[]) => {
        work.lines += code.split("\n").length;
        return run(code, ...rest);
      };
      return { ...real, codeToHtml: counted(real.codeToHtml as never), codeToHast: counted(real.codeToHast as never) };
    },
  };
});
vi.mock("../lib/sounds", () => ({ playCue: () => {} }));

/** The worker's global; Vite reads the page's address there for the worker file's own. */
type Scope = { location: Location; onmessage: ((e: { data: unknown }) => unknown) | null; postMessage: (message: unknown) => void };
const scope: Scope = { location: window.location, onmessage: null, postMessage: () => {} };
/** Asks the worker has not answered; `held` keeps them there. */
let out: { id: number; code: string }[] = [];
let most = 0;
let held = false;
class PageWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor() {
    scope.postMessage = (message) => {
      out = out.filter((ask) => ask.id !== (message as { id: number }).id);
      this.onmessage?.({ data: message });
    };
  }
  postMessage(ask: { id: number; code: string }): void {
    out.push(ask);
    most = Math.max(most, out.length);
    if (!held) void scope.onmessage!({ data: ask });
  }
}

import { transcriptRenderCache } from "../lib/renderCache";
import { CodeBlock, HIGHLIGHT_EVERY_MS } from "./CodeBlock";

beforeAll(async () => {
  vi.stubGlobal("self", scope);
  vi.stubGlobal("Worker", PageWorker);
  await import("../lib/highlight.worker");
  // The grammar's chunk loads once, before the clock is the test's.
  await scope.onmessage!({ data: { id: 0, code: "", lang: "ts" } });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  transcriptRenderCache.clear();
  out = [];
  most = 0;
  held = false;
  work.lines = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const line = (i: number) => `const value${i} = await store.read("k${i}"); // row ${i}`;
const text = (count: number) => Array.from({ length: count }, (_, i) => line(i)).join("\n");
const step = () => act(() => vi.advanceTimersByTimeAsync(HIGHLIGHT_EVERY_MS));
const shown = (container: HTMLElement) => container.querySelector("pre")!.outerHTML;

it("tokenises each line of a growing fence about once, and settles on a whole run's markup", async () => {
  const COUNT = 200;
  const view = render(<CodeBlock code={line(0)} language="ts" incomplete />);
  await step();
  for (let n = 2; n <= COUNT; n++) {
    view.rerender(<CodeBlock code={text(n)} language="ts" incomplete />);
    await step();
  }
  view.rerender(<CodeBlock code={text(COUNT)} language="ts" />);
  await step();
  // A line when it is the last one and once more when it is whole. Whole again each time was 20,100 lines.
  expect(work.lines).toBeLessThanOrEqual(3 * COUNT);

  // What it settled on is what a block that mounts settled is given, and is kept for its remount.
  const grown = shown(view.container);
  expect(grown).toContain("var(--code-");
  cleanup();
  work.lines = 0;
  expect(shown(render(<CodeBlock code={text(COUNT)} language="ts" />).container)).toBe(grown);
  expect(work.lines).toBe(0);
  cleanup();
  transcriptRenderCache.clear();
  const fresh = render(<CodeBlock code={text(COUNT)} language="ts" />);
  await step();
  expect(work.lines).toBe(COUNT);
  expect(shown(fresh.container)).toBe(grown);
});

it("has one ask out at a time, and asks next for the newest text alone", async () => {
  held = true;
  const view = render(<CodeBlock code={text(1)} language="ts" incomplete />);
  for (let n = 2; n <= 10; n++) {
    view.rerender(<CodeBlock code={text(n)} language="ts" incomplete />);
    await step();
  }
  expect(most).toBe(1);
  expect(out.map((ask) => ask.code)).toEqual([text(1)]);
  held = false;
  await act(async () => {
    await scope.onmessage!({ data: out[0] });
  });
  await step();
  expect(work.lines).toBeLessThanOrEqual(12);
  expect(view.container.querySelectorAll(".line")).toHaveLength(10);
  expect([...view.container.querySelectorAll(".line")].every((el) => el.querySelector("[style]"))).toBe(true);
});

// @vitest-environment jsdom
/**
 * What a streaming fence asks of the highlight worker, counted: the lines shiki tokenises and the asks out at once.
 * The real worker module answers, over a stand-in for the page's Worker.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const work = vi.hoisted(() => ({ lines: 0, throws: 0 }));
vi.mock("shiki", async (original) => {
  const shiki = await original<typeof import("shiki")>();
  return {
    ...shiki,
    createHighlighter: async (...args: Parameters<typeof shiki.createHighlighter>) => {
      const real = await shiki.createHighlighter(...args);
      const counted = (run: (code: string, ...rest: never[]) => unknown) => (code: string, ...rest: never[]) => {
        if (work.throws > 0) {
          work.throws--;
          throw new Error("a grammar broke");
        }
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
/** What the worker answers, as the page is to hear it. */
let heard = (message: { id: number; grown?: { lines: string[] } }): unknown => message;
let workers: PageWorker[] = [];
class PageWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    workers.push(this);
    scope.postMessage = (message) => {
      out = out.filter((ask) => ask.id !== (message as { id: number }).id);
      if (workers.at(-1) === this) this.onmessage?.({ data: heard(message as never) });
    };
  }
  terminate(): void {}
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
  heard = (message) => message;
  work.lines = 0;
  work.throws = 0;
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
  // A line when it is the last one, once more when it is whole, and once in the last check. Whole again each time was
  // 20,100 lines.
  expect(work.lines).toBeLessThanOrEqual(4 * COUNT);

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

/** A fence that grows to `count` lines a step at a time, still open. */
async function streamed(count: number) {
  const view = render(<CodeBlock code={text(1)} language="ts" incomplete />);
  await step();
  for (let n = 2; n <= count; n++) {
    view.rerender(<CodeBlock code={text(n)} language="ts" incomplete />);
    await step();
  }
  return view;
}
async function wholeRun(count: number): Promise<string> {
  cleanup();
  transcriptRenderCache.clear();
  const fresh = render(<CodeBlock code={text(count)} language="ts" />);
  await step();
  return shown(fresh.container);
}

it("puts a wrong colour right when the fence closes, and keeps the right one", async () => {
  heard = (message) => (message.grown ? { ...message, grown: { ...message.grown, lines: message.grown.lines.map((l) => l.replaceAll("--code-strong", "--code-wrong")) } } : message);
  const view = await streamed(5);
  expect(shown(view.container)).toContain("--code-wrong");
  view.rerender(<CodeBlock code={text(5)} language="ts" />);
  await step();
  const settled = shown(view.container);
  expect(settled).not.toContain("--code-wrong");
  cleanup();
  expect(shown(render(<CodeBlock code={text(5)} language="ts" />).container)).toBe(settled);
  expect(await wholeRun(5)).toBe(settled);
});

it("draws nothing again when the last check agrees, and asks for it once", async () => {
  const view = await streamed(70);
  let changes = 0;
  const watch = new MutationObserver((records) => (changes += records.length));
  watch.observe(view.container.querySelector("code")!, { childList: true, subtree: true, characterData: true, attributes: true });
  work.lines = 0;
  view.rerender(<CodeBlock code={text(70)} language="ts" />);
  await step();
  view.rerender(<CodeBlock code={text(70)} language="ts" />);
  await step();
  changes += watch.takeRecords().length;
  watch.disconnect();
  expect(work.lines).toBe(70);
  expect(changes).toBe(0);
});

it("goes on in the right colours after the worker throws in the middle of a block", async () => {
  const view = await streamed(4);
  const before = shown(view.container);
  work.throws = 1;
  view.rerender(<CodeBlock code={text(5)} language="ts" incomplete />);
  await step();
  // The lines it had keep their colours; the new one is plain.
  expect(shown(view.container).startsWith(before.slice(0, before.lastIndexOf("</code>")))).toBe(true);
  view.rerender(<CodeBlock code={text(6)} language="ts" incomplete />);
  await step();
  const now = shown(view.container);
  expect(now).toBe(await wholeRun(6));
});

it("makes a new worker when one dies in the middle of an ask, for this block and for every other", async () => {
  const view = await streamed(4);
  const first = workers.at(-1)!;
  held = true;
  view.rerender(<CodeBlock code={text(5)} language="ts" incomplete />);
  await step();
  expect(out).toHaveLength(1);
  out = [];
  held = false;
  await act(async () => first.onerror!());
  view.rerender(<CodeBlock code={text(6)} language="ts" />);
  await step();
  expect(workers.at(-1)).not.toBe(first);
  const now = shown(view.container);
  expect(now).toBe(await wholeRun(6));
});

it("tries a last check that got nothing once more", async () => {
  const view = await streamed(4);
  work.throws = 1;
  view.rerender(<CodeBlock code={text(4)} language="ts" />);
  await step();
  cleanup();
  work.lines = 0;
  render(<CodeBlock code={text(4)} language="ts" />);
  expect(work.lines).toBe(0);
});

it("stops making workers that die before they answer, and shows the code plain", async () => {
  held = true;
  await act(async () => workers.at(-1)?.onerror?.());
  const made = workers.length;
  const view = render(<CodeBlock code={text(1)} language="ts" incomplete />);
  for (let n = 2; n <= 12; n++) {
    await act(async () => workers.at(-1)!.onerror!());
    view.rerender(<CodeBlock code={text(n)} language="ts" incomplete />);
    await step();
  }
  expect(workers.length - made).toBeLessThanOrEqual(3);
  expect(view.container.querySelectorAll(".line")).toHaveLength(12);
  expect(view.container.querySelector("code")!.textContent).toBe(text(12).replaceAll("\n", ""));
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { SisterExchange, SisterStep } from "@shared/contract-sister";
import { MotionGlobalConfig } from "motion/react";
import { createElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { FOLD_HOLD_MS } from "../../../lib/ease";
import { saveMotionPreference } from "../../../lib/motion";
import { WorkHistory } from "./WorkHistory";

// Every row the history draws, by its words: a push that changes one read must draw that row alone.
const drawn = vi.hoisted(() => [] as string[]);
vi.mock("../../../surfaces/transcript/ActionLine", async (original) => {
  const real = await original<typeof import("../../../surfaces/transcript/ActionLine")>();
  return {
    ...real,
    ActionLine: (props: Parameters<typeof real.ActionLine>[0]) => {
      drawn.push(props.label);
      return createElement(real.ActionLine, props);
    },
  };
});

const AT = Date.UTC(2026, 11, 19, 21);
const step = (id: string, over: Partial<SisterStep> = {}): SisterStep => ({ id, kind: "board", name: `read ${id}`, thread: null, since: AT, endedAt: AT + 1000, found: null, failed: false, ...over });
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: "Where is it?", askedAt: AT - 14_000, answer: "", state: "reading", firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
const view = (e: SisterExchange) => (
  <TooltipProvider>
    <WorkHistory exchange={e} />
  </TooltipProvider>
);
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-step]")];
const line = () => document.querySelector<HTMLElement>("[data-history-line]");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AT);
  drawn.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  saveMotionPreference("system");
  MotionGlobalConfig.skipAnimations = false;
});

it("keeps each read as its own row: a new one lands after the rest, and none is drawn again or replaced", () => {
  const { rerender } = render(view(ex({ steps: [step("a"), step("b", { endedAt: null })] })));
  const [a, b] = rows();
  expect(a!.className).not.toContain("step-land");
  rerender(view(ex({ steps: [step("a"), step("b"), step("c", { endedAt: null })] })));
  const now = rows();
  expect(now.map((r) => r.dataset.step)).toEqual(["a", "b", "c"]);
  expect(now[0]).toBe(a);
  expect(now[1]).toBe(b);
  // Only the row that landed after mount rises in.
  expect(now[2]!.className).toContain("step-land");
  expect(now[1]!.querySelector(".sr-only")!.textContent).toBe("Read read b");
  expect(now[2]!.querySelector(".sr-only")!.textContent).toBe("Reading read c");
});

it("a push redraws only the row it changed", () => {
  const steps = [step("a"), step("b"), step("c", { endedAt: null })];
  const { rerender } = render(view(ex({ steps })));
  drawn.length = 0;
  // The host refolds every push: new objects with the same facts.
  rerender(view(ex({ steps: steps.map((s) => ({ ...s })) })));
  expect(drawn).toEqual([]);
  rerender(view(ex({ steps: [...steps.slice(0, 2).map((s) => ({ ...s })), step("c"), step("d", { endedAt: null })] })));
  expect(drawn).toEqual(["Read read c", "Reading read d"]);
});

it("folds to one line when she ends, after the hold, and opens again on a press", async () => {
  // jsdom runs no animations: the old tense would never leave.
  MotionGlobalConfig.skipAnimations = true;
  const steps = [step("a"), step("b"), step("c", { endedAt: null })];
  const { rerender } = render(view(ex({ steps })));
  expect(line()!.getAttribute("aria-expanded")).toBe("true");
  rerender(view(ex({ state: "done", answer: "Done.", endedAt: AT + 6000, steps: [...steps.slice(0, 2), step("c")] })));
  // Held open a moment, so the last read is seen to settle before the fold; the line changes tense in place.
  expect(line()!.getAttribute("aria-expanded")).toBe("true");
  await waitFor(() => expect(line()!.textContent).toBe("Worked for 20s · 3 reads"));
  await waitFor(() => expect(line()!.getAttribute("aria-expanded")).toBe("false"), { timeout: FOLD_HOLD_MS + 500 });
  fireEvent.click(line()!);
  expect(line()!.getAttribute("aria-expanded")).toBe("true");
  expect(rows().map((r) => r.dataset.step)).toEqual(["a", "b", "c"]);
});

it("an answer drawn once she has ended starts folded", () => {
  render(view(ex({ state: "done", answer: "Done.", endedAt: AT, steps: [step("a")] })));
  expect(line()!.getAttribute("aria-expanded")).toBe("false");
  expect(line()!.textContent).toBe("Worked for 14s · 1 read");
});

it("a failed answer keeps its history open, its failed read marked", async () => {
  const steps = [step("a"), step("b", { endedAt: null })];
  const { rerender } = render(view(ex({ steps })));
  rerender(view(ex({ state: "failed", error: "The read failed.", endedAt: AT, steps: [step("a"), step("b", { failed: true })] })));
  await act(() => new Promise((r) => setTimeout(r, FOLD_HOLD_MS + 100)));
  expect(line()!.getAttribute("aria-expanded")).toBe("true");
  expect(rows()[1]!.querySelector('[data-slot="status-mark"][data-state="failed"]')).not.toBeNull();
  expect(rows()[1]!.querySelector(".sr-only")!.textContent).toBe("Could not read read b");
});

it("waits to start in words alone, and counts the reads that fell off the front", () => {
  const { rerender } = render(view(ex({ state: "queued" })));
  expect(document.querySelector("[data-work-history]")).toBeNull();
  expect(document.body.textContent).toBe("Waiting to start");
  rerender(view(ex({ steps: [step("a", { endedAt: null })], stepsBefore: 50 })));
  expect(line()!.textContent).toBe("Working for 14s · 51 reads");
});

it("a search tells how many threads it found once it has ended, not while it runs", () => {
  const find = (over: Partial<SisterStep>) => step("f", { kind: "find", name: "“needs you”", found: 3, ...over });
  const { rerender } = render(view(ex({ steps: [find({ endedAt: null })] })));
  expect(rows()[0]!.textContent).not.toContain("3 threads");
  rerender(view(ex({ steps: [find({})] })));
  expect(rows()[0]!.textContent).toContain("found in 3 threads");
});

it("a thread read around a search's match says so", () => {
  render(view(ex({ steps: [step("t", { kind: "thread", name: "Build", around: true })] })));
  expect(rows()[0]!.textContent).toContain("around a match");
});

it("an older host's one read stands as the live row", () => {
  render(view(ex({ reading: { name: "the board", since: AT } })));
  expect(rows().map((r) => r.querySelector(".sr-only")!.textContent)).toEqual(["Reading the board"]);
});

describe("the table's glide as a read lands", () => {
  // jsdom lays nothing out: a row is 32px, the table the sum of its rows, and every box is in the page.
  const proto = HTMLElement.prototype;
  const saved = { offsetHeight: Object.getOwnPropertyDescriptor(proto, "offsetHeight")!, offsetParent: Object.getOwnPropertyDescriptor(proto, "offsetParent")!, rect: proto.getBoundingClientRect };
  const natural = (el: HTMLElement) => (el.matches("[data-table]") ? el.querySelectorAll("[data-step]").length * 32 : el.matches("[data-step]") ? 32 : 0);
  beforeAll(() => {
    Object.defineProperty(proto, "offsetHeight", { configurable: true, get: function (this: HTMLElement) { return natural(this); } });
    Object.defineProperty(proto, "offsetParent", { configurable: true, get: () => document.body });
    proto.getBoundingClientRect = function (this: HTMLElement) {
      const inline = parseFloat(this.style.height);
      return { height: Number.isFinite(inline) ? inline : natural(this) } as DOMRect;
    };
  });
  afterAll(() => {
    Object.defineProperty(proto, "offsetHeight", saved.offsetHeight);
    Object.defineProperty(proto, "offsetParent", saved.offsetParent);
    proto.getBoundingClientRect = saved.rect;
  });
  const land = () => {
    const { rerender } = render(view(ex({ steps: [step("a", { endedAt: null })] })));
    rerender(view(ex({ steps: [step("a"), step("b", { endedAt: null })] })));
    expect(rows().map((r) => r.dataset.step)).toEqual(["a", "b"]);
    return document.querySelector<HTMLElement>("[data-table]")!;
  };

  it("glides from one row's height to two", () => {
    const table = land();
    expect(table.dataset.heightGlide).toBe("");
    expect(table.style.height).toBe("64px");
  });

  it("under reduced motion a read still lands and the table does not glide", () => {
    saveMotionPreference("reduced");
    const table = land();
    expect(table.dataset.heightGlide).toBeUndefined();
    expect(table.style.height).toBe("");
  });

  it("a question asked now glides its table from her first read, the observer meeting the table when it is drawn", () => {
    const observed: Element[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe(el: Element) {
        observed.push(el);
        this.cb([{ target: el, contentRect: { height: (el as HTMLElement).offsetHeight } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    });
    try {
      const { rerender } = render(view(ex({ state: "reading" })));
      rerender(view(ex({ steps: [step("a", { endedAt: null })] })));
      const table = document.querySelector<HTMLElement>("[data-table]")!;
      expect(observed).toContain(table);
      rerender(view(ex({ steps: [step("a"), step("b", { endedAt: null })] })));
      expect(table.dataset.heightGlide).toBe("");
      expect(table.style.height).toBe("64px");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it("a read her failure or a stop cut short says it stopped, with the stopped mark", () => {
  render(view(ex({ state: "stopped", endedAt: AT, steps: [step("a"), step("b", { kind: "find", name: "“gate”", cut: true })] })));
  fireEvent.click(line()!);
  expect(rows()[1]!.querySelector(".sr-only")!.textContent).toBe("Stopped searching for “gate”");
  expect(rows()[1]!.querySelector('[data-slot="status-mark"][data-state="stopped"]')).not.toBeNull();
});

it("with no read the line stays, still, once she ends, so her words do not move", async () => {
  MotionGlobalConfig.skipAnimations = true;
  const { rerender } = render(view(ex({ state: "answering" })));
  expect(line()!.textContent).toBe("Working for 14s");
  rerender(view(ex({ state: "done", answer: "Done.", endedAt: AT - 10_000 })));
  await waitFor(() => expect(line()!.textContent).toBe("Worked for 4s"));
  expect(line()!.tagName).toBe("P");
});

it("a row stands for the reads that fell off the front, so the count matches the table", () => {
  render(view(ex({ steps: [step("a", { endedAt: null })], stepsBefore: 10 })));
  expect(document.querySelector("[data-steps-before]")!.textContent).toBe("10 earlier reads");
  expect(line()!.textContent).toBe("Working for 14s · 11 reads");
});


it("an ended answer with no read and no end on record draws no line", () => {
  render(view(ex({ state: "stopped", answer: "" })));
  expect(line()).toBeNull();
});

it("folds once her words begin, as a thread's working group does, and opens again while a later read runs", async () => {
  MotionGlobalConfig.skipAnimations = true;
  const steps = [step("a"), step("b")];
  const { rerender } = render(view(ex({ steps })));
  expect(line()!.getAttribute("aria-expanded")).toBe("true");
  // Her first words: she still writes, and her reads settled a while ago, so they fold in the same pass and her
  // words are seen from the first.
  rerender(view(ex({ state: "answering", answer: "Three wait", steps })));
  expect(line()!.getAttribute("aria-expanded")).toBe("false");
  expect(line()!.textContent).toMatch(/^Working for /);
  // She reads once more mid-answer: the rows are back for as long as it runs.
  rerender(view(ex({ state: "answering", answer: "Three wait", steps: [...steps, step("c", { endedAt: null })] })));
  expect(line()!.getAttribute("aria-expanded")).toBe("true");
  rerender(view(ex({ state: "answering", answer: "Three wait on you.", steps: [...steps, step("c")] })));
  await waitFor(() => expect(line()!.getAttribute("aria-expanded")).toBe("false"), { timeout: FOLD_HOLD_MS + 500 });
});

// @vitest-environment jsdom
/** The master's timeline as drawn: day headings, statuses, facts, his own lines, the "You left" mark, Earlier, and its empty and failed lines. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TimelineEntry } from "@server/shared/contract-batch";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { clockTime } from "../../../lib/duration";
import { Timeline } from "./Timeline";
import { dayLabel, type TimelinePages } from "./timelineModel";
import type { TimelineState } from "./useTimeline";

// Only the date is faked: the day headings read local midnight, and the real timers keep the bones' and tooltips' waits working.
const NOW = new Date(2026, 11, 6, 15, 0).getTime();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const HOUR = 60 * 60_000;
const TODAY = NOW - HOUR; // 2:00 PM today
const YESTERDAY = new Date(2026, 11, 5, 10, 30).getTime();
const EARLIER_DAY = new Date(2026, 11, 3, 9, 15).getTime();

const loaded = (entries: TimelineEntry[], over: Partial<TimelinePages> = {}, state: Partial<TimelineState> = {}): TimelineState => ({
  pages: { entries, before: null, ...over },
  loading: false,
  failed: false,
  busy: false,
  ...state,
});

const noop = () => {};
const draw = (state: TimelineState, props: Partial<Parameters<typeof Timeline>[0]> = {}) =>
  render(
    <TooltipProvider>
      <Timeline state={state} now={NOW} onEarlier={noop} onRetry={noop} {...props} />
    </TooltipProvider>,
  );
const days = () => [...document.querySelectorAll<HTMLElement>("[data-day]")];
const events = (kind?: string) => [...document.querySelectorAll<HTMLElement>(kind ? `[data-event="${kind}"]` : "[data-event]")];

describe("the timeline's days", () => {
  it("puts its lines under Today, Yesterday and a dated heading, newest day first", () => {
    draw(
      loaded([
        { kind: "landed", at: TODAY, title: "Design tokens", sessionId: "s1" },
        { kind: "landed", at: YESTERDAY, title: "Inbox swipe", sessionId: "s2" },
        { kind: "landed", at: EARLIER_DAY, title: "Usage cap", sessionId: "s3" },
      ]),
    );
    const labels = days().map((day) => day.dataset.day);
    expect(labels).toEqual(["Today", "Yesterday", dayLabel(EARLIER_DAY, NOW)]);
    // An older day is named by its weekday and date, never "2 days ago".
    expect(labels[2]).toMatch(/Dec\s+3/);
    expect(days().map((day) => day.querySelector("h3")?.textContent)).toEqual(labels);
    expect(days()[1]!.textContent).toContain("Inbox swipe");
    // The first heading is the board's first group heading's height; the rest leave room above them.
    expect(days().map((day) => day.querySelector("h3")!.getAttribute("class")!.split(/\s+/).find((c) => /^h-\d+$/.test(c)))).toEqual(["h-7", "h-8", "h-8"]);
  });

  it("leads every line with its time in the app's clock", () => {
    draw(loaded([{ kind: "landed", at: TODAY, title: "Design tokens" }]));
    expect(events("done")[0]!.querySelector("time")?.textContent).toBe(clockTime(TODAY));
  });
});

describe("the timeline's lines", () => {
  it("draws a status as the master's sentence, clamped to two lines", () => {
    const text = "Eight threads are started, two at a time. The first gate passed and nothing needs you.";
    draw(loaded([{ kind: "status", at: TODAY, text }]));
    const line = events("status")[0]!;
    const words = [...line.querySelectorAll("span")].find((span) => span.textContent === text)!;
    expect(words.getAttribute("class")?.split(/\s+/)).toContain("line-clamp-2");
  });

  it("leaves out the status the board's head already shows", () => {
    draw(
      loaded([
        { kind: "status", at: TODAY, text: "Said in the head" },
        { kind: "status", at: TODAY - HOUR, text: "An older status" },
      ]),
      { shownAt: TODAY },
    );
    expect(events("status").map((line) => line.textContent)).toEqual([expect.stringContaining("An older status")]);
  });

  it("draws a fact as its word then what it was about: a landing, a step that passed or failed, a failure, a limit", () => {
    draw(
      loaded([
        { kind: "landed", at: TODAY, title: "Design tokens" },
        { kind: "step", at: TODAY - 1, title: "Gate", stepStatus: "passed", text: "passed in 4m 12s" },
        { kind: "step", at: TODAY - 2, title: "Deploy", stepStatus: "failed", text: "error: exit 1" },
        { kind: "errored", at: TODAY - 3, title: "Inbox swipe", text: "The tests failed." },
        { kind: "limited", at: TODAY - 4, title: "Usage cap", text: "Opus until 11:40 PM" },
      ]),
    );
    const read = (line: HTMLElement) => ({
      state: line.dataset.event,
      word: line.querySelector('[data-slot="status-word"]')?.textContent,
      detail: line.querySelector('[data-slot="status-detail"]')?.textContent,
    });
    expect(events().map(read)).toEqual([
      { state: "done", word: "Landed", detail: "Design tokens" },
      // The host's "passed" is in the word already, so the detail is the time alone.
      { state: "done", word: "Gate passed", detail: "in 4m 12s" },
      { state: "failed", word: "Deploy failed", detail: "Exit 1" },
      { state: "failed", word: "Failed", detail: "Inbox swipe, The tests failed" },
      // A limit is a wait he can end: amber, not red.
      { state: "waiting", word: "Limit", detail: "Usage cap, Opus until 11:40 PM" },
    ]);
  });

  it("names where a failed gate failed, as a place after its word, leaving the path to the log", () => {
    draw(
      loaded([
        { kind: "step", at: TODAY, title: "Gate", stepStatus: "failed", text: "typecheck: src/rail.ts(12,3): error TS2322" },
        { kind: "step", at: TODAY - 1, title: "Gate", stepStatus: "failed", text: "vitest: src/total.test.ts > rounds the total" },
      ]),
    );
    const [typecheck, tests] = events("failed");
    expect(typecheck!.querySelector('[data-slot="status-word"]')?.textContent).toBe("Gate failed");
    expect(typecheck!.querySelector('[data-slot="status-detail"]')?.textContent).toBe("In typecheck");
    expect(tests!.querySelector('[data-slot="status-detail"]')?.textContent).toBe("In the tests");
    // Failed is said once, by the word; no path.
    for (const line of [typecheck!, tests!]) {
      expect((line.textContent ?? "").match(/failed/gi)).toHaveLength(1);
      expect(line.textContent).not.toContain("src/");
    }
  });

  it("draws a landing's detail in the foreground and every other fact's muted", () => {
    draw(
      loaded([
        { kind: "landed", at: TODAY, title: "Design tokens", sessionId: "s1" },
        { kind: "step", at: TODAY - 1, title: "Gate", stepStatus: "passed", text: "passed in 4m 12s" },
      ]),
    );
    const [landed, passed] = events("done");
    const toned = (line: HTMLElement) => line.querySelector<HTMLElement>("[data-slot=status-mark]")!.className.includes("**:data-[slot=status-detail]:text-foreground");
    expect(landed!.textContent).toContain("Design tokens");
    expect(toned(landed!)).toBe(true);
    expect(passed!.textContent).toContain("Gate passed");
    expect(toned(passed!)).toBe(false);
  });

  it("leaves out a thread starting and a step beginning: the rows already say what runs", () => {
    draw(
      loaded([
        { kind: "started", at: TODAY, title: "Design tokens", sessionId: "s1" },
        { kind: "step", at: TODAY - 1, title: "Gate", stepStatus: "running" },
        { kind: "landed", at: TODAY - 2, title: "Inbox swipe" },
      ]),
    );
    expect(events()).toHaveLength(1);
    expect(events()[0]!.textContent).toContain("Inbox swipe");
  });

  it("draws his own message as a You line", () => {
    draw(loaded([{ kind: "message", at: TODAY, text: "Use Opus for the review rounds" }]));
    const line = events("you")[0]!;
    expect(line.textContent).toContain("You");
    expect(line.textContent).toContain("Use Opus for the review rounds");
  });

  it("marks where he turned Away on, with what happened since above the mark", () => {
    draw(
      loaded([
        { kind: "landed", at: TODAY, title: "Design tokens" },
        { kind: "away", at: TODAY - HOUR, on: true },
        { kind: "status", at: TODAY - 2 * HOUR, text: "Before he left" },
      ]),
    );
    expect(events().map((line) => line.dataset.event)).toEqual(["done", "left", "status"]);
    const mark = events("left")[0]!;
    expect(mark.textContent).toContain("You left");
    expect(mark.querySelector("time")?.textContent).toBe(clockTime(TODAY - HOUR));
  });

  it("draws no mark once he has been back more than twelve hours, nor one with nothing above it", () => {
    draw(
      loaded([
        { kind: "landed", at: TODAY, title: "Design tokens" },
        { kind: "away", at: YESTERDAY - HOUR, on: false },
        { kind: "away", at: YESTERDAY - 2 * HOUR, on: true },
      ]),
    );
    expect(events("left")).toHaveLength(0);
    cleanup();
    draw(loaded([{ kind: "away", at: TODAY, on: true }, { kind: "landed", at: TODAY - HOUR, title: "Design tokens" }]));
    expect(events("left")).toHaveLength(0);
  });

  it("opens the thread a fact is about, and leaves a fact plain when there is nothing to open", () => {
    const onOpen = vi.fn();
    draw(
      loaded([
        { kind: "landed", at: TODAY, title: "Design tokens", sessionId: "s1" },
        { kind: "step", at: TODAY - 1, title: "Gate", stepStatus: "passed", text: "passed in 4m 12s" },
      ]),
      { onOpen },
    );
    const [landed, gate] = events();
    expect(landed!.tagName).toBe("BUTTON");
    fireEvent.click(landed!);
    expect(onOpen).toHaveBeenCalledWith("s1");
    // A step is about no thread: it is no button.
    expect(gate!.tagName).not.toBe("BUTTON");
  });

  it("draws a fact about a thread the board no longer lists as plain text, and one it lists as a press", () => {
    const onOpen = vi.fn();
    draw(
      loaded([
        { kind: "landed", at: TODAY, title: "Design tokens", sessionId: "env_box:s1" },
        { kind: "landed", at: TODAY - 1, title: "Icon set", sessionId: "gone" },
      ]),
      { onOpen, openable: new Set(["env_box:s1"]) },
    );
    const [listed, gone] = events("done");
    expect(listed!.tagName).toBe("BUTTON");
    expect(gone!.tagName).not.toBe("BUTTON");
    fireEvent.click(gone!);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(listed!);
    expect(onOpen).toHaveBeenCalledWith("env_box:s1");
  });

  it("draws a fact about a thread as plain text when no onOpen is given", () => {
    draw(loaded([{ kind: "landed", at: TODAY, title: "Design tokens", sessionId: "s1" }]));
    expect(events("done")[0]!.tagName).not.toBe("BUTTON");
  });
});

describe("Earlier", () => {
  const entries: TimelineEntry[] = [{ kind: "landed", at: TODAY, title: "Design tokens" }];
  const earlier = () => document.querySelector("[data-earlier]") as HTMLButtonElement | null;

  it("shows while older pages exist and asks for them", () => {
    const onEarlier = vi.fn();
    draw(loaded(entries, { before: TODAY - 1 }), { onEarlier });
    expect(earlier()?.querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Earlier");
    fireEvent.click(earlier()!);
    expect(onEarlier).toHaveBeenCalledTimes(1);
  });

  it("is gone at the start of the timeline", () => {
    draw(loaded(entries, { before: null }));
    expect(earlier()).toBeNull();
  });

  it("spins and takes no press while an older page is read", () => {
    const onEarlier = vi.fn();
    draw(loaded(entries, { before: TODAY - 1 }, { busy: true }), { onEarlier });
    expect(earlier()!.disabled).toBe(true);
    expect(earlier()!.getAttribute("aria-busy")).toBe("true");
    expect(earlier()!.querySelector('[data-slot="busy-label"]')?.hasAttribute("data-busy")).toBe(true);
    fireEvent.click(earlier()!);
    expect(onEarlier).not.toHaveBeenCalled();
  });
});

describe("the timeline's waits and ends", () => {
  it("is bones while its first read is out", () => {
    draw({ pages: { entries: [], before: undefined }, loading: true, failed: false, busy: false });
    const region = document.querySelector("[data-region]") as HTMLElement;
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(document.querySelector("[data-timeline-empty]")).toBeNull();
    expect(document.querySelector("[data-timeline-failed]")).toBeNull();
  });

  it("says nothing has happened when the read answered with no lines to draw", () => {
    // A thread starting is left out, so a page of starts alone is still empty.
    draw(loaded([{ kind: "started", at: TODAY, title: "Design tokens" }]));
    expect(document.querySelector("[data-timeline-empty]")?.textContent).toBe("Nothing has happened yet");
    expect(days()).toHaveLength(0);
  });

  it("offers Earlier and no empty line when the page holds nothing to draw but older pages remain", () => {
    const onEarlier = vi.fn();
    draw(loaded([{ kind: "started", at: TODAY, title: "Design tokens" }], { before: TODAY - 1 }), { onEarlier });
    expect(days()).toHaveLength(0);
    expect(document.querySelector("[data-timeline-empty]")).toBeNull();
    fireEvent.click(document.querySelector("[data-earlier]")!);
    expect(onEarlier).toHaveBeenCalledTimes(1);
  });

  it("says the timeline could not be loaded, with Retry", async () => {
    const onRetry = vi.fn();
    draw({ pages: { entries: [], before: undefined }, loading: false, failed: true, busy: false }, { onRetry });
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load the timeline");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-earlier]")).toBeNull();
  });
});

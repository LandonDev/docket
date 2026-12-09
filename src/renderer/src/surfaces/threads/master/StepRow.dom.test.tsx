// @vitest-environment jsdom
/** A step of the batch as a board row: running under Working with its console and Stop, failed under Needs you with Run again. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
// Base UI's panel unmounts its content only after its exit; jsdom runs no exit, so a stand-in
// panel that stays mounted shows what the row hands it while it closes.
vi.mock("../../../components/ui/collapsible", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../components/ui/collapsible")>();
  const { createContext, useContext } = await import("react");
  const Open = createContext(false);
  return {
    ...real,
    Collapsible: ({ open, children }: { open?: boolean; children?: React.ReactNode }) => <Open.Provider value={!!open}>{children}</Open.Provider>,
    CollapsibleContent: ({ children }: { children?: React.ReactNode }) => <div data-panel={useContext(Open) ? "open" : "closed"}>{children}</div>,
  };
});

import { TooltipProvider } from "../../../components/ui/tooltip";
import { StepRow } from "./BoardRows";
import { CLOCK_COLUMN_CLASS, LEAD_GRID_CLASS } from "./columns";
import type { LiveStep } from "./steps";

afterEach(cleanup);

const NOW = new Date(2026, 11, 6, 21, 42).getTime();
const t = NOW - 5 * 60_000;
const RULES = { land: "as-they-finish" } as const;
const noop = async () => {};

const failedGate = (over: Partial<LiveStep> = {}): LiveStep => ({
  id: "gate",
  name: "Gate",
  kind: "gate",
  status: "failed",
  detail: "vitest: 2 failed",
  startedAt: t,
  endedAt: t + 69_000,
  log: ["✓ typecheck 12s", "✗ vitest 2 failed", "  src/a.test.ts"],
  ...over,
});
const runningGate = (over: Partial<LiveStep> = {}): LiveStep => failedGate({ status: "running", detail: "", endedAt: undefined, progress: { done: 12, total: 31, label: "vitest" }, ...over });

/** A step the host can stop: a shell command's process. */
const runningShell = (over: Partial<LiveStep> = {}): LiveStep => runningGate({ id: "smoke", name: "Smoke", kind: "shell", run: "bun run smoke", progress: undefined, ...over });

const draw = (ui: React.ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>);
const row = () => document.querySelector('[data-step="gate"]') as HTMLElement;

describe("a running step", () => {
  it("stands on the board's columns: its glyph and its state's mark in the 72px lead column, its clock on the Done by edge", () => {
    draw(<StepRow step={runningGate()} rules={RULES} clock={NOW} onStop={noop} />);
    const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);
    expect(classes(row())).toEqual(expect.arrayContaining(LEAD_GRID_CLASS.split(" ")));
    const [glyph, line, mark] = [...row().children];
    expect(glyph.querySelector("svg")).not.toBeNull();
    expect(mark.querySelector("[data-slot='status-mark']")).not.toBeNull();
    // At the column's start, where a thread's type glyph and state mark stand, not centred in it.
    for (const lead of [glyph, mark]) expect(classes(lead)).not.toContain("justify-center");
    // The clock ends line one in the Done by column's 96px.
    const clock = row().querySelector("[data-clock]")!;
    expect(line.lastElementChild).toBe(clock);
    expect(classes(clock)).toEqual(expect.arrayContaining(CLOCK_COLUMN_CLASS.split(" ")));
    expect(classes(clock)).toContain("w-24");
  });

  it("is a row with its progress and its time so far, its console closed at rest and opened by a press of the row", () => {
    draw(<StepRow step={runningGate()} rules={RULES} clock={NOW} onStop={noop} />);
    expect(row().dataset.stepStatus).toBe("running");
    // The stored "Gate" reads as Tests, and its count is of its checks.
    expect(row().querySelector("[data-row-title]")?.textContent).toBe("Tests");
    expect(row().querySelector("[data-step-detail]")?.textContent).toContain("12 of 31 checks");
    expect(row().querySelector("[data-step-detail]")?.textContent).not.toContain("vitest");
    expect(row().querySelector("[data-clock]")?.textContent).toBe("5m");
    const panel = () => row().querySelector("[data-panel]") as HTMLElement;
    expect(panel().dataset.panel).toBe("closed");
    // The row is its console's press, as a failed step's is.
    expect(row().getAttribute("role")).toBe("button");
    fireEvent.click(row());
    expect(panel().dataset.panel).toBe("open");
    expect(panel().querySelector("[data-console]")?.textContent).toContain("vitest 2 failed");
    fireEvent.click(row());
    expect(panel().dataset.panel).toBe("closed");
  });

  it("a running step's console opens from the keyboard too, and is open at once with defaultOpen", () => {
    const { unmount } = draw(<StepRow step={runningGate()} rules={RULES} clock={NOW} onStop={noop} />);
    fireEvent.keyDown(row(), { key: "Enter" });
    expect((row().querySelector("[data-panel]") as HTMLElement).dataset.panel).toBe("open");
    fireEvent.keyDown(row(), { key: " " });
    expect((row().querySelector("[data-panel]") as HTMLElement).dataset.panel).toBe("closed");
    unmount();
    draw(<StepRow step={runningGate()} rules={RULES} clock={NOW} onStop={noop} defaultOpen />);
    expect((row().querySelector("[data-panel]") as HTMLElement).dataset.panel).toBe("open");
  });

  it("a step he named keeps his name", () => {
    draw(<StepRow step={runningShell()} rules={RULES} clock={NOW} onStop={noop} />);
    expect(document.querySelector('[data-step="smoke"] [data-row-title]')?.textContent).toBe("Smoke");
  });

  it("an instant step says no time yet, and a console with no line says it is starting", () => {
    draw(<StepRow step={runningGate({ startedAt: NOW - 400, log: [] })} rules={RULES} clock={NOW} onStop={noop} />);
    expect(row().querySelector("[data-clock]")?.textContent).toBe("");
    expect(row().querySelector("[data-console]")?.textContent).toBe("Starting…");
  });

  it("Stop is the word alone, its spinner in the slot BusyLabel holds while the stop runs", async () => {
    let finish: () => void = () => {};
    const onStop = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    draw(<StepRow step={runningShell()} rules={RULES} clock={NOW} onStop={onStop} />);
    const stop = screen.getByRole("button", { name: "Stop" });
    // 20px in the 16px line: the row keeps its 48px.
    expect(stop.className.split(/\s+/)).toEqual(expect.arrayContaining(["h-5", "-my-0.5"]));
    expect(stop.querySelector("svg")).toBeNull();
    expect(stop.querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Stop");
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledWith("smoke");
    expect(stop.querySelector('[data-slot="busy-label"]')?.hasAttribute("data-busy")).toBe(true);
    expect(stop.getAttribute("aria-busy")).toBe("true");
    expect((stop as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finish());
    expect(stop.querySelector('[data-slot="busy-label"]')?.hasAttribute("data-busy")).toBe(false);
  });

  // boards-03 (D5): a key that may not stop a step gets no press.
  it("draws no Stop where the key may not use it", () => {
    draw(<StepRow step={runningShell()} rules={RULES} clock={NOW} />);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(document.querySelector('[data-step="smoke"]')).not.toBeNull();
  });

  // The host stops a shell step's process and the Mac's publish job, and nothing else (batch.ts `stopStep`).
  it("draws Stop only on a step the host can stop: a shell step or a publish, never a gate, a release or a deploy", () => {
    for (const kind of ["gate", "release", "deploy", "land"] as const) {
      draw(<StepRow step={runningGate({ kind })} rules={RULES} clock={NOW} onStop={noop} />);
      expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
      cleanup();
    }
    draw(<StepRow step={runningGate({ kind: "publish" })} rules={RULES} clock={NOW} onStop={noop} />);
    expect(screen.getByRole("button", { name: "Stop" })).not.toBeNull();
  });

  // Round 2: it goes to the master's host; held in place while it is away, the link's words its tooltip.
  it("holds Stop while the master's host is away", () => {
    draw(<StepRow step={runningShell()} rules={RULES} clock={NOW} onStop={noop} held="The box is offline" />);
    const stop = screen.getByRole("button", { name: "Stop" }) as HTMLButtonElement;
    expect(stop.disabled).toBe(true);
    expect(stop.closest("[data-held]")).not.toBeNull();
  });

  it("keeps the console's newest line in view when its box gets shorter, unless he scrolled up", () => {
    const observers: Array<() => void> = [];
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { observers.push(cb); } observe() {} disconnect() {} });
    try {
      draw(<StepRow step={runningGate()} rules={RULES} clock={NOW} onStop={noop} />);
      const log = document.querySelector("[data-console]") as HTMLElement;
      Object.defineProperty(log, "scrollHeight", { configurable: true, value: 400 });
      Object.defineProperty(log, "clientHeight", { configurable: true, value: 60 });
      log.scrollTop = 0;
      act(() => observers.forEach((cb) => cb()));
      expect(log.scrollTop).toBe(400);
      // Scrolled up: a resize leaves him where he is.
      log.scrollTop = 10;
      fireEvent.scroll(log);
      act(() => observers.forEach((cb) => cb()));
      expect(log.scrollTop).toBe(10);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a running step's console at its line cap", () => {
  it("follows a new line that takes an old one's place at the same count, unless he scrolled up", () => {
    const lines = (from: number) => Array.from({ length: 200 }, (_, i) => `line ${String(from + i)}`);
    const { rerender } = draw(<StepRow step={runningGate({ log: lines(0) })} rules={RULES} clock={NOW} onStop={noop} defaultOpen />);
    const log = document.querySelector("[data-console]") as HTMLElement;
    let height = 400;
    Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => height });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 60 });
    // Same 200 lines by count, a different newest one, and taller (it wraps): the bottom is followed.
    height = 460;
    rerender(<TooltipProvider><StepRow step={runningGate({ log: lines(1) })} rules={RULES} clock={NOW} onStop={noop} defaultOpen /></TooltipProvider>);
    expect(log.scrollTop).toBe(460);
    // Scrolled up, the next replacement leaves him where he reads.
    log.scrollTop = 10;
    fireEvent.scroll(log);
    height = 520;
    rerender(<TooltipProvider><StepRow step={runningGate({ log: lines(2) })} rules={RULES} clock={NOW} onStop={noop} defaultOpen /></TooltipProvider>);
    expect(log.scrollTop).toBe(10);
  });
});

describe("a failed step", () => {
  it("leads a failure whose words do not say failed with the word Failed, in red", () => {
    draw(<StepRow step={failedGate({ id: "gate", kind: "shell", detail: "2 screens differ from the baseline", log: ["$ bun run shots", "home.png differs by 312 px"] })} rules={RULES} clock={NOW} />);
    const detail = row().querySelector("[data-step-detail]")!;
    expect(detail.querySelector("[data-slot=status-word]")?.textContent).toBe("Failed");
    expect(detail.querySelector("[data-slot=status-detail]")?.textContent).toBe("2 screens differ from the baseline");
  });

  it("says its failure in words, failed said once, with how long ago, and Run again at rest", async () => {
    const onRerun = vi.fn(noop);
    draw(<StepRow step={failedGate()} rules={RULES} clock={NOW} onRerun={onRerun} />);
    expect(row().dataset.stepStatus).toBe("failed");
    // The gate's failing part in words; the path and the test's name stay in the log. The row's title already says
    // "Tests", so the tests part says the state's word alone, once: no Failed word leads it, and no "Tests" repeats.
    const detail = row().querySelector("[data-step-detail]")!;
    expect(detail.querySelector("[data-slot=status-word]")).toBeNull();
    expect(detail.querySelector("[data-slot=status-detail]")?.textContent).toBe("Failed");
    expect((detail.textContent ?? "").match(/failed/gi)).toHaveLength(1);
    expect(detail.textContent).not.toMatch(/tests/i);
    expect(row().querySelector("[data-clock]")?.textContent).toBe("3m");
    const again = screen.getByRole("button", { name: "Run again" });
    expect(again.hasAttribute("data-fix")).toBe(true);
    await act(async () => fireEvent.click(again));
    expect(onRerun).toHaveBeenCalledTimes(1);
    // The press was the button's: the log stayed folded.
    expect(row().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens its log on a press of the row, and keeps the console in its fold while the fold closes", () => {
    draw(<StepRow step={failedGate()} rules={RULES} clock={NOW} onRerun={noop} />);
    expect(row().getAttribute("role")).toBe("button");
    expect(row().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(row());
    expect(row().getAttribute("aria-expanded")).toBe("true");
    expect((row().querySelector("[data-panel]") as HTMLElement).dataset.panel).toBe("open");
    fireEvent.keyDown(row(), { key: "Enter" });
    // The stand-in panel stays mounted while closing, as Base UI's does until its exit ends:
    // what it holds is still the console's lines, never an empty box.
    const panel = row().querySelector("[data-panel]") as HTMLElement;
    expect(panel.dataset.panel).toBe("closed");
    expect(panel.querySelector("[data-console]")?.textContent).toContain("vitest 2 failed");
  });

  it("turns its chevron with the fold, as every disclosure", () => {
    draw(<StepRow step={failedGate()} rules={RULES} clock={NOW} defaultOpen />);
    const chevron = row().querySelector("svg.rotate-90");
    expect(chevron).not.toBeNull();
    fireEvent.click(row());
    expect(row().querySelector("svg.rotate-90")).toBeNull();
  });

  it("with nothing more to show than its row is no press: a script that never ran has no log", () => {
    draw(<StepRow step={failedGate({ kind: "shell", detail: 'error: Module not found "scripts/shots.ts"', log: ['error: Module not found "scripts/shots.ts"'] })} rules={RULES} clock={NOW} onRerun={noop} />);
    expect(row().getAttribute("role")).toBeNull();
    expect(row().querySelector("[data-step-detail]")?.textContent).toContain("The script is missing");
  });

  // Round 5: with no log the row's words are the only explanation, and a keyboard never reaches a tooltip on them.
  it("a failed step's words wrap in the thread column, up to four lines, and Run again keeps the first line", () => {
    const long = "The release script stopped: the signing identity was not found in the keychain, and the notary step never ran";
    draw(<StepRow step={failedGate({ kind: "shell", detail: long, log: [] })} rules={RULES} clock={NOW} onRerun={noop} />);
    const line = row().querySelector<HTMLElement>("[data-step-detail]")!;
    expect(line.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-h-4", "items-start"]));
    expect(line.className.split(/\s+/)).not.toContain("h-4");
    const mark = line.querySelector('[data-slot="status-mark"]')!;
    // One sentence on the word's own edge: the word and the detail flow inline and the mark clamps at four lines.
    expect(mark.className.split(/\s+/)).toEqual(expect.arrayContaining(["line-clamp-4", "whitespace-normal", "[&>[data-slot]]:inline", "[&>[data-slot=status-detail]]:whitespace-normal"]));
    expect(line.textContent).toContain("the notary step never ran");
    // Round 7: not cut, it is no tab stop. Cut at its clamp, Tab reaches it and focus opens the whole reason.
    expect(mark.getAttribute("tabindex")).toBeNull();
    cleanup();
    // With no ResizeObserver a line is read once as it mounts (the suite's stand-in never calls back).
    vi.stubGlobal("ResizeObserver", undefined);
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(96);
    const shown = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(64);
    draw(<StepRow step={failedGate({ kind: "shell", detail: long, log: [] })} rules={RULES} clock={NOW} onRerun={noop} />);
    const cut = row().querySelector<HTMLElement>('[data-step-detail] [data-slot="status-mark"]')!;
    expect(cut.getAttribute("tabindex")).toBe("0");
    expect(cut.className).toContain("focus-ring");
    cleanup();
    // Round 8: a row with a log is the press that opens it; its reason is no second tab stop inside that press.
    draw(<StepRow step={failedGate({ kind: "shell", detail: long, log: ["$ bun run release", "codesign: no identity found"] })} rules={RULES} clock={NOW} onRerun={noop} />);
    expect(row().getAttribute("role")).toBe("button");
    expect(row().querySelector('[data-step-detail] [data-slot="status-mark"]')!.getAttribute("tabindex")).toBeNull();
    tall.mockRestore();
    shown.mockRestore();
    vi.unstubAllGlobals();
    cleanup();
    // A running step keeps its one 16px line.
    draw(<StepRow step={runningGate()} rules={RULES} clock={NOW} />);
    const live = row().querySelector<HTMLElement>("[data-step-detail]")!;
    expect(live.className.split(/\s+/)).toContain("h-4");
    expect(live.querySelector('[data-slot="status-mark"]')!.className).not.toContain("whitespace-normal");
  });

  it("draws no Run again where the key may not use it, and holds it while the master's host is away", () => {
    draw(<StepRow step={failedGate()} rules={RULES} clock={NOW} />);
    expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
    cleanup();
    draw(<StepRow step={failedGate()} rules={RULES} clock={NOW} onRerun={noop} held="The box is offline" />);
    const again = screen.getByRole("button", { name: "Run again" }) as HTMLButtonElement;
    expect(again.disabled).toBe(true);
    expect(again.closest("[data-held]")).not.toBeNull();
  });
});

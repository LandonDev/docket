// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registry } from "../connection";
import { projectDraftsStore, type DraftRecord } from "../projectDrafts";
import { installStallRecorder } from "../stallRecorder";
import { sessionStore } from "./store";
import { framesOf, UnaskedNames } from "./unaskedNames";

const HOUR = 3_600_000;

/** One page of the app: its own counter over the window's storage. */
function page(over: { settled?: (id: string) => boolean; listed?: () => boolean; off?: number } = {}) {
  const lines: string[] = [];
  const counter = new UnaskedNames();
  const readName = (id: string): void => counter.note(id, readName);
  const off = counter.install({ settled: over.settled ?? (() => false), listed: over.listed ?? (() => true), off: () => over.off ?? 0, report: (line) => lines.push(line) });
  return { lines, counter, readName, off };
}

describe("names nothing asked for", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it("says how many and where in the code, a minute after the first, and nothing of the threads", () => {
    const p = page();
    function RowOfAMissingThread(): void {
      p.readName("s-secret-1");
      p.readName("s-secret-2");
    }
    RowOfAMissingThread();
    RowOfAMissingThread();
    vi.advanceTimersByTime(59_000);
    expect(p.lines).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0]).toMatch(/^unasked-names n=2 at=unaskedNames\.test\.ts:\d+:\d+</);
    expect(p.lines[0]).not.toMatch(/secret|\/|\\|RowOf/);
  });

  it("leaves out a thread that came or was asked for by then, and writes no line for none", () => {
    const p = page({ settled: () => true });
    p.readName("a");
    vi.advanceTimersByTime(2 * HOUR);
    expect(p.lines).toEqual([]);
  });

  it("leaves out one a host was asked for since, whatever came of it", () => {
    const p = page();
    p.readName("a");
    p.readName("b");
    p.counter.asked("a");
    vi.advanceTimersByTime(60_000);
    expect(p.lines[0]).toMatch(/^unasked-names n=1 /);
  });

  it("waits for every host's list first", () => {
    let listed = false;
    const p = page({ listed: () => listed });
    p.readName("a");
    vi.advanceTimersByTime(5 * 60_000);
    expect(p.lines).toEqual([]);
    listed = true;
    vi.advanceTimersByTime(60_000);
    expect(p.lines).toHaveLength(1);
  });

  it("says how many computers it has not heard from", () => {
    const p = page({ off: 1 });
    p.readName("a");
    vi.advanceTimersByTime(60_000);
    expect(p.lines[0]).toMatch(/^unasked-names n=1 off=1 at=/);
  });

  it("writes one line an hour at most, over a reload too, so 24 a day", () => {
    let lines = 0;
    let p = page();
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      if (minute % 7 === 0) {
        p.off();
        lines += p.lines.length;
        p = page();
      }
      p.readName(`t${minute}`);
      vi.advanceTimersByTime(60_000);
    }
    lines += p.lines.length;
    expect(lines).toBeGreaterThan(5);
    expect(lines).toBeLessThanOrEqual(24);
  });

  it("looks at each thread once and at 200 a page, however often it is read", () => {
    const captured = vi.spyOn(Error, "captureStackTrace");
    const p = page();
    for (let i = 0; i < 2_000; i += 1) p.readName(`t${i % 800}`);
    expect(captured).toHaveBeenCalledTimes(200);
    captured.mockRestore();
    vi.advanceTimersByTime(60_000);
    expect(p.lines[0]).toContain("n=200 ");
  });

  it("counts no unsent new chat in the app's own window, and still a missing thread and a chat whose first send was cut", () => {
    const lines: string[] = [];
    const primary = vi.spyOn(registry, "primary").mockReturnValue({ request: async (_method: string, params: { line: string }) => lines.push(params.line) } as unknown as ReturnType<typeof registry.primary>);
    const draft = (id: string, over: Partial<DraftRecord> = {}): DraftRecord => ({ id, segments: [], attachments: [], seenAt: Date.now(), ...over }) as DraftRecord;
    projectDraftsStore.setState({ records: { one: draft("new-1"), two: draft("new-2"), cut: draft("cut", { sending: true }) } });
    const off = installStallRecorder();
    const said = (): string[] => lines.filter((line) => line.startsWith("unasked-names"));
    sessionStore.metaOf("new-1");
    vi.advanceTimersByTime(60_000);
    expect(said()).toEqual([]);
    for (const id of ["new-2", "missing"]) sessionStore.metaOf(id);
    vi.advanceTimersByTime(60_000);
    expect(said()).toEqual([expect.stringMatching(/^unasked-names n=1 at=unaskedNames\.test\.ts:\d+:\d+<.*\*1$/)]);
    sessionStore.metaOf("cut");
    vi.advanceTimersByTime(HOUR);
    expect(said().map((line) => line.slice(0, 18))).toEqual(["unasked-names n=1 ", "unasked-names n=1 "]);
    off();
    projectDraftsStore.setState({ records: {} });
    primary.mockRestore();
  });

  it("keeps a file's name and drops its folders, its query and the function's name", () => {
    const stack = [
      "Error",
      "    at Row (docket-app://app/assets/index-AbC_1.js?v=2:12:34567)",
      "    at file:///home/someone/app/out/renderer/assets/Board-x.js:1:22",
      "    at Array.map (<anonymous>)",
      "    at C:\\Users\\someone\\app\\b.js:3:4",
    ].join("\n");
    expect(framesOf(stack)).toBe("index-AbC_1.js:12:34567<Board-x.js:1:22<b.js:3:4");
    expect(framesOf(undefined)).toBe("-");
  });
});

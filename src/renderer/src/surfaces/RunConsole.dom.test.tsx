// @vitest-environment jsdom
/**
 * The console's read loop (RunConsole `took`): what it asks the host for, and what the terminal holds after each
 * answer. xterm draws nothing in jsdom, so a stand-in keeps the text written to it; a reset clears it.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskLog } from "@server/shared/contract";
import { dayTime } from "../lib/duration";

const h = vi.hoisted(() => ({ term: null as { text: string } | null }));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options = {};
    text = "";
    buffer = { active: { viewportY: 0, baseY: 0, length: 0, getLine: () => undefined } };
    constructor() {
      h.term = this;
    }
    open() {}
    write(text: string) {
      this.text += text;
    }
    reset() {
      this.text = "";
    }
    dispose() {}
    focus() {}
    getSelection() {
      return "";
    }
    hasSelection() {
      return false;
    }
    clearSelection() {}
    attachCustomKeyEventHandler() {}
    onScroll() {
      return { dispose() {} };
    }
  },
}));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("../lib/terminalLayout", () => ({ fitTerminal: () => {} }));
vi.mock("./TerminalView", () => ({ monoFont: () => "mono", consoleScheme: () => ({ theme: {} }) }));

import { RUN_POLL_MS, RunConsole, type RunConsoleSource } from "./RunConsole";

type Call = { from: number | undefined; source: number | undefined };

/** A host that answers each read with the next answer given, and with nothing at all once they run out. */
function host(...answers: TaskLog[]) {
  const calls: Call[] = [];
  const read = vi.fn((_sessionId: string, _taskId: string, from?: number, source?: number): Promise<TaskLog> => {
    calls.push({ from, source });
    const next = answers.shift();
    return next ? Promise.resolve(next) : new Promise<TaskLog>(() => {});
  });
  return { calls, read };
}

const file = (data: string, next: number, over: Partial<TaskLog> = {}): TaskLog => ({ source: "file", data, next, ...over });
const dim = (text: string) => `\x1b[2m${text}\x1b[0m\r\n`;
const text = () => h.term?.text ?? "";
/** Let every read due now or within `ms` answer. */
const tick = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
/** Every poll there is to come, and then some. */
const polls = (n: number) => tick(n * RUN_POLL_MS + 1);

const log: RunConsoleSource = { sessionId: "s1", taskId: "b1", source: 0 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  h.term = null;
});

describe("RunConsole's read loop", () => {
  it("dates the named log unless a nearby line says that same log's time; never its own output", async () => {
    const at = Date.now() - 7 * 60_000;
    // Its row and the thread's line say this log's last output already: the console says it no second time.
    const same = host(file("FAIL a.test.ts\n", 15, { name: "gate.log", lastAt: at }));
    const dated = render(<RunConsole source={log} active dated={at + 20_000} datedFrom="gate.log" read={same.read} lead={<span>gate.log</span>} />);
    await tick();
    expect(screen.queryByText(/Written/)).toBeNull();
    dated.unmount();
    // Two writes 70 s apart, the newer in Output (a warning on stderr): the line's time is Output's, the log's is said.
    const near = host(file("bundling\n", 9, { name: "gate.log", lastAt: at }));
    const other = render(<RunConsole source={log} active dated={at + 70_000} datedFrom="Output" read={near.read} lead={<span>gate.log</span>} />);
    await tick();
    expect(other.getByText(`Written ${dayTime(at)}`)).not.toBeNull();
    other.unmount();
    // A host one version back says no source: the log's time is said.
    const oldHost = host(file("bundling\n", 9, { name: "gate.log", lastAt: at }));
    const unknown = render(<RunConsole source={log} active dated={at + 20_000} read={oldHost.read} lead={<span>gate.log</span>} />);
    await tick();
    expect(unknown.getByText(`Written ${dayTime(at)}`)).not.toBeNull();
    unknown.unmount();
    // The other stream printed just now, or the retry has printed nothing: the log's older write is said.
    const { read } = host(file("FAIL a.test.ts\n", 15, { name: "gate.log", lastAt: at }));
    const older = render(<RunConsole source={log} active dated={Date.now() - 5_000} read={read} lead={<span>gate.log</span>} />);
    await tick();
    expect(older.getByText(`Written ${dayTime(at)}`)).not.toBeNull();
    older.unmount();
    const ended = host(file("FAIL a.test.ts\n", 15, { name: "gate.log", lastAt: at }));
    const settled = render(<RunConsole source={log} active read={ended.read} lead={<span>gate.log</span>} />);
    await tick();
    expect(settled.getByText(`Written ${dayTime(at)}`)).not.toBeNull();
    settled.unmount();
    const own = host(file("EXIT 1\n", 7, { lastAt: at }));
    render(<RunConsole source={{ sessionId: "s1", taskId: "b1" }} active read={own.read} />);
    await tick();
    expect(screen.queryByText(/Written/)).toBeNull();
  });

  it("names the log where no tab does, with its write time only where no nearby line says it", async () => {
    const at = Date.now() - 7 * 60_000;
    const { read } = host(file("FAIL a.test.ts\n", 15, { name: "gate.log", lastAt: at }));
    const view = render(<RunConsole source={log} active named dated={Date.now() - 5_000} read={read} />);
    await tick();
    expect(view.getByText(`gate.log, written ${dayTime(at)}`)).not.toBeNull();
    view.unmount();
    const same = host(file("FAIL a.test.ts\n", 15, { name: "gate.log", lastAt: at }));
    const dated = render(<RunConsole source={log} active named dated={at} datedFrom="gate.log" read={same.read} />);
    await tick();
    expect(screen.getByText("gate.log")).not.toBeNull();
    dated.unmount();
    // The line's own words name the log already (a wait for it): the console says its time alone.
    const wait = host(file("ready\n", 6, { name: "gate.log", lastAt: at }));
    render(<RunConsole source={log} active named lineWords="Waiting for gate.log" read={wait.read} />);
    await tick();
    expect(screen.getByText(`Written ${dayTime(at)}`)).not.toBeNull();
  });

  it("says No output yet only once a read came back with nothing, and not after output came", async () => {
    let answer: (log: TaskLog) => void = () => {};
    const answers = [new Promise<TaskLog>((r) => (answer = r))];
    const read = vi.fn(() => answers.shift() ?? new Promise<TaskLog>(() => {}));
    render(<RunConsole source={log} active read={read} />);
    await tick();
    // Asked, not answered: no fact yet, so nothing is said.
    expect(read).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("No output yet")).toBeNull();
    answers.push(Promise.resolve(file("ready\n", 6)));
    await act(async () => answer(file("", 0)));
    expect(screen.getByText("No output yet")).not.toBeNull();
    await polls(1);
    expect(text()).toBe("ready\n");
    expect(screen.queryByText("No output yet")).toBeNull();
  });

  it("starts over, head line and all, when the path holds another file, and reads that one from its tail", async () => {
    const { calls, read } = host(file("old\n", 4, { file: "1:1" }), file("x", 5, { file: "2:2" }), file("new\n", 4, { file: "2:2" }));
    render(<RunConsole source={{ sessionId: "s1", taskId: "b1", command: "bun run gate" }} active read={read} />);
    await tick();
    expect(text()).toBe(dim("$ bun run gate") + "old\n");
    await polls(2);
    expect(calls.slice(0, 3).map((c) => c.from)).toEqual([undefined, 4, undefined]);
    expect(text()).toBe(dim("$ bun run gate") + "new\n");
  });

  it("starts over when the file is shorter than the place read (written over from its start)", async () => {
    const { calls, read } = host(file("aaaa\n", 5), file("b\n", 2));
    render(<RunConsole source={log} active read={read} />);
    await polls(2);
    expect(calls.slice(0, 3).map((c) => c.from)).toEqual([undefined, 5, 2]);
    expect(text()).toBe("b\n");
  });

  it("starts over on a new source, and asks nothing more once it has the call's output from the transcript", async () => {
    const { calls, read } = host(file("live\n", 5), { source: "transcript", data: "whole\n", next: 6 }, { source: "transcript", data: "whole output\n", next: 13 });
    render(<RunConsole source={{ sessionId: "s1", taskId: "call:c1" }} active read={read} />);
    await polls(5);
    expect(calls.map((c) => c.from)).toEqual([undefined, 5, undefined]);
    expect(text()).toBe("whole output\n");
  });

  it("hands a log read the host answered with the item's own output to onOwn, and writes none of it", async () => {
    const onOwn = vi.fn();
    const { calls, read } = host(file("own text\n", 9, { own: true }));
    render(<RunConsole source={log} active read={read} onOwn={onOwn} />);
    await polls(3);
    expect(calls).toEqual([{ from: undefined, source: 0 }]);
    expect(onOwn).toHaveBeenCalledTimes(1);
    expect(text()).toBe("");
  });

  it("reads on while the bytes before its place are the ones it read, and starts over from the tail once they are not", async () => {
    const { calls, read } = host(
      file("one\n", 4, { mark: "m1" }),
      file("two\n", 8, { mark: "m2", seam: "m1" }),
      // Written over in place and grown past the old place within one poll: the same length would read on as if nothing happened.
      file("e\n", 10, { mark: "m3", seam: "zz" }),
      file("fresh\nlonger\n", 13, { mark: "m4" }),
    );
    render(<RunConsole source={log} active read={read} />);
    await polls(1);
    expect(text()).toBe("one\ntwo\n");
    await polls(2);
    expect(calls.slice(0, 4).map((c) => c.from)).toEqual([undefined, 4, 8, undefined]);
    expect(text()).toBe("fresh\nlonger\n");
  });

  it("reads on as before against a host that sends no mark", async () => {
    const { read } = host(file("one\n", 4), file("two\n", 8));
    render(<RunConsole source={log} active read={read} />);
    await polls(1);
    expect(text()).toBe("one\ntwo\n");
  });
});

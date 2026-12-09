// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const copyText = vi.fn((_: string) => Promise.resolve());
vi.mock("../../lib/clipboard", () => ({ COPIED_MS: 1200, copyText: (text: string) => copyText(text) }));
vi.mock("../../lib/sounds", () => ({ playCue: () => {} }));

import { TurnDuration, TurnEnd, WatchingLine } from "./TurnEnd";
import { TooltipProvider, tooltipChunk, warmTooltips } from "../../components/ui/tooltip";
import { minuteAge, sinceWords } from "../../lib/duration";
import { computeAccessibleDescription } from "dom-accessibility-api";
import { PaneVisibilityContext } from "../../hooks/paneVisibility";
import { TurnStateContext, type TurnSession } from "../turnState";
import type { Block } from "../../lib/session";
import { TranscriptSessionContext } from "../transcriptSession";
import { ErrorRowView } from "./NoticeRow";
import { sessionStore } from "../../lib/tcserver/store";
import type { SessionMeta } from "../../lib/tcserver/types";

const agentMeta = (id: string, title: string): SessionMeta =>
  ({ id, parentId: "p", provider: "claude", model: "claude-sonnet-5-5", permission: "edits", title, cwd: "/repo",
    environmentId: "local", archived: false, status: "running", createdAt: 0 }) as unknown as SessionMeta;

afterEach(() => {
  cleanup();
  copyText.mockClear();
});

const settled = () =>
  render(
    <TurnDuration
      elapsedMs={124_000}
      done
      copyText="The answer."
      onSaveNote={() => {}}
      fromHarness="claude"
      onHandoff={() => {}}
      onSecondOpinion={() => {}}
    />,
  );

describe("TurnDuration", () => {
  it("a settled turn says what it took and nothing else", () => {
    const view = settled();
    const line = view.container.firstElementChild as HTMLElement;
    expect(line.textContent).toBe("Worked for 2m 4s");
    expect(line.textContent).not.toMatch(/\d:\d\d/);
    expect(line.textContent).not.toMatch(/[·•|]/);
  });

  it("its four actions are named and sit in the hover group", () => {
    const view = settled();
    const group = view.container.querySelector(".group-hover\\/turnend\\:opacity-100") as HTMLElement;
    for (const name of ["Copy response", "Save as note", "Hand off", "Second opinion"]) {
      const button = screen.getByRole("button", { name });
      expect(group.contains(button)).toBe(true);
    }
  });

  it("copy writes the turn's text", async () => {
    settled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy response" }));
    });
    expect(copyText).toHaveBeenCalledWith("The answer.");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("the live states speak StatusMark's words", () => {
    const working = render(<TurnDuration elapsedMs={12_000} live />);
    expect(working.container.textContent).toBe("Working12s");
    expect(working.container.querySelector('[data-state="working"]')).not.toBeNull();
    // It sits under the working line, which holds the one moving mark: a still dot, no spinner.
    expect(working.container.querySelector('[data-slot="spinner"]')).toBeNull();
    expect(working.container.querySelector('[data-slot="working-dot"]')).not.toBeNull();
    working.unmount();
    const waiting = render(<TurnDuration elapsedMs={12_000} live waiting />);
    expect(waiting.container.textContent).toBe("Needs you");
    waiting.unmount();
    const paused = render(<TurnDuration elapsedMs={63_000} live paused />);
    expect(paused.container.textContent).toBe("Pausedworked 1m 3s");
    expect(paused.container.querySelector('[data-state="paused"]')).not.toBeNull();
    // The word matches the age beside it: 13px, like the Stopped mark.
    expect(paused.container.querySelector('[data-state="paused"]')!.closest("[class*='text-[13px]']")).not.toBeNull();
  });
});

describe("TurnEnd of a paused turn", () => {
  it("says Paused with the frozen time, never Worked for, and no working line", () => {
    const user = { id: "u", role: "user" as const, text: "go", startedAt: 10, durationMs: 1000 };
    const state = { status: "paused", busy: false, frozenActiveElapsed: 63_000, blocks: [user] } as unknown as TurnSession;
    const { container } = render(
      <TurnStateContext.Provider value={state}>
        <TurnEnd
          turn={{ id: "t", index: 0, isLast: true, settled: false, blocks: [user], userBlock: user, durationMs: 1000, startedAt: 10 }}
          harnessOf={() => undefined}
          turnState={state}
        />
      </TurnStateContext.Provider>,
    );
    expect(container.textContent).not.toMatch(/Worked for/);
    expect(container.querySelector('[data-slot="turn-line"]')).toBeNull();
    expect(container.querySelector('[data-state="paused"]')).not.toBeNull();
  });
});

describe("TurnEnd of a queued turn", () => {
  it("draws no closing line and no working line before the turn ran: the strip says Queued", () => {
    const user = { id: "u", role: "user" as const, text: "go", startedAt: 10, durationMs: 1000 };
    const state = { status: "queued", busy: false, blocks: [user] } as unknown as TurnSession;
    const { container } = render(
      <TurnStateContext.Provider value={state}>
        <TurnEnd
          turn={{ id: "t", index: 0, isLast: true, settled: false, blocks: [user], userBlock: user, durationMs: 1000, startedAt: 10 }}
          harnessOf={() => undefined}
          turnState={state}
          liveState={false}
        />
      </TurnStateContext.Provider>,
    );
    expect(container.textContent).not.toMatch(/Worked for/);
    expect(container.querySelector('[data-slot="turn-line"]')).toBeNull();
  });

  it("where no strip says it (the fleet's agent detail), the live row says Queued, not Working", () => {
    const user = { id: "u", role: "user" as const, text: "go" };
    const state = { status: "queued", busy: false, blocks: [user] } as unknown as TurnSession;
    const { container } = render(
      <TurnStateContext.Provider value={state}>
        <TurnEnd
          turn={{ id: "t", index: 0, isLast: true, settled: false, blocks: [user], userBlock: user, durationMs: undefined, startedAt: undefined }}
          harnessOf={() => undefined}
          turnState={state}
        />
      </TurnStateContext.Provider>,
    );
    expect(container.querySelector('[data-state="queued"]')).not.toBeNull();
    expect(container.textContent).not.toMatch(/Working/);
  });
});

describe("TurnEnd's live state", () => {
  const user = { id: "u", role: "user" as const, text: "go" };
  const reply = { id: "a", role: "assistant" as const, text: "on it" };
  const state = { status: "running", busy: true, busySince: Date.now() - 5_000, blocks: [user, reply] } as unknown as TurnSession;
  const live = (liveState?: boolean) =>
    render(
      <TurnStateContext.Provider value={state}>
        <TurnEnd
          turn={{ id: "t", index: 0, isLast: true, settled: false, blocks: [user, reply], userBlock: user, durationMs: undefined, startedAt: undefined }}
          harnessOf={() => undefined}
          turnState={state}
          liveState={liveState}
        />
      </TurnStateContext.Provider>,
    );

  it("draws Working by default, for a surface with no strip (the fleet's detail)", () => {
    expect(live().container.querySelector('[data-state="working"]')).not.toBeNull();
  });

  it("draws only the working line where liveState is off: the timer above the composer runs instead", () => {
    const { container } = live(false);
    expect(container.querySelector('[data-state="working"]')).toBeNull();
    expect(container.querySelector('[data-slot="turn-line"] [role="status"]')?.getAttribute("aria-label")).toBe("Thinking");
    expect(container.textContent).not.toMatch(/\d+s/);
  });
});

describe("TurnEnd's lines through their changes, never remounted", () => {
  const user = { id: "u", role: "user" as const, text: "go" };
  const reply = { id: "a", role: "assistant" as const, text: "on it" };
  const turnOf = (blocks: Block[], settled: boolean) => ({ id: "t", index: 0, isLast: true, settled, blocks, userBlock: user, durationMs: settled ? 2_000 : undefined, startedAt: undefined });
  const draw = (session: TurnSession, settled = false) => (
    <TurnStateContext.Provider value={session}>
      <TurnEnd turn={turnOf(session.blocks as Block[], settled)} harnessOf={() => undefined} turnState={session} onOpenActivity={() => {}} />
    </TurnStateContext.Provider>
  );
  /** The live state's line (the fleet's agent detail), not the working line. */
  const liveLine = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[role="status"]')].find((el) => !el.closest('[data-slot="turn-line"]') && el.querySelector('[data-slot="status-mark"]'));

  it("keeps the live state's one line from working to waiting to paused, and folds it at the settle", () => {
    const running = { status: "running", busy: true, busySince: Date.now() - 5_000, blocks: [user, reply] } as unknown as TurnSession;
    const view = render(draw(running));
    const line = liveLine(view.container)!;
    const box = line.querySelector('[data-slot="status-glyph"]');
    expect(line.getAttribute("aria-label")).toBe("Working");
    const asking = { id: "b", role: "tool" as const, text: "Bash", tool: { callId: "b", name: "Bash", status: "pending", input: {} }, approval: { requestId: 1 } };
    view.rerender(draw({ ...running, blocks: [user, reply, asking] } as unknown as TurnSession));
    expect(liveLine(view.container)).toBe(line);
    expect(line.getAttribute("aria-label")).toBe("Needs you");
    view.rerender(draw({ ...running, status: "paused", busy: false } as unknown as TurnSession));
    expect(liveLine(view.container)).toBe(line);
    expect(line.getAttribute("aria-label")).toBe("Paused");
    // One glyph box through every state: the glyph cross-fades in it.
    expect(line.querySelector('[data-slot="status-glyph"]')).toBe(box);
    // The turn settles: the line folds on .collapsible-auto instead of unmounting.
    view.rerender(draw({ ...running, status: "idle", busy: false } as unknown as TurnSession, true));
    expect(line.isConnected).toBe(true);
    expect(line.closest(".collapsible-auto")).not.toBeNull();
  });

  it("opens and closes the Watching line in its fold, the same element each time", () => {
    const idle = { status: "idle", busy: false, blocks: [user, reply] } as unknown as TurnSession;
    const watching = { ...idle, status: "watching", background: { tasks: [{ id: "b1", label: "sleep 90 seconds", kind: "shell", startedAt: Date.now() }], agents: [], batch: null, watchingSince: Date.now() } } as unknown as TurnSession;
    const view = render(draw(idle, true));
    expect(view.container.textContent).not.toMatch(/Watching/);
    view.rerender(draw(watching, true));
    const line = view.container.querySelector('[data-state="watching"]')!.closest(".collapsible-auto")!;
    expect(line).not.toBeNull();
    view.rerender(draw(idle, true));
    expect(line.isConnected).toBe(true);
    view.rerender(draw(watching, true));
    expect(view.container.querySelector('[data-state="watching"]')!.closest(".collapsible-auto")).toBe(line);
  });
});

describe("TurnEnd of a watching thread", () => {
  // The fixture and render share a clock even when collection takes seconds.
  const now = Date.now();
  beforeEach(() => {
    vi.useFakeTimers({ now });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const user = { id: "u", role: "user" as const, text: "go" };
  const reply = { id: "a", role: "assistant" as const, text: "started it" };
  const settledTurn = { id: "t", index: 0, isLast: true, settled: true, blocks: [user, reply], userBlock: user, durationMs: 2_000, startedAt: 10 };
  const end = (state: TurnSession, liveState?: boolean, onOpenActivity?: () => void) =>
    render(
      <TurnStateContext.Provider value={state}>
        <TurnEnd turn={settledTurn} harnessOf={() => undefined} turnState={state} liveState={liveState} onOpenActivity={onOpenActivity} />
      </TurnStateContext.Provider>,
    );
  const watching = {
    status: "watching",
    busy: false,
    blocks: [user, reply],
    background: {
      tasks: [{ id: "b1", label: "sleep 90 seconds", kind: "shell", startedAt: now - 5 * 60_000 }],
      agents: [],
      batch: null,
      watchingSince: now - 5 * 60_000,
    },
  } as unknown as TurnSession;

  it("draws what it runs with its age as a live status row, never the word Watching, and no Worked for over it", () => {
    const first = end(watching);
    // The turn is over and the thread is not: "Worked for 2s" over "Running …, 5m" would read as finished.
    expect(first.container.textContent).not.toContain("Worked for");
    first.unmount();
    // At rest the closing line says what the turn took.
    const rest = end({ ...watching, status: "idle", background: null } as unknown as TurnSession);
    expect(rest.container.textContent).toMatch(/^Worked for 2s/);
    rest.unmount();
    const row = end(watching).container.querySelector('[role="status"]')!;
    expect(row.getAttribute("aria-label")).toBe("Running sleep 90 seconds");
    expect(row.querySelector('[data-state="watching"]')).not.toBeNull();
    // The line's lead stands where the state's word did, in its weight.
    expect(row.querySelector('[data-slot="status-word"]')?.textContent).toBe("Running");
    expect(row.querySelector('[data-slot="status-detail"]')?.textContent).toBe("sleep 90 seconds");
    expect(row.textContent).toMatch(/^Runningsleep 90 seconds5m( \d+s)?$/);
    expect(document.body.textContent).not.toContain("Watching");
  });

  it("reads an idle parent with a live subagent as watching, with no age", () => {
    const parent = { status: "idle", busy: false, blocks: [user, reply], background: { tasks: [], agents: ["c1"], watchingSince: null } } as unknown as TurnSession;
    const row = end(parent).container.querySelector('[role="status"]')!;
    expect(row.textContent).toBe("Waiting ona subagent");
  });

  it("names the one subagent it waits on by title, several by the first and a count", () => {
    sessionStore.injectPush({ push: "session", session: agentMeta("c1", "Review the perf pass") }, "local");
    const one = { status: "idle", busy: false, blocks: [user, reply], background: { tasks: [], agents: ["c1"], watchingSince: null } } as unknown as TurnSession;
    expect(end(one).container.querySelector('[role="status"]')!.getAttribute("aria-label")).toBe("Waiting on Review the perf pass");
    const three = { ...one, background: { tasks: [], agents: ["c1", "c2", "c3"], watchingSince: null } } as unknown as TurnSession;
    expect(end(three).container.querySelector('[role="status"]')!.textContent).toBe("Waiting onReview the perf passand 2 more");
    sessionStore.reset();
  });

  it("draws the watching line on a pane too, whose timer slot above the composer stays empty", () => {
    const row = end(watching, false).container.querySelector('[role="status"]')!;
    expect(row.textContent).toMatch(/^Runningsleep 90 seconds5m( \d+s)?$/);
    expect(row.querySelector("button")).toBeNull();
  });

  it("with onOpenActivity the line is a button that opens the Activity section", () => {
    const open = vi.fn();
    const row = end(watching, false, open).container.querySelector('[role="status"]')!;
    const button = row.querySelector("button")!;
    expect(button.textContent).toMatch(/^Runningsleep 90 seconds5m( \d+s)?$/);
    expect(button.getAttribute("aria-label")).toBe("Running sleep 90 seconds, open Activity");
    // A long subject truncates inside the button instead of pushing the age off the line.
    expect(button.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "shrink"]));
    expect(button.className.split(" ")).not.toContain("shrink-0");
    fireEvent.click(button);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("says the host's line, and in amber only that what it runs has gone quiet", () => {
    const quiet = {
      ...watching,
      busyWith: { line: "Running the phone build and 1 more", since: now - 45 * 60_000, item: "b1", quietSince: now - 11 * 60_000 },
    } as TurnSession;
    const row = end(quiet, false).container.querySelector('[role="status"]')!;
    expect(row.getAttribute("aria-label")).toBe("Running the phone build and 1 more, no output for 11m");
    const amber = row.querySelectorAll(".text-warning");
    expect(amber).toHaveLength(1);
    expect(amber[0].textContent).toBe(", no output for 11m");
    expect(row.textContent).toMatch(/^Runningthe phone buildand 1 more45m( \d+s)?, no output for 11m$/);
  });

  it("is never amber for being old: a run of 45 minutes that still prints is working", () => {
    const old = { ...watching, busyWith: { line: "Running the whole suite", since: now - 45 * 60_000, item: "b1" } } as TurnSession;
    expect(end(old, false).container.querySelector(".text-warning")).toBeNull();
  });

  it("says a command that never started with its lead in amber", () => {
    const unstarted = { ...watching, busyWith: { line: "Not started: read the run's final reply", since: now - 23 * 60_000, item: "b1", notStarted: true } } as TurnSession;
    const row = end(unstarted, false).container.querySelector('[role="status"]')!;
    const word = row.querySelector('[data-slot="status-word"]')!;
    expect(word.textContent).toBe("Not started:");
    expect(word.className).toContain("text-warning");
    expect(row.querySelector('[data-slot="status-detail"]')?.textContent).toBe("read the run's final reply");
  });

  it("says a never-printed item's quiet with in, not for", () => {
    const silent = { ...watching, busyWith: { line: "Running the build", since: now - 31 * 60_000, item: "b1", quietSince: now - 31 * 60_000, neverPrinted: true } } as TurnSession;
    expect(end(silent, false).container.querySelector('[data-slot="quiet-fact"]')?.textContent).toBe(", no output in 31m");
  });

  it("says a host one version back's step line without its clock, and no start it cannot place", () => {
    // That host wrote the step's start in its own zone and sent no instant; the watch's own start is not the step's.
    const older = { ...watching, busyWith: { line: "Gate running since 14:02" } } as TurnSession;
    const { container } = end(older, false, () => {});
    const row = container.querySelector('[role="status"]')!;
    expect(row.getAttribute("aria-label")).toBe("Gate running");
    expect(row.textContent).toBe("Gate running");
    expect(container.querySelector('[data-slot="line-age"]')).toBeNull();
    expect(row.querySelector("button")!.hasAttribute("aria-describedby")).toBe(false);
    expect(container.textContent).not.toContain("14:02");
  });

  it("draws none for an idle settled turn", () => {
    const idle = { status: "idle", busy: false, blocks: [user, reply] } as unknown as TurnSession;
    const { container } = end(idle);
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.textContent).toBe("Worked for 2s");
  });
});

/** The open tooltip's words, once it opens (the line's hidden description says the same, so never by text). */
const tipText = () =>
  waitFor(
    () => {
      const tip = document.querySelector('[data-slot="tooltip-content"]');
      expect(tip).not.toBeNull();
      return tip!.textContent;
    },
    { timeout: 1500 },
  );

describe("the Watching line's start, on hover", () => {
  afterEach(cleanup);
  it("says since when on his clock, 12-hour in the reader's zone, from the instant the host sent", async () => {
    await tooltipChunk.load();
    warmTooltips();
    const since = Date.now() - 80 * 60_000;
    const { container } = render(
      <TooltipProvider>
        <WatchingLine since={since} line="Gate running" />
      </TooltipProvider>,
    );
    const age = container.querySelector<HTMLElement>('[data-slot="line-age"]')!;
    expect(age.textContent).toBe(minuteAge(80 * 60_000));
    fireEvent.pointerEnter(age, { pointerType: "mouse" });
    fireEvent.mouseEnter(age);
    fireEvent.mouseMove(age);
    expect(await tipText()).toBe(sinceWords(since, Date.now()));
  });
});

describe("the Watching line's start, by keyboard and screen reader", () => {
  afterEach(cleanup);
  const since = Date.now() - 80 * 60_000;
  const draw = (onOpen?: () => void) =>
    render(
      <TooltipProvider>
        <WatchingLine since={since} line="Gate running" onOpen={onOpen} />
      </TooltipProvider>,
    );

  it("as a button: keyboard focus on the line shows the start, and the start is its accessible description", async () => {
    await tooltipChunk.load();
    warmTooltips();
    const { container } = draw(() => {});
    const button = container.querySelector<HTMLElement>('[role="status"] button')!;
    expect(button.getAttribute("aria-label")).toBe("Gate running, open Activity");
    expect(computeAccessibleDescription(button)).toBe(sinceWords(since, Date.now()));
    await act(async () => {
      button.focus();
      fireEvent.focus(button);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(await tipText()).toBe(sinceWords(since, Date.now()));
  });

  it("plain: the status line carries the same description, never read out inside the live region", () => {
    const { container } = draw();
    const row = container.querySelector<HTMLElement>('[role="status"]')!;
    expect(row.querySelector("button")).toBeNull();
    expect(computeAccessibleDescription(row)).toBe(sinceWords(since, Date.now()));
    expect(row.textContent).not.toContain("Since");
  });
});

describe("the Watching line's age", () => {
  // A whole second, so the clock's ticks land on the test's steps.
  const t = 1_700_000_000_000;
  beforeEach(() => {
    vi.useFakeTimers({ now: t });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const age = (c: HTMLElement) => c.querySelector('[role="status"] [aria-hidden="true"]:not([data-slot])')?.textContent;

  it("counts seconds for the first minute, then whole minutes, each turned on its second", () => {
    const young = render(<WatchingLine since={t - 15_000} line="Waiting on 3 subagents" />);
    expect(age(young.container)).toBe("15s");
    act(() => vi.advanceTimersByTime(1_000));
    expect(age(young.container)).toBe("16s");
    young.unmount();
    // Past a minute no second hand: the text holds still, and the minute turns when it is due, never a half minute late.
    const { container } = render(<WatchingLine since={Date.now() - (5 * 60_000 + 15_000)} line="Waiting on 3 subagents" />);
    expect(age(container)).toBe("5m");
    act(() => vi.advanceTimersByTime(44_000));
    expect(age(container)).toBe("5m");
    act(() => vi.advanceTimersByTime(1_000));
    expect(age(container)).toBe("6m");
  });

  it("says one fact of the thing's life after the age: the count, or when it last printed, muted; amber only when quiet", () => {
    const fact = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-slot="life-fact"], [data-slot="quiet-fact"]');
    const alive = render(<WatchingLine since={t - 42 * 60_000} line="Running the whole suite" life={{ lastOutputAt: t - 2_000, count: { done: 428, total: 1471 } }} />);
    expect(fact(alive.container)?.textContent).toBe(", 428 of 1471");
    expect(fact(alive.container)?.className ?? "").not.toContain("text-warning");
    expect(alive.container.querySelector('[role="status"]')?.getAttribute("aria-label")).toBe("Running the whole suite, 428 of 1471");
    alive.unmount();
    const slow = render(<WatchingLine since={t - 16 * 60_000} line="Building the phone app" life={{ lastOutputAt: t - 6 * 60_000, count: { done: 79, total: 94 } }} />);
    expect(fact(slow.container)?.textContent).toBe(", last output 6m ago");
    slow.unmount();
    const quiet = render(<WatchingLine since={t - 16 * 60_000} line="Building the phone app" life={{ lastOutputAt: t - 11 * 60_000, quietSince: t - 11 * 60_000 }} />);
    expect(fact(quiet.container)?.textContent).toBe(", no output for 11m");
    expect(fact(quiet.container)?.className).toContain("text-warning");
    quiet.unmount();
    // A wait on agents has no output the host sees: the line says nothing of one.
    const agents = render(<WatchingLine since={t - 5 * 60_000} line="Waiting on 3 subagents" life={{}} />);
    expect(fact(agents.container)).toBeNull();
  });

  it("parts the line from the age with a comma; with no age it takes none", () => {
    const { container, unmount } = render(<WatchingLine since={t - 60_000} line="Waiting on Review the perf pass" />);
    const mark = container.querySelector<HTMLElement>('[data-slot="status-mark"]')!;
    expect(mark.className).toContain("[&_[data-slot=status-detail]]:after:content-[',']");
    unmount();
    const bare = render(<WatchingLine since={null} line="Waiting on a subagent" />);
    expect(bare.container.querySelector<HTMLElement>('[data-slot="status-mark"]')!.className).not.toContain("content-[',']");
  });

  it("keeps the count of the rest whole: what the line names is cut first, and the comma goes after the count", () => {
    const { container } = render(<WatchingLine since={t - 22 * 60_000} line="Running the commit-tier gate and 2 more" onOpen={() => {}} />);
    const detail = container.querySelector<HTMLElement>('[data-slot="status-detail"]')!;
    const more = container.querySelector<HTMLElement>('[data-slot="status-more"]')!;
    expect(detail.textContent).toBe("the commit-tier gate");
    expect(detail.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
    expect(more.textContent).toBe("and 2 more");
    expect(more.className.split(" ")).toContain("shrink-0");
    // The mark shrinks, the count does not; the comma before the age stands after the count alone.
    expect(container.querySelector<HTMLElement>('[data-slot="status-mark"]')!.className).not.toContain("content-[',']");
    expect(more.className).toContain("after:content-[',']");
    expect(container.querySelector('[role="status"]')?.getAttribute("aria-label")).toBe("Running the commit-tier gate and 2 more");
  });

  it("holds still in a hidden pane", () => {
    const { container } = render(
      <PaneVisibilityContext.Provider value={false}>
        <WatchingLine since={t - 60_000} line="Waiting on a subagent" />
      </PaneVisibilityContext.Provider>,
    );
    const before = container.textContent;
    act(() => vi.advanceTimersByTime(5_000));
    expect(container.textContent).toBe(before);
  });
});

describe("TurnEnd of a stopped turn", () => {
  const user = { id: "u", role: "user" as const, text: "go", startedAt: 10, durationMs: 1_000 };
  const reply = { id: "a", role: "assistant" as const, text: "half an answer" };
  const stop = { id: "err:1", role: "system" as const, text: "Stopped", stopped: true };
  const blocks = [user, reply, stop];
  const state = { status: "idle", busy: false, blocks, thread: undefined } as unknown as TurnSession;
  const stoppedTurn = { id: "t", index: 0, isLast: true, settled: true, blocks, userBlock: user, durationMs: 1_000, startedAt: 10 };
  const view = () =>
    render(
      <TranscriptSessionContext.Provider value="s1">
        <TurnStateContext.Provider value={state}>
          <ErrorRowView block={stop} />
          <TurnEnd
            turn={stoppedTurn}
            harnessOf={() => "claude"}
            turnState={state}
            onSaveNote={() => {}}
            onHandoff={() => {}}
            onSecondOpinion={() => {}}
          />
        </TurnStateContext.Provider>
      </TranscriptSessionContext.Provider>,
    );

  it("closes on Stopped, said once, with no Worked for", () => {
    const { container } = view();
    expect(container.textContent).toBe("Stopped");
    expect(container.querySelectorAll('[data-state="stopped"]')).toHaveLength(1);
    expect(container.textContent).not.toMatch(/Worked/);
  });

  it("carries the four actions, reachable by keyboard focus", () => {
    const { container } = view();
    const group = container.querySelector(".group-hover\\/turnend\\:opacity-100") as HTMLElement;
    // Keyboard focus shows them at once and an open menu keeps them; a mouse
    // click that leaves Copy focused does not hold them on screen.
    expect(group.className).toContain("has-focus-visible:opacity-100");
    expect(group.className).toContain("has-aria-expanded:opacity-100");
    expect(group.className).not.toContain("focus-within:");
    // A pointer crossing the row does not flash them: hover waits, focus does not.
    expect(group.className).toContain("group-hover/turnend:delay-(--delay-hover)");
    expect(group.className).toContain("has-focus-visible:delay-(--dur-instant)");
    for (const name of ["Copy response", "Save as note", "Hand off", "Second opinion"]) {
      const button = screen.getByRole("button", { name });
      expect(group.contains(button)).toBe(true);
      button.focus();
      expect(document.activeElement).toBe(button);
    }
  });

  it("a completed turn keeps Worked for", () => {
    const done = { ...stoppedTurn, blocks: [user, reply] };
    const { container } = render(<TurnEnd turn={done} harnessOf={() => undefined} turnState={{ ...state, blocks: [user, reply] }} />);
    expect(container.textContent).toBe("Worked for 1s");
  });

  it("a stopped turn still open says Stopped once, on its closing line, at once: the stop row draws nothing", () => {
    const busy = { ...state, status: "running", busy: true } as unknown as TurnSession;
    const { container } = render(
      <TranscriptSessionContext.Provider value="s1">
        <TurnStateContext.Provider value={busy}>
          <ErrorRowView block={stop} />
          <TurnEnd turn={{ ...stoppedTurn, settled: false }} harnessOf={() => undefined} turnState={busy} liveState={false} />
        </TurnStateContext.Provider>
      </TranscriptSessionContext.Provider>,
    );
    expect(container.textContent).toBe("Stopped");
    expect(container.querySelectorAll('[data-state="stopped"]')).toHaveLength(1);
    expect(container.querySelector('[data-slot="turn-line"] [data-state="stopped"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="working-mark"]')).toBeNull();
  });
});

describe("TurnEnd while the turn waits on its agents", () => {
  const user = { id: "u", role: "user" as const, text: "go" };
  const reply = { id: "a", role: "assistant" as const, text: "Spawning the review." };
  const wait = (input: unknown) => ({
    id: "w",
    role: "tool" as const,
    text: "wait",
    tool: { callId: "w", name: "mcp__orchestrator__wait_for_agent", input, status: "running" },
  });
  const live = (blocks: unknown[]) => {
    const state = { status: "running", busy: true, busySince: Date.now() - 5_000, blocks } as unknown as TurnSession;
    const turn = { id: "t", index: 0, isLast: true, settled: false, blocks, userBlock: user, durationMs: undefined, startedAt: undefined };
    return render(
      <TurnStateContext.Provider value={state}>
        <TurnEnd turn={turn as never} harnessOf={() => undefined} turnState={state} liveState={false} />
      </TurnStateContext.Provider>,
    );
  };
  /** The working line's words, as its status names them. */
  const said = (c: HTMLElement) => c.querySelector('[data-slot="turn-line"] [role="status"]')?.getAttribute("aria-label");
  afterEach(() => sessionStore.reset());

  it("says Waiting on a subagent until the title lands, then names it", async () => {
    const view = live([user, reply, wait({ agentId: "c1" })]);
    expect(said(view.container)).toBe("Waiting on a subagent");
    await act(async () => {
      sessionStore.injectPush({ push: "session", session: agentMeta("c1", "Review the perf pass") }, "local");
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(said(view.container)).toBe("Waiting on Review the perf pass");
    // Drawn like a call: the verb muted, the agent's title the bright text on its line.
    expect(view.container.querySelector('[data-slot="turn-line"] [data-slot="working-text"] .text-foreground')?.textContent).toBe(
      "Review the perf pass",
    );
  });

  it("counts several agents", () => {
    const view = live([user, reply, wait({ agentIds: ["c1", "c2"] })]);
    expect(said(view.container)).toBe("Waiting on 2 subagents");
    expect(view.container.querySelector('[data-slot="turn-line"] [data-slot="working-text"] .text-foreground')?.textContent).toBe("2 subagents");
  });

  it("stops saying the wait once prose follows it", () => {
    const view = live([user, wait({ agentId: "c1" }), { id: "p", role: "assistant", text: "Meanwhile I read the docs." }]);
    expect(said(view.container)).toBe("Thinking");
  });
});

describe("SaveNoteButton", () => {
  it("reverts to Save as note on COPIED_MS, as Copy does", async () => {
    vi.useFakeTimers();
    try {
      const { SaveNoteButton } = await import("./TurnEnd");
      const onSave = vi.fn();
      render(<SaveNoteButton text="The answer" onSave={onSave} />);
      fireEvent.click(screen.getByRole("button", { name: "Save as note" }));
      expect(onSave).toHaveBeenCalledWith("The answer");
      expect(screen.getByRole("button", { name: "Saved to Notes" })).toBeTruthy();
      // The mocked clipboard's COPIED_MS is 1200: still saved just before it, back just after.
      act(() => vi.advanceTimersByTime(1199));
      expect(screen.getByRole("button", { name: "Saved to Notes" })).toBeTruthy();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByRole("button", { name: "Save as note" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

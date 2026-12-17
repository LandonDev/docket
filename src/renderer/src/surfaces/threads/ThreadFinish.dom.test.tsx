// @vitest-environment jsdom
/** A thread's expected time in its own strip above the composer (docs/agents/etas.md "What he sees"). */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ThreadEta } from "@server/shared/contract-eta";
import { afterWords, dueClock, etaWords } from "@shared/etaWords";
import { TooltipProvider } from "../../components/ui/tooltip";
import { registry } from "../../lib/connection/registry";
import { newSession, type Session } from "../../lib/session";
import { threadFinishChunk } from "../chunks";
import { FinishHover, ThreadFinish } from "./ThreadFinish";
import { WorkingStrip } from "./WorkingStrip";

// The strip's finish is a chunk of its own: in, as after the first thread that worked.
beforeAll(async () => void (await threadFinishChunk.load()));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const MIN = 60_000;
const eta = (now: number, minutes: number, more: Partial<ThreadEta> = {}): ThreadEta => ({ at: now + minutes * MIN, low: now + (minutes - 10) * MIN, high: now + (minutes + 30) * MIN, asOf: now, basis: { from: "history", samples: 40 }, ...more });
const session = (over: Partial<Session>): Session => ({ ...newSession("env-local"), ...over });
const finish = () => document.querySelector("[data-thread-finish]");
const settle = () => act(async () => void (await Promise.resolve()));

/** A host that answers `eta.get` with what the test holds, and counts the asks. */
function host(answer: { eta: ThreadEta | null } | Error | Promise<{ eta: ThreadEta | null }>) {
  const asks: unknown[] = [];
  const held = { answer };
  const opened = new Set<() => void>();
  vi.spyOn(registry, "link").mockReturnValue({
    request: (method: string, params: unknown) => {
      if (method !== "eta.get") return Promise.resolve(null);
      asks.push(params);
      return held.answer instanceof Error ? Promise.reject(held.answer) : Promise.resolve(held.answer);
    },
    onOpen: (listener: () => void) => {
      opened.add(listener);
      return () => opened.delete(listener);
    },
  } as never);
  /** The link opens a new session, as after a drop. */
  const reopen = () => act(() => opened.forEach((listener) => listener()));
  return { asks, held, reopen, listening: () => opened.size };
}

describe("the finish's words", () => {
  it("says Done and the time on this device's clock, the time in medium weight, in the foreground", () => {
    const now = new Date(2026, 11, 7, 15, 0).getTime();
    render(
      <TooltipProvider>
        <ThreadFinish eta={eta(now, 40)} now={now} />
      </TooltipProvider>,
    );
    expect(finish()!.textContent).toBe("Done about 3:40 PM");
    expect(finish()!.querySelector(".font-medium")?.textContent).toBe("3:40 PM");
    expect(finish()!.className).toContain("text-foreground");
    expect(finish()!.className).not.toContain("warning");
    expect(finish()!.hasAttribute("data-late")).toBe(false);
  });

  it("says the job's stage before the finish where it is not the build, and a weak forecast as a range with no about", () => {
    const now = new Date(2026, 11, 7, 15, 0).getTime();
    const draw = (job: ThreadEta["job"]) =>
      render(
        <TooltipProvider>
          <ThreadFinish eta={eta(now, 40, { job })} now={now} />
        </TooltipProvider>,
      );
    draw({ now: "review", by: "master", round: 2, rounds: 3, between: true });
    expect(finish()!.textContent).toBe("In review · Done about 3:40 PM");
    expect(finish()!.getAttribute("aria-description")).toMatch(/^In review by its master, round 2 of about 3\./);
    cleanup();
    draw({ now: "build" });
    expect(finish()!.textContent).toBe("Done about 3:40 PM");
    cleanup();
    draw({ now: "fixes", weak: true });
    expect(finish()!.textContent).toBe("Fixing · Done 3:30 to 4:10 PM");
    expect(finish()!.querySelector(".font-medium")?.textContent).toBe("3:30 to 4:10 PM");
    // The range is said once: the hover keeps what the time is from.
    expect(finish()!.getAttribute("aria-description")).not.toContain("Likely");
  });

  it("gives up words before the time in a line too narrow: Done about, then the stage, then a range for the one time", () => {
    const now = new Date(2026, 11, 7, 15, 0).getTime();
    // A line six wide a letter, in the room the test names: jsdom lays nothing out.
    let room = 0;
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return (this.textContent ?? "").length * 6;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => room);
    const draw = (width: number, more: Partial<ThreadEta>) => {
      cleanup();
      room = width;
      render(
        <TooltipProvider>
          <ThreadFinish eta={eta(now, 40, more)} now={now} />
        </TooltipProvider>,
      );
      return finish()!;
    };
    const review = { job: { now: "review" as const }, progress: undefined };
    expect(draw(180, review).textContent).toBe("In review · Done about 3:40 PM");
    expect(draw(179, review).textContent).toBe("In review · 3:40 PM");
    expect(draw(113, review).textContent).toBe("3:40 PM");
    // The hover still says the stage the line dropped.
    expect(finish()!.getAttribute("aria-description")).toMatch(/^In review\./);
    // A weak forecast keeps its range while it fits, and is the one time when even that does not: the hover says the range then.
    const weak = { job: { now: "fixes" as const, weak: true } };
    expect(draw(144, weak).textContent).toBe("Fixing · 3:30 to 4:10 PM");
    expect(draw(90, weak).textContent).toBe("3:30 to 4:10 PM");
    expect(finish()!.getAttribute("aria-description")).not.toContain("Likely");
    expect(draw(89, weak).textContent).toBe("3:40 PM");
    expect(finish()!.querySelector("[data-finish-time]")!.className).toContain("shrink-0");
    expect(finish()!.getAttribute("aria-description")).toContain("Likely 3:30 to 4:10 PM");
    // In no room at all the time is still whole: nothing is left to give.
    expect(draw(10, review).textContent).toBe("3:40 PM");
  });

  it("is the same ink when late, marked for whoever asks", () => {
    const now = new Date(2026, 11, 7, 15, 0).getTime();
    render(
      <TooltipProvider>
        <ThreadFinish eta={eta(now, 40, { slip: 20 * MIN })} now={now} />
      </TooltipProvider>,
    );
    expect(finish()!.hasAttribute("data-late")).toBe(true);
    expect(finish()!.className).toContain("text-foreground");
    // What the hover says is a screen reader's too.
    expect(finish()!.getAttribute("aria-description")).toMatch(/^20 min later than planned\. Likely 3:30 to 4:10 PM\. From 40 finished steps and threads like it, and its pace so far\.$/);
  });
});

describe("how far through it is", () => {
  const percent = () => document.querySelector("[data-finish-percent]");
  // 62% of an hour's expected work behind it, the clock running: each point is 36 s on.
  const progress = { worked: 2_232_000, total: 3_600_000, rate: 1 };

  it("says the whole percent after the time, muted, and counts on with the strip's clock between answers", async () => {
    vi.useFakeTimers();
    const now = new Date(2026, 11, 7, 15, 0).getTime();
    vi.setSystemTime(now);
    const h = host({ eta: eta(now, 40, { progress }) });
    render(<WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(finish()!.textContent).toBe("Done about 3:40 PM, 62%");
    expect(percent()!.className).toContain("text-muted-foreground");
    expect(finish()!.className).toContain("tabular-nums");
    await act(async () => void (await vi.advanceTimersByTimeAsync(36_000)));
    expect(percent()!.textContent).toBe(", 63%");
    // The next point came from the clock, not from another ask.
    expect(h.asks).toHaveLength(1);
  });

  it("says no percent when the host sends none, and none with a time whose moment has passed", async () => {
    const now = Date.now();
    host({ eta: eta(now, 40) });
    render(<WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    expect(finish()).not.toBeNull();
    expect(percent()).toBeNull();
    cleanup();
    host({ eta: eta(now, -15, { progress }) });
    render(<WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    expect(finish()).toBeNull();
    expect(percent()).toBeNull();
  });
});

describe("the hover's list", () => {
  const now = new Date(2026, 11, 7, 15, 0).getTime();
  const steps: ThreadEta["steps"] = [
    { name: "Write the rule", status: "in_progress", at: now + 20 * MIN },
    { name: "Tests", status: "pending", at: now + 35 * MIN },
  ];
  const review = { kind: "review" as const, status: "pending" as const, at: now + 50 * MIN, rounds: 2 };
  const landing = { kind: "landing" as const, status: "pending" as const, at: now + 60 * MIN };
  /** The grid's rows as [name, time]. */
  const rows = () => [...(document.querySelector("[data-finish-steps]")?.children ?? [])].map((row) => [...row.children].map((cell) => cell.textContent));
  const named = () => [...document.querySelectorAll("[data-finish-after]")].map((cell) => cell.textContent);

  it("ends the thread's own steps with its review and its landing, in afterWords' words, with their times", () => {
    render(<FinishHover eta={eta(now, 60, { steps, more: 3, after: [review, landing] })} now={now} />);
    expect(rows()).toEqual([
      ["Write the rule", dueClock(now + 20 * MIN, now)],
      ["Tests", dueClock(now + 35 * MIN, now)],
      [],
      [afterWords(review), dueClock(now + 50 * MIN, now)],
      [afterWords(landing), dueClock(now + 60 * MIN, now)],
    ]);
    expect(document.querySelector("[data-finish-steps]")!.children[2].textContent).toBe("and 3 more");
    expect(named()).toEqual(["Review, about 2 rounds", "Landing"]);
  });

  it("draws no review or landing whose time has passed", () => {
    render(<FinishHover eta={eta(now, 60, { steps, after: [{ ...review, at: now - 5 * MIN }, landing] })} now={now} />);
    expect(named()).toEqual(["Landing"]);
  });

  it("draws the review and the landing alone when the list has no step to draw", () => {
    render(<FinishHover eta={eta(now, 60, { after: [{ ...review, status: "in_progress", rounds: undefined }, landing] })} now={now} />);
    expect(rows()).toEqual([
      ["In review", dueClock(now + 50 * MIN, now)],
      ["Landing", dueClock(now + 60 * MIN, now)],
    ]);
  });

  it("is the list as before with no after, and nothing with neither", () => {
    render(<FinishHover eta={eta(now, 60, { steps })} now={now} />);
    expect(rows()).toEqual([
      ["Write the rule", dueClock(now + 20 * MIN, now)],
      ["Tests", dueClock(now + 35 * MIN, now)],
    ]);
    expect(named()).toEqual([]);
    cleanup();
    render(<FinishHover eta={eta(now, 60)} now={now} />);
    expect(document.querySelector("[data-finish-steps]")).toBeNull();
  });
});

describe("the strip above the composer", () => {
  it("asks the thread's host for its time while it works, and says it after the turn's time", async () => {
    const now = Date.now();
    const h = host({ eta: eta(now, 40) });
    render(<WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    expect(finish()).toBeNull();
    await settle();
    expect(h.asks).toEqual([{ sessionId: "t1" }]);
    expect(finish()!.textContent).toBe(`Done ${etaWords(now + 40 * MIN, Date.now())}`);
    // After the time, before Stop.
    const timer = document.querySelector("[role='timer']")!;
    // The time is a column of its own, in tabular figures: the finish starts on one edge whatever the time reads.
    expect(timer.className).toMatch(/\bmin-w-\[6\.75rem\]/);
    expect(timer.className).toContain("tabular-nums");
    // In a strip too narrow for all three the finish is what gives (its words before its time): the time and Stop keep their width.
    expect(timer.className).toContain("shrink-0");
    expect(finish()!.className).toMatch(/\bmin-w-0\b.*\boverflow-hidden\b/);
    expect(finish()!.className).not.toContain("shrink-0");
    expect(timer.compareDocumentPosition(finish()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(finish()!.compareDocumentPosition(document.querySelector("button")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("between turns with its job open, says the stage and the live finish where the turn's time stood; at rest with no job, no finish", async () => {
    const now = Date.now();
    const h = host({ eta: eta(now, 40, { job: { now: "review", by: "master", between: true } }) });
    const view = render(<WorkingStrip session={session({ id: "t1", status: "idle", masterId: "m" })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    expect(finish()!.textContent).toBe(`In review · Done ${etaWords(now + 40 * MIN, Date.now())}`);
    view.unmount();
    h.held.answer = { eta: eta(now, 40) };
    render(<WorkingStrip session={session({ id: "t2", status: "idle", masterId: "m" })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    expect(finish()).toBeNull();
  });

  it("says nothing for a time whose moment has passed with no new one: an estimate from before a sleep is no time", async () => {
    const now = Date.now();
    host({ eta: eta(now, -15) });
    render(<WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    expect(finish()).toBeNull();
  });

  it("says nothing when the host has no time or cannot answer, asks for a subagent in its own view as for a thread, and never for a master", async () => {
    const now = Date.now();
    const none = host({ eta: null });
    render(<WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    expect(none.asks).toHaveLength(1);
    expect(finish()).toBeNull();
    cleanup();
    const down = host(new Error("unknown method"));
    render(<WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    expect(down.asks).toHaveLength(1);
    expect(finish()).toBeNull();
    cleanup();
    // A subagent's own view says its finish and its percent as a thread's strip does, from the same ask.
    const sub = host({ eta: eta(now, 40, { progress: { worked: 30 * MIN, total: 50 * MIN, rate: 0 } }) });
    render(<WorkingStrip session={session({ id: "s1", parentId: "t1", status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    expect(sub.asks).toEqual([{ sessionId: "s1" }]);
    expect(finish()!.textContent).toMatch(/^Done about \d{1,2}:\d{2} [AP]M, 60%$/);
    cleanup();
    // A master's own turn is not its batch: its board's head says the finish.
    const master = host({ eta: eta(now, 40) });
    render(<WorkingStrip session={session({ id: "m1", isMaster: true, status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    expect(master.asks).toEqual([]);
    expect(finish()).toBeNull();
  });

  it("never shows a time from before for the turn that follows a pause, nor another host's: each stretch starts with nothing", async () => {
    const now = Date.now();
    const h = host({ eta: eta(now, 40) });
    const at = (over: Partial<Session>) => <WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000, ...over })} onStop={() => {}} onResume={() => {}} />;
    const view = render(at({}));
    await settle();
    expect(finish()).not.toBeNull();
    // Paused, then on again with the new answer held back: nothing is said until it lands.
    view.rerender(at({ status: "paused", frozenActiveElapsed: 90_000 }));
    let answer!: (value: { eta: ThreadEta | null }) => void;
    h.held.answer = new Promise((r) => (answer = r));
    view.rerender(at({}));
    await settle();
    expect(finish()).toBeNull();
    await act(async () => answer({ eta: eta(now, 75) }));
    expect(finish()!.textContent).toBe(`Done ${etaWords(now + 75 * MIN, Date.now())}`);
    // The same thread on another host, the strip still mounted: asked there, and the first host's time is drawn
    // in no frame, the one that hands the strip its new host included.
    h.held.answer = new Promise((r) => (answer = r));
    const before = h.asks.length;
    const seen: (string | null)[] = [];
    const watch = new MutationObserver(() => seen.push(finish()?.textContent ?? null));
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    view.rerender(at({ environmentId: "env-box" }));
    await settle();
    watch.disconnect();
    expect(finish()).toBeNull();
    expect(seen.filter(Boolean)).toEqual([]);
    expect(h.asks).toHaveLength(before + 1);
    // Unmounted: nothing is left listening to the link.
    view.unmount();
    expect(h.listening()).toBe(0);
  });

  it("drops its time and asks again when the link opens a new session, and takes no answer to the ask before it", async () => {
    const now = Date.now();
    const h = host({ eta: eta(now, 40) });
    const at = (tasks: number) => <WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000, tasks: { done: tasks, total: 4 } as Session["tasks"] })} onStop={() => {}} onResume={() => {}} />;
    const view = render(at(1));
    await settle();
    expect(finish()).not.toBeNull();
    // An ask is out (the tally moved) when the link drops and comes back: its answer is the old session's.
    let old!: (value: { eta: ThreadEta | null }) => void;
    h.held.answer = new Promise((r) => (old = r));
    view.rerender(at(2));
    await settle();
    expect(h.asks).toHaveLength(2);
    let fresh!: (value: { eta: ThreadEta | null }) => void;
    h.held.answer = new Promise((r) => (fresh = r));
    h.reopen();
    expect(finish()).toBeNull();
    expect(h.asks).toHaveLength(3);
    await act(async () => old({ eta: eta(now, 10) }));
    expect(finish()).toBeNull();
    await act(async () => fresh({ eta: eta(now, 90) }));
    expect(finish()!.textContent).toBe(`Done ${etaWords(now + 90 * MIN, Date.now())}`);
  });

  it("is its time and Stop alone when its part cannot be drawn: an extra that fails says nothing", async () => {
    const now = Date.now();
    vi.spyOn(registry, "link").mockReturnValue({ request: () => Promise.resolve({ eta: eta(now, 40) }) } as never);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000 })} onStop={() => {}} onResume={() => {}} />);
    await settle();
    quiet.mockRestore();
    expect(finish()).toBeNull();
    expect(document.querySelector("[role='timer']")).not.toBeNull();
    expect([...document.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Stop"]);
  });

  it("asks again each minute and when the task tally moves, and never for a thread that is paused, queued or waiting on him", async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const h = host({ eta: eta(now, 40) });
    const at = (over: Partial<Session>) => <WorkingStrip session={session({ id: "t1", status: "running", busySince: now - 92_000, ...over })} onStop={() => {}} onResume={() => {}} />;
    const view = render(at({ tasks: { done: 1, total: 4 } as Session["tasks"] }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(h.asks).toHaveLength(1);
    h.held.answer = { eta: eta(now, 55) };
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(h.asks).toHaveLength(2);
    expect(finish()!.textContent).toBe(`Done ${etaWords(now + 55 * MIN, Date.now())}`);
    view.rerender(at({ tasks: { done: 2, total: 4 } as Session["tasks"] }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(h.asks).toHaveLength(3);
    // Paused: its time is gone from the strip, and nothing more is asked.
    view.rerender(at({ status: "paused", frozenActiveElapsed: 90_000 }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(180_000)));
    expect(finish()).toBeNull();
    expect(h.asks).toHaveLength(3);
    for (const status of ["queued", "waiting"] as const) {
      view.rerender(at({ status }));
      await act(async () => void (await vi.advanceTimersByTimeAsync(120_000)));
      expect(finish()).toBeNull();
    }
    expect(h.asks).toHaveLength(3);
  });
});

it("keeps the clock and percent visible while finishing", () => {
  const now = Date.now();
  const forecast = eta(now, 20, { finishing: true, progress: { worked: 19, total: 20, rate: 0 } });
  render(<TooltipProvider><ThreadFinish now={now} eta={forecast} /></TooltipProvider>);
  expect(finish()?.textContent).toBe(`Finishing · ${dueClock(forecast.at, now)}, 95%`);
});

it("shows the renewable allowance separately when Persistent has no estimate", async () => {
  host({ eta: null });
  const active = session({ id: "p1", status: "running", harness: "codex", model: "codex:gpt-6.3-astra", modelSettings: { effort: "persistent" }, busySince: Date.now() - 92_000 });
  render(<WorkingStrip session={active} onStop={() => {}} onResume={() => {}} />);
  await settle();
  expect(finish()?.textContent).toBe("Estimating");
  expect(finish()?.getAttribute("aria-description")).toContain("renews every 12 hours");
});

it("refreshes a finishing strip after the grace period even when the tally stands still", async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const h = host({ eta: eta(now, 1, { finishing: true }) });
  render(<WorkingStrip session={session({ id: "closing", status: "running", busySince: now - 60_000 })} onStop={() => {}} onResume={() => {}} />);
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  h.held.answer = { eta: eta(now, 20, { finishing: true }) };
  await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
  expect(h.asks.length).toBe(2);
  expect(finish()?.textContent).toContain(dueClock(now + 20 * MIN, now));
});

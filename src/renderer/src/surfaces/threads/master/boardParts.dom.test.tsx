// @vitest-environment jsdom
/** The board's parts that are not thread rows: the head, the strip above the composer, a group's heading, a fold's line, and the need and limit rows. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MasterStatus } from "@server/shared/contract-batch";
import { resetTooltips, tooltipChunk, TooltipProvider, warmTooltips } from "../../../components/ui/tooltip";
import { FoldLine, GroupHeading, StatusHead, StatusStrip } from "./boardParts";
import { LimitRowView, NeedRow } from "./BoardRows";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * A ResizeObserver that answers when told. The suite's own stand-in (test/domSetup.ts) never calls back, so CutTip
 * would never measure; this one reports an element only on `resize(el)`, the layout jsdom never runs. Stubbed before
 * the first render because cutTip.tsx makes its one shared observer on first use and keeps it.
 */
const watched = new Map<Element, Set<FakeObserver>>();
class FakeObserver {
  constructor(private readonly tell: ResizeObserverCallback) {}
  observe(el: Element) {
    watched.set(el, (watched.get(el) ?? new Set()).add(this));
  }
  unobserve(el: Element) {
    watched.get(el)?.delete(this);
  }
  disconnect() {
    for (const set of watched.values()) set.delete(this);
  }
  takeRecords() {
    return [];
  }
  fire(el: Element) {
    this.tell([{ target: el } as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
}
vi.stubGlobal("ResizeObserver", FakeObserver);
const resize = (el: Element) => act(() => watched.get(el)?.forEach((o) => o.fire(el)));

const NOW = new Date(2026, 11, 6, 21, 42).getTime();
const MIN = 60_000;
const noop = () => {};

/** Written two minutes ago, and nothing moved since: fresh. */
const fresh = (line = "Four of nine have landed and the gate runs on the merged tree."): MasterStatus => ({ line, at: NOW - 2 * MIN, movedAt: null, stale: false });
/** Written 15 minutes ago, and the batch moved after it: past the ten-minute rule, so stale. */
const stale = (line = "Three threads run and the gate waits on them."): MasterStatus => ({ line, at: NOW - 15 * MIN, movedAt: NOW - 5 * MIN, stale: true });

const draw = (ui: React.ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>);
const head = () => document.querySelector("[data-status-head]") as HTMLElement;
const words = () => document.querySelector("[data-status-words]") as HTMLElement | null;
const age = () => document.querySelector("[data-status-age]") as HTMLElement | null;
const ask = () => document.querySelector("[data-ask]") as HTMLButtonElement | null;
const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);

/** jsdom lays nothing out, so every box measures 0 and nothing is ever cut; a cut sentence is one whose words are taller than their box. */
function cutWords(cut: boolean) {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return cut && this.hasAttribute("data-status-words") ? 66 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-status-words") ? 44 : 0;
  });
}

describe("the board's head", () => {
  it("clamps the master's words to two lines, and to one in a narrow head", () => {
    draw(<StatusHead status={fresh()} now={NOW} mode="threads" onMode={noop} />);
    expect(classes(words())).toEqual(expect.arrayContaining(["line-clamp-2", "@max-[32rem]/head:line-clamp-1"]));
    // The narrow rule is a container query on the head itself, so the head must be that container.
    expect(classes(head())).toContain("@container/head");
  });

  it("keeps a 140-character status whole in the DOM: only the clamp cuts it, never the text", () => {
    const long = "a".repeat(60) + " " + "b".repeat(79);
    expect(long).toHaveLength(140);
    draw(<StatusHead status={fresh(long)} now={NOW} mode="threads" onMode={noop} both />);
    expect(words()?.textContent).toBe(long);
  });

  it("says how old the status is, muted while it is fresh", () => {
    draw(<StatusHead status={fresh()} now={NOW} mode="threads" onMode={noop} onAsk={async () => {}} />);
    expect(age()?.textContent).toBe("Updated 2 min ago");
    expect(age()?.hasAttribute("data-stale")).toBe(false);
    expect(classes(age())).toContain("text-muted-foreground");
    expect(head().hasAttribute("data-stale")).toBe(false);
    // A fresh status needs no new one, so there is nothing to ask for.
    expect(ask()).toBeNull();
  });

  it("turns the age amber once the batch moved and the status is past ten minutes, and keeps the words", () => {
    draw(<StatusHead status={stale()} now={NOW} mode="threads" onMode={noop} />);
    expect(age()?.textContent).toBe("Updated 15 min ago");
    expect(age()?.getAttribute("data-stale")).toBe("true");
    expect(classes(age())).not.toContain("text-muted-foreground");
    expect(head().getAttribute("data-stale")).toBe("true");
    expect(words()?.textContent).toBe("Three threads run and the gate waits on them.");
  });

  it("offers Ask on a stale status only when the key may send, and spins it until the master answers", async () => {
    let answer: () => void = noop;
    const onAsk = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
    const { rerender } = draw(<StatusHead status={stale()} now={NOW} mode="threads" onMode={noop} />);
    // No onAsk: a key that may not send gets no button it cannot use.
    expect(ask()).toBeNull();
    rerender(
      <TooltipProvider>
        <StatusHead status={stale()} now={NOW} mode="threads" onMode={noop} onAsk={onAsk} />
      </TooltipProvider>,
    );
    const button = ask()!;
    expect(button.getAttribute("aria-label")).toBe("Ask for an update");
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.disabled).toBe(true);
    // A second press while the first is out sends nothing more.
    fireEvent.click(button);
    expect(onAsk).toHaveBeenCalledTimes(1);
    await act(async () => answer());
    expect(button.hasAttribute("aria-busy")).toBe(false);
    expect(button.disabled).toBe(false);
  });

  it("settles Ask even when the request fails, so the button is never left spinning", async () => {
    const onAsk = vi.fn(() => Promise.reject(new Error("The master's host is not connected")));
    draw(<StatusHead status={stale()} now={NOW} mode="threads" onMode={noop} onAsk={onAsk} />);
    await act(async () => void fireEvent.click(ask()!));
    expect(ask()!.hasAttribute("aria-busy")).toBe(false);
    expect(ask()!.disabled).toBe(false);
  });

  it("holds Ask while the master's host is away, its reason on the held wrapper", () => {
    const onAsk = vi.fn(async () => {});
    draw(<StatusHead status={stale()} now={NOW} mode="threads" onMode={noop} onAsk={onAsk} held="This Mac is not connected" />);
    const button = ask()!;
    expect(button.disabled).toBe(true);
    expect(button.closest("[data-held]")).not.toBeNull();
    fireEvent.click(button);
    expect(onAsk).not.toHaveBeenCalled();
  });

  it("shows the Threads and Timeline switch, and a press on the words opens the timeline", () => {
    const onMode = vi.fn();
    draw(<StatusHead status={fresh()} now={NOW} mode="threads" onMode={onMode} />);
    expect(screen.getByRole("tablist", { name: "Board view" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Threads" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Timeline" })).toBeTruthy();
    fireEvent.click(document.querySelector("[data-status-press]")!);
    expect(onMode).toHaveBeenCalledWith("timeline");
  });

  it("drops the switch and the press when the timeline already shows beside the rows", () => {
    draw(<StatusHead status={fresh()} now={NOW} mode="threads" onMode={noop} both />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(document.querySelector("[data-status-press]")).toBeNull();
    expect(words()?.textContent).toBe("Four of nine have landed and the gate runs on the merged tree.");
  });

  it("is bones before the board's first answer: no words, no age, no Ask", () => {
    draw(<StatusHead status={stale()} now={NOW} mode="threads" onMode={noop} onAsk={async () => {}} loaded={false} />);
    const region = document.querySelector("[data-region]") as HTMLElement;
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(region.hasAttribute("data-bones")).toBe(true);
    expect(document.body.textContent).not.toContain("Three threads run");
    expect(document.body.textContent).not.toContain("No status yet");
    expect(age()).toBeNull();
    expect(ask()).toBeNull();
  });

  it("says the batch could not be read, with Retry that spins until its read settles", async () => {
    let settle: () => void = noop;
    const onRetry = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)));
    draw(<StatusHead status={null} now={NOW} mode="threads" onMode={noop} failed onRetry={onRetry} />);
    const line = document.querySelector("[data-board-read-failed]") as HTMLElement;
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load the batch");
    // The failure takes the head's place: no switch beside it.
    expect(screen.queryByRole("tablist")).toBeNull();
    const retry = line.querySelector("button") as HTMLButtonElement;
    expect(retry.querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Retry");
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    await act(async () => settle());
    expect(retry.disabled).toBe(false);
  });

  it("says the batch could not be read without a Retry when there is nothing to retry with", () => {
    draw(<StatusHead status={null} now={NOW} mode="threads" onMode={noop} failed />);
    expect(document.querySelector("[data-board-read-failed] button")).toBeNull();
  });

  it("says No status yet, muted, with no age line, before the master has written one", () => {
    draw(<StatusHead status={null} now={NOW} mode="threads" onMode={noop} onAsk={async () => {}} />);
    expect(words()?.textContent).toBe("No status yet");
    expect(classes(words())).toContain("text-muted-foreground");
    expect(age()).toBeNull();
    // The switch still shows: the timeline may hold what happened before any status.
    expect(screen.getByRole("tablist", { name: "Board view" })).toBeTruthy();
  });

  it("treats an empty status line as no status at all", () => {
    draw(<StatusHead status={{ ...fresh(), line: "" }} now={NOW} mode="threads" onMode={noop} />);
    expect(words()?.textContent).toBe("No status yet");
    expect(age()).toBeNull();
  });
});

describe("the head's tooltip on cut words", () => {
  beforeEach(async () => {
    // The real tooltip, not the cold stand-in that renders its trigger alone, so an open tooltip shows in the DOM.
    await tooltipChunk.load();
    warmTooltips();
  });
  afterEach(() => resetTooltips());

  const long = "a".repeat(60) + " " + "b".repeat(79);
  const hover = (el: Element) => {
    fireEvent.pointerEnter(el, { pointerType: "mouse" });
    fireEvent.mouseEnter(el);
    fireEvent.mouseMove(el);
  };
  const tip = () => document.querySelector('[data-slot="tooltip-content"]');

  it("shows the whole sentence on hover when the clamp cut it", async () => {
    cutWords(true);
    draw(<StatusHead status={fresh(long)} now={NOW} mode="threads" onMode={noop} />);
    resize(document.querySelector("[data-status-press]")!);
    hover(document.querySelector("[data-status-press]")!);
    await waitFor(() => expect(tip()?.textContent).toBe(long), { timeout: 2000 });
  });

  it("shows no tooltip on words that fit, since it would say them twice", async () => {
    cutWords(false);
    draw(<StatusHead status={fresh("Short and whole.")} now={NOW} mode="threads" onMode={noop} />);
    resize(document.querySelector("[data-status-press]")!);
    hover(document.querySelector("[data-status-press]")!);
    // Past the tooltip's 300 ms delay: a tooltip that was going to open has opened.
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(tip()).toBeNull();
  });

  // In the wide board the words themselves are the tooltip's trigger: its handlers must reach their span.
  it("shows the whole sentence on hover in the wide board too", async () => {
    cutWords(true);
    draw(<StatusHead status={fresh(long)} now={NOW} mode="threads" onMode={noop} both />);
    resize(words()!);
    hover(words()!);
    await waitFor(() => expect(tip()?.textContent).toBe(long), { timeout: 1000 });
  });
});

describe("the strip above the composer", () => {
  it("is one line of status with its age when nothing needs him", () => {
    draw(<StatusStrip status={fresh()} needs="" now={NOW} onShow={noop} />);
    const strip = document.querySelector("[data-status-strip]") as HTMLElement;
    expect(strip.querySelector("[data-status-words]")?.textContent).toBe("Four of nine have landed and the gate runs on the merged tree.");
    // One line: truncated, never clamped to two.
    expect(classes(strip.querySelector("[data-status-words]"))).toContain("truncate");
    expect(strip.querySelector("[data-status-age]")?.textContent).toBe("Updated 2 min ago");
    expect(strip.querySelector("[data-strip-needs]")).toBeNull();
  });

  it("says what needs him under the status, led by the word Needs you", () => {
    draw(<StatusStrip status={stale()} needs="Approve the deploy" now={NOW} onShow={noop} />);
    const need = document.querySelector("[data-strip-needs]") as HTMLElement;
    expect(need.querySelector('[data-slot="status-word"]')?.textContent).toBe("Needs you");
    expect(need.textContent).toContain("Approve the deploy");
    expect(document.querySelector("[data-status-age]")?.getAttribute("data-stale")).toBe("true");
  });

  it("says No status yet over the needs line when the master has written no status", () => {
    draw(<StatusStrip status={null} needs="Approve the deploy" now={NOW} onShow={noop} />);
    expect(document.querySelector("[data-status-words]")?.textContent).toBe("No status yet");
    expect(document.querySelector("[data-status-age]")).toBeNull();
    expect(document.querySelector("[data-strip-needs]")?.textContent).toContain("Approve the deploy");
  });

  // The folded board's one way back: drawn with nothing to say, or the board could never be shown again.
  it("is drawn with neither a status nor a need, and still brings the board back", () => {
    const onShow = vi.fn();
    draw(<StatusStrip status={null} needs="" now={NOW} onShow={onShow} />);
    expect(document.querySelector("[data-status-words]")?.textContent).toBe("No status yet");
    fireEvent.click(screen.getByRole("button", { name: "Show the board" }));
    expect(onShow).toHaveBeenCalledTimes(1);
    cleanup();
    draw(<StatusStrip status={{ ...fresh(), line: "" }} needs="" now={NOW} onShow={noop} />);
    expect(document.querySelector("[data-status-words]")?.textContent).toBe("No status yet");
    expect(document.querySelector("[data-status-age]")).toBeNull();
  });

  it("brings the board back from a press on the strip or on its button", () => {
    const onShow = vi.fn();
    draw(<StatusStrip status={fresh()} needs="" now={NOW} onShow={onShow} />);
    fireEvent.click(document.querySelector("[data-strip-press]")!);
    fireEvent.click(screen.getByRole("button", { name: "Show the board" }));
    expect(onShow).toHaveBeenCalledTimes(2);
  });
});

describe("a group's heading and a fold's line", () => {
  it("a heading is the state's word once, a little shorter when it leads the list", () => {
    const { rerender } = draw(<GroupHeading label="Working" id="working" first />);
    const heading = screen.getByRole("heading", { name: "Working" });
    expect(heading.getAttribute("data-group-header")).toBe("working");
    expect(classes(heading)).toContain("h-7");
    rerender(
      <TooltipProvider>
        <GroupHeading label="Working" id="working" />
      </TooltipProvider>,
    );
    expect(classes(screen.getByRole("heading", { name: "Working" }))).toContain("h-8");
  });

  it("a heading with a press of its own keeps its name and its box, and shows the press on its hover or the keyboard's focus", () => {
    draw(<GroupHeading label="Working" id="working" action={<button type="button">End reviews and land</button>} />);
    // Named by its word alone: the press is its own control.
    const heading = screen.getByRole("heading", { name: "Working" });
    expect(heading.getAttribute("data-group-header")).toBe("working");
    expect(classes(heading)).toEqual(expect.arrayContaining(["h-8", "group"]));
    const action = heading.querySelector("[data-group-action]")!;
    expect(action.contains(screen.getByRole("button", { name: "End reviews and land" }))).toBe(true);
    // Hidden at rest, shown by the heading's hover and by focus-visible inside it: never by a click's focus.
    expect(classes(action)).toEqual(expect.arrayContaining(["opacity-0", "group-hover:opacity-100", "has-focus-visible:opacity-100"]));
    expect(classes(action).some((c) => c.includes("focus-within"))).toBe(false);
    // It takes no pointer until it shows: a click on the heading's bare end presses nothing.
    expect(classes(action)).toEqual(expect.arrayContaining(["pointer-events-none", "group-hover:pointer-events-auto"]));
  });

  it("a fold says what it holds, says whether it is open, and turns its chevron when it is", () => {
    const onToggle = vi.fn();
    const { rerender } = draw(<FoldLine label="64 earlier" open={false} onToggle={onToggle} name="done" />);
    const fold = screen.getByRole("button", { name: "64 earlier" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(fold.getAttribute("data-fold")).toBe("done");
    expect(classes(fold.querySelector("svg"))).not.toContain("rotate-90");
    fireEvent.click(fold);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(
      <TooltipProvider>
        <FoldLine label="64 earlier" open onToggle={onToggle} name="done" />
      </TooltipProvider>,
    );
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(classes(fold.querySelector("svg"))).toContain("rotate-90");
  });
});

describe("a thing the master raised for him", () => {
  const need = { id: "n1", title: "Approve the deploy", detail: "The gate passed on the merged tree" };
  const row = () => document.querySelector('[data-need="n1"]') as HTMLElement;

  it("is its title, its detail under it and how long ago it was raised", () => {
    draw(<NeedRow need={need} clock="14m" onReply={noop} onDismiss={noop} />);
    expect(row().querySelector("[data-row-title]")?.textContent).toBe("Approve the deploy");
    expect(row().querySelector("[data-need-detail]")?.textContent).toBe("The gate passed on the merged tree");
    expect(row().querySelector("[data-clock]")?.textContent).toBe("14m");
  });

  it("is its title's line alone when it has no detail", () => {
    draw(<NeedRow need={{ ...need, detail: undefined }} clock="14m" onReply={noop} />);
    expect(row().querySelector("[data-need-detail]")).toBeNull();
  });

  it("answers the master from a press on the row or Enter on it, each once, with no Reply button", () => {
    const onReply = vi.fn();
    draw(<NeedRow need={need} clock="14m" onReply={onReply} />);
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    fireEvent.click(row());
    expect(onReply).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(row(), { key: "Enter" });
    expect(onReply).toHaveBeenCalledTimes(2);
    // A key on something inside the row is not the row's.
    fireEvent.keyDown(row().querySelector("[data-row-title]")!, { key: "Enter" });
    expect(onReply).toHaveBeenCalledTimes(2);
  });

  it("clears the item by its id from Dismiss without answering it, and offers no Dismiss to a key that may not", () => {
    const onReply = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = draw(<NeedRow need={need} clock="14m" onReply={onReply} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledWith("n1");
    expect(onReply).not.toHaveBeenCalled();
    rerender(
      <TooltipProvider>
        <NeedRow need={need} clock="14m" onReply={onReply} />
      </TooltipProvider>,
    );
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });
});

describe("a model's limit", () => {
  const limit = { key: "opus", title: "Opus", detail: "3 threads wait until 11:40 PM" };
  const row = () => document.querySelector('[data-limit="opus"]') as HTMLElement;
  const fixButton = () => row().querySelector("[data-fix]") as HTMLButtonElement | null;

  it("is the model, what waits on it and until when, and how long it has held them", () => {
    draw(<LimitRowView limit={limit} clock="2h 5m" />);
    expect(row().querySelector("[data-row-title]")?.textContent).toBe("Opus");
    expect(row().textContent).toContain("3 threads wait until 11:40 PM");
    expect(row().querySelector("[data-clock]")?.textContent).toBe("2h 5m");
    // No press for a key that may not clear it.
    expect(fixButton()).toBeNull();
  });

  it("spins its one press until the request settles, and takes no second press meanwhile", async () => {
    let done: () => void = noop;
    const run = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
    draw(<LimitRowView limit={limit} clock="2h 5m" fix={{ label: "Resume all", run }} />);
    const button = fixButton()!;
    expect(button.querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Resume all");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(run).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.disabled).toBe(true);
    expect(button.querySelector('[data-slot="busy-label"]')?.hasAttribute("data-busy")).toBe(true);
    await act(async () => done());
    expect(button.hasAttribute("aria-busy")).toBe(false);
    expect(button.disabled).toBe(false);
  });

  it("holds the press while the master's host is away", () => {
    const run = vi.fn(async () => {});
    draw(<LimitRowView limit={limit} clock="2h 5m" fix={{ label: "Resume all", run }} held="This Mac is not connected" />);
    expect(fixButton()!.disabled).toBe(true);
    expect(fixButton()!.closest("[data-held]")).not.toBeNull();
    fireEvent.click(fixButton()!);
    expect(run).not.toHaveBeenCalled();
  });
});

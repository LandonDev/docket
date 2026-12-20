// @vitest-environment jsdom
/** The rows of the board's Updates section: one AccountRow an item of accountModel.ts. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { within, act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { clockForTest } from "../../../lib/turnClock";
import { AccountNow, AccountRow, type AccountPresses } from "./AccountRows";
import type { AccountItem } from "./accountModel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Sunday, December 6, 2026, 10:41 PM in America/Chicago (the suite runs with TZ set).
const AT = new Date(2026, 11, 6, 22, 41).getTime();
const noop = () => {};

const presses = (over: Partial<AccountPresses> = {}): AccountPresses => ({ onLines: noop, onMore: noop, onEarlier: noop, onOlder: noop, onRetry: noop, ...over });
const ui = (item: AccountItem, over: Partial<AccountPresses> = {}) => (
  <TooltipProvider>
    <AccountRow item={item} presses={presses(over)} />
  </TooltipProvider>
);
const draw = (item: AccountItem, over: Partial<AccountPresses> = {}) => render(ui(item, over));
const row = (kind: string) => document.querySelector(`[data-account="${kind}"]`) as HTMLElement;
const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);

const update = (unseen: boolean, at = AT): AccountItem => ({ kind: "update", key: "u1", at, text: "Offline reading is done: threads, notes and files open with no connection.", unseen });
const said = (over: Partial<Extract<AccountItem, { kind: "said" }>> = {}): AccountItem => ({ kind: "said", key: "s1", at: AT, who: "Inbox swipe", text: "Writing the swipe tests", mark: null, sessionId: "c1", ...over });

describe("an update", () => {
  it("is its time and the master's sentence", () => {
    draw(update(false));
    expect(row("update").querySelector("time")?.textContent).toBe("10:41 PM");
    expect(row("update").textContent).toContain("Offline reading is done");
  });

  it("unseen, reads in medium weight in the foreground and says Not seen yet to a screen reader", () => {
    draw(update(true));
    const words = row("update").querySelector("[class*='line-clamp-2']")!;
    expect(row("update").getAttribute("data-unseen")).toBe("true");
    expect(classes(words)).toEqual(expect.arrayContaining(["font-medium", "text-foreground"]));
    expect(row("update").querySelector(".sr-only")?.textContent).toBe("Not seen yet");
  });

  it("an update takes two lines, and a third only in a narrow pane, where a cut sentence could say the opposite (the grounded sweep, over R1-S13)", () => {
    draw(update(true));
    const words = row("update").querySelector<HTMLElement>("[class*='line-clamp-2']")!;
    expect(classes(words).filter((c) => c.includes("line-clamp"))).toEqual(["line-clamp-2", "@max-[32rem]:line-clamp-3"]);
  });

  it("is a stop the keyboard reaches only when sent there: tabIndex -1", () => {
    draw(update(true));
    expect(row("update").tabIndex).toBe(-1);
    row("update").focus();
    expect(document.activeElement).toBe(row("update"));
  });

  it("seen, reads in the regular weight, muted, and says nothing more", () => {
    draw(update(false));
    const words = row("update").querySelector("[class*='line-clamp-2']")!;
    expect(row("update").hasAttribute("data-unseen")).toBe(false);
    expect(classes(words)).not.toContain("font-medium");
    expect(classes(words)).toContain("text-muted-foreground");
    expect(row("update").querySelector(".sr-only")).toBeNull();
  });

  it("an unseen update's row is watched with its time while drawn, and the watch stops when it leaves", () => {
    const stop = vi.fn();
    const watch = vi.fn((_el: Element, _at: number) => stop);
    const { unmount } = draw(update(true), { watch });
    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch.mock.calls[0][0]).toBe(row("update"));
    expect(watch.mock.calls[0][1]).toBe(AT);
    expect(stop).not.toHaveBeenCalled();
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("an update he has seen is never watched, and one that becomes seen stops its watch", () => {
    const stop = vi.fn();
    const watch = vi.fn((_el: Element, _at: number) => stop);
    const { rerender } = draw(update(false), { watch });
    expect(watch).not.toHaveBeenCalled();
    rerender(ui(update(true), { watch }));
    expect(watch).toHaveBeenCalledTimes(1);
    rerender(ui(update(false), { watch }));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledTimes(1);
  });

  it("a thread line and his message are never watched", () => {
    const watch = vi.fn(() => noop);
    draw(said(), { watch });
    cleanup();
    draw({ kind: "you", key: "y1", at: AT, text: "Ship the inbox first", seq: 812 }, { watch, onJump: noop });
    expect(watch).not.toHaveBeenCalled();
  });
});

describe("a thread line", () => {
  it("with a who names its thread in a column of its own, in medium weight, then its words, muted, on their own edge", () => {
    draw(said(), { onOpen: noop });
    const who = row("said").querySelector("[data-said-who]")!;
    const text = row("said").querySelector("[data-said-text]")!;
    expect(who.textContent).toBe("Inbox swipe");
    expect(text.textContent).toBe("Writing the swipe tests");
    expect(row("said").textContent).toBe("10:41 PMInbox swipeWriting the swipe tests");
    expect(classes(who)).toEqual(expect.arrayContaining(["font-medium", "text-foreground", "truncate", "min-w-0"]));
    expect(classes(who)).not.toContain("pe-1");
    expect(classes(text)).toContain("text-muted-foreground");
    expect(classes(text)).not.toContain("font-medium");
    // The name's column: 132px between the time and the words, the name over its words in a pane under 32rem.
    const grid = who.parentElement!;
    expect(grid.firstElementChild).toBe(who);
    expect(grid.lastElementChild!.contains(text)).toBe(true);
    expect(classes(grid)).toEqual(expect.arrayContaining(["grid", "grid-cols-[132px_minmax(0,1fr)]", "@max-[32rem]:grid-cols-1", "min-w-0"]));
    // After the time column, as every timed row of the section.
    expect(row("said").firstElementChild!.tagName).toBe("TIME");
    expect(row("said").firstElementChild!.nextElementSibling).toBe(grid);
    expect(row("said").hasAttribute("data-mark")).toBe(false);
  });

  it("with no who keeps the name's column, empty: its words start where every thread's do, and the column goes where names stack", () => {
    draw(said({ who: "" }));
    expect(row("said").querySelector("[data-said-who]")).toBeNull();
    const text = row("said").querySelector("[data-said-text]")!;
    expect(text.textContent).toBe("Writing the swipe tests");
    const line = row("said").firstElementChild!.nextElementSibling!;
    expect(classes(line)).toEqual(expect.arrayContaining(["grid-cols-[132px_minmax(0,1fr)]", "@max-[32rem]:grid-cols-1"]));
    const blank = line.firstElementChild!;
    expect(blank.textContent).toBe("");
    expect(blank.getAttribute("aria-hidden")).toBe("true");
    expect(classes(blank)).toContain("@max-[32rem]:hidden");
    expect(line.lastElementChild!.contains(text)).toBe(true);
  });

  it("with a mark and no who stands the glyph in the name's column and the words in theirs; under 32rem the glyph leads the words", () => {
    draw(said({ who: "", text: "Outbox is done and merged", mark: "done" }));
    const line = row("said").firstElementChild!.nextElementSibling!;
    expect(classes(line)).toEqual(expect.arrayContaining(["grid-cols-[132px_minmax(0,1fr)]", "@max-[32rem]:grid-cols-[auto_minmax(0,1fr)]", "@max-[32rem]:gap-x-1"]));
    const glyph = line.firstElementChild!;
    expect(glyph.hasAttribute("data-said-mark")).toBe(true);
    expect(glyph.querySelector("svg")).not.toBeNull();
    // The glyph once, and not in the words' cell.
    expect(row("said").querySelectorAll("svg")).toHaveLength(1);
    expect(line.lastElementChild!.querySelector("svg")).toBeNull();
    expect(line.lastElementChild!.contains(row("said").querySelector("[data-said-text]"))).toBe(true);
  });

  it("is whole on two lines at every width, never one cut line; so is his message", () => {
    draw(said());
    const words = classes(row("said").querySelector("[data-said-text]"));
    expect(words).toEqual(expect.arrayContaining(["line-clamp-2", "min-w-0"]));
    expect(words).not.toContain("truncate");
    cleanup();
    draw({ kind: "you", key: "y1", at: AT, text: "Ship the inbox first" });
    const his = classes(row("you").querySelector("[data-said-text]"));
    expect(his).toEqual(expect.arrayContaining(["line-clamp-2", "min-w-0"]));
    expect(his).not.toContain("truncate");
  });

  it("with a mark is one sentence with the mark's glyph", () => {
    draw(said({ who: "", text: "Outbox is done and merged", mark: "done" }));
    expect(row("said").getAttribute("data-mark")).toBe("done");
    expect(row("said").querySelector("svg")).not.toBeNull();
    expect(row("said").textContent).toBe("10:41 PMOutbox is done and merged");
    // The glyph leads the words on their line.
    expect(row("said").querySelector("[data-said-text]")!.parentElement!.parentElement!.contains(row("said").querySelector("svg"))).toBe(true);
    cleanup();
    // A failure's words read in the foreground beside the red mark; a name, if any, keeps its column.
    draw(said({ text: "Tests failed twice", mark: "failed" }));
    const text = row("said").querySelector("[data-said-text]")!;
    expect(classes(text)).toContain("text-foreground");
    expect(classes(text)).not.toContain("text-muted-foreground");
    expect(row("said").querySelector("[data-said-who]")!.textContent).toBe("Inbox swipe");
    expect(row("said").querySelector("[data-said-who]")!.compareDocumentPosition(row("said").querySelector("[data-slot='status-mark']")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens its thread on a press when opens allows it", () => {
    const onOpen = vi.fn();
    draw(said(), { onOpen, opens: (id) => id === "c1" });
    expect(row("said").tagName).toBe("BUTTON");
    fireEvent.click(row("said"));
    expect(onOpen).toHaveBeenCalledWith("c1", undefined);
  });

  it("opens its thread at the moment of the line where the thread has a row for it, and as it stands for a fact with none", () => {
    const onOpen = vi.fn();
    draw(said({ seq: 77 }), { onOpen, opens: () => true });
    fireEvent.click(row("said"));
    expect(onOpen).toHaveBeenLastCalledWith("c1", 77);
    cleanup();
    // A landing has no row of the thread's to go to: the thread opens as it stands.
    draw(said({ who: "", text: "Outbox is done and merged", mark: "done" }), { onOpen, opens: () => true });
    fireEvent.click(row("said"));
    expect(onOpen).toHaveBeenLastCalledWith("c1", undefined);
  });

  it("is plain text when opens refuses its thread, when there is no onOpen, and when it names no thread", () => {
    const onOpen = vi.fn();
    draw(said(), { onOpen, opens: () => false });
    expect(row("said").tagName).toBe("DIV");
    fireEvent.click(row("said"));
    expect(onOpen).not.toHaveBeenCalled();
    cleanup();
    draw(said());
    expect(row("said").tagName).toBe("DIV");
    cleanup();
    draw(said({ sessionId: undefined }), { onOpen });
    expect(row("said").tagName).toBe("DIV");
  });
});

describe("his message", () => {
  it("with a seq is a press named by its time and words that lands on it in the chat", () => {
    const onJump = vi.fn();
    draw({ kind: "you", key: "y1", at: AT, text: "Ship the inbox first", seq: 812 }, { onJump });
    const press = screen.getByRole("button", { name: "Go to your message of 10:41 PM: Ship the inbox first" });
    expect(press).toBe(row("you"));
    fireEvent.click(press);
    expect(onJump).toHaveBeenCalledWith(812);
  });

  it("without a seq is plain text: You in the foreground, his words muted", () => {
    const onJump = vi.fn();
    draw({ kind: "you", key: "y1", at: AT, text: "Ship the inbox first" }, { onJump });
    expect(row("you").tagName).toBe("DIV");
    expect(screen.queryByRole("button")).toBeNull();
    expect(row("you").textContent).toBe("10:41 PMYouShip the inbox first");
    const who = row("you").querySelector("[data-said-who]")!;
    const text = row("you").querySelector("[data-said-text]")!;
    expect(who.textContent).toBe("You");
    expect(text.textContent).toBe("Ship the inbox first");
    expect(classes(who)).toEqual(expect.arrayContaining(["font-medium", "text-foreground"]));
    expect(classes(text)).toContain("text-muted-foreground");
    // In the same name column a thread's line keeps, so "You" stands on the thread names' edge.
    expect(who.parentElement).toBe(text.parentElement);
    expect(classes(who.parentElement)).toEqual(expect.arrayContaining(["grid-cols-[132px_minmax(0,1fr)]", "@max-[32rem]:grid-cols-1"]));
  });

  it("as a press keeps the name column, and its name says the words once", () => {
    draw({ kind: "you", key: "y1", at: AT, text: "Ship the inbox first", seq: 812 }, { onJump: noop });
    expect(row("you").querySelector("[data-said-who]")!.textContent).toBe("You");
    expect(row("you").querySelector("[data-said-text]")!.textContent).toBe("Ship the inbox first");
    expect(row("you").getAttribute("aria-label")).toBe("Go to your message of 10:41 PM: Ship the inbox first");
  });
});

describe("the rule", () => {
  const rule = (lookedAt: number, day = "", never = lookedAt === 0): AccountItem => ({ kind: "rule", key: "rule", lookedAt, never, newest: AT + 60_000, day });
  /** The rule's words: its first child, unless that is the hairline. */
  const words = () => {
    const first = row("rule").firstElementChild!;
    return first.hasAttribute("aria-hidden") ? null : first.textContent;
  };

  it("says when he last looked today", () => {
    draw(rule(AT));
    expect(words()).toBe("You last looked at 10:41 PM");
  });

  it("says yesterday, or the day, of a look before today", () => {
    draw(rule(AT, "yesterday"));
    expect(words()).toBe("You last looked yesterday at 10:41 PM");
    cleanup();
    draw(rule(new Date(2026, 11, 4, 22, 41).getTime(), "Fri, Dec 4"));
    expect(words()).toBe("You last looked Fri, Dec 4 at 10:41 PM");
  });

  it("says New to you when he never looked", () => {
    draw(rule(0, "", true));
    expect(words()).toBe("New to you");
  });

  it("says nothing after a look that did not reach what stands above it: the hairline and Mark seen alone", () => {
    draw(rule(0, "", false), { onMarkSeen: () => Promise.resolve() });
    expect(words()).toBeNull();
    expect(row("rule").textContent).toBe("Mark seen");
    expect(row("rule").querySelector("[aria-hidden].h-px")).toBeTruthy();
  });

  it("Mark seen is held while the master's host is out of reach, in the link's words, and a press sends nothing (R1-S12)", () => {
    const onMarkSeen = vi.fn(() => Promise.resolve());
    draw(rule(AT), { onMarkSeen, held: "The box is offline" });
    const button = row("rule").querySelector("[data-mark-seen]") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.closest("[data-held]")).toBeTruthy();
    fireEvent.click(button);
    expect(onMarkSeen).not.toHaveBeenCalled();
  });

  it("Mark seen marks up to the newest update and is busy until the host answers", async () => {
    let answer: () => void = noop;
    const onMarkSeen = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
    draw(rule(AT), { onMarkSeen });
    const button = row("rule").querySelector("[data-mark-seen]") as HTMLButtonElement;
    fireEvent.click(button);
    expect(onMarkSeen).toHaveBeenCalledWith(AT + 60_000);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    // A second press while the first is out sends nothing more.
    fireEvent.click(button);
    expect(onMarkSeen).toHaveBeenCalledTimes(1);
    await act(async () => answer());
    expect(button.disabled).toBe(false);
    expect(button.hasAttribute("aria-busy")).toBe(false);
  });

  it("Mark seen refused is pressable again", async () => {
    let refuse: () => void = noop;
    const onMarkSeen = vi.fn(() => new Promise<void>((_resolve, reject) => (refuse = () => reject(new Error("The master's host is not connected")))));
    draw(rule(AT), { onMarkSeen });
    const button = row("rule").querySelector("[data-mark-seen]") as HTMLButtonElement;
    fireEvent.click(button);
    await act(async () => refuse());
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onMarkSeen).toHaveBeenCalledTimes(2);
  });

  it("gives its element to ruleRef while drawn, and calls the answer when it leaves", () => {
    const stop = vi.fn();
    const ruleRef = vi.fn((_el: Element) => stop);
    const { unmount } = draw(rule(AT), { ruleRef });
    expect(ruleRef).toHaveBeenCalledTimes(1);
    expect(ruleRef.mock.calls[0][0]).toBe(row("rule"));
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("its words give way to Mark seen in a narrow pane: they truncate, the press keeps its width, its spinner before the word", () => {
    draw(rule(AT, "Fri, Dec 4"), { onMarkSeen: () => Promise.resolve() });
    expect(classes(row("rule").querySelector("span"))).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
    const press = row("rule").querySelector("[data-mark-seen]")!;
    expect(classes(press)).toContain("shrink-0");
    expect(classes(press.querySelector('[data-slot="busy-label"] > span'))).toContain("justify-end");
  });

  it("has no Mark seen for a key that may only read", () => {
    draw(rule(AT));
    expect(row("rule").querySelector("[data-mark-seen]")).toBeNull();
  });

  describe("Summarize", () => {
    const offered = (over: Partial<Extract<AccountItem, { kind: "rule" }>> = {}): AccountItem => ({ ...(rule(AT) as Extract<AccountItem, { kind: "rule" }>), summarize: true, ...over });
    const press = () => row("rule").querySelector("[data-summarize]") as HTMLButtonElement | null;

    it("is held with Mark seen while the master's host is out of reach, in the link's words, and a press sends nothing", () => {
      const onSummarize = vi.fn(() => Promise.resolve());
      draw(offered(), { onSummarize, onMarkSeen: () => Promise.resolve(), held: "The box is offline" });
      const button = press()!;
      expect(button.disabled).toBe(true);
      expect(button.closest("[data-held]")).toBeTruthy();
      // Held, not busy: no order is out.
      expect(button.hasAttribute("aria-busy")).toBe(false);
      fireEvent.click(button);
      expect(onSummarize).not.toHaveBeenCalled();
    });

    it("stands while the rule offers it and the press is handed, before Mark seen", () => {
      draw(offered(), { onSummarize: () => Promise.resolve(), onMarkSeen: () => Promise.resolve() });
      const button = press()!;
      expect(button.querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Summarize");
      expect(button.disabled).toBe(false);
      expect(button.hasAttribute("aria-busy")).toBe(false);
      expect(button.compareDocumentPosition(row("rule").querySelector("[data-mark-seen]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("is absent when the rule does not offer it, and without the press", () => {
      draw(rule(AT), { onSummarize: () => Promise.resolve() });
      expect(press()).toBeNull();
      cleanup();
      draw(offered({ summarize: false }), { onSummarize: () => Promise.resolve() });
      expect(press()).toBeNull();
      cleanup();
      draw(offered(), { onMarkSeen: () => Promise.resolve() });
      expect(press()).toBeNull();
      expect(row("rule").querySelector("[data-mark-seen]")).not.toBeNull();
    });

    it("is busy from the press until the host takes it, and sends once", async () => {
      let answer: () => void = noop;
      const onSummarize = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
      draw(offered(), { onSummarize });
      const button = press()!;
      fireEvent.click(button);
      expect(onSummarize).toHaveBeenCalledTimes(1);
      expect(button.disabled).toBe(true);
      expect(button.getAttribute("aria-busy")).toBe("true");
      fireEvent.click(button);
      expect(onSummarize).toHaveBeenCalledTimes(1);
      await act(async () => answer());
      expect(button.disabled).toBe(false);
      expect(button.hasAttribute("aria-busy")).toBe(false);
    });

    it("is busy while the master writes, and presses nothing", () => {
      const onSummarize = vi.fn(() => Promise.resolve());
      const { rerender } = draw(offered({ summarizing: true }), { onSummarize });
      expect(press()!.disabled).toBe(true);
      expect(press()!.getAttribute("aria-busy")).toBe("true");
      fireEvent.click(press()!);
      expect(onSummarize).not.toHaveBeenCalled();
      // Written: pressable again.
      rerender(ui(offered(), { onSummarize }));
      expect(press()!.disabled).toBe(false);
      expect(press()!.hasAttribute("aria-busy")).toBe(false);
    });

    it("refused, is pressable again", async () => {
      let refuse: () => void = noop;
      const onSummarize = vi.fn(() => new Promise<void>((_resolve, reject) => (refuse = () => reject(new Error("The master is paused")))));
      draw(offered(), { onSummarize });
      fireEvent.click(press()!);
      expect(press()!.disabled).toBe(true);
      await act(async () => refuse());
      expect(press()!.disabled).toBe(false);
      fireEvent.click(press()!);
      expect(onSummarize).toHaveBeenCalledTimes(2);
    });
  });
});

describe("a summary among the updates", () => {
  const summary = (unseen: boolean, over: Partial<Extract<AccountItem, { kind: "update" }>> = {}): AccountItem => ({ ...(update(unseen) as Extract<AccountItem, { kind: "update" }>), summary: true, ...over });
  const label = () => row("update").querySelector("[data-summary]");

  it("says Summary under its time, in the time column, quiet; its sentence keeps the updates' edge, whole", () => {
    draw(summary(true));
    const mark = label()!;
    expect(mark.textContent).toBe("Summary");
    // In the time column, under the time, on its left edge.
    const cell = mark.parentElement!;
    expect(cell.firstElementChild!.tagName).toBe("TIME");
    expect(cell.lastElementChild).toBe(mark);
    expect(cell).toBe(row("update").firstElementChild);
    expect(classes(cell)).toEqual(expect.arrayContaining(["flex", "flex-col", "min-w-0"]));
    expect(classes(mark)).toEqual(expect.arrayContaining(["text-xs", "leading-4", "text-muted-foreground"]));
    // The sentence is the update's words alone, in its one weight and the same clamp as any update.
    const words = row("update").querySelector("[class*='line-clamp-2']")!;
    expect(words.textContent).toBe("Offline reading is done: threads, notes and files open with no connection.");
    expect(words.contains(mark)).toBe(false);
    expect(classes(words)).toEqual(expect.arrayContaining(["line-clamp-2", "@max-[32rem]:line-clamp-3", "font-medium", "text-foreground"]));
  });

  it("seen, its mark is the same quiet word; its sentence muted as any seen update", () => {
    draw(summary(false));
    expect(classes(label())).toEqual(expect.arrayContaining(["text-muted-foreground"]));
    expect(classes(label())).not.toContain("font-medium");
    const words = row("update").querySelector("[class*='line-clamp-2']")!;
    expect(classes(words)).toContain("text-muted-foreground");
    expect(words.textContent).toBe("Offline reading is done: threads, notes and files open with no connection.");
  });

  it("names itself a summary as a press, seen and unseen", () => {
    draw(summary(false, { seq: 912 }), { onUpdate: noop });
    expect(screen.getByRole("button", { name: "Go to the summary of 10:41 PM: Offline reading is done: threads, notes and files open with no connection." })).toBe(row("update"));
    cleanup();
    draw(summary(true, { seq: 912 }), { onUpdate: noop });
    expect(row("update").getAttribute("aria-label")).toBe("Go to the summary of 10:41 PM, not seen yet: Offline reading is done: threads, notes and files open with no connection.");
  });

  it("an update that is no summary says nothing of one", () => {
    draw(update(true));
    expect(label()).toBeNull();
    expect(row("update").textContent).not.toContain("Summary");
    // Its time column holds the time alone.
    expect(row("update").firstElementChild!.children).toHaveLength(1);
  });
});

describe("the section's heading", () => {
  it("is a toggle for the threads' lines: one name, pressed while they show, and its press calls onLines", () => {
    const onLines = vi.fn();
    const { rerender } = draw({ kind: "head", key: "head", lines: false, messages: true }, { onLines });
    const heading = screen.getByRole("heading", { name: "Updates" });
    expect(heading.getAttribute("data-group-header")).toBe("updates");
    const toggle = heading.querySelector("[data-thread-lines]") as HTMLButtonElement;
    const name = toggle.textContent;
    expect(name).toMatch(/thread lines$/i);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(onLines).toHaveBeenCalledTimes(1);
    rerender(ui({ kind: "head", key: "head", lines: true, messages: true }, { onLines }));
    const on = document.querySelector("[data-thread-lines]")!;
    expect(on.getAttribute("aria-pressed")).toBe("true");
    // The state is the press's own, not its words.
    expect(on.textContent).toBe(name);
  });

  it("pressed, the toggle has no fill: the word alone says it is on", () => {
    draw({ kind: "head", key: "head", lines: true, messages: true });
    expect(classes(document.querySelector("[data-thread-lines]"))).toContain("data-pressed:bg-transparent");
  });

  it("holds a second toggle after the first, for his own messages: pressed while they are listed, its press calling onMessages alone", () => {
    const onLines = vi.fn();
    const onMessages = vi.fn();
    const { rerender } = draw({ kind: "head", key: "head", lines: false, messages: true }, { onLines, onMessages });
    const action = document.querySelector("[data-group-action]")!;
    const lines = action.querySelector<HTMLButtonElement>("[data-thread-lines]")!;
    const mine = action.querySelector<HTMLButtonElement>("[data-my-messages]")!;
    // Two presses in the heading's one action place, in this order, each a toggle named by its words.
    expect([...action.querySelectorAll("[aria-pressed]")]).toEqual([lines, mine]);
    expect(mine.textContent).toBe("Show my messages");
    expect(screen.getByRole("button", { name: "Show my messages" })).toBe(mine);
    // Each says its own state: his messages listed, the threads' lines not.
    expect(lines.getAttribute("aria-pressed")).toBe("false");
    expect(mine.getAttribute("aria-pressed")).toBe("true");
    // The same quiet look as the first: no fill when pressed.
    expect(classes(mine)).toContain("data-pressed:bg-transparent");
    fireEvent.click(mine);
    expect(onMessages).toHaveBeenCalledTimes(1);
    expect(onLines).not.toHaveBeenCalled();
    fireEvent.click(lines);
    expect(onLines).toHaveBeenCalledTimes(1);
    expect(onMessages).toHaveBeenCalledTimes(1);
    rerender(ui({ kind: "head", key: "head", lines: true, messages: false }, { onLines, onMessages }));
    expect(document.querySelector("[data-thread-lines]")!.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("[data-my-messages]")!.getAttribute("aria-pressed")).toBe("false");
    // The state is the press's own, not its words.
    expect(document.querySelector("[data-my-messages]")!.textContent).toBe("Show my messages");
    // No menu holds it any more.
    expect(document.querySelector("[data-updates-menu]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Updates options" })).toBeNull();
    // Nothing on the heading says that anything is hidden.
    expect(document.querySelector("[data-group-header]")!.textContent).not.toMatch(/hidden|\d/);
  });

  it("has no messages toggle where nothing takes its press", () => {
    draw({ kind: "head", key: "head", lines: false, messages: true });
    expect(document.querySelector("[data-my-messages]")).toBeNull();
    expect(document.querySelector("[data-updates-menu]")).toBeNull();
    expect(document.querySelectorAll("[data-group-action] [aria-pressed]")).toHaveLength(1);
  });

  it("shows its press at rest, without the heading's hover", () => {
    draw({ kind: "head", key: "head", lines: false, messages: true });
    const action = document.querySelector("[data-group-action]")!;
    expect(classes(action)).not.toContain("opacity-0");
  });
});

describe("the folds, Older and a failed read", () => {
  it("the unseen fold says how many more, stands in the time column, and calls onMore", () => {
    const onMore = vi.fn();
    draw({ kind: "more", key: "more", count: 4, open: false }, { onMore });
    const fold = document.querySelector('[data-fold="unseen"]') as HTMLButtonElement;
    expect(fold.textContent).toBe("4 more");
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(classes(fold)).toContain("grid-cols-[72px_1fr]");
    fireEvent.click(fold);
    expect(onMore).toHaveBeenCalledTimes(1);
  });

  it("Earlier updates stands in the time column and calls onEarlier", () => {
    const onEarlier = vi.fn();
    draw({ kind: "earlier", key: "earlier", open: true, seen: false }, { onEarlier });
    const fold = document.querySelector('[data-fold="earlier"]') as HTMLButtonElement;
    expect(fold.textContent).toBe("Earlier updates");
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(classes(fold)).toContain("grid-cols-[72px_1fr]");
    fireEvent.click(fold);
    expect(onEarlier).toHaveBeenCalledTimes(1);
  });

  it("the fold under the rule says it holds what was seen: Seen updates", () => {
    draw({ kind: "earlier", key: "earlier", open: false, seen: true });
    expect(document.querySelector('[data-fold="earlier"]')?.textContent).toBe("Seen updates");
  });

  it("Older calls onOlder, and is disabled while a page is read", () => {
    const onOlder = vi.fn();
    const { rerender } = draw({ kind: "older", key: "older", busy: false, unseen: false }, { onOlder });
    expect(row("older").querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Older");
    fireEvent.click(row("older"));
    expect(onOlder).toHaveBeenCalledTimes(1);
    rerender(ui({ kind: "older", key: "older", busy: true, unseen: false }, { onOlder }));
    expect((row("older") as HTMLButtonElement).disabled).toBe(true);
    expect(row("older").getAttribute("aria-busy")).toBe("true");
    fireEvent.click(row("older"));
    expect(onOlder).toHaveBeenCalledTimes(1);
  });

  it("an Older read that failed says so in one red line, and its Retry is the same press", () => {
    const onOlder = vi.fn();
    draw({ kind: "older", key: "older", busy: false, unseen: false, failed: true }, { onOlder });
    const line = row("older");
    expect(line.querySelector("[role=alert]")?.textContent).toBe("Couldn't load older updates");
    expect(line.querySelector("[role=alert]")?.className).toContain("text-destructive");
    fireEvent.click(within(line).getByRole("button", { name: "Retry" }));
    expect(onOlder).toHaveBeenCalledTimes(1);
  });

  it("the Older row and its failed line stand on the sentences' edge, and the failed line's Retry spins in place", () => {
    const onOlder = vi.fn();
    const { rerender } = draw({ kind: "older", key: "older", busy: false, unseen: false }, { onOlder });
    // The rows' 8px, the time column's 72px and its 8px gap: 88px, the button's own 8px of padding the last of them.
    expect(row("older").className.split(/\s+/)).toContain("ms-[80px]");
    rerender(ui({ kind: "older", key: "older", busy: false, unseen: false, failed: true }, { onOlder }));
    expect(row("older").className.split(/\s+/)).toEqual(expect.arrayContaining(["ms-[80px]", "ps-2"]));
    expect(row("older").className.split(/\s+/)).not.toContain("ms-[72px]");
    // Busy, the red line stays and its Retry spins on it, held, until an answer replaces it.
    rerender(ui({ kind: "older", key: "older", busy: true, unseen: false, failed: true }, { onOlder }));
    const line = row("older");
    expect(line.hasAttribute("data-failed")).toBe(true);
    expect(line.querySelector("[role=alert]")?.textContent).toBe("Couldn't load older updates");
    const retry = line.querySelector("button")!;
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(retry.querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Retry");
  });

  it("the press above the rule says it loads older updates", () => {
    const onOlder = vi.fn();
    draw({ kind: "older", key: "a:older:unseen", busy: false, unseen: true }, { onOlder });
    expect(row("older").getAttribute("data-unseen")).toBe("true");
    expect(row("older").querySelector('[data-slot="busy-label"]')?.getAttribute("data-idle")).toBe("Load older updates");
    fireEvent.click(row("older"));
    expect(onOlder).toHaveBeenCalledTimes(1);
  });

  it("a failed read says so and Retry calls onRetry, spinning until it settles", async () => {
    let settle: () => void = noop;
    const onRetry = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)));
    draw({ kind: "failed", key: "failed" }, { onRetry });
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load the updates");
    const retry = row("failed").querySelector("button") as HTMLButtonElement;
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(retry.disabled).toBe(true);
    await act(async () => settle());
    expect(retry.disabled).toBe(false);
  });

  it("a refresh that failed after a good read says so in its own words, with Retry that spins until it settles", async () => {
    let settle: () => void = noop;
    const onRetry = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)));
    draw({ kind: "stale", key: "stale" }, { onRetry });
    expect(screen.getByRole("alert").textContent).toBe("Couldn't refresh the updates");
    expect(screen.getByRole("alert").className).toContain("text-destructive");
    const retry = row("stale").querySelector("button") as HTMLButtonElement;
    // The word holds the board's right edge: the spinner joins it on its left, in the room kept for it.
    expect(retry.querySelector('[data-slot="busy-label"] > span')!.className).toContain("justify-end");
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    await act(async () => settle());
    expect(retry.disabled).toBe(false);
  });

  it("the first read is bones", () => {
    draw({ kind: "loading", key: "loading" });
    const region = document.querySelector("[data-region]") as HTMLElement;
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(region.hasAttribute("data-bones")).toBe(true);
  });
});

describe("a row's time", () => {
  const MIN = 60_000;
  const at = (now: number, item: AccountItem) =>
    render(
      <TooltipProvider>
        <AccountNow value={now}>
          <AccountRow item={item} presses={presses()} />
        </AccountNow>
      </TooltipProvider>,
    );
  const time = () => document.querySelector("time")!;

  it("says how long ago under an hour, in the head's words, and the clock time from an hour on", () => {
    for (const [age, words] of [[20_000, "just now"], [4 * MIN, "4 min ago"], [59 * MIN + 59_000, "59 min ago"], [60 * MIN, "10:41 PM"], [9 * 60 * MIN, "10:41 PM"]] as const) {
      at(AT + age, update(true));
      expect(time().textContent).toBe(words);
      cleanup();
    }
  });

  it("is said the same way on a thread's line and on his own message", () => {
    at(AT + 12 * MIN, said());
    expect(time().textContent).toBe("12 min ago");
    cleanup();
    at(AT + 12 * MIN, { kind: "you", key: "y1", at: AT, text: "Ship the inbox first", seq: 4 });
    expect(time().textContent).toBe("12 min ago");
    cleanup();
    at(AT + 3 * 60 * MIN, said());
    expect(time().textContent).toBe("10:41 PM");
  });

  it("says a time ahead of this device's clock as just now", () => {
    at(AT - 5 * MIN, update(true));
    expect(time().textContent).toBe("just now");
  });

  it("never breaks or pushes the sentence: one line in a column that fits both forms", () => {
    at(AT + 59 * MIN, update(true));
    expect(classes(time())).toEqual(expect.arrayContaining(["whitespace-nowrap", "tabular-nums"]));
    expect(classes(row("update"))).toContain("grid-cols-[72px_1fr]");
  });

  it("ticks on the board's clock in place, and flips to the clock time at the hour, with the row not drawn again", () => {
    vi.useFakeTimers({ now: AT + 58 * MIN, toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      draw(update(true));
      const el = row("update");
      const words = el.querySelector("[class*='line-clamp-2']")!;
      expect(time().textContent).toBe("58 min ago");
      act(() => {
        vi.setSystemTime(AT + 59 * MIN);
        clockForTest.slowTick();
      });
      expect(time().textContent).toBe("59 min ago");
      act(() => {
        vi.setSystemTime(AT + 60 * MIN);
        clockForTest.slowTick();
      });
      expect(time().textContent).toBe("10:41 PM");
      // The same nodes: the tick changed the time's text and laid nothing out again.
      expect(row("update")).toBe(el);
      expect(el.querySelector("[class*='line-clamp-2']")).toBe(words);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });
});

describe("an update as a press", () => {
  const seqd = (unseen = false): AccountItem => ({ ...(update(unseen) as Extract<AccountItem, { kind: "update" }>), seq: 912 });

  it("is a button in name and keys, whole row, that takes the master's chat to where it was posted", () => {
    const onUpdate = vi.fn();
    draw(seqd(), { onUpdate });
    const el = row("update");
    expect(el.getAttribute("role")).toBe("button");
    expect(el.tabIndex).toBe(0);
    expect(screen.getByRole("button", { name: "Go to the update of 10:41 PM: Offline reading is done: threads, notes and files open with no connection." })).toBe(el);
    fireEvent.click(el);
    expect(onUpdate).toHaveBeenLastCalledWith(912, AT);
    fireEvent.keyDown(el, { key: "Enter" });
    fireEvent.keyDown(el, { key: " " });
    expect(onUpdate).toHaveBeenCalledTimes(3);
    // Another key is not a press.
    fireEvent.keyDown(el, { key: "a" });
    expect(onUpdate).toHaveBeenCalledTimes(3);
  });

  it("says it is not seen yet in its name while unseen", () => {
    draw(seqd(true), { onUpdate: noop });
    expect(row("update").getAttribute("aria-label")).toBe("Go to the update of 10:41 PM, not seen yet: Offline reading is done: threads, notes and files open with no connection.");
  });

  it("leaves his selection of its words alone: a drag that selects them is no press", () => {
    const onUpdate = vi.fn();
    draw(seqd(), { onUpdate });
    const el = row("update");
    const words = el.querySelector("[class*='line-clamp-2']")!;
    const range = document.createRange();
    range.selectNodeContents(words);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.click(el);
    expect(onUpdate).not.toHaveBeenCalled();
    selection.removeAllRanges();
    fireEvent.click(el);
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("is plain, and no stop for Tab, with no row to go to or no way to go", () => {
    const onUpdate = vi.fn();
    draw(update(false), { onUpdate });
    expect(row("update").hasAttribute("role")).toBe(false);
    expect(row("update").tabIndex).toBe(-1);
    fireEvent.click(row("update"));
    expect(onUpdate).not.toHaveBeenCalled();
    cleanup();
    draw(seqd());
    expect(row("update").hasAttribute("role")).toBe(false);
  });
});

describe("a stretch of updates folded", () => {
  it("is a fold's line on the Updates' time column saying what it folds, and its press opens it by its key", () => {
    const onStretch = vi.fn();
    draw({ kind: "stretch", key: "a:stretch:u9", count: 9, open: false }, { onStretch });
    const fold = document.querySelector('[data-fold="stretch"]') as HTMLButtonElement;
    expect(fold.textContent).toBe("9 before this");
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(classes(fold)).toContain("grid-cols-[72px_1fr]");
    fireEvent.click(fold);
    expect(onStretch).toHaveBeenCalledWith("a:stretch:u9");
    cleanup();
    draw({ kind: "stretch", key: "a:stretch:u9", count: 9, open: true });
    expect(document.querySelector('[data-fold="stretch"]')?.getAttribute("aria-expanded")).toBe("true");
  });
});

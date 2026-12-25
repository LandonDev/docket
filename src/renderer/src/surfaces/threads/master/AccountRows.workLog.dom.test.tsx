// @vitest-environment jsdom
/**
 * The work log's own rows (AccountRows.tsx `Said`, `Log`): what the master said is named as an update is (its time,
 * then its words) and is a press only when there is more to open; it takes the updates' seen ink. A card opens the
 * transcript at the card; a page opens the page. Every line is history in muted ink: what still waits on him stands
 * in Needs you, never in the warning tone here.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clockTime } from "../../../lib/duration";
import { AccountNow, AccountRow, type AccountPresses } from "./AccountRows";
import type { AccountItem } from "./accountModel";

const NOW = new Date(2026, 11, 19, 16, 0).getTime();
const AT = NOW - 5 * 60_000;
const presses = (over: Partial<AccountPresses> = {}): AccountPresses => ({ onLines: () => {}, onMore: () => {}, onEarlier: () => {}, onOlder: () => {}, onRetry: () => {}, ...over });
const row = (item: AccountItem, p: AccountPresses) =>
  render(
    <AccountNow.Provider value={NOW}>
      <AccountRow item={item} presses={p} />
    </AccountNow.Provider>,
  );
const log = (over: Partial<Extract<AccountItem, { kind: "log" }>>): AccountItem => ({ kind: "log", key: "k", at: AT, line: "said", text: "Words.", ...over });
const saidRow = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>("[data-line=said]")!;

afterEach(cleanup);

describe("what the master said", () => {
  it("is a plain row when its words fit and nothing was cut", () => {
    const view = row(log({}), presses());
    expect(saidRow(view).getAttribute("role")).toBeNull();
    expect(saidRow(view).hasAttribute("aria-expanded")).toBe(false);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is a press named by its time and words when the host cut them, and the rest opens the transcript", () => {
    const onJump = vi.fn();
    row(log({ more: true, seq: 40, text: "Two landed; the third is in review." }), presses({ onJump }));
    const words = screen.getByRole("button", { name: `${clockTime(AT)}: Two landed; the third is in review.` });
    expect(words.getAttribute("aria-expanded")).toBe("false");
    act(() => fireEvent.click(words));
    expect(words.getAttribute("aria-expanded")).toBe("true");
    act(() => fireEvent.click(screen.getByRole("button", { name: "Read the rest" })));
    expect(onJump).toHaveBeenCalledWith(40);
  });

  it("says it is not seen yet in its name while it is a press, since the name replaces its content", () => {
    row(log({ more: true, seq: 40, unseen: true, text: "Two landed." }), presses({ onJump: () => {} }));
    expect(screen.getByRole("button", { name: `${clockTime(AT)}, not seen yet: Two landed.` })).toBeTruthy();
  });

  it("names the press at a resting log's foot Load older updates", () => {
    row({ kind: "older", key: "a:older", busy: false, unseen: false, load: true }, presses());
    expect(screen.getByRole("button", { name: "Load older updates" })).toBeTruthy();
    cleanup();
    row({ kind: "older", key: "a:older", busy: false, unseen: false }, presses());
    expect(screen.getByRole("button", { name: "Older" })).toBeTruthy();
  });

  it("reads in an update's ink: medium while unseen, muted once seen", () => {
    const fresh = row(log({ unseen: true }), presses());
    expect(fresh.container.querySelector("[data-said-text]")!.className).toContain("font-medium");
    cleanup();
    const seen = row(log({}), presses());
    expect(seen.container.querySelector("[data-said-text]")!.className).toContain("text-muted-foreground");
  });
});

describe("the log's other lines", () => {
  it("takes a card to the transcript, as history, answered or not", () => {
    const onJump = vi.fn();
    row(log({ line: "asked", text: "Which look?", seq: 30, open: true }), presses({ onJump }));
    expect(screen.getByText("Asked you").className).not.toContain("text-warning");
    act(() => fireEvent.click(screen.getByText("Which look?")));
    expect(onJump).toHaveBeenCalledWith(30);
  });

  it("opens a page the master made", () => {
    const onPage = vi.fn();
    row(log({ line: "page", text: "How the night went", pageId: "pg1" }), presses({ onPage }));
    act(() => fireEvent.click(screen.getByText("How the night went")));
    expect(onPage).toHaveBeenCalledWith("pg1", "How the night went");
  });

  it("names a need raised or cleared, and a run plan, never in the warning tone", () => {
    row(log({ line: "need", text: "Enter the code", on: true }), presses());
    expect(screen.getByText("Raised").className).not.toContain("text-warning");
    cleanup();
    row(log({ line: "need", text: "Enter the code", on: false }), presses());
    expect(screen.getByText("Cleared")).toBeTruthy();
    cleanup();
    row(log({ line: "plan", text: "Round 2", started: true }), presses());
    expect(screen.getByText("Started the plan")).toBeTruthy();
  });

  it("heads the section with the page's word", () => {
    row({ kind: "head", key: "h", lines: false, messages: true }, presses({ label: "Work log" }));
    expect(screen.getByText("Work log")).toBeTruthy();
    // Classic's heading, and any with no press to give, has none.
    expect(screen.queryByRole("button", { name: "Hide work log" })).toBeNull();
  });

  it("hides from its heading and comes back from one worded line", () => {
    const onHide = vi.fn();
    const onShow = vi.fn();
    row({ kind: "head", key: "h", lines: false, messages: true }, presses({ label: "Work log", onHide }));
    act(() => fireEvent.click(screen.getByRole("button", { name: "Hide work log" })));
    expect(onHide).toHaveBeenCalledTimes(1);
    cleanup();
    row({ kind: "hidden", key: "h" }, presses({ onShow }));
    act(() => fireEvent.click(screen.getByRole("button", { name: "Show work log" })));
    expect(onShow).toHaveBeenCalledTimes(1);
  });
});

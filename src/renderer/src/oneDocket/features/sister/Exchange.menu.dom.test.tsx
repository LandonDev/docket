// @vitest-environment jsdom
/**
 * Her answer acts as a thread's message does (docs/agents/sister.md "Select, copy and the menu"): the transcript's own
 * menu on a right-click, its own Copy at the section's end, and a thread's link that opens the thread.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { SisterExchange } from "@shared/contract-sister";
import { useContext } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ copied: [] as string[], asks: [] as unknown[] }));
vi.mock("../../../lib/clipboard", () => ({ COPIED_MS: 1200, copyText: async (text: string) => void h.copied.push(text) }));
vi.mock("../../../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("../../../lib/sendToThreadPort", () => ({ openSendToThread: (ask: unknown) => void h.asks.push(ask) }));
// Her words through a stand-in that says what the markdown's link would be given: the reveal and the parser are
// AgentMarkdown's own, tested there.
vi.mock("../../../surfaces/AgentMarkdown", async () => {
  const { SelectSessionContext } = await import("../../../surfaces/markdownContext");
  return {
    AgentMarkdown: ({ text }: { text: string }) => {
      const open = useContext(SelectSessionContext);
      return (
        <p data-words>
          {text}
          <button type="button" onClick={() => open?.("t-linked")}>
            a thread's link
          </button>
        </p>
      );
    },
  };
});

import { warmMenus } from "../../../chrome/menuRows";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { IS_MAC } from "../../../lib/platform";
import { workOpenPort } from "../../../lib/workSwitch";
import { menuChunk } from "../../../surfaces/chunks";
import { Answer } from "./Exchange";

const asked = Date.UTC(2026, 11, 19, 21);
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 7, question: "Which threads are left?", askedAt: asked, answer: "", state: "done", firstWordAt: null, endedAt: asked + 9000, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
const TABLE = "Two are **left**.\n\n| Thread | Done by |\n|---|---|\n| Check the map links | 2:50 PM |";
const draw = (e: SisterExchange, onFold?: () => void) => render(<TooltipProvider><ol><Answer exchange={e} told={false} onTell={() => {}} onFold={onFold} /></ol></TooltipProvider>);
const rows = () => screen.queryAllByRole("menuitem").map((el) => el.textContent);
const rightClick = async (el: Element) => act(async () => void fireEvent.contextMenu(el, { clientX: 20, clientY: 20 }));

beforeAll(async () => {
  await menuChunk.load();
  warmMenus();
});
beforeEach(() => {
  h.copied.length = 0;
  h.asks.length = 0;
});
afterEach(cleanup);

it("a right-click on her answer offers Copy message alone, and it copies the markdown she wrote", async () => {
  draw(ex({ answer: `${TABLE}\n\n\`\`\`tell\nLand the maps first.\n\`\`\`` }));
  await rightClick(document.querySelector("[data-words]")!);
  // No Send to thread and no Report to Docket: her session is no thread a message is sent on from.
  expect(rows()).toEqual(["Copy message"]);
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Copy message" })));
  expect(h.copied).toEqual([TABLE]);
  expect(h.asks).toEqual([]);
});

it("a right-click on his question copies his question", async () => {
  draw(ex({ answer: "Two." }));
  await rightClick(screen.getByRole("heading", { name: "Which threads are left?" }));
  expect(rows()).toEqual(["Copy message"]);
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Copy message" })));
  expect(h.copied).toEqual(["Which threads are left?"]);
});

it("the section ends with the transcript's Copy, which takes the whole answer and says Copied", async () => {
  draw(ex({ answer: TABLE }), () => {});
  const copy = screen.getByRole("button", { name: "Copy response" });
  // On the row's end, after Fold.
  const end = copy.closest("span")!;
  expect([...end.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Fold Which threads are left?", "Copy response"]);
  await act(async () => fireEvent.click(copy));
  expect(h.copied).toEqual([TABLE]);
  expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
});

it("an answer she was stopped in still copies what she wrote; one with no words has no Copy", () => {
  draw(ex({ state: "stopped", answer: "Three wait on you" }));
  expect(screen.getByRole("button", { name: "Copy response" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Tell the master/ })).toBeNull();
  cleanup();
  draw(ex({ state: "stopped", answer: "" }));
  expect(screen.queryByRole("button", { name: "Copy response" })).toBeNull();
});

it("while her words land the answer takes no quote; settled, it is one message a selection may quote from", () => {
  const { rerender } = draw(ex({ state: "answering", answer: "Three wait", endedAt: null }));
  expect(document.querySelector("[data-answer]")!.hasAttribute("data-selectable-agent-response")).toBe(false);
  expect(screen.queryByRole("button", { name: "Copy response" })).toBeNull();
  rerender(<TooltipProvider><ol><Answer exchange={ex({ answer: "Three wait on you." })} told={false} onTell={() => {}} /></ol></TooltipProvider>);
  expect(document.querySelector("[data-answer]")!.getAttribute("data-selectable-agent-response")).toBe("sister:7");
});

it("a page of hers opened whole takes a selection too: its dialog is drawn outside her scroller", async () => {
  const page = JSON.stringify({ title: "The week so far", parts: ["Thirty-one landed."] });
  draw(ex({ answer: `Here is the week.\n\n\`\`\`page\n${page}\n\`\`\`` }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Open page" })));
  const dialog = await screen.findByRole("dialog");
  const whole = [...dialog.querySelectorAll("p")].find((p) => p.textContent === "Thirty-one landed.")!;
  expect(whole.closest(".select-text")).not.toBeNull();
  expect(dialog.contains(whole.closest(".select-text"))).toBe(true);
  // A right-click in the dialog is the dialog's own: one menu, drawn inside it, that copies the page and leaves it open.
  await rightClick(whole);
  expect(rows()).toEqual(["Copy message"]);
  expect(screen.getAllByRole("menu")).toHaveLength(1);
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Copy message" })));
  expect(h.copied).toEqual(["## The week so far\n\nThirty-one landed."]);
  expect(screen.getByRole("dialog")).toBeTruthy();
  // On the dialog's title there is no menu at all: the right-click stops at the dialog, not at the answer behind it.
  await rightClick(within(dialog).getByText("The week so far"));
  expect(rows()).toEqual([]);
  // Select all takes the opened page's words, the focus being on the dialog.
  window.getSelection()!.removeAllRanges();
  fireEvent.keyDown(document, { key: "a", ...(IS_MAC ? { metaKey: true } : { ctrlKey: true }) });
  const range = window.getSelection()!.getRangeAt(0);
  expect(dialog.contains(range.commonAncestorContainer)).toBe(true);
  expect(window.getSelection()!.toString()).toBe("Thirty-one landed.");
  window.getSelection()!.removeAllRanges();
});

it("a thread's link in her words opens the thread", () => {
  const opened: string[] = [];
  const before = workOpenPort.get();
  workOpenPort.set((id: string) => void opened.push(id));
  try {
    draw(ex({ answer: "See the thread." }));
    fireEvent.click(screen.getByRole("button", { name: "a thread's link" }));
    expect(opened).toEqual(["t-linked"]);
  } finally {
    workOpenPort.set(before);
  }
});

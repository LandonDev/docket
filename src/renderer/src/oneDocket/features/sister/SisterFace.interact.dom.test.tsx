// @vitest-environment jsdom
/**
 * Her page acts as a thread's transcript does (docs/agents/sister.md "Select, copy and the menu"): its words take a
 * selection that her later words do not clear, a selection in one answer can be added to her field, and her field says
 * what it cannot take.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SisterExchange, SisterView } from "@shared/contract-sister";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetMenus } from "../../../chrome/menuRows";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { takeComposerDraft } from "../../../lib/composerDrafts";
import { PASTE_CUT, WORDS_ONLY } from "./field";
import { keepFolds, NO_FOLDS } from "./living";
import { clearSent } from "./sent";
import { SisterFace } from "./SisterFace";

const h = vi.hoisted(() => ({
  view: null as SisterView | null,
  open: vi.fn(async () => ({ ok: true })),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  useSister: () => ({ state: { phase: "ready", view: h.view }, reload: () => {}, earlier: async () => {} }),
  sisterCalls: { open: h.open, stop: vi.fn(async () => ({ ok: true })), seen: vi.fn(async () => ({ ok: true })), startOver: vi.fn(async () => ({ ok: true })), restore: vi.fn(async () => ({ ok: true })), model: vi.fn(async () => ({ ok: true })) },
}));
vi.mock("../../../components/ui/toaster", async (original) => ({ ...(await original<typeof import("../../../components/ui/toaster")>()), loadToast: async () => h.toast }));

const base = (exchanges: SisterExchange[], over: Partial<SisterView> = {}): SisterView => ({
  masterId: "m1", exists: exchanges.length > 0, refusal: null, pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: false, fast: false }, exchanges, more: false, seenTo: 0, ...over,
});
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: "Where is the log at?", askedAt: Date.now() - 60_000, answer: "", state: "done", firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
const face = () => <TooltipProvider><SisterFace masterId="m1" environmentId="env" /></TooltipProvider>;
const words = (text: string) => screen.getByText(text);
const select = (from: Node, to: Node = from) => {
  const range = document.createRange();
  range.setStart(from.firstChild ?? from, 0);
  range.setEnd(to.firstChild ?? to, (to.firstChild ?? to).textContent!.length);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
};

// jsdom lays nothing out and gives a range no rects: the selection's rect is given, as a browser would measure it.
const rangeRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
const measured = () => void Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => ({ length: 1, item: () => new DOMRect(40, 60, 120, 18) }) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 21));
  resetMenus();
  for (const f of [h.open, h.toast]) f.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (rangeRects) Object.defineProperty(Range.prototype, "getClientRects", rangeRects);
  else delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
  window.getSelection()?.removeAllRanges();
  keepFolds("m1", NO_FOLDS);
  clearSent("m1");
  takeComposerDraft("m1");
});

it("her page's words take a selection, as a transcript's do; the list of questions beside it does not", () => {
  h.view = base([ex({ answer: "It landed." }), ex({ id: 2, question: "And the review?", answer: "Round two." })]);
  render(face());
  // The window's body is `user-select: none`: the page's scroller turns selection on for everything in it.
  const scroller = document.querySelector("[data-sister-face]")!.firstElementChild!;
  expect(scroller.className).toContain("select-text");
  expect(scroller.contains(words("It landed."))).toBe(true);
  expect(document.querySelector("[data-sister-face] aside")!.className).toContain("select-none");
});

it("a selection across two answers stands while a later answer streams in, takes his question's place and settles", async () => {
  h.view = base([ex({ answer: "It landed." }), ex({ id: 2, question: "And the review?", answer: "Round two." })]);
  const { rerender } = render(face());
  const first = words("It landed.");
  const second = words("Round two.");
  select(first, second);
  const held = window.getSelection()!.toString();
  expect(held).toContain("It landed.");
  expect(held).toContain("Round two.");
  const stands = () => {
    expect(first.isConnected && second.isConnected).toBe(true);
    expect(words("It landed.")).toBe(first);
    expect(words("Round two.")).toBe(second);
    expect(window.getSelection()!.toString()).toBe(held);
  };

  // He asks: his question is on the page at the press.
  const field = screen.getByLabelText("Ask the sister");
  fireEvent.change(field, { target: { value: "What needs me?" } });
  fireEvent.keyDown(field, { key: "Enter" });
  stands();
  // The host's row takes its place, she reads, her words stream, and she ends.
  const older = h.view.exchanges;
  const step = { id: "c1", kind: "board" as const, name: "the board", thread: null, since: Date.now(), endedAt: null, found: null, failed: false };
  for (const live of [
    ex({ id: 9, question: "What needs me?", state: "reading", askedAt: Date.now(), steps: [step] }),
    ex({ id: 9, question: "What needs me?", state: "answering", askedAt: Date.now(), answer: "One pick", steps: [{ ...step, endedAt: Date.now() }] }),
    ex({ id: 9, question: "What needs me?", state: "answering", askedAt: Date.now(), answer: "One pick: the cover photo. It blocks", steps: [{ ...step, endedAt: Date.now() }] }),
    ex({ id: 9, question: "What needs me?", state: "done", askedAt: Date.now(), endedAt: Date.now(), answer: "One pick: the cover photo. It blocks the print run.", steps: [{ ...step, endedAt: Date.now() }] }),
  ]) {
    h.view = base([...older, live]);
    rerender(face());
    await act(async () => {});
    stands();
  }
});

it("words selected inside one settled answer offer Add to chat, which quotes them into her field after what he typed", async () => {
  h.view = base([ex({ answer: "It landed at noon." })]);
  render(face());
  const field = screen.getByLabelText<HTMLTextAreaElement>("Ask the sister");
  fireEvent.change(field, { target: { value: "Why then?" } });
  measured();
  const answer = words("It landed at noon.");
  fireEvent.pointerDown(answer);
  select(answer);
  fireEvent.pointerUp(document);
  fireEvent.click(await screen.findByRole("button", { name: "Add to chat" }));
  await waitFor(() => expect(field.value).toBe("Why then?\n\n> It landed at noon.\n\n"));
  expect(document.activeElement).toBe(field);
  expect(h.open).not.toHaveBeenCalled();
});

it("a selection that runs across two answers offers no Add to chat: a quote is of one answer", async () => {
  h.view = base([ex({ answer: "It landed." }), ex({ id: 2, question: "And the review?", answer: "Round two." })]);
  render(face());
  measured();
  fireEvent.pointerDown(words("It landed."));
  select(words("It landed."), words("Round two."));
  fireEvent.pointerUp(document);
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByRole("button", { name: "Add to chat" })).toBeNull();
});

it("a picture pasted into her field is refused in words, and a paste her limit cut says so", async () => {
  h.view = base([ex({ answer: "It landed." })]);
  render(face());
  const field = screen.getByLabelText("Ask the sister");
  const picture = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
  const refused = fireEvent.paste(field, { clipboardData: { getData: () => "", files: [picture], items: [] } });
  expect(refused).toBe(false);
  await waitFor(() => expect(h.toast).toHaveBeenCalledWith(WORDS_ONLY));
  h.toast.mockClear();
  fireEvent.paste(field, { clipboardData: { getData: (type: string) => (type === "text/plain" ? "x".repeat(9000) : ""), files: [], items: [] } });
  await waitFor(() => expect(h.toast).toHaveBeenCalledWith(PASTE_CUT));
});

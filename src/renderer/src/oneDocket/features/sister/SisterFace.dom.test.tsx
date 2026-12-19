// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SisterExchange, SisterView } from "@shared/contract-sister";
import { parseForward } from "@shared/forward";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { takeComposerDraft } from "../../../lib/composerDrafts";
import { SisterFace } from "./SisterFace";

const h = vi.hoisted(() => ({
  view: null as SisterView | null,
  failed: null as string | null,
  open: vi.fn(async () => ({ ok: true })),
  stop: vi.fn(async () => ({ ok: true })),
  seen: vi.fn(async () => ({ ok: true })),
  startOver: vi.fn(async () => ({ ok: true })),
  earlier: vi.fn(async () => {}),
  reload: vi.fn(),
}));
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  useSister: () => ({ state: h.failed ? { phase: "failed", error: h.failed } : h.view ? { phase: "ready", view: h.view } : { phase: "loading" }, reload: h.reload, earlier: h.earlier }),
  sisterCalls: { open: h.open, stop: h.stop, seen: h.seen, startOver: h.startOver, model: vi.fn(async () => ({ ok: true })) },
}));

const base = (exchanges: SisterExchange[], over: Partial<SisterView> = {}): SisterView => ({
  masterId: "m1", exists: exchanges.length > 0, refusal: null, pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high" }, exchanges, more: false, seenTo: 0, ...over,
});
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: "Where is the log at?", askedAt: Date.UTC(2026, 11, 19, 20), answer: "", state: "done", firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
const draw = (onTold?: () => void) => render(<TooltipProvider><SisterFace masterId="m1" environmentId="env" onTold={onTold} /></TooltipProvider>);

beforeEach(() => {
  h.failed = null;
  for (const f of [h.open, h.stop, h.startOver, h.earlier, h.reload]) f.mockClear();
});
afterEach(() => {
  cleanup();
  takeComposerDraft("m1");
});

it("a new master: one title, one line, and her field with Answers only", () => {
  h.view = base([]);
  draw();
  expect(screen.getByText("Ask about this batch", { selector: "[data-slot=empty-title], *" })).toBeTruthy();
  expect(screen.getByText("Answers only")).toBeTruthy();
  expect(screen.getByLabelText("Ask the sister")).toBeTruthy();
});

it("asks on Enter and sends nothing but the question to her", async () => {
  h.view = base([]);
  draw();
  const field = screen.getByLabelText("Ask the sister");
  fireEvent.change(field, { target: { value: "What needs me?" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(h.open).toHaveBeenCalledWith("env", "m1", "What needs me?"));
});

it("an answer says what she read, from the host's record, and offers Tell the master", () => {
  h.view = base([ex({ answer: "It is on **review**.", sources: [{ kind: "thread", id: "t1", name: "Build the log", changedAt: 1 }, { kind: "board", id: "m1", name: "The board", changedAt: null }] })]);
  const told = vi.fn();
  draw(told);
  const from = document.querySelector("[data-sources]")!;
  expect(from.textContent).toContain("From");
  expect(from.textContent).toContain("Build the log");
  fireEvent.click(screen.getByRole("button", { name: /Tell the master/ }));
  expect(told).toHaveBeenCalled();
  const draft = takeComposerDraft("m1");
  const text = (draft?.segments ?? []).map((s) => ("text" in s ? s.text : "")).join("");
  expect(parseForward(text)?.quote).toBe("It is on **review**.");
});

it("says Looked in, and what would settle it, when she could not know", () => {
  h.view = base([ex({ answer: "I could not find out.", unknown: { settle: "The review file" }, sources: [{ kind: "log", id: "m1", name: "The work log", changedAt: 1 }] })]);
  draw();
  const line = document.querySelector("[data-sources]")!.textContent ?? "";
  expect(line).toContain("Looked in");
  expect(line).toContain("The review file");
});

it("while she reads: one line, its words the live region and its seconds hidden, and Stop in place of Ask", () => {
  h.view = base([ex({ state: "reading", reading: { name: "the board", since: Date.now() } })]);
  draw();
  const words = screen.getByText("Reading the board");
  expect(words.getAttribute("aria-live")).toBe("polite");
  expect(words.textContent).not.toMatch(/\ds/);
  expect(screen.getByText(/^\d+s$/).getAttribute("aria-hidden")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(h.stop).toHaveBeenCalledWith("env", "m1");
});

it("a question asked while she answers waits as Next, and goes when she is done", async () => {
  h.view = base([ex({ state: "answering", answer: "It is" })]);
  const { rerender } = draw();
  const field = screen.getByLabelText("Ask the sister");
  fireEvent.change(field, { target: { value: "And the review?" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(document.querySelector("[data-next]")!.textContent).toContain("And the review?");
  expect(h.open).not.toHaveBeenCalled();
  h.view = base([ex({ state: "done", answer: "It is on review." })]);
  rerender(<TooltipProvider><SisterFace masterId="m1" environmentId="env" /></TooltipProvider>);
  await waitFor(() => expect(h.open).toHaveBeenCalledWith("env", "m1", "And the review?"));
});

it("each question is a heading over its answer", () => {
  h.view = base([ex({ answer: "**It landed.**" })]);
  draw();
  expect(screen.getByRole("heading", { level: 3, name: "Where is the log at?" })).toBeTruthy();
});

it("Earlier answers asks for the page before and shows only while there is one", async () => {
  h.view = base([ex({ id: 40, answer: "a" })], { more: true });
  const { rerender } = draw();
  fireEvent.click(screen.getByRole("button", { name: /Earlier answers/ }));
  await waitFor(() => expect(h.earlier).toHaveBeenCalledTimes(1));
  h.view = base([ex({ id: 40, answer: "a" })], { more: false });
  rerender(<TooltipProvider><SisterFace masterId="m1" environmentId="env" /></TooltipProvider>);
  expect(screen.queryByRole("button", { name: /Earlier answers/ })).toBeNull();
});

it("Start over archives her on the host and loads the face again", async () => {
  h.view = base([ex({ answer: "a" })]);
  draw();
  fireEvent.click(screen.getByRole("button", { name: /Start over/ }));
  await waitFor(() => expect(h.startOver).toHaveBeenCalledWith("env", "m1"));
  await waitFor(() => expect(h.reload).toHaveBeenCalled());
});

it("an older Docket's refusal reads as what to do, never the raw error", () => {
  h.failed = 'Invalid discriminator value. Expected "session.list" | ...';
  draw();
  expect(screen.getByText(/Update Docket on .* to ask its sister\./)).toBeTruthy();
  expect(screen.queryByText(/discriminator/)).toBeNull();
});

it("a thread source wears its type's glyph", () => {
  h.view = base([ex({ answer: "a", sources: [{ kind: "thread", id: "t1", name: "Build the log", changedAt: 1, type: "implementation" }] })]);
  draw();
  expect(document.querySelector("[data-sources] svg")).not.toBeNull();
});

it("draws no web picture and no web link from her words", () => {
  h.view = base([ex({ answer: "See ![x](https://evil.example/p.png) and [here](https://evil.example/q)." })]);
  draw();
  expect(document.querySelector("[data-sister-face] img")).toBeNull();
  expect(document.querySelector('[data-sister-face] a[href^="http"]')).toBeNull();
});

it("a master she may not answer for shows why, and no field", () => {
  h.view = base([], { refusal: "No sister on this job: its sector is withheld." });
  draw();
  expect(screen.getByText("No sister on this job: its sector is withheld.")).toBeTruthy();
  expect(screen.queryByLabelText("Ask the sister")).toBeNull();
});

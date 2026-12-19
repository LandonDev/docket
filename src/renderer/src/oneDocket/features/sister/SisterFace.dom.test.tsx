// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SisterExchange, SisterView } from "@shared/contract-sister";
import { parseForward } from "@shared/forward";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { takeComposerDraft } from "../../../lib/composerDrafts";
import { SisterFace } from "./SisterFace";

const h = vi.hoisted(() => ({ view: null as SisterView | null, open: vi.fn(async () => ({ ok: true })), stop: vi.fn(async () => ({ ok: true })), seen: vi.fn(async () => ({ ok: true })) }));
vi.mock("./client", () => ({
  useSister: () => ({ state: h.view ? { phase: "ready", view: h.view } : { phase: "loading" }, reload: () => {} }),
  sisterCalls: { open: h.open, stop: h.stop, seen: h.seen, model: vi.fn(async () => ({ ok: true })) },
}));

const base = (exchanges: SisterExchange[], over: Partial<SisterView> = {}): SisterView => ({
  masterId: "m1", exists: exchanges.length > 0, refusal: null, pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high" }, exchanges, more: false, seenTo: 0, ...over,
});
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: "Where is the log at?", askedAt: Date.UTC(2026, 11, 19, 20), answer: "", state: "done", firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
const draw = (onTold?: () => void) => render(<TooltipProvider><SisterFace masterId="m1" environmentId="env" onTold={onTold} /></TooltipProvider>);

beforeEach(() => {
  h.open.mockClear();
  h.stop.mockClear();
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

it("while she reads: one line with what she reads, and Stop in place of Ask", () => {
  h.view = base([ex({ state: "reading", reading: { name: "the board", since: Date.now() } })]);
  draw();
  expect(screen.getByText("Reading the board")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(h.stop).toHaveBeenCalledWith("env", "m1");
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

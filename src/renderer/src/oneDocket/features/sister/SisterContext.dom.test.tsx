// @vitest-environment jsdom
/**
 * Her context on her page (docs/agents/sister.md "Her context"): a compaction is the transcript's own row under the
 * answer it followed; `/compact` in her field is the command, never a question; and while she compacts she is at
 * work, so a question waits as Next and Stop ends it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SisterCompaction, SisterExchange, SisterMeter, SisterView } from "@shared/contract-sister";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { Compactions } from "./Compactions";
import { keepField, keepFolds, NO_FOLDS } from "./living";
import { clearSent } from "./sent";
import { SisterFace } from "./SisterFace";

const h = vi.hoisted(() => ({
  view: null as SisterView | null,
  open: vi.fn(async () => ({ ok: true })),
  stop: vi.fn(async () => ({ ok: true })),
  compact: vi.fn(async (_env: string, _master: string, _cancel?: boolean): Promise<unknown> => ({ ok: true })),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  useSister: () => ({ state: h.view ? { phase: "ready", view: h.view } : { phase: "loading" }, reload: vi.fn(), earlier: vi.fn(async () => {}) }),
  sisterCalls: { open: h.open, stop: h.stop, compact: h.compact, seen: vi.fn(async () => ({ ok: true })), startOver: vi.fn(), restore: vi.fn(), model: vi.fn(async () => ({ ok: true })) },
}));
vi.mock("../../../components/ui/toaster", async (original) => ({ ...(await original<typeof import("../../../components/ui/toaster")>()), loadToast: async () => h.toast }));

const NOW = Date.UTC(2026, 11, 21, 21);
const METER: SisterMeter = { usage: { used: 151_000, window: 200_000 }, compact: "now", compacting: false, compactedAt: null };
const ex = (over: Partial<SisterExchange> = {}): SisterExchange => ({
  id: 1, question: "Where is the log at?", askedAt: NOW - 60_000, answer: "It landed.", state: "done", firstWordAt: NOW - 50_000, endedAt: NOW - 40_000, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
const base = (exchanges: SisterExchange[], meter: SisterMeter | undefined = METER): SisterView => ({
  masterId: "m1", exists: exchanges.length > 0, refusal: null, pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: false, fast: false }, exchanges, more: false, seenTo: 0, meter,
});
const draw = () => render(<TooltipProvider><SisterFace masterId="m1" environmentId="env" /></TooltipProvider>);
const done: SisterCompaction = { id: 9, phase: "done", startedAt: NOW - 30_000, endedAt: NOW - 26_000, trigger: "manual", preTokens: 151_000, postTokens: 9_200, durationMs: 4_000 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  for (const f of [h.open, h.stop, h.compact, h.toast.error]) f.mockClear();
  h.compact.mockImplementation(async () => ({ ok: true }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  keepFolds("m1", NO_FOLDS);
  keepField("m1", { text: "", next: null });
  clearSent("m1");
});

it("a compaction is the transcript's row under the answer it followed, with the before and after", () => {
  h.view = base([ex({ compactions: [done] })]);
  draw();
  const row = document.querySelector("[data-exchange='1'] [data-compaction='done']")!;
  expect(row.textContent).toContain("Context compacted");
  expect(row.textContent).toContain("151K → 9.2K");
  // Drawn with the page, it stands still: only an arrival lands.
  expect(row.className).not.toContain("step-land");
  // Her answer is as it was.
  expect(document.querySelector("[data-exchange='1']")!.textContent).toContain("It landed.");
});

it("says compacting while it runs, why when it failed, and nothing for an answer with none", () => {
  const r = render(<Compactions exchange={ex({ compactions: [{ id: 9, phase: "start", startedAt: NOW - 3_000, endedAt: null }] })} />);
  expect(screen.getByRole("status", { name: "Compacting context" })).toBeTruthy();
  expect(document.querySelector("[data-compaction='start']")!.className).toContain("step-land");
  // Its outcome lands on the same row (the card morphs its words in place): the row is kept, its state the outcome's.
  const row = document.querySelector("[data-compaction]")!;
  r.rerender(<Compactions exchange={ex({ compactions: [{ id: 9, phase: "done", startedAt: NOW - 3_000, endedAt: NOW, postTokens: 9_200 }] })} />);
  expect(document.querySelector("[data-compaction='done']")).toBe(row);
  r.rerender(<Compactions exchange={ex()} />);
  expect(document.querySelector("[data-compactions]")).toBeNull();
  // One that reaches a drawn section already ended (it ran while another face was in front) is an arrival too.
  r.rerender(<Compactions exchange={ex({ compactions: [{ ...done, id: 12 }] })} />);
  expect(document.querySelector("[data-compaction='done']")!.className).toContain("step-land");
  cleanup();
  render(<Compactions exchange={ex({ compactions: [{ id: 9, phase: "failed", startedAt: NOW - 3_000, endedAt: NOW, error: "The model is at its limit." }] })} />);
  const failed = document.querySelector("[data-compaction='failed']")!;
  expect(failed.textContent).toContain("Compaction failed:");
  expect(failed.textContent).toContain("The model is at its limit.");
  expect(failed.className).not.toContain("step-land");
});

it("/compact in her field is the command: it compacts her and asks nothing", async () => {
  h.view = base([ex()]);
  draw();
  const field = screen.getByLabelText("Ask the sister") as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "/compact" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(h.compact).toHaveBeenCalledWith("env", "m1", false));
  expect(h.open).not.toHaveBeenCalled();
  expect(field.value).toBe("");
  expect(document.querySelectorAll("[data-exchange]")).toHaveLength(1);
});

it("a /compact the host refuses says why", async () => {
  h.compact.mockImplementation(async () => {
    throw new Error("She has nothing to compact yet.");
  });
  h.view = base([], { usage: null, compact: null, compacting: false, compactedAt: null });
  draw();
  const field = screen.getByLabelText("Ask the sister");
  fireEvent.change(field, { target: { value: "/compact" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith("She did not compact", { description: "She has nothing to compact yet." }));
  expect(h.open).not.toHaveBeenCalled();
});

it("/compact with words after it, or on a computer older than her Compact, says why and calls no host", async () => {
  h.view = base([ex()]);
  const r = draw();
  const field = screen.getByLabelText("Ask the sister") as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "/compact keep the open questions" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith("She did not compact", { description: "Her Compact takes no instructions." }));
  // His words stay in the field for him to take out.
  expect(field.value).toBe("/compact keep the open questions");
  expect(h.compact).not.toHaveBeenCalled();
  expect(h.open).not.toHaveBeenCalled();
  r.unmount();
  h.toast.error.mockClear();
  // An older host sends no meter and does not know the call: no raw error from its wire.
  h.view = { ...base([ex()]), meter: undefined };
  draw();
  const older = screen.getByLabelText("Ask the sister");
  fireEvent.change(older, { target: { value: "/compact" } });
  fireEvent.keyDown(older, { key: "Enter" });
  await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith("She did not compact", { description: expect.stringMatching(/^Update Docket on .+ to compact her\.$/) }));
  expect(h.compact).not.toHaveBeenCalled();
  expect(h.open).not.toHaveBeenCalled();
});

it("a compaction after her answer stands under that answer's own actions", () => {
  h.view = base([ex({ compactions: [done] })]);
  draw();
  const section = document.querySelector("[data-exchange='1']")!;
  const tell = [...section.querySelectorAll("button")].find((b) => b.textContent?.includes("Tell the master"))!;
  const row = section.querySelector("[data-compactions]")!;
  expect(tell.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("a question waiting as Next goes after a compact queued for this answer's end, never between the two", async () => {
  const live = ex({ id: 2, state: "reading", answer: "", endedAt: null, firstWordAt: null, askedAt: NOW - 5_000 });
  h.view = base([ex(), live], { ...METER, compact: "queued" });
  const face = () => <TooltipProvider><SisterFace masterId="m1" environmentId="env" /></TooltipProvider>;
  const r = render(face());
  const field = screen.getByLabelText("Ask the sister");
  fireEvent.change(field, { target: { value: "And now?" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(document.querySelector("[data-next]")!.textContent).toContain("And now?");
  // Her answer ends; the compact it owed has not begun in this window yet.
  const ended = { ...live, state: "done" as const, answer: "Done.", endedAt: NOW, firstWordAt: NOW - 1_000 };
  h.view = base([ex(), ended], { ...METER, compact: "queued" });
  r.rerender(face());
  await act(async () => {});
  expect(h.open).not.toHaveBeenCalled();
  h.view = base([ex(), ended], { ...METER, compact: null, compacting: true });
  r.rerender(face());
  await act(async () => {});
  expect(h.open).not.toHaveBeenCalled();
  // Compacted: now it goes.
  h.view = base([ex(), { ...ended, compactions: [done] }], { usage: { used: 9_200, window: 200_000 }, compact: "now", compacting: false, compactedAt: NOW });
  r.rerender(face());
  await waitFor(() => expect(h.open).toHaveBeenCalledWith("env", "m1", "And now?"));
});

it("a compaction inside an answer stands under her reads, where it happened, and one after it under her actions", () => {
  const inside: SisterCompaction = { id: 3, phase: "done", startedAt: NOW - 55_000, endedAt: NOW - 52_000, trigger: "auto", preTokens: 160_000, postTokens: 12_000 };
  h.view = base([ex({ compactions: [inside, done] })]);
  draw();
  const section = document.querySelector("[data-exchange='1']")!;
  const during = section.querySelector("[data-compactions='during']")!;
  const after = section.querySelector("[data-compactions='after']")!;
  expect(during.textContent).toContain("160K → 12K");
  expect(after.textContent).toContain("151K → 9.2K");
  const words = [...section.querySelectorAll("p, div")].find((n) => n.textContent === "It landed.")!;
  expect(during.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(words.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("with /compact in her field the button says what Enter does, in the meter's words", () => {
  h.view = base([ex()]);
  const r = draw();
  const field = screen.getByLabelText("Ask the sister");
  expect(screen.getByRole("button", { name: "Ask" })).toBeTruthy();
  fireEvent.change(field, { target: { value: "/compact" } });
  expect(screen.getAllByRole("button", { name: "Compact" }).some((b) => !b.hasAttribute("data-compact-now"))).toBe(true);
  expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
  r.unmount();
  h.view = base([ex(), ex({ id: 2, state: "reading", answer: "", endedAt: null, firstWordAt: null, askedAt: NOW - 5_000 })], { ...METER, compact: "queue" });
  draw();
  fireEvent.change(screen.getByLabelText("Ask the sister"), { target: { value: "/compact" } });
  expect(screen.getAllByRole("button", { name: "Queue compact" }).some((b) => !b.hasAttribute("data-compact-now"))).toBe(true);
  cleanup();
  // One that already waits or runs is that one: the button says so and names no press that would add another.
  h.view = base([ex(), ex({ id: 2, state: "reading", answer: "", endedAt: null, firstWordAt: null, askedAt: NOW - 5_000 })], { ...METER, compact: "queued" });
  draw();
  fireEvent.change(screen.getByLabelText("Ask the sister"), { target: { value: "/compact" } });
  expect(screen.getAllByRole("button", { name: "Compact queued" }).some((b) => !b.hasAttribute("data-compact-now"))).toBe(true);
  cleanup();
  h.view = base([ex()], { ...METER, compact: null, compacting: true });
  draw();
  fireEvent.change(screen.getByLabelText("Ask the sister"), { target: { value: "/compact" } });
  expect(screen.getByRole("button", { name: "Compacting context" })).toBeTruthy();
});

it("while she compacts she is at work: a question waits as Next, Stop ends it, and Start over waits", () => {
  h.view = base([ex({ compactions: [{ id: 9, phase: "start", startedAt: NOW - 3_000, endedAt: null }] })], { ...METER, compact: null, compacting: true });
  draw();
  expect(screen.getByText("Start over").closest("button")!.hasAttribute("inert")).toBe(true);
  const field = screen.getByLabelText("Ask the sister");
  expect(field.getAttribute("placeholder")).toBe("Ask next");
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(h.stop).toHaveBeenCalledWith("env", "m1");
  fireEvent.change(field, { target: { value: "And now?" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(document.querySelector("[data-next]")!.textContent).toContain("And now?");
  expect(h.open).not.toHaveBeenCalled();
});

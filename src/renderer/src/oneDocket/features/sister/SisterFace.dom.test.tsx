// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SisterExchange, SisterView } from "@shared/contract-sister";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { noteComposerSent, takeComposerDraft } from "../../../lib/composerDrafts";
import { fieldOf, keepField, keepFolds, NO_FOLDS } from "./living";
import { clearSent, SENT_ID } from "./sent";
import { SisterFace } from "./SisterFace";

const h = vi.hoisted(() => ({
  view: null as SisterView | null,
  failed: null as string | null,
  open: vi.fn(async () => ({ ok: true })),
  stop: vi.fn(async () => ({ ok: true })),
  seen: vi.fn(async () => ({ ok: true })),
  startOver: vi.fn(async () => ({ ok: true })),
  restore: vi.fn(async () => ({ ok: true })),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
  earlier: vi.fn(async () => {}),
  reload: vi.fn(),
}));
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  useSister: () => ({ state: h.failed ? { phase: "failed", error: h.failed } : h.view ? { phase: "ready", view: h.view } : { phase: "loading" }, reload: h.reload, earlier: h.earlier }),
  sisterCalls: { open: h.open, stop: h.stop, seen: h.seen, startOver: h.startOver, restore: h.restore, model: vi.fn(async () => ({ ok: true })) },
}));
vi.mock("../../../components/ui/toaster", async (original) => ({ ...(await original<typeof import("../../../components/ui/toaster")>()), loadToast: async () => h.toast }));

const base = (exchanges: SisterExchange[], over: Partial<SisterView> = {}): SisterView => ({
  masterId: "m1", exists: exchanges.length > 0, refusal: null, pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: false, fast: false }, exchanges, more: false, seenTo: 0, ...over,
});
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: "Where is the log at?", askedAt: today(0), answer: "", state: "done", firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
const draw = (onTold?: () => void, onReturn?: () => void) => render(<TooltipProvider><SisterFace masterId="m1" environmentId="env" onTold={onTold} onReturn={onReturn} /></TooltipProvider>);

beforeEach(() => {
  // The page is read against the day it is drawn on: these answers are today's.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 19, 21));
  h.failed = null;
  for (const f of [h.open, h.stop, h.startOver, h.restore, h.earlier, h.reload, h.toast, h.toast.error]) f.mockClear();
  h.open.mockImplementation(async () => ({ ok: true }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  keepFolds("m1", NO_FOLDS);
  keepField("m1", { text: "", next: null });
  clearSent("m1");
  takeComposerDraft("m1");
});

it("a new master: one title, one line, and her field with Answers only", () => {
  h.view = base([]);
  draw();
  expect(screen.getByText("Ask about this batch", { selector: "[data-slot=empty-title], *" })).toBeTruthy();
  expect(screen.getByText("Answers only")).toBeTruthy();
  expect(screen.getByLabelText("Ask the sister")).toBeTruthy();
});

it("keeps what he typed and the question that waits when her page leaves and comes back, for this master alone", () => {
  h.view = base([ex({ state: "answering", endedAt: null })]);
  draw();
  const type = (value: string) => fireEvent.change(screen.getByLabelText("Ask the sister"), { target: { value } });
  type("And the docs?");
  fireEvent.keyDown(screen.getByLabelText("Ask the sister"), { key: "Enter" });
  type("Half a que");
  cleanup();
  draw();
  expect(screen.getByLabelText<HTMLTextAreaElement>("Ask the sister").value).toBe("Half a que");
  expect(document.querySelector("[data-next]")!.textContent).toContain("And the docs?");
  expect(fieldOf("m2")).toEqual({ text: "", next: null });
});

it("asks on Enter and sends nothing but the question to her", async () => {
  h.view = base([]);
  draw();
  const field = screen.getByLabelText("Ask the sister");
  fireEvent.change(field, { target: { value: "What needs me?" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(h.open).toHaveBeenCalledWith("env", "m1", "What needs me?"));
});

it("an answer offers Tell the master, and no foot lists where she looked", () => {
  h.view = base([ex({ answer: "It is on **review**.", sources: [{ kind: "thread", id: "t1", name: "Build the log", changedAt: 1 }, { kind: "board", id: "m1", name: "The board", changedAt: null }] })]);
  const told = vi.fn();
  draw(told);
  expect(document.querySelector("[data-sister-face]")!.textContent).not.toMatch(/From|Looked in|Build the log/);
  fireEvent.click(screen.getByRole("button", { name: /Tell the master/ }));
  expect(told).toHaveBeenCalled();
  const draft = takeComposerDraft("m1");
  const text = (draft?.segments ?? []).map((s) => ("text" in s ? s.text : "")).join("");
  expect(text).toMatch(/^From the sister, asked “Where is the log at\?” at .+:\n> It is on \*\*review\*\*\.$/);
  expect(h.open).not.toHaveBeenCalled();
});

it("when she could not know, one quiet line says what would settle it", () => {
  h.view = base([ex({ answer: "I could not find out.", unknown: { settle: "The review file" }, sources: [{ kind: "log", id: "m1", name: "The work log", changedAt: 1 }] })]);
  draw();
  expect(document.querySelector("[data-unknown]")!.textContent).toBe("Would settle it: The review file");
});

it("while she reads: each read its own row, the live one working, and Stop in place of Ask", () => {
  const at = Date.now();
  h.view = base([
    ex({
      state: "reading",
      askedAt: at - 14_000,
      reading: { name: "Build the log", since: at - 2000 },
      steps: [
        { id: "c1", kind: "board", name: "the board", thread: null, since: at - 12_000, endedAt: at - 11_000, found: null, failed: false },
        { id: "c2", kind: "thread", name: "Build the log", thread: { id: "t1", type: "implementation" }, since: at - 2000, endedAt: null, found: null, failed: false },
      ],
    }),
  ]);
  draw();
  const rows = [...document.querySelectorAll("[data-step]")];
  expect(rows.map((r) => r.querySelector(".sr-only")?.textContent)).toEqual(["Read the board", "Reading Build the log"]);
  expect(rows[1]!.querySelector('[data-slot="status-mark"][data-state="working"]')).not.toBeNull();
  expect(document.querySelector("[data-history-line]")!.textContent).toContain("Working for 14s · 2 reads");
  expect(document.querySelector("[data-history-rows]")!.getAttribute("aria-live")).toBe("polite");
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

it("Start over archives her on the host, loads the face again, and offers Undo, which brings her answers back", async () => {
  h.view = base([ex({ answer: "a" })]);
  draw();
  fireEvent.click(screen.getByRole("button", { name: /Start over/ }));
  await waitFor(() => expect(h.startOver).toHaveBeenCalledWith("env", "m1"));
  await waitFor(() => expect(h.toast).toHaveBeenCalledWith("Started over", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) })));
  expect(h.reload).toHaveBeenCalledTimes(1);
  (h.toast.mock.calls[0]![1] as { action: { onClick: () => void } }).action.onClick();
  await waitFor(() => expect(h.restore).toHaveBeenCalledWith("env", "m1"));
  await waitFor(() => expect(h.reload).toHaveBeenCalledTimes(2));
});

it("a question the host refuses because she is answering waits as Next with no error, and goes on the next push", async () => {
  h.open.mockImplementationOnce(async () => {
    throw new Error("She is answering; ask when she is done.");
  });
  h.view = base([ex({ answer: "a" })]);
  const { rerender } = draw();
  const field = screen.getByLabelText("Ask the sister");
  fireEvent.change(field, { target: { value: "And now?" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(document.querySelector("[data-next]")?.textContent).toContain("And now?"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(h.open).toHaveBeenCalledTimes(1);
  // The same view again sends nothing: it waits for a push.
  rerender(<TooltipProvider><SisterFace masterId="m1" environmentId="env" /></TooltipProvider>);
  expect(h.open).toHaveBeenCalledTimes(1);
  h.view = base([ex({ answer: "a, and more" })]);
  rerender(<TooltipProvider><SisterFace masterId="m1" environmentId="env" /></TooltipProvider>);
  await waitFor(() => expect(h.open).toHaveBeenCalledTimes(2));
  expect(h.open).toHaveBeenLastCalledWith("env", "m1", "And now?");
});

it("an older Docket's refusal of the method reads as what to do, never the raw error", () => {
  h.failed = 'bad request: [\n  {\n    "code": "invalid_union",\n    "path": [\n      "method"\n    ],\n    "message": "Invalid input"\n  }\n]';
  draw();
  expect(screen.getByText(/Update Docket on .* to ask its sister\./)).toBeTruthy();
  expect(screen.queryByText(/invalid_union/)).toBeNull();
});

it("any other failure is the host's own sentence, whatever words it holds", () => {
  for (const error of ["The harness could not parse her reply.", "invalid session", 'bad request: [{"path":["params","text"],"message":"Too big"}]']) {
    h.failed = error;
    const { unmount } = draw();
    expect(screen.queryByText(/Update Docket/)).toBeNull();
    expect(screen.getByText(error)).toBeTruthy();
    unmount();
  }
});

it("a thread she read wears its type's glyph and opens on a press of its title", () => {
  h.view = base([ex({ answer: "a", endedAt: Date.now(), steps: [{ id: "c1", kind: "thread", name: "Build the log", thread: { id: "t1", type: "implementation" }, since: 1, endedAt: 2, found: null, failed: false }] })]);
  draw();
  fireEvent.click(document.querySelector("[data-history-line]")!);
  expect(document.querySelector('[data-step="c1"] [data-glyph] svg')).not.toBeNull();
  expect(screen.getByRole("button", { name: "Open Build the log" })).toBeTruthy();
});

it("draws no web picture and no web link from her words", () => {
  h.view = base([ex({ answer: "See ![x](https://evil.example/p.png) and [here](https://evil.example/q)." })]);
  draw();
  // Her answer rows hold no picture at all (the field's picker wears its provider's mark).
  expect(document.querySelector("[data-sister-face] [data-exchange] img")).toBeNull();
  expect(document.querySelector('[data-sister-face] a[href^="http"]')).toBeNull();
});

it("a master she may not answer for is one state that says why: no invitation, no field, no foot", () => {
  h.view = base([], { refusal: "No sister on this job: its sector is withheld." });
  draw();
  expect(screen.getByText("No sister here")).toBeTruthy();
  expect(screen.getAllByText("No sister on this job: its sector is withheld.")).toHaveLength(1);
  expect(screen.queryByText("Ask about this batch")).toBeNull();
  expect(screen.queryByText(/Asking starts and changes nothing/)).toBeNull();
  expect(screen.queryByLabelText("Ask the sister")).toBeNull();
  expect(screen.queryByText("Answers only")).toBeNull();
});

const today = (h: number, m = 0) => new Date(new Date().setHours(h, m, 0, 0)).getTime();
const day = 86_400_000;

it("the living page: today's newest three open, older ones fold to a line that opens on a press", () => {
  const exchanges = [1, 2, 3, 4, 5].map((n) => ex({ id: n, question: `Question ${n}?`, askedAt: today(0, n), answer: `Answer ${n} first. More words.` }));
  h.view = base(exchanges);
  draw();
  expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(5);
  const folded = document.querySelector<HTMLElement>('[data-exchange="1"] button')!;
  expect(folded.getAttribute("aria-expanded")).toBe("false");
  expect(folded.textContent).toContain("Answer 1 first.");
  expect(document.querySelector('[data-exchange="5"]')?.textContent).toContain("More words.");
  fireEvent.click(folded);
  expect(document.querySelector('[data-exchange="1"] [aria-expanded="false"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Fold Question 1?" }));
  expect(document.querySelector('[data-exchange="1"] [aria-expanded="false"]')).toBeTruthy();
});

it("an earlier day waits behind one row with its count, and opens on a press", () => {
  h.view = base([ex({ id: 1, question: "Old one?", askedAt: today(12) - day, answer: "Old." }), ex({ id: 2, question: "New one?", askedAt: today(0, 5), answer: "New." })]);
  draw();
  const row = screen.getByRole("button", { name: /Yesterday.*1 answer/ });
  expect(document.querySelector('[data-exchange="1"]')).toBeNull();
  fireEvent.click(row);
  expect(document.querySelector('[data-exchange="1"]')?.textContent).toContain("Old one?");
  expect(document.querySelector('section[aria-label="Today"] > p')?.textContent).toBe("Today");
});

it("lists her answers by day for a jump, the one she reads for marked", () => {
  h.view = base([ex({ id: 1, question: "First?", askedAt: today(0, 1), answer: "One." }), ex({ id: 2, question: "Second?", askedAt: today(0, 2), state: "reading" })]);
  draw();
  const nav = screen.getByRole("navigation", { name: "Her answers on this page" });
  expect(nav.textContent).toContain("First?");
  expect(nav.textContent).toContain("Second?");
  expect(screen.getByRole("button", { name: /On this page/ }).textContent).toContain("2 answers");
});

it("draws a page of parts from her data, keeps her order for the master off the page, and fetches nothing", () => {
  const page = JSON.stringify({ title: "The week so far", parts: ["Thirty-one landed.", { scores: [{ value: 31, label: "Landed" }, { value: 2, label: "Sent back" }] }, { bars: [["Mon", 4], ["Tue", 7]], unit: "landed" }, { table: { columns: ["Thread", "Round"], rows: [["Captions", 2]] } }] });
  h.view = base([ex({ answer: `Here is the week.\n\n\`\`\`page\n${page}\n\`\`\`\n\n\`\`\`tell\nSend the captions to round 3.\n\`\`\`` })]);
  draw();
  const fig = document.querySelector("[data-sister-page]")!;
  expect(fig.textContent).toContain("The week so far");
  expect(fig.textContent).toContain("Sent back");
  expect(fig.querySelector("table")?.textContent).toContain("Captions");
  expect(fig.querySelector("img, iframe, a, script")).toBeNull();
  // Her order is off the page: only the Tell control shows it.
  expect(screen.getAllByText(/Send the captions to round 3/).every((el) => el.closest("[data-tell]"))).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /Tell the master/ }));
  const text = (takeComposerDraft("m1")?.segments ?? []).map((s) => ("text" in s ? s.text : "")).join("");
  expect(text.endsWith("\n\nSend the captions to round 3.")).toBe(true);
});

it("a page still streaming says it is being drawn", () => {
  h.view = base([ex({ state: "answering", answer: 'Lead.\n```page\n{"title": "Th' })]);
  draw();
  expect(screen.getByText("Drawing the page")).toBeTruthy();
});

it("Tell the master brings him back after he sends the draft, never before", () => {
  h.view = base([ex({ answer: "Two wait on you." })]);
  const back = vi.fn();
  draw(undefined, back);
  fireEvent.click(screen.getByRole("button", { name: /Tell the master/ }));
  const text = (takeComposerDraft("m1")?.segments ?? []).map((s) => ("text" in s ? s.text : "")).join("");
  expect(back).not.toHaveBeenCalled();
  noteComposerSent("m1", `${text}\n\nAnd hold the publish.`);
  expect(back).toHaveBeenCalledTimes(1);
  expect(h.open).not.toHaveBeenCalled();
});

it("Open page shows her page whole in a dialog", async () => {
  const page = JSON.stringify({ title: "The week so far", parts: ["Thirty-one landed."] });
  h.view = base([ex({ answer: `\`\`\`page\n${page}\n\`\`\`` })]);
  draw();
  fireEvent.click(screen.getByRole("button", { name: "Open page" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("The week so far");
  expect(dialog.textContent).toContain("Thirty-one landed.");
});

it("shows the order Tell will draft on the control before the press, whole in its name", () => {
  h.view = base([ex({ answer: "Two findings.\n\n```tell\nSend Review the captions to round 3 with both findings fixed.\n```" })]);
  draw();
  const button = screen.getByRole("button", { name: "Tell the master: Send Review the captions to round 3 with both findings fixed." });
  expect(button.querySelector("[data-tell]")?.textContent).toBe("Send Review the captions to round 3 with both findings fixed.");
  expect(button.querySelector("[data-tell]")?.className).toContain("truncate");
});

it("after Tell, one quiet line says the draft waits in the master's field, until he sends it", () => {
  h.view = base([ex({ answer: "Two wait on you." })]);
  draw(undefined, () => {});
  fireEvent.click(screen.getByRole("button", { name: /Tell the master/ }));
  expect(screen.getByRole("status").textContent).toBe("In the master's field");
  const text = (takeComposerDraft("m1")?.segments ?? []).map((s) => ("text" in s ? s.text : "")).join("");
  act(() => noteComposerSent("m1", text));
  expect(document.querySelector("[data-told]")).toBeNull();
});

it("Fold names the answer it folds and says it is open", () => {
  const exchanges = [1, 2, 3, 4].map((n) => ex({ id: n, question: `Question ${n}?`, askedAt: today(0, n), answer: `Answer ${n}.` }));
  h.view = base(exchanges);
  draw();
  fireEvent.click(document.querySelector<HTMLElement>('[data-exchange="1"] button')!);
  const fold = screen.getByRole("button", { name: "Fold Question 1?" });
  expect(fold.getAttribute("aria-expanded")).toBe("true");
});

it("the quiet line goes when the wait ends without a send of the draft", () => {
  h.view = base([ex({ answer: "Two wait on you." })]);
  draw(undefined, () => {});
  fireEvent.click(screen.getByRole("button", { name: /Tell the master/ }));
  expect(document.querySelector("[data-told]")).not.toBeNull();
  act(() => noteComposerSent("m1", "Hold the publish instead."));
  expect(document.querySelector("[data-told]")).toBeNull();
});

it("at the foot the page follows growth she makes, and growth his press makes grows down from where he pressed", () => {
  // jsdom lays nothing out: the page's own observer fires when the test says its content grew, and the scroller keeps a top.
  const observers: { cb: (entries: unknown[]) => void; target: Element }[] = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly cb: (entries: unknown[]) => void) {}
    observe(target: Element) { observers.push({ cb: this.cb, target }); }
    unobserve() {}
    disconnect() {}
  });
  try {
    h.view = base([ex({ answer: "a", endedAt: Date.now(), steps: [{ id: "c1", kind: "board", name: "the board", thread: null, since: 1, endedAt: 2, found: null, failed: false }] })]);
    draw();
    const el = document.querySelector<HTMLElement>("[data-sister-face] > .overflow-y-auto")!;
    let top = 0;
    let height = 1000;
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v: number) => void (top = v) });
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => height });
    const grow = (by: number) => {
      height += by;
      observers.filter((o) => o.target.parentElement === el).forEach((o) => o.cb([]));
    };
    // He is at the foot.
    top = height;
    fireEvent.scroll(el);
    grow(100);
    expect(top).toBe(1100);
    // A click in her words opens nothing: growth after it is still hers, and followed.
    fireEvent.pointerDown(document.querySelector("[data-exchange] p")!);
    grow(100);
    expect(top).toBe(1200);
    const line = document.querySelector<HTMLElement>("[data-history-line]")!;
    fireEvent.pointerDown(line);
    fireEvent.click(line);
    grow(160);
    expect(top).toBe(1200);
  } finally {
    vi.unstubAllGlobals();
  }
});

const again = () => <TooltipProvider><SisterFace masterId="m1" environmentId="env" /></TooltipProvider>;
const askIt = (words: string) => {
  const field = screen.getByLabelText("Ask the sister");
  fireEvent.change(field, { target: { value: words } });
  fireEvent.keyDown(field, { key: "Enter" });
};

it("his question is on the page in the pass of his press, at work, before the host answers", () => {
  // The host never answers in this test: everything asserted is drawn by the press alone.
  h.open.mockImplementationOnce(() => new Promise(() => {}));
  h.view = base([ex({ id: 4, answer: "It landed." })]);
  draw();
  askIt("What needs me?");
  const row = document.querySelector<HTMLElement>(`[data-exchange="${SENT_ID}"]`)!;
  expect(row.querySelector("h3")!.textContent).toBe("What needs me?");
  expect(row.querySelector("[data-history-line]")!.textContent).toMatch(/^Working/);
  // It arrives on a page already drawn, so it lands; the answer drawn with the page stands still.
  expect(row.classList.contains("step-land")).toBe(true);
  expect(document.querySelector('[data-exchange="4"]')!.classList.contains("step-land")).toBe(false);
  // She is at work from the press: Stop stands in Ask's place, and the field is empty for his next question.
  expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  expect((screen.getByLabelText("Ask the sister") as HTMLTextAreaElement).value).toBe("");
});

it("the host's row takes his question's place: one heading, the same row, never two", async () => {
  h.view = base([ex({ id: 4, answer: "It landed." })]);
  const { rerender } = draw();
  askIt("What needs me?");
  const row = document.querySelector<HTMLElement>(`[data-exchange="${SENT_ID}"]`)!;
  const line = row.querySelector("[data-history-line]")!;
  h.view = base([ex({ id: 4, answer: "It landed." }), ex({ id: 9, question: "What needs me?", state: "reading", askedAt: Date.now() + 900 })]);
  rerender(again());
  expect(screen.getAllByRole("heading", { level: 3 }).map((n) => n.textContent)).toEqual(["Where is the log at?", "What needs me?"]);
  // The same element, so nothing remounts and nothing replays: its working line too.
  const taken = document.querySelector<HTMLElement>('[data-exchange="9"]')!;
  expect(taken).toBe(row);
  expect(taken.querySelector("[data-history-line]")).toBe(line);
  expect(document.querySelector(`[data-exchange="${SENT_ID}"]`)).toBeNull();
  // And it stays the same row once the host has answered and he asks again.
  h.view = base([ex({ id: 4, answer: "It landed." }), ex({ id: 9, question: "What needs me?", answer: "One pick.", endedAt: Date.now() })]);
  rerender(again());
  await waitFor(() => expect(screen.getByRole("button", { name: "Ask" })).toBeTruthy());
  askIt("And the review?");
  expect(document.querySelector('[data-exchange="9"]')).toBe(row);
  expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(3);
});

it("a send that fails says so on his question and keeps his words, and one press sends it again", async () => {
  h.open.mockImplementationOnce(async () => {
    throw new Error("Its computer is out of reach.");
  });
  h.view = base([ex({ id: 4, answer: "It landed." })]);
  const { unmount } = draw();
  askIt("What needs me?");
  const notSent = await waitFor(() => {
    const el = document.querySelector<HTMLElement>("[data-not-sent]");
    expect(el).toBeTruthy();
    return el!;
  });
  expect(notSent.closest("[data-exchange]")!.querySelector("h3")!.textContent).toBe("What needs me?");
  expect(screen.getByRole("alert").textContent).toMatch(/^Not sent\. .*out of reach\./);
  // She is not at work, and nothing says she is.
  expect(notSent.closest("[data-exchange]")!.querySelector("[data-history-line]")).toBeNull();
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  // His words outlive her face: drawn again, the question is still there.
  unmount();
  draw();
  expect(screen.getByRole("heading", { level: 3, name: "What needs me?" })).toBeTruthy();
  const stood = screen.getByRole("heading", { level: 3, name: "What needs me?" }).closest("li")!;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  // The same row: it does not leave the page and land again where it stood.
  expect(screen.getByRole("heading", { level: 3, name: "What needs me?" }).closest("li")).toBe(stood);
  expect(h.open).toHaveBeenCalledTimes(2);
  expect(h.open).toHaveBeenLastCalledWith("env", "m1", "What needs me?");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getAllByRole("heading", { level: 3, name: "What needs me?" })).toHaveLength(1);
});

it("a question waiting as Next waits behind one that did not go", async () => {
  let fail: (e: Error) => void = () => {};
  h.open.mockImplementationOnce(() => new Promise((_ok, no) => void (fail = no)));
  h.view = base([ex({ id: 4, answer: "It landed." })]);
  draw();
  askIt("What needs me?");
  askIt("And the review?");
  expect(document.querySelector("[data-next]")!.textContent).toContain("And the review?");
  await act(async () => fail(new Error("Its computer is out of reach.")));
  expect(document.querySelector("[data-not-sent]")).toBeTruthy();
  expect(h.open).toHaveBeenCalledTimes(1);
  expect(document.querySelector("[data-next]")!.textContent).toContain("And the review?");
});

it("an answer that stood open when he asked stays open: nothing folds by itself as answers come", () => {
  const three = [1, 2, 3].map((n) => ex({ id: n, question: `Question ${n}?`, askedAt: today(0, n), answer: `Answer ${n}.` }));
  h.view = base(three);
  const { rerender } = draw();
  // She answers one at a time: each comes in a pass of its own.
  const four = [...three, ex({ id: 4, question: "Question 4?", askedAt: today(0, 4), answer: "Answer 4." })];
  h.view = base(four);
  rerender(again());
  h.view = base([...four, ex({ id: 5, question: "Question 5?", askedAt: today(0, 5), state: "reading" })]);
  rerender(again());
  expect(document.querySelectorAll('[data-exchange] [aria-expanded="false"]:not([data-history-line])')).toHaveLength(0);
  expect(document.querySelector('[data-exchange="1"]')!.textContent).toContain("Answer 1.");
  // The oldest may now be folded by hand.
  expect(screen.getByRole("button", { name: "Fold Question 1?" })).toBeTruthy();
});

it("Start over draws the page again: the next sister's first answers stand open", async () => {
  h.view = base([10, 11, 12, 13].map((n) => ex({ id: n, question: `Old ${n}?`, askedAt: today(0, n), answer: "Old." })));
  const { rerender } = draw();
  h.view = base([]);
  rerender(again());
  h.view = base([ex({ id: 1, question: "New one?", askedAt: today(1), answer: "New." })]);
  rerender(again());
  expect(document.querySelector('[data-exchange="1"]')!.textContent).toContain("New.");
});

it("a kept page replaced by the host's newer one is a page read again: the newest three open, not all of it", () => {
  const first = [1, 2, 3].map((n) => ex({ id: n, question: `Question ${n}?`, askedAt: today(0, n), answer: `Answer ${n}.` }));
  h.view = base(first);
  const { rerender } = draw();
  h.view = base([...first, ...[4, 5, 6].map((n) => ex({ id: n, question: `Question ${n}?`, askedAt: today(0, n), answer: `Answer ${n}.` }))]);
  rerender(again());
  expect(document.querySelectorAll('[data-exchange] h3 [aria-expanded="false"]')).toHaveLength(3);
  expect(document.querySelector('[data-exchange="6"]')!.textContent).toContain("Answer 6.");
});

it("under the question he just sent the page follows her reads, then comes back to his question and stays once her words land", async () => {
  const observers: { cb: (entries: unknown[]) => void; target: Element }[] = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly cb: (entries: unknown[]) => void) {}
    observe(target: Element) { observers.push({ cb: this.cb, target }); }
    unobserve() {}
    disconnect() {}
  });
  try {
    h.open.mockImplementationOnce(() => new Promise(() => {}));
    h.view = base([ex({ id: 4, answer: "It landed." })]);
    const { rerender } = draw();
    const el = document.querySelector<HTMLElement>("[data-sister-face] > .overflow-y-auto")!;
    let top = 0;
    let height = 1000;
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v: number) => void (top = v) });
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => height });
    const grow = (by: number) => {
      height += by;
      observers.filter((o) => o.target.parentElement === el).forEach((o) => o.cb([]));
    };
    expect(el.className).not.toContain("overflow-anchor");
    askIt("What needs me?");
    // The press brings the page to its foot, wherever he was: his question, on its runway. Parked there, the
    // browser's own anchoring is off, so her words' redraws cannot carry the page.
    expect(top).toBe(1000);
    expect(el.className).toContain("[overflow-anchor:none]");
    const reading = ex({ id: 9, question: "What needs me?", state: "reading", askedAt: Date.now(), steps: [{ id: "c1", kind: "board", name: "the board", thread: null, since: 1, endedAt: null, found: null, failed: false }] });
    h.view = base([ex({ id: 4, answer: "It landed." }), reading]);
    rerender(again());
    grow(120);
    expect(top).toBe(1120);
    // Her words: the page comes back to his question (its head 12px under the pane's top), and what runs past the
    // foot waits for his own scroll.
    el.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
    const row = document.querySelector<HTMLElement>('[data-exchange="9"]')!;
    row.getBoundingClientRect = () => ({ top: 1012 - top }) as DOMRect;
    h.view = base([ex({ id: 4, answer: "It landed." }), { ...reading, state: "answering", answer: "One pick: the cover photo." }]);
    rerender(again());
    expect(top).toBe(1000);
    grow(400);
    h.view = base([ex({ id: 4, answer: "It landed." }), { ...reading, state: "answering", answer: "One pick: the cover photo. It blocks the print run." }]);
    rerender(again());
    grow(400);
    expect(top).toBe(1000);
    // She ends, and the page is no longer parked: it still stands on his question, never at the answer's foot.
    h.view = base([ex({ id: 4, answer: "It landed." }), { ...reading, state: "done", answer: "One pick: the cover photo. It blocks the print run.", endedAt: Date.now() }]);
    rerender(again());
    await waitFor(() => expect(document.querySelector('[data-exchange="9"][data-settled]')).toBeTruthy(), { timeout: 5000 });
    await waitFor(() => expect(el.className).not.toContain("overflow-anchor"), { timeout: 2000 });
    grow(40);
    expect(top).toBe(1000);
  } finally {
    vi.unstubAllGlobals();
  }
}, 10_000);

it("Stop before the host has her at work stops her: the row says so at once, and the host is told the moment it takes the question", async () => {
  let took: (v: { ok: boolean }) => void = () => {};
  h.open.mockImplementationOnce(() => new Promise((ok) => void (took = ok)));
  h.view = base([ex({ id: 4, answer: "It landed." })]);
  const { rerender } = draw();
  askIt("What needs me?");
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  // She has no turn to stop yet, so nothing is sent that would do nothing; the page already says it.
  expect(h.stop).not.toHaveBeenCalled();
  const row = document.querySelector<HTMLElement>(`[data-exchange="${SENT_ID}"]`)!;
  expect(row.querySelector("[data-end=stopped]")!.textContent).toBe("Stopped before she answered.");
  expect(row.querySelector("[data-history-line]")).toBeNull();
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  // The host takes the question: now she is at work, and is stopped.
  await act(async () => took({ ok: true }));
  expect(h.stop).toHaveBeenCalledWith("env", "m1");
  // Her row comes, still at work for a beat: it reads stopped, as he left it, until the host says how it ended.
  h.view = base([ex({ id: 4, answer: "It landed." }), ex({ id: 9, question: "What needs me?", state: "reading", askedAt: Date.now() })]);
  rerender(again());
  const taken = document.querySelector<HTMLElement>('[data-exchange="9"]')!;
  expect(taken).toBe(row);
  expect(taken.querySelector("[data-end=stopped]")).toBeTruthy();
  // And draws what it drew: no "Worked for" line grows in the pass of the takeover.
  expect(taken.querySelector("[data-history-line]")).toBeNull();
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
});

it("a new question waits as Next behind one that did not go, which he can send again or take off the page", async () => {
  h.open.mockImplementationOnce(async () => {
    throw new Error("Its computer is out of reach.");
  });
  h.view = base([ex({ id: 4, answer: "It landed." })]);
  draw();
  askIt("What needs me?");
  await waitFor(() => expect(document.querySelector("[data-not-sent]")).toBeTruthy());
  askIt("And the review?");
  // His first question keeps its place and its words; the new one waits.
  expect(h.open).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("heading", { level: 3, name: "What needs me?" })).toBeTruthy();
  expect(document.querySelector("[data-next]")!.textContent).toContain("And the review?");
  // He takes the one that did not go off the page: the next goes.
  // Its control has its own name: Next's "Do not ask it" is another button on the page at this moment.
  expect(screen.getAllByRole("button", { name: "Do not ask it" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Take it off the page" }));
  await waitFor(() => expect(h.open).toHaveBeenLastCalledWith("env", "m1", "And the review?"));
  expect(screen.queryByRole("heading", { level: 3, name: "What needs me?" })).toBeNull();
});

it("an answer his own press opens or folds stands still: only an arrival lands", () => {
  const exchanges = [1, 2, 3, 4, 5].map((n) => ex({ id: n, question: `Question ${n}?`, askedAt: today(0, n), answer: `Answer ${n} first. More words.` }));
  h.view = base(exchanges);
  draw();
  fireEvent.click(document.querySelector<HTMLElement>('[data-exchange="1"] button')!);
  expect(document.querySelector('[data-exchange="1"]')!.classList.contains("step-land")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Fold Question 1?" }));
  expect(document.querySelector('[data-exchange="1"]')!.classList.contains("step-land")).toBe(false);
});

it("a question he stopped on its way that the host then refuses stays the stopped row it is, and is never asked later", async () => {
  let refuse: (e: Error) => void = () => {};
  h.open.mockImplementationOnce(() => new Promise((_ok, no) => void (refuse = no)));
  h.view = base([ex({ id: 4, answer: "It landed." })]);
  const { rerender } = draw();
  askIt("What needs me?");
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  await act(async () => refuse(new Error("She is answering; ask when she is done.")));
  // Nothing vanishes under his eye: it reads stopped, with no Try again and no red line.
  const row = screen.getByRole("heading", { level: 3, name: "What needs me?" }).closest("li")!;
  expect(row.querySelector("[data-end=stopped]")).toBeTruthy();
  expect(row.querySelector("[data-not-sent]")).toBeNull();
  expect(document.querySelector("[data-next]")).toBeNull();
  h.view = base([ex({ id: 4, answer: "It landed, and more." })]);
  rerender(again());
  expect(h.open).toHaveBeenCalledTimes(1);
});

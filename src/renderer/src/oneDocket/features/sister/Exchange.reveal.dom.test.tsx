// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { SisterExchange } from "@shared/contract-sister";
import { MotionGlobalConfig } from "motion/react";
import { useContext, useSyncExternalStore } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { RevealTurnContext, revealDrainForTest, useReportReveal } from "../../../surfaces/revealDrain";
import { Answer } from "./Exchange";

/**
 * Her words go to the app's one reveal (surfaces/AgentMarkdown.tsx) with what it needs to play them out: these hold
 * the wiring. The reveal itself is AgentMarkdown's own, tested there; here it is a stand-in that says what it was given.
 */
type Drawn = { text: string; streaming?: boolean; revealFromStart?: boolean; leadMs?: number; turn: string | null };
const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { drawn: [] as Drawn[], revealing: false };
  return {
    state,
    watch: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
    /** The stand-in's reveal starts or drains, as the real one's pacer says. */
    reveal: (on: boolean) => {
      state.revealing = on;
      for (const l of [...listeners]) l();
    },
  };
});
vi.mock("../../../surfaces/AgentMarkdown", () => ({
  AgentMarkdown: (props: Omit<Drawn, "turn">) => {
    const turn = useContext(RevealTurnContext);
    // As the real part does: it reports its reveal under the turn it is drawn in, from its first commit.
    useReportReveal(useSyncExternalStore(h.watch, () => h.state.revealing));
    h.state.drawn.push({ ...props, turn });
    return <p data-words>{props.text}</p>;
  },
}));

const asked = Date.UTC(2026, 11, 19, 21);
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: "What needs me?", askedAt: asked, answer: "", state: "done", firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
const step = { id: "c1", kind: "board" as const, name: "the board", thread: null, since: asked + 1000, endedAt: asked + 2000, found: null, failed: false };
const draw = (e: SisterExchange) => render(<TooltipProvider><ol><Answer exchange={e} told={false} leadMs={250} onTell={() => {}} /></ol></TooltipProvider>);
const last = () => h.state.drawn.at(-1)!;

afterEach(() => {
  cleanup();
  revealDrainForTest.reset();
  h.state.drawn.length = 0;
  h.state.revealing = false;
  MotionGlobalConfig.skipAnimations = false;
});

it("an answer that came to the page at work reveals from its first word, though it arrives whole and ended", () => {
  const { rerender } = draw(ex({ state: "reading", steps: [{ ...step, endedAt: null }] }));
  expect(h.state.drawn).toHaveLength(0);
  // Her model's whole answer in one push, already done: nothing streamed, and it still plays out.
  rerender(<TooltipProvider><ol><Answer exchange={ex({ answer: "One pick: the cover photo.", endedAt: asked + 14_000, steps: [step] })} told={false} leadMs={250} onTell={() => {}} /></ol></TooltipProvider>);
  expect(last()).toMatchObject({ text: "One pick: the cover photo.", streaming: false, revealFromStart: true, leadMs: 250 });
  expect(last().turn).toBeTruthy();
});

it("an answer drawn with the page is history: it stands whole, with no reveal", () => {
  draw(ex({ answer: "One pick: the cover photo.", endedAt: asked + 14_000, steps: [step] }));
  expect(last()).toMatchObject({ streaming: false, revealFromStart: false });
  expect(document.querySelector("[data-settled]")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Tell the master/ })).toBeTruthy();
});

it("while she writes, her last words stream", () => {
  draw(ex({ state: "answering", answer: "One pick", steps: [step] }));
  expect(last()).toMatchObject({ streaming: true });
});

it("the section settles only when her words are all shown: the line keeps working and its foot waits", async () => {
  // jsdom runs no animations: the old tense would never leave.
  MotionGlobalConfig.skipAnimations = true;
  const done = ex({ answer: "I could not find out.", endedAt: asked + 14_000, steps: [step], unknown: { settle: "The printer's own answer" } });
  const settledSaid = vi.fn();
  const section = (e: SisterExchange) => <TooltipProvider><ol><Answer exchange={e} told={false} runway={{ px: 500 }} onSettled={settledSaid} onTell={() => {}} /></ol></TooltipProvider>;
  const { rerender } = render(section(ex({ state: "reading", steps: [{ ...step, endedAt: null }] })));
  // Her whole answer lands, ended; its reveal reports under the section's own turn from its first commit.
  h.state.revealing = true;
  rerender(section(done));
  expect(document.querySelector("[data-settled]")).toBeNull();
  // The runway holds its room until then.
  expect(settledSaid).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLElement>("[data-exchange]")!.style.minHeight).toBe("500px");
  expect(document.querySelector("[data-history-line]")!.textContent).toMatch(/^Working for 14s/);
  expect(screen.queryByRole("button", { name: /Tell the master/ })).toBeNull();
  expect(document.querySelector("[data-unknown]")).toBeNull();
  act(() => h.reveal(false));
  expect(document.querySelector("[data-settled]")).toBeTruthy();
  // The line changes tense in place (MorphText), a beat after.
  await waitFor(() => expect(document.querySelector("[data-history-line]")!.textContent).toMatch(/^Worked for 14s/));
  // What ends the section arrives now, and lands.
  expect(screen.getByRole("button", { name: /Tell the master/ }).parentElement!.classList.contains("step-land")).toBe(true);
  expect(document.querySelector("[data-unknown]")!.textContent).toContain("The printer's own answer");
  // And the page is told, once, so the runway may retire.
  expect(settledSaid).toHaveBeenCalledTimes(1);
});

it("a retiring runway closes the room it did not use", () => {
  render(<TooltipProvider><ol><Answer exchange={ex({ answer: "One pick.", endedAt: asked + 4000 })} told={false} runway={{ px: 500, retiring: true }} onTell={() => {}} /></ol></TooltipProvider>);
  const row = document.querySelector<HTMLElement>("[data-exchange]")!;
  expect(row.style.minHeight).toBe("0px");
  expect(row.className).toContain("transition-[min-height]");
});

// @vitest-environment jsdom
/** The run plan card on a master's page: what it reads from the host, what a press sends, and what a refusal says. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const h = vi.hoisted(() => ({
  request: vi.fn<(method: string, params: unknown) => Promise<unknown>>(),
  push: null as null | ((push: unknown) => void),
  open: null as null | (() => void),
  caps: null as null | string[],
  sharedLink: null as null | {
    request: (method: string, params: unknown) => Promise<unknown>;
    onPush: (listener: (push: unknown) => void) => () => void;
    onOpen: (listener: () => void) => () => void;
  },
}));

const hello = () => ({ lastHello: h.caps ? { caps: h.caps, key: { id: "k", name: "Phone" } } : null });
vi.mock("../../../../lib/connection", () => ({
  useEnvironmentStatus: () => hello(),
  useEnvironmentStatuses: () => new Map([["box", hello()]]),
  registry: {
    link: () =>
      h.sharedLink ?? {
        request: (method: string, params: unknown) => h.request(method, params),
        onPush: (listener: (push: unknown) => void) => {
          h.push = listener;
          return () => undefined;
        },
        onOpen: (listener: () => void) => {
          h.open = listener;
          return () => undefined;
        },
      },
  },
}));
vi.mock("../../../../lib/connection/status", () => ({ useEnvironmentStatus: () => hello(), useEnvironments: () => [{ id: "box", name: "The box", platform: "linux" }] }));
// Base UI's panel unmounts only after its exit, which jsdom never runs: a stand-in that shows what it holds while open.
vi.mock("../../../../components/ui/collapsible", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../../components/ui/collapsible")>();
  const { createContext, useContext } = await import("react");
  const Open = createContext(false);
  return {
    ...real,
    Collapsible: ({ open, children }: { open?: boolean; children?: React.ReactNode }) => <Open.Provider value={!!open}>{children}</Open.Provider>,
    CollapsibleContent: ({ children }: { children?: React.ReactNode }) => (useContext(Open) ? <div>{children}</div> : null),
  };
});

import { TooltipProvider } from "../../../../components/ui/tooltip";
import { answerOf, fixtureFacts, largePlan, oneRoundPlan, smallPlan } from "./planFixture";
import { planView, readAlone } from "./planModel";
import { PlanLine, RunPlanCard } from "./RunPlanCard";
import { MasterPlanSlot, PlanSlotContext } from "./MasterPlan";
import { MOVED_WORDS, RUN_PLAN_GET_TIMEOUT_MS, hasKnownPlan, resetPlanCache, shownPlan, useKnownPlan, usePlan } from "./usePlan";
import type { SessionMeta } from "../../../../lib/tcserver/types";
import type { PlanAnswer } from "./planWire";

function Page({ expected }: { expected?: boolean }) {
  const store = usePlan("m1", "box");
  return <RunPlanCard store={store} facts={fixtureFacts()} held={null} expected={expected} />;
}

const draw = (expected?: boolean) => render(<TooltipProvider><Page expected={expected} /></TooltipProvider>);
const settle = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});
const answering = (answers: Record<string, unknown>) =>
  h.request.mockImplementation((method) => {
    const answer = answers[method];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });

beforeEach(() => {
  h.request.mockReset();
  h.push = null;
  h.caps = null;
  h.sharedLink = null;
  resetPlanCache();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the run plan card", () => {
  it("draws nothing for a master with no plan", async () => {
    answering({ "runPlan.get": answerOf(null) });
    draw();
    await settle();
    expect(document.querySelector("[data-run-plan]")).toBeNull();
  });

  it("reads the plan from the master's host and draws look A's table", async () => {
    answering({ "runPlan.get": answerOf(smallPlan()) });
    draw();
    await settle();
    expect(h.request).toHaveBeenCalledWith("runPlan.get", { masterId: "m1" });
    expect(screen.getByText("Run plan")).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Thread", "Model", "Review", "Computer"]);
    const table = within(screen.getByRole("table"));
    expect(table.getByText("With Start")).toBeTruthy();
    expect(table.getByText("On your word")).toBeTruthy();
    expect(table.getByText("How other guides sell maps")).toBeTruthy();
  });

  it("draws an 86-thread plan as group rows that open to their threads", async () => {
    answering({ "runPlan.get": answerOf(largePlan()) });
    draw();
    await settle();
    // The table's shape; the narrow list holds the same rows, and CSS shows one of the two by the card's width.
    expect(document.querySelectorAll("table [data-plan-group]")).toHaveLength(8);
    expect(document.querySelectorAll("[data-plan-thread]")).toHaveLength(0);
    fireEvent.click(screen.getAllByRole("button", { name: /Looks/ })[0]!);
    expect(document.querySelectorAll("table [data-plan-thread]")).toHaveLength(10);
    // One fold for both shapes: the narrow list opened with it.
    expect(document.querySelectorAll("[data-plan-thread]")).toHaveLength(20);
  });

  it("draws no round heading for a plan of one round", async () => {
    answering({ "runPlan.get": answerOf(oneRoundPlan()) });
    draw();
    await settle();
    expect(document.querySelector("[data-plan-round]")).toBeNull();
    expect(screen.queryByRole("button", { name: /only$/ })).toBeNull();
  });

  it("presses Start with the rev he saw, and takes the host's answer", async () => {
    const started = largePlan(true);
    answering({ "runPlan.get": answerOf(largePlan()), "runPlan.start": { ...answerOf(started), approved: [] } });
    draw();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.start", { masterId: "m1", rev: 7, scope: "all" });
    await settle();
    // Round 1 runs: its heading is its counts; round 2 waits on his word.
    expect(document.querySelector('[data-plan-round="r1"] [data-round-started]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Start round 2" })).toBeTruthy();
  });

  it("presses one round alone", async () => {
    answering({ "runPlan.get": answerOf(largePlan()), "runPlan.start": { ...answerOf(largePlan()), approved: [] } });
    draw();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Round 1 only" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.start", { masterId: "m1", rev: 7, scope: { round: "r1" } });
  });

  it("lets a round that waits on his word go with release", async () => {
    answering({ "runPlan.get": answerOf(largePlan(true)), "runPlan.release": { ...answerOf(largePlan(true)), approved: [] } });
    draw();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start round 2" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.release", { masterId: "m1", rev: 9, round: "r2" });
  });

  it("holds every press while one is out", async () => {
    let answer: (value: unknown) => void = () => undefined;
    h.request.mockImplementation((method) => (method === "runPlan.get" ? Promise.resolve(answerOf(largePlan())) : new Promise((resolve) => (answer = resolve))));
    draw();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect((screen.getByRole("button", { name: /Round 1 only/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Start/ }));
    expect(h.request.mock.calls.filter(([method]) => method === "runPlan.start")).toHaveLength(1);
    await act(async () => answer({ ...answerOf(largePlan(true)), approved: [] }));
  });

  it("reads the plan again when it moved since he looked, and says so", async () => {
    const moved = smallPlan();
    moved.rev = 5;
    let reads = 0;
    h.request.mockImplementation((method) => {
      if (method === "runPlan.get") return Promise.resolve(answerOf(reads++ === 0 ? smallPlan() : moved));
      return Promise.reject(new Error("moved: the plan is at rev 5"));
    });
    draw();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await settle();
    // A look again, not a fault: said as a status in the plain ink.
    expect(screen.getByText(MOVED_WORDS).getAttribute("role")).toBe("status");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(reads).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.start", { masterId: "m1", rev: 5, scope: "all" });
  });

  it("says in the card why the host refused a press", async () => {
    answering({ "runPlan.get": answerOf(smallPlan()), "runPlan.start": new Error("refused: only his press starts a plan") });
    draw();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("Refused: only his press starts a plan");
  });

  it("holds Start on a key that may not press", async () => {
    h.caps = ["read", "operate"];
    answering({ "runPlan.get": answerOf(smallPlan()) });
    draw();
    await settle();
    expect((screen.getByRole("button", { name: "Start" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("reads again on a push that names another seq or rev, and not on one that names its own", async () => {
    answering({ "runPlan.get": answerOf(smallPlan()) });
    draw();
    await settle();
    const reads = () => h.request.mock.calls.filter(([method]) => method === "runPlan.get").length;
    act(() => h.push?.({ push: "run-plan", masterId: "m1", rev: 4, seq: 4, state: "proposed", toApprove: 3 }));
    act(() => h.push?.({ push: "run-plan", masterId: "other", rev: 8, seq: 8, state: "proposed", toApprove: 3 }));
    expect(reads()).toBe(1);
    // The host's own write (a start) moves the seq alone.
    act(() => h.push?.({ push: "run-plan", masterId: "m1", rev: 4, seq: 5, state: "running", toApprove: 0 }));
    expect(reads()).toBe(2);
  });

  it("holds a later round from its menu and begins it now, past its rule", async () => {
    const plan = largePlan(true);
    answering({ "runPlan.get": answerOf(plan), "runPlan.hold": { ...answerOf(plan), approved: [] }, "runPlan.release": { ...answerOf(plan), approved: [] } });
    draw();
    await settle();
    fireEvent.click(screen.getAllByRole("button", { name: "Round 3: When round 2 is done" })[0]!);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Hold" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.hold", { masterId: "m1", rev: 9, round: "r3", on: true });
    await settle();
    fireEvent.click(screen.getAllByRole("button", { name: "Round 3: When round 2 is done" })[0]!);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Start now" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.release", { masterId: "m1", rev: 9, round: "r3" });
  });

  it("says on the folded line what waits for him after Start, and draws a row's note against his ways", async () => {
    const plan = largePlan(true);
    plan.rounds[1]!.releasedAt = 3;
    plan.threads.push({ ...plan.threads[0]!, id: "late", title: "One more page", runs: [], approved: undefined });
    const alone = readAlone(plan, fixtureFacts().recipe);
    const view = {
      ...alone,
      threads: alone.threads.map((t) => (t.id === "late" ? { ...t, notes: ["Your bar: Opus 9."] } : t)),
      waitLine: { title: "1 added thread waits for you" },
    };
    answering({ "runPlan.get": answerOf(plan, { view }) });
    draw();
    await settle();
    // Something waits: the card is open, and the addition's row carries its note.
    expect(document.querySelector("[data-plan-thread=late] [data-plan-ways]")?.textContent).toBe("Your bar: Opus 9.");
    fireEvent.click(screen.getByRole("button", { name: "Fold the run plan" }));
    expect(document.querySelector("[data-plan-waits]")?.textContent).toBe("1 added thread waits for you");
  });

  it("draws the plan's fallback model in the foot, so his Start approves a model he can see", async () => {
    const plan = largePlan();
    plan.ifLimited = { provider: "claude", model: "claude-opus-5-5", reasoning: "high" };
    answering({ "runPlan.get": answerOf(plan) });
    draw();
    await settle();
    expect(document.querySelector("[data-plan-if-limited]")?.textContent).toMatch(/If a model is out.*Opus 5\.5.*High/);
    answering({ "runPlan.get": answerOf(largePlan()) });
    cleanup();
    draw();
    await settle();
    expect(document.querySelector("[data-plan-if-limited]")).toBeNull();
  });

  it("after Start names its press by what it starts and sends only the rows it lists", async () => {
    const plan = largePlan(true);
    plan.rounds[1]!.releasedAt = 3;
    plan.threads.push({ ...plan.threads[0]!, id: "late", title: "One more page", runs: [], approved: undefined });
    answering({ "runPlan.get": answerOf(plan), "runPlan.start": { ...answerOf(plan), approved: ["late"] } });
    draw();
    await settle();
    expect(document.querySelector("[data-plan-waiting-head]")?.textContent).toBe("Waits for your Start");
    fireEvent.click(screen.getByRole("button", { name: "Start 1 added thread" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.start", { masterId: "m1", rev: 9, scope: { items: ["late"] } });
  });

  it("opens a card he folded once the master changes a thread or adds another: a new Start he has not seen", async () => {
    const plan = largePlan(true);
    plan.rounds[1]!.releasedAt = 3;
    plan.threads.push({ ...plan.threads[0]!, id: "late", title: "One more page", runs: [], approved: undefined });
    let answer = answerOf(plan);
    h.request.mockImplementation((method) => Promise.resolve(method === "runPlan.get" ? answer : undefined));
    draw();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Fold the run plan" }));
    expect(document.querySelector("[data-run-plan]")).toBeNull();
    // The master changes a round-3 thread he approved: the press is now "Start 2 threads", and the card opens.
    const next = structuredClone(plan);
    const moved = next.threads.find((t) => t.round === "r3")!;
    moved.changed = { by: "master", at: 5, fields: ["computer"], was: { computer: null } };
    const alone = readAlone(next, fixtureFacts().recipe);
    answer = answerOf({ ...next, rev: next.rev + 1 }, { view: { ...alone, threads: alone.threads.map((t) => (t.id === moved.id ? { ...t, state: "changed" as const } : t)) } });
    await act(async () => h.push?.({ push: "run-plan", masterId: "m1", rev: next.rev + 1, seq: (next.seq ?? 0) + 1, state: "running", toApprove: 2 }));
    await settle();
    expect(document.querySelector("[data-run-plan]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Start 2 threads" })).toBeTruthy();
  });

  it("in One Docket's slot under the board's head, presses the same and names the rev a go sends", async () => {
    const plan = largePlan(true);
    plan.rounds[1]!.releasedAt = 3;
    plan.threads.push({ ...plan.threads[0]!, id: "late", title: "One more page", runs: [], approved: undefined });
    answering({ "runPlan.get": answerOf(plan), "runPlan.start": { ...answerOf(plan), approved: ["late"] } });
    const master = { id: "m1", isMaster: true, environmentId: "box", title: "Master" } as never;
    render(
      <TooltipProvider>
        <PlanSlotContext.Provider value={{ master, steps: [], held: null, expected: true }}>
          <MasterPlanSlot masterId="m1" environmentId="box" />
        </PlanSlotContext.Provider>
      </TooltipProvider>,
    );
    await settle();
    // The composer's go sends the rev of the plan this slot shows.
    expect(shownPlan("m1")?.rev).toBe(plan.rev);
    fireEvent.click(screen.getByRole("button", { name: "Start 1 added thread" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.start", { masterId: "m1", rev: plan.rev, scope: { items: ["late"] } });
  });

  it("folds to one line once nothing waits for him, and opens again on a press", async () => {
    const plan = largePlan(true);
    plan.rounds[1]!.releasedAt = 3;
    answering({ "runPlan.get": answerOf(plan) satisfies PlanAnswer });
    draw();
    await settle();
    expect(document.querySelector("[data-run-plan]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open the run plan" }));
    expect(document.querySelector("[data-run-plan]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fold the run plan" }));
    expect(document.querySelector("[data-run-plan]")).toBeNull();
  });

  it("folds while a plan waits and keeps Start on the folded line", async () => {
    answering({ "runPlan.get": answerOf(largePlan()), "runPlan.start": { ...answerOf(largePlan()), approved: [] } });
    draw();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Fold the run plan" }));
    expect(document.querySelector("[data-run-plan]")).toBeNull();
    const line = document.querySelector("[data-plan-line]") as HTMLElement;
    // The first round alone stays in the open card; the line holds the one press.
    expect(within(line).queryByRole("button", { name: "Round 1 only" })).toBeNull();
    fireEvent.click(within(line).getByRole("button", { name: "Start" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.start", { masterId: "m1", rev: 7, scope: "all" });
  });

  it("opens again when the plan he folded moves to a new revision, and stays folded when only a start moved it", async () => {
    const plan = largePlan();
    let next = plan;
    h.request.mockImplementation(() => Promise.resolve(answerOf(next)));
    draw();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Fold the run plan" }));
    expect(document.querySelector("[data-run-plan]")).toBeNull();
    // The host's own write moves the seq alone: the fold holds.
    next = { ...plan, seq: plan.seq + 1 };
    act(() => h.push?.({ push: "run-plan", masterId: "m1", rev: plan.rev, seq: plan.seq + 1, state: "proposed", toApprove: 86 }));
    await settle();
    expect(document.querySelector("[data-run-plan]")).toBeNull();
    // The master changed the plan: a new revision, and the card he would press opens again.
    next = { ...plan, rev: plan.rev + 1, seq: plan.seq + 2 };
    act(() => h.push?.({ push: "run-plan", masterId: "m1", rev: plan.rev + 1, seq: plan.seq + 2, state: "proposed", toApprove: 86 }));
    await settle();
    expect(document.querySelector("[data-run-plan]")).not.toBeNull();
    expect(document.querySelector("[data-plan-line]")).toBeNull();
  });

  it("never presses on its own: not on mount, a push, a moved plan's read or a fold", async () => {
    const moved = smallPlan();
    moved.rev = 5;
    let reads = 0;
    h.request.mockImplementation((method) => {
      if (method === "runPlan.get") return Promise.resolve(answerOf(reads++ === 0 ? smallPlan() : moved));
      return Promise.reject(new Error("moved: the plan is at rev 5"));
    });
    draw();
    await settle();
    act(() => h.push?.({ push: "run-plan", masterId: "m1", rev: 6, seq: 6, state: "proposed", toApprove: 3 }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Fold the run plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Open the run plan" }));
    const presses = () => h.request.mock.calls.filter(([method]) => method === "runPlan.start" || method === "runPlan.release").length;
    expect(presses()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await settle();
    expect(presses()).toBe(1);
    // The moved refusal reads the plan again and waits: nothing presses for him.
    await settle();
    expect(presses()).toBe(1);
  });

  it("says a failed read of a plan known to be there, and Try again keeps that line, busy, until the answer replaces it", async () => {
    h.request.mockImplementationOnce(() => Promise.reject(new Error("socket closed")));
    draw(true);
    await settle();
    let answer!: (value: unknown) => void;
    h.request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    // His press never brings the bones back: the line he pressed stays, its button busy and still his to focus.
    expect(h.request).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load the run plan");
    expect(document.querySelector("[data-region][aria-busy]")).toBeNull();
    const again = screen.getByRole("alert").querySelector("button")!;
    expect(again.getAttribute("aria-disabled")).toBe("true");
    expect(again.hasAttribute("disabled")).toBe(false);
    fireEvent.click(again);
    expect(h.request).toHaveBeenCalledTimes(2);
    await act(async () => answer(answerOf(smallPlan())));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector("[data-run-plan]")).not.toBeNull();
  });

  it("gives Try again back when its read fails too", async () => {
    h.request.mockImplementation(() => Promise.reject(new Error("socket closed")));
    draw(true);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load the run plan");
    expect(screen.getByRole("alert").querySelector("button")!.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("draws nothing for a failed read where no plan is known", async () => {
    h.request.mockImplementation(() => Promise.reject(new Error("socket closed")));
    draw();
    await settle();
    expect(document.body.textContent).toBe("");
  });

  it("fills One Docket's slot only on a master's page, from the batch's facts the page hands it", async () => {
    answering({ "runPlan.get": answerOf(smallPlan()) });
    const alone = render(<TooltipProvider><MasterPlanSlot masterId="m1" environmentId="box" /></TooltipProvider>);
    await settle();
    expect(document.querySelector("[data-run-plan]")).toBeNull();
    expect(h.request).not.toHaveBeenCalled();
    alone.unmount();
    const master = { id: "m1", environmentId: "box", threadRules: null } as unknown as SessionMeta;
    render(
      <TooltipProvider>
        <PlanSlotContext.Provider value={{ master, steps: [{ id: "gate", name: "Check", kind: "gate" }], held: null, expected: false }}>
          <MasterPlanSlot masterId="m1" environmentId="box" />
        </PlanSlotContext.Provider>
      </TooltipProvider>,
    );
    await settle();
    expect(h.request).toHaveBeenCalledWith("runPlan.get", { masterId: "m1" });
    expect(document.querySelector("[data-run-plan]")).not.toBeNull();
    expect(screen.getByText("Check")).toBeTruthy();
  });

  it("shows bones while the first read is out where a plan is known to be there", async () => {
    h.request.mockImplementation(() => new Promise(() => undefined));
    draw(true);
    expect(document.querySelector("[aria-busy]")).not.toBeNull();
  });

  it("ends an unanswered run plan skeleton after RUN_PLAN_GET_TIMEOUT_MS and lets Try again succeed", async () => {
    vi.useFakeTimers();
    let reads = 0;
    h.request.mockImplementation(() => (reads++ === 0 ? new Promise(() => undefined) : Promise.resolve(answerOf(smallPlan()))));
    draw(true);
    expect(document.querySelector("[aria-busy]")).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(RUN_PLAN_GET_TIMEOUT_MS);
    });
    expect(document.querySelector("[aria-busy]")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load the run plan");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(document.querySelector("[data-run-plan]")).not.toBeNull();
  });

  /** One link kept across mounts, as the app's is, with its listeners to push or reopen by hand. */
  const oneLink = () => {
    const pushes = new Set<(push: unknown) => void>();
    h.sharedLink = {
      request: (method: string, params: unknown) => h.request(method, params),
      onPush: (listener: (push: unknown) => void) => {
        pushes.add(listener);
        return () => pushes.delete(listener);
      },
      onOpen: () => () => undefined,
    };
    return { push: (push: unknown) => act(() => pushes.forEach((listener) => listener(push))) };
  };
  /** A read left out until the test answers it. */
  const heldRead = () => {
    let answer!: (value: unknown) => void;
    let fail!: (error: Error) => void;
    h.request.mockImplementationOnce(() => new Promise((resolve, reject) => ((answer = resolve), (fail = reject))));
    return { answer: (value: unknown) => act(async () => answer(value)), fail: () => act(async () => fail(new Error("gone"))) };
  };
  const changedPlan = () => {
    const plan = smallPlan();
    return { ...plan, rev: plan.rev + 1, seq: plan.seq + 1, threads: plan.threads.map((t, at) => (at === 1 ? { ...t, title: "A thread the master added" } : t)) };
  };

  it("paints the kept plan at once on a return, asks once quietly, and lets a changed plan replace the card with no bones", async () => {
    oneLink();
    const was = smallPlan().threads[1].title;
    answering({ "runPlan.get": answerOf(smallPlan()) });
    const first = draw(true);
    await settle();
    expect(h.request).toHaveBeenCalledTimes(1);
    first.unmount();

    // He comes back from a child thread: the card is there in the mounting commit, and one read goes out behind it.
    const read = heldRead();
    draw(true);
    expect(document.querySelector("[data-run-plan]")!.textContent).toContain(was);
    expect(document.querySelector("[aria-busy]")).toBeNull();
    expect(h.request).toHaveBeenCalledTimes(2);
    expect(h.request).toHaveBeenLastCalledWith("runPlan.get", { masterId: "m1" });

    // The master changed the plan while he was away: the read replaces the card where it stands.
    await read.answer(answerOf(changedPlan()));
    expect(document.querySelector("[data-run-plan]")!.textContent).toContain("A thread the master added");
    expect(document.querySelector("[data-run-plan]")!.textContent).not.toContain(was);
    expect(document.querySelector("[aria-busy]")).toBeNull();
    expect(h.request).toHaveBeenCalledTimes(2);
  });

  it("keeps the kept card when the quiet read fails, with no bones and no alert", async () => {
    oneLink();
    answering({ "runPlan.get": answerOf(smallPlan()) });
    const first = draw(true);
    await settle();
    first.unmount();

    const read = heldRead();
    draw(true);
    await read.fail();
    expect(document.querySelector("[data-run-plan]")).not.toBeNull();
    expect(document.querySelector("[aria-busy]")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("draws no bones on a return to a master read as having no plan, and still asks, so a plan proposed since arrives", async () => {
    oneLink();
    answering({ "runPlan.get": answerOf(null) });
    const first = draw(true);
    await settle();
    first.unmount();

    const read = heldRead();
    draw(true);
    expect(document.querySelector("[aria-busy]")).toBeNull();
    expect(h.request).toHaveBeenCalledTimes(2);
    await read.answer(answerOf(smallPlan()));
    expect(document.querySelector("[data-run-plan]")).not.toBeNull();
    expect(document.querySelector("[aria-busy]")).toBeNull();
  });

  it("knows a master's plan from a push or a read, tells a page that waits on it, and forgets it when a read finds none", async () => {
    const link = oneLink();
    const drawn: boolean[] = [];
    function Known() {
      drawn.push(useKnownPlan("m1", "box"));
      return null;
    }
    render(<Known />);
    answering({ "runPlan.get": answerOf(null) });
    const first = draw(false);
    await settle();
    expect(drawn.at(-1)).toBe(false);
    first.unmount();

    // A plan proposed while the card is away (he reads a child thread): the page hears it with no other reason to draw.
    const draws = drawn.length;
    link.push({ push: "run-plan", masterId: "m1", rev: 4, seq: 4, state: "proposed", toApprove: 3 });
    expect(hasKnownPlan("m1", "box")).toBe(true);
    expect(drawn.length).toBe(draws + 1);
    expect(drawn.at(-1)).toBe(true);
    // A push for another master is not this one's.
    link.push({ push: "run-plan", masterId: "m2", rev: 1, seq: 1, state: "proposed", toApprove: 1 });
    expect(hasKnownPlan("m2", "box")).toBe(true);
    expect(drawn.length).toBe(draws + 1);

    // The read finds a plan: still known, by the read now. Then the master clears it: known no more.
    answering({ "runPlan.get": answerOf(smallPlan()) });
    const second = draw(true);
    await settle();
    expect(drawn.at(-1)).toBe(true);
    second.unmount();
    answering({ "runPlan.get": answerOf(null) });
    draw(true);
    await settle();
    expect(hasKnownPlan("m1", "box")).toBe(false);
    expect(drawn.at(-1)).toBe(false);
  });

  it("keeps a read's deadline when pushes land while it is out, and reads once more when it ends", async () => {
    vi.useFakeTimers();
    let reads = 0;
    h.request.mockImplementation(() => (reads++ === 0 ? new Promise(() => undefined) : Promise.resolve(answerOf(smallPlan()))));
    draw(true);
    expect(document.querySelector("[data-region][aria-busy]")).not.toBeNull();
    // Two pushes while the first read is out: neither starts it again, so its ten seconds are not counted anew.
    for (const seq of [5, 6]) {
      await act(async () => {
        vi.advanceTimersByTime(4_000);
        h.push!({ push: "run-plan", masterId: "m1", rev: 4, seq, state: "proposed", toApprove: 3 });
      });
      expect(reads).toBe(1);
    }
    // At its deadline the bones go, and the one read the pushes asked for goes out and lands.
    await act(async () => {
      vi.advanceTimersByTime(RUN_PLAN_GET_TIMEOUT_MS - 8_000);
    });
    expect(reads).toBe(2);
    expect(document.querySelector("[data-region][aria-busy]")).toBeNull();
    expect(document.querySelector("[data-run-plan]")).not.toBeNull();
  });

  it("keeps a press's late answer off the card of another master: it names that master's own rev next", async () => {
    oneLink();
    const other = { ...smallPlan(), masterId: "m2", rev: 9, seq: 9 };
    let land!: (value: unknown) => void;
    h.request.mockImplementation((method: string, params: { masterId: string }) => {
      if (method === "runPlan.start" && params.masterId === "m1") return new Promise((resolve) => (land = resolve));
      return Promise.resolve(answerOf(params.masterId === "m2" ? other : smallPlan()));
    });
    function On({ id }: { id: string }) {
      const store = usePlan(id, "box");
      return <RunPlanCard store={store} facts={fixtureFacts()} held={null} expected />;
    }
    const page = render(<TooltipProvider><On id="m1" /></TooltipProvider>);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.start", { masterId: "m1", rev: 4, scope: "all" });
    // He moves to another master before the host answers the press.
    page.rerender(<TooltipProvider><On id="m2" /></TooltipProvider>);
    await settle();
    await act(async () => land({ ...answerOf({ ...smallPlan(), rev: 5, seq: 5 }), approved: [] }));
    expect(shownPlan("m1")?.rev).toBe(5);
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(h.request).toHaveBeenLastCalledWith("runPlan.start", { masterId: "m2", rev: 9, scope: "all" });
  });

  it("folded, a plan that waits for the batch above says so, and offers no press", () => {
    const view = planView(answerOf({ ...smallPlan(), itself: true }, { begins: "starter" }), fixtureFacts())!;
    render(<TooltipProvider><PlanLine view={view} presses={{ pressing: null, refused: null, press: () => undefined, held: null }} onOpen={() => undefined} /></TooltipProvider>);
    expect(screen.getByText("Starts with the batch above")).toBeTruthy();
    expect(screen.getByText("3 threads, 2 rounds")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Start/ })).toBeNull();
  });

  it("makes no runPlan.get request when masterId is empty", async () => {
    function Empty() {
      const store = usePlan("", "box");
      return <RunPlanCard store={store} facts={fixtureFacts()} held={null} expected />;
    }
    render(<TooltipProvider><Empty /></TooltipProvider>);
    await settle();
    expect(h.request).not.toHaveBeenCalled();
    expect(document.querySelector("[aria-busy]")).toBeNull();
  });
});

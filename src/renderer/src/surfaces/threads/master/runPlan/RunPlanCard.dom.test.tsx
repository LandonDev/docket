// @vitest-environment jsdom
/** The run plan on a master's page: what it reads from the host, how it follows the batch, its one line, and the one choice that opens or folds it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({
  request: vi.fn<(method: string, params: unknown) => Promise<unknown>>(),
  pushes: new Set<(push: unknown) => void>(),
  push: (push: unknown): void => h.pushes.forEach((listener) => listener(push)),
  transport: "open" as string,
  sharedLink: null as null | {
    request: (method: string, params: unknown) => Promise<unknown>;
    onPush: (listener: (push: unknown) => void) => () => void;
    onOpen: (listener: () => void) => () => void;
  },
}));

vi.mock("../../../../lib/connection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../lib/connection")>()),
  registry: { link: () => h.sharedLink ?? LINK },
}));
vi.mock("../../../../lib/connection/status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../lib/connection/status")>()),
  useEnvironments: () => ENVIRONMENTS,
  useEnvironmentStatuses: () => STATUSES[h.transport]!,
}));
/** The app's one link to the master's computer: the same object for as long as it lives. */
const LINK = {
  connected: true,
  request: (method: string, params: unknown) => h.request(method, params),
  onPush: (listener: (push: unknown) => void) => {
    h.pushes.add(listener);
    return () => h.pushes.delete(listener);
  },
  onOpen: () => () => undefined,
};
const ENVIRONMENTS = [{ id: "box", name: "The box", platform: "linux" }, { id: "studio", name: "Studio Mac", platform: "darwin" }];
const STATUSES: Record<string, Map<string, { transport: string }>> = {
  open: new Map([["box", { transport: "open" }], ["studio", { transport: "open" }]]),
  closed: new Map([["box", { transport: "open" }], ["studio", { transport: "closed" }]]),
};
// Base UI's panel unmounts only after its exit, which jsdom never runs: a stand-in that shows what it holds while open.
vi.mock("../../../../components/ui/collapsible", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../../components/ui/collapsible")>();
  const { cloneElement, createContext, useContext } = await import("react");
  const Fold = createContext<{ open: boolean; set: (open: boolean) => void }>({ open: false, set: () => undefined });
  return {
    ...real,
    Collapsible: ({ open, onOpenChange, children }: { open?: boolean; onOpenChange?: (open: boolean) => void; children?: React.ReactNode }) => <Fold.Provider value={{ open: !!open, set: (next) => onOpenChange?.(next) }}>{children}</Fold.Provider>,
    CollapsibleTrigger: ({ render: button, children, ...rest }: { render: React.ReactElement; children?: React.ReactNode }) => {
      const fold = useContext(Fold);
      return cloneElement(button, { ...rest, "aria-expanded": fold.open, onClick: () => fold.set(!fold.open) } as object, children);
    },
    CollapsibleContent: ({ children }: { children?: React.ReactNode }) => (useContext(Fold).open ? <div>{children}</div> : null),
  };
});

import { TooltipProvider } from "../../../../components/ui/tooltip";
import { takeAppearance, localAppearance } from "../../../../lib/appearanceSync";
import { loadStamps } from "../../../../lib/appearanceStamps";
import { devRenders } from "../../../../lib/devRenders";
import { PLAN_FOLD_KEY, resetPlanFold, setPlanOpen } from "../../../../lib/threads/planFold";
import { sessionStore } from "../../../../lib/tcserver/store";
import type { SessionMeta } from "../../../../lib/tcserver/types";
import { BoardDigests, standInMeta } from "../useMasterModel";
import { everyState, answerOf, fixtureFacts, joinedThread, MARKS, smallPlan } from "./planFixture";
import type { PlanFacts } from "./planModel";
import { RunPlanCard } from "./RunPlanCard";
import { MasterPlanSlot, PlanSlotContext, type PlanSlotFacts } from "./MasterPlan";
import { RUN_PLAN_GET_TIMEOUT_MS, hasKnownPlan, resetPlanCache, useKnownPlan, usePlan } from "./usePlan";

const pressed = vi.fn();
function Page({ expected, facts = fixtureFacts(), held = null }: { expected?: boolean; facts?: PlanFacts; held?: string | null }) {
  const store = usePlan("m1", "box");
  return <RunPlanCard store={store} facts={facts} held={held} expected={expected} onPress={pressed} />;
}

const draw = (expected?: boolean, facts?: PlanFacts) => render(<TooltipProvider><Page expected={expected} facts={facts} /></TooltipProvider>);
const settle = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});
const answering = (answers: Record<string, unknown>) =>
  h.request.mockImplementation((method) => {
    const answer = answers[method];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
const line = () => document.querySelector<HTMLButtonElement>("[data-plan-line]")!;
const isOpen = () => !!document.querySelector("[data-run-plan]");
const words = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
/** `smallPlan`, waiting for his word, as its host says it. */
const waiting = () => ({ ...answerOf(smallPlan()), view: { state: "proposed" as const, rounds: [], threads: smallPlan().threads.map((t) => ({ id: t.id, state: "proposed" as const, pick: null, ownPick: false, review: { mode: "rules" as const } })), toApprove: 3, held: 0, waitLine: { title: "Tell the master to start its plan" } } });

beforeEach(() => {
  h.request.mockReset();
  h.pushes.clear();
  h.transport = "open";
  h.sharedLink = null;
  pressed.mockReset();
  localStorage.clear();
  resetPlanFold();
  resetPlanCache();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the run plan's line", () => {
  it("is one press with its name, how far it is and one live fact, and nothing under it while folded", async () => {
    setPlanOpen(false);
    const { answer, facts } = everyState();
    answering({ "runPlan.get": answer });
    draw(true, facts);
    await settle();
    expect(isOpen()).toBe(false);
    expect(words(line())).toBe("Run plan4 of 15 doneNeeds youHut bookings: payment");
    expect(line().getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelectorAll("button")).toHaveLength(1);
  });

  it("follows the threads while it is folded", async () => {
    setPlanOpen(false);
    const answer = { plan: null, joined: [joinedThread("a", null, "Faster first load"), joinedThread("b", null, "The share link")], shown: "1" };
    answering({ "runPlan.get": answer });
    const marks = { a: MARKS.working, b: MARKS.working } as Record<string, (typeof MARKS)[keyof typeof MARKS]>;
    const facts = () => fixtureFacts({ stateOf: ({ sessionId }) => marks[sessionId.slice(2)]! });
    const page = draw(true, facts());
    await settle();
    expect(words(line())).toBe("Run plan0 of 2 doneWorkingFaster first loadand 1 more");
    marks.b = MARKS.failed;
    page.rerender(<TooltipProvider><Page expected facts={facts()} /></TooltipProvider>);
    expect(words(line())).toBe("Run plan0 of 2 doneFailedThe share link");
    marks.a = MARKS.landed;
    marks.b = MARKS.landed;
    page.rerender(<TooltipProvider><Page expected facts={facts()} /></TooltipProvider>);
    expect(words(line())).toBe("Run plan2 of 2 done");
  });

  it("says the master's computer is out of reach in place of what it last said ran", async () => {
    const { answer, facts } = everyState();
    answering({ "runPlan.get": answer });
    render(<TooltipProvider><Page facts={facts} held="The box is offline" /></TooltipProvider>);
    await settle();
    expect(words(line())).toBe("Run plan4 of 15 doneThe box is offline");
  });
});

describe("whether it stands open", () => {
  it("until he chooses, a plan that waits for him stands open and any other is the line", async () => {
    answering({ "runPlan.get": waiting() });
    const page = draw();
    await settle();
    expect(isOpen()).toBe(true);
    page.unmount();
    resetPlanCache();
    const { answer, facts } = everyState();
    answering({ "runPlan.get": answer });
    draw(false, facts);
    await settle();
    expect(isOpen()).toBe(false);
  });

  it("his press is one choice for every master, kept past the page, a restart and what the plan does next", async () => {
    answering({ "runPlan.get": waiting() });
    const page = draw();
    await settle();
    fireEvent.click(line());
    expect(isOpen()).toBe(false);
    expect(localStorage.getItem(PLAN_FOLD_KEY)).toBe("false");
    // Something new needs him: the line says it, and does not open.
    expect(words(line())).toContain("Needs youTell the master to start its plan");
    page.unmount();
    // A restart: the module reads its store again.
    resetPlanFold();
    draw();
    expect(isOpen()).toBe(false);
    await settle();
    expect(isOpen()).toBe(false);
  });

  it("follows another window and the record his other computers share, newest choice first", async () => {
    answering({ "runPlan.get": waiting() });
    draw();
    await settle();
    fireEvent.click(line());
    expect(localAppearance().runPlan).toEqual({ value: false, at: loadStamps().runPlan });
    // His other computer, later.
    act(() => void takeAppearance({ runPlan: { value: true, at: Date.now() + 1000 } }));
    expect(isOpen()).toBe(true);
    // An older choice from a computer that was away changes nothing.
    act(() => void takeAppearance({ runPlan: { value: false, at: 5 } }));
    expect(isOpen()).toBe(true);
    // Another window of this one.
    act(() => {
      localStorage.setItem(PLAN_FOLD_KEY, "false");
      window.dispatchEvent(new StorageEvent("storage", { key: PLAN_FOLD_KEY }));
    });
    expect(isOpen()).toBe(false);
  });

  it("waits as it will stand: the line's bones alone while he keeps it folded", () => {
    h.request.mockImplementation(() => new Promise(() => undefined));
    setPlanOpen(false);
    const folded = draw(true);
    const bones = () => document.querySelector('[data-region][aria-busy="true"]')!;
    expect(bones().querySelector("[data-plan-line]")).not.toBeNull();
    expect(bones().querySelector("[data-run-plan]")).toBeNull();
    folded.unmount();
    act(() => setPlanOpen(true));
    draw(true);
    expect(bones().querySelector("[data-run-plan]")).not.toBeNull();
  });
});

describe("the open plan", () => {
  it("draws nothing for a master with no plan and no thread", async () => {
    answering({ "runPlan.get": answerOf(null) });
    draw();
    await settle();
    expect(document.body.textContent).toBe("");
  });

  it("holds no press but opening: no Start, no menu, and its rows open a thread or read a brief", async () => {
    setPlanOpen(true);
    const { answer, facts } = everyState();
    answering({ "runPlan.get": { ...answer, view: { ...answer.view!, waitLine: { title: "Tell the master to start round 3" } } } });
    draw(false, facts);
    await settle();
    expect(screen.queryByRole("button", { name: /^(Start|Hold|Round 1 only)/ })).toBeNull();
    expect(document.querySelector('[aria-haspopup="menu"]')).toBeNull();
    fireEvent.click(document.querySelector('[data-plan-thread="b1"]')!);
    expect(pressed).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: "s-b1" }));
    fireEvent.click(document.querySelector('[data-plan-thread="c1"]')!);
    expect(pressed).toHaveBeenLastCalledWith(expect.objectContaining({ id: "c1", sessionId: null }));
    expect(h.request.mock.calls.map(([method]) => method)).toEqual(["runPlan.get"]);
  });

  it("folds the finished rounds into one line that opens", async () => {
    setPlanOpen(true);
    const { answer, facts } = everyState();
    answering({ "runPlan.get": answer });
    draw(false, facts);
    await settle();
    expect(document.querySelector('[data-plan-thread="a1"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Round 1 done, 2 threads" }));
    expect(document.querySelector('[data-plan-thread="a1"]')).not.toBeNull();
  });

  it("draws again only the row that changed", async () => {
    setPlanOpen(true);
    const { answer, facts } = everyState();
    answering({ "runPlan.get": answer });
    draw(false, facts);
    await settle();
    const before = { ...devRenders };
    answering({ "runPlan.get": { ...answer, shown: "y", joined: answer.joined!.map((t) => (t.sessionId === "s-j1" ? { ...t, title: "Search the index once more" } : t)) } });
    await act(async () => h.push({ push: "run-plan-live", masterId: "m1", shown: "y" }));
    await settle();
    expect(screen.getByText("Search the index once more")).toBeTruthy();
    const drawn = Object.keys(devRenders).filter((key) => key.startsWith("planRow:") && devRenders[key] !== before[key]);
    expect(drawn).toEqual(["planRow:s:s-j1"]);
  });
});

describe("following the batch", () => {
  it("reads again on a push that names another digest, seq or rev, and never on one that names its own", async () => {
    const { answer } = everyState();
    answering({ "runPlan.get": answer });
    draw();
    await settle();
    const reads = () => h.request.mock.calls.length;
    const push = (what: object) => act(async () => h.push({ masterId: "m1", ...what }));
    await push({ push: "run-plan-live", shown: "x" });
    await push({ push: "run-plan", rev: 9, seq: 30 });
    await push({ push: "run-plan-live", masterId: "m2", shown: "z" });
    expect(reads()).toBe(1);
    await push({ push: "run-plan-live", shown: "y" });
    expect(reads()).toBe(2);
    await push({ push: "run-plan", rev: 9, seq: 31 });
    expect(reads()).toBe(3);
  });

  const meta = (id: string, status: SessionMeta["status"], rest: Partial<SessionMeta> = {}): SessionMeta => ({ ...standInMeta({ sessionId: id, environmentId: "box", title: id, status, threadType: "implementation" }, "m1"), createdAt: 1, updatedAt: 1, ...rest });
  const slot = async (answer: unknown, over: Partial<PlanSlotFacts> = {}) => {
    answering({ "runPlan.get": answer, "hosts.get": undefined });
    const board = { digests: new BoardDigests(), view: { landed: ["s-landed"], blocked: null, finishedAt: null }, onOpen: pressed };
    const master = { id: "m1", environmentId: "box", threadRules: null } as unknown as SessionMeta;
    const at = (more: Partial<PlanSlotFacts>) => (
      <TooltipProvider>
        <PlanSlotContext.Provider value={{ master, held: null, expected: false, board, ...over, ...more }}>
          <MasterPlanSlot masterId="m1" environmentId="box" />
        </PlanSlotContext.Provider>
      </TooltipProvider>
    );
    const page = render(at({}));
    await settle();
    return { page, at };
  };
  const mark = (title: string) => words(screen.getByText(title).closest("[data-plan-thread]")!.querySelector("[data-slot=status-word]"));

  it("says a thread's state from this window's own row of it, the moment it moves, with no read of the host", async () => {
    setPlanOpen(true);
    const metas = new Map([["s-a", meta("s-a", "running")]]);
    const listeners = new Set<() => void>();
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => metas.get(id!) ?? null);
    vi.spyOn(sessionStore, "onMetaChange").mockImplementation((listener) => {
      listeners.add(listener as () => void);
      return () => void listeners.delete(listener as () => void);
    });
    const now = (status: SessionMeta["status"], id = "s-a") => act(() => {
      metas.set(id, meta(id, status));
      for (const listener of listeners) listener();
    });
    await slot({ plan: null, joined: [joinedThread("a", null, "The parser", { status: "running" }), joinedThread("landed", null, "The index", { status: "done", landed: true })] });
    expect(mark("The parser")).toBe("Working");
    now("waiting");
    expect(mark("The parser")).toBe("Needs you");
    now("error");
    expect(mark("The parser")).toBe("Failed");
    now("queued");
    expect(mark("The parser")).toBe("Queued");
    now("done");
    expect(mark("The parser")).toBe("Not landed");
    expect(h.request.mock.calls.filter(([method]) => method === "runPlan.get")).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it("takes the model of an archived master above when that master's row comes, after the page", async () => {
    setPlanOpen(true);
    const metas = new Map<string, SessionMeta>();
    const listeners = new Set<() => void>();
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => metas.get(id!) ?? null);
    vi.spyOn(sessionStore, "onMetaChange").mockImplementation((listener) => {
      listeners.add(listener as () => void);
      return () => void listeners.delete(listener as () => void);
    });
    const master = { id: "m1", environmentId: "box", masterId: "up", threadRules: null } as unknown as SessionMeta;
    await slot(answerOf(smallPlan()), { master });
    const row = () => words(document.querySelector("[data-run-plan]"));
    expect(row()).not.toContain("Opus 5.5");
    const standing = { recipe: { research: { provider: "claude", model: "claude-opus-5-5", reasoning: "high" } } };
    await act(async () => {
      metas.set("up", meta("up", "idle", { archived: true, threadRules: { standing } as unknown as SessionMeta["threadRules"] }));
      for (const listener of listeners) listener();
    });
    expect(row()).toContain("Opus 5.5");
    vi.restoreAllMocks();
  });

  it("says a thread is out of reach where neither this window nor the master's computer reaches its own", async () => {
    setPlanOpen(true);
    h.transport = "closed";
    vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => (id === "s-far" ? meta("s-far", "running", { environmentId: "studio" }) : null));
    const joined = [joinedThread("far", null, "The phone app", { host: "studio", status: "running", stale: true })];
    await slot({ plan: null, joined });
    expect(mark("The phone app")).toBe("Offline");
    cleanup();
    resetPlanCache();
    // The master's computer still reaches it: its word stands over this window's old row.
    await slot({ plan: null, joined: [{ ...joined[0], stale: undefined, status: "waiting" }] });
    expect(mark("The phone app")).toBe("Needs you");
    vi.restoreAllMocks();
  });

  it("reads the brief of a thread still to start from the host, when it is pressed", async () => {
    setPlanOpen(true);
    h.request.mockImplementation((method) => Promise.resolve(method === "runPlan.brief" ? { text: "Build the picker.", sha: "s", by: "master", at: 1 } : method === "runPlan.get" ? answerOf(smallPlan()) : undefined));
    const board = { digests: new BoardDigests(), view: { landed: [], blocked: null, finishedAt: null }, onOpen: pressed };
    render(
      <TooltipProvider>
        <PlanSlotContext.Provider value={{ master: { id: "m1", environmentId: "box", threadRules: null } as unknown as SessionMeta, held: null, expected: false, board }}>
          <MasterPlanSlot masterId="m1" environmentId="box" />
        </PlanSlotContext.Provider>
      </TooltipProvider>,
    );
    await settle();
    fireEvent.click(screen.getByText("How other guides sell maps"));
    await settle();
    expect(h.request).toHaveBeenCalledWith("runPlan.brief", { masterId: "m1", itemId: "t2" });
    expect(screen.getByRole("dialog").textContent).toContain("Build the picker.");
    expect(pressed).not.toHaveBeenCalled();
  });

  it("draws nothing in One Docket's slot outside a master's page", async () => {
    render(<TooltipProvider><MasterPlanSlot masterId="m1" environmentId="box" /></TooltipProvider>);
    await settle();
    expect(h.request).not.toHaveBeenCalled();
    expect(document.body.textContent).toBe("");
  });
});

describe("the read", () => {
  beforeEach(() => setPlanOpen(true));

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
        h.push({ push: "run-plan", masterId: "m1", rev: 4, seq, state: "proposed", toApprove: 3 });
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

  it("makes no runPlan.get request when masterId is empty", async () => {
    function Empty() {
      const store = usePlan("", "box");
      return <RunPlanCard store={store} facts={fixtureFacts()} held={null} expected onPress={pressed} />;
    }
    render(<TooltipProvider><Empty /></TooltipProvider>);
    await settle();
    expect(h.request).not.toHaveBeenCalled();
    expect(document.querySelector("[aria-busy]")).toBeNull();
  });
});

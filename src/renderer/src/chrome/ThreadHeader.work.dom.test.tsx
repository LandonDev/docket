// @vitest-environment jsdom
/**
 * The title bar with a Work thread in front: its ⋯ menu has no terminal row
 * and no project plan chip shows, and it is the thread's crumb with no strip
 * of chips. A code thread in front keeps all three. A Work thread in its own seat has
 * Open a file beside this chat, left of ⋯.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const scope = vi.hoisted(() => ({ work: false }));
vi.mock("../lib/workRow", () => ({ useWorkSessionId: () => scope.work }));
vi.mock("./useThreadMenu", () => ({ useThreadMenu: () => ({ rowsFor: () => [], onPick: () => {}, onOpenChange: () => {}, dialogs: null }) }));
vi.mock("./ThreadHostChip", () => ({ useThreadHost: () => ({ host: null }) }));
vi.mock("../lib/masterThread", () => ({ useMasterIds: () => new Set<string>() }));
vi.mock("./AgentsCue", () => ({ AgentsCue: () => null }));
vi.mock("./ComputerCue", () => ({ ComputerCue: () => null }));
vi.mock("./NewThreadButton", () => ({ NewThreadButton: () => null }));
vi.mock("./ProjectPlanChip", () => ({ ProjectPlanChip: () => <span data-testid="plan-chip" /> }));
vi.mock("./ThreadHeaderStrip", () => ({
  ThreadHeaderStrip: ({ end, crumb, model }: { end: ReactNode; crumb?: ReactNode; model: { live: unknown[]; dormant: unknown[]; heading?: { id: string } | null } }) => (
    <div data-testid="strip" data-chips={model.live.length + model.dormant.length} data-heading={model.heading?.id ?? ""}>
      {crumb}
      {end}
    </div>
  ),
}));
// The crumb rides the head's lazy chunk: the test stands its surface in.
vi.mock("../surfaces/chunks", () => ({
  workHeadChunk: {
    surface: () =>
      ({ last, thread, type }: { last?: boolean; thread: { projectId?: string | null; workspaceId?: string | null }; type?: string | null }) => (
        <span data-testid="crumb" data-job={thread.workspaceId} data-last={String(!!last)} data-project={thread.projectId ?? ""} data-type={type === undefined ? "none" : String(type)} />
      ),
  },
}));
vi.mock("./ThreadMenu", () => ({
  ThreadMenu: ({ terminal }: { terminal: { onShow?: () => void; onNew?: () => void } }) => (
    <span data-testid="thread-menu" data-terminal={String(!!(terminal.onShow || terminal.onNew))} />
  ),
}));

import { ThreadHeader } from "./ThreadHeader";
import { sessionStore } from "../lib/tcserver/store";
import { openWorkView } from "../lib/workSwitch";
import { shell } from "../stores/shell";
import { onBesidePicker, type BesideAsk } from "../lib/besidePort";
import { rightPanel } from "../lib/rightPanel";

afterEach(cleanup);

const chip = (id: string) => ({ id, thread: { id, title: id, threadType: "chat", projectId: "p1", workspaceId: null }, tabId: null, live: true, status: "idle", unread: false, updatedAt: 0 });

const mount = (over: { activeId?: string | null; onScreenId?: string } = {}) =>
  render(
    <ThreadHeader
      model={{ activeId: over.activeId === undefined ? "t1" : over.activeId, live: [chip("t1"), chip("t2")], dormant: [chip("t3")] } as never}
      onScreenId={over.onScreenId}
      planReady={new Map() as never}
      archived={[]}
      workspaceId="w1"
      cost={null}
      running={0}
      railOpen={false}
      onSelect={() => {}}
      onRename={() => {}}
      onArchive={() => {}}
      onDelete={() => {}}
      onSetRules={() => {}}
      onRestore={() => {}}
      onNew={() => {}}
      onPauseAll={async () => {}}
      onToggleRail={() => {}}
      onSetType={() => {}}
      onShowTerminal={() => {}}
      onNewTerminal={() => {}}
      stripRef={() => {}}
      activeRef={() => {}}
    />,
  );

describe("ThreadHeader", () => {
  it("a Work thread in front: no terminal row, no project plan chip", () => {
    scope.work = true;
    mount();
    expect(screen.getByTestId("thread-menu").dataset.terminal).toBe("false");
    expect(screen.queryByTestId("plan-chip")).toBeNull();
    scope.work = false;
  });

  it("a Work thread in front is its crumb: no strip of chips, its own title as the bar's heading", () => {
    scope.work = true;
    mount();
    const strip = screen.getByTestId("strip");
    expect(strip.dataset.chips).toBe("0");
    expect(strip.dataset.heading).toBe("t1");
    // The crumb ends on the thread's type, beside its title.
    expect(screen.getByTestId("crumb").dataset.type).toBe("chat");
    scope.work = false;
  });

  it("a Work view or place over a Work thread: the bar is the job alone, no chevron, no type and no title", () => {
    scope.work = true;
    for (const [open, close] of [
      [() => openWorkView({ workspaceId: "w1", view: "mail" }), () => openWorkView(null)],
      [() => shell.openWorkPlace("today"), () => shell.openWorkPlace(null)],
    ] as const) {
      act(open);
      const { unmount } = mount();
      expect(screen.getByTestId("strip").dataset.heading).toBe("");
      expect(screen.getByTestId("crumb").dataset.last).toBe("true");
      expect(screen.getByTestId("crumb").dataset.type).toBe("none");
      // The view closes: the thread's crumb and title come back.
      act(close);
      expect(screen.getByTestId("strip").dataset.heading).toBe("t1");
      expect(screen.getByTestId("crumb").dataset.type).toBe("chat");
      unmount();
    }
    scope.work = false;
  });

  it("a Work thread in front has Open a file beside this chat, left of ⋯, which opens the picker for that thread", () => {
    scope.work = true;
    const asks: BesideAsk[] = [];
    const off = onBesidePicker((ask) => void asks.push(ask));
    mount();
    const button = screen.getByRole("button", { name: "Open a file beside this chat" });
    expect(button.compareDocumentPosition(screen.getByTestId("thread-menu")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    expect(asks).toEqual([{ sessionId: "t1" }]);
    off();
    scope.work = false;
  });

  it("no Open a file beside this chat for a code thread, a Work draft, a view over the thread (Mail's chat) or a subagent's view", () => {
    const none = () => expect(screen.queryByRole("button", { name: "Open a file beside this chat" })).toBeNull();
    mount();
    none();
    cleanup();
    scope.work = true;
    sessionStore.mutate((prev) => [...prev, { id: "d3", environmentId: "local", workspaceId: "w1", projectId: null, blocks: [] } as never]);
    mount({ activeId: null, onScreenId: "d3" });
    none();
    cleanup();
    act(() => openWorkView({ workspaceId: "w1", view: "mail" }));
    mount();
    none();
    act(() => openWorkView(null));
    screen.getByRole("button", { name: "Open a file beside this chat" });
    act(() => rightPanel.showThread("t1", { id: "sub1", environmentId: "local" }));
    none();
    act(() => rightPanel.showThread("t1", null));
    screen.getByRole("button", { name: "Open a file beside this chat" });
    scope.work = false;
  });

  it("a code thread in front keeps both", () => {
    mount();
    expect(screen.getByTestId("thread-menu").dataset.terminal).toBe("true");
    expect(screen.getByTestId("plan-chip")).toBeTruthy();
    expect(screen.getByTestId("strip").dataset.chips).toBe("3");
    expect(screen.queryByTestId("crumb")).toBeNull();
  });

  it("an unsent Work draft in front is its crumb alone: the job's dot and its project, no chips, no title", () => {
    scope.work = true;
    sessionStore.mutate((prev) => [...prev, { id: "d1", environmentId: "local", workspaceId: "w1", projectId: "p-lan", blocks: [] } as never]);
    mount({ activeId: null, onScreenId: "d1" });
    const strip = screen.getByTestId("strip");
    expect(strip.dataset.chips).toBe("0");
    expect(strip.dataset.heading).toBe("");
    expect(screen.getByTestId("crumb").dataset.last).toBe("true");
    expect(screen.getByTestId("crumb").dataset.project).toBe("p-lan");
    // A draft's type is not set until it is sent: no glyph.
    expect(screen.getByTestId("crumb").dataset.type).toBe("none");
    scope.work = false;
  });

  it("a code draft in front keeps the strip", () => {
    sessionStore.mutate((prev) => [...prev, { id: "d2", environmentId: "local", workspaceId: "w-code", projectId: null, blocks: [] } as never]);
    mount({ activeId: null, onScreenId: "d2" });
    expect(screen.getByTestId("strip").dataset.chips).toBe("3");
    expect(screen.queryByTestId("crumb")).toBeNull();
  });
});

it("uses the job crumb for a linked code thread and keeps its terminal", async () => {
  const { registerWorkspacePolicy } = await import("../lib/workspacePolicy");
  const stop = registerWorkspacePolicy({ heading: () => job } as never);
  const job = { id: "job", environmentId: "box" };
  try {
    scope.work = false;
    const view = mount();
    expect(screen.getByTestId("strip").dataset.chips).toBe("0");
    expect(screen.getByTestId("strip").dataset.heading).toBe("t1");
    expect(screen.getByTestId("crumb").dataset.project).toBe("");
    expect(screen.getByTestId("thread-menu").dataset.terminal).toBe("true");
    expect(screen.queryByTestId("plan-chip")).toBeNull();
    view.unmount();
  } finally { stop(); }
});

it("updates the project crumb on the create reply and the workspace refresh alone", async () => {
  const { registerWorkspacePolicy } = await import("../lib/workspacePolicy");
  const { workspaceStore } = await import("../lib/tcserver/workspaces");
  const metaChanges = new Set<() => void>();
  const workspaceChanges = new Set<() => void>();
  const steps = new Set<() => void>();
  let step = "Checking the build";
  const meta = vi.spyOn(sessionStore, "onMetaChange").mockImplementation(f => { metaChanges.add(f); return () => metaChanges.delete(f); });
  const catalog = vi.spyOn(workspaceStore, "subscribe").mockImplementation(f => { workspaceChanges.add(f); return () => workspaceChanges.delete(f); });
  let job = { id: "original", environmentId: "box" };
  const stop = registerWorkspacePolicy({ heading: () => job, step: () => step,
    subscribeSteps: (notify: () => void) => { steps.add(notify); return () => steps.delete(notify); },
  } as never);
  try {
    const view = mount();
    expect(screen.getByText(step)).toBeTruthy();
    // The step is a child of the bar's row, beside the controls' group and never inside it, with no width cap:
    // it fills the room the title leaves, set against the controls, which keep their width.
    const shown = screen.getByText(step);
    const controls = document.querySelector("[data-project-heading]")!;
    expect(shown.hasAttribute("data-project-step")).toBe(true);
    expect(shown.className).not.toMatch(/max-w-/);
    expect(shown.className).toMatch(/\btruncate\b/);
    const room = shown.parentElement!;
    expect(controls.contains(shown)).toBe(false);
    expect(room.parentElement).toBe(controls.parentElement);
    expect(room.nextElementSibling).toBe(controls);
    expect(controls.className).toMatch(/\bshrink-0\b/);
    // It asks the row for no width of its own, so the title never gives way to it and it alone is cut.
    for (const rule of ["basis-0", "grow-[999]", "min-w-0"]) expect(room.className.split(" ")).toContain(rule);
    expect(room.className + shown.className).not.toMatch(/\bshrink-/);
    expect(shown.className.split(" ")).toContain("text-end");
    // Too little room to say anything (under 72px): the step is not drawn, so nothing reads it aloud either. The
    // room is the container that decides; without these classes a stub of a letter and an ellipsis comes back.
    expect(room.className.split(" ")).toContain("@container/step");
    for (const rule of ["hidden", "@min-[4.5rem]/step:block"]) expect(shown.className.split(" ")).toContain(rule);
    act(() => { step = "Reviewing changes"; steps.forEach(f => f()); });
    expect(screen.getByText(step)).toBeTruthy();
    expect(screen.getByTestId("crumb").dataset.job).toBe("original");
    act(() => { job = { ...job, id: "from-job" }; metaChanges.forEach(f => f()); });
    expect(screen.getByTestId("crumb").dataset.job).toBe("from-job");
    act(() => { job = { ...job, id: "home" }; workspaceChanges.forEach(f => f()); });
    expect(screen.getByTestId("crumb").dataset.job).toBe("home");
    view.unmount();
  } finally { stop(); catalog.mockRestore(); meta.mockRestore(); }
});

it("leaves a failed or stopped thread's reason to the line above its composer while that line names it", async () => {
  const { registerWorkspacePolicy } = await import("../lib/workspacePolicy");
  const { needLinePort } = await import("../lib/threads/needLinePort");
  const said = (id: string) => ({ ...chip(id), thread: { ...chip(id).thread, statusDetail: "The harness is gone" } });
  const job = { id: "job", environmentId: "box" };
  const record = { id: "t1" };
  // The layout's step falls back to the record's reason, as One Docket's does (oneDocket/features/project/start.ts).
  let fromLayout: string | undefined = "The harness is gone";
  const stop = registerWorkspacePolicy({ heading: () => job, step: () => fromLayout } as never);
  const meta = vi.spyOn(sessionStore, "metaOf").mockImplementation(() => record as never);
  let own: "asks" | "failed" | "stopped" | null = null;
  needLinePort.adds = { ownNeed: () => own, askQuiet: () => false, sendQuiet: () => false, Clear: () => null };
  const draw = () => render(
    <ThreadHeader {...({ model: { activeId: "t1", live: [said("t1")], dormant: [] }, planReady: new Map(), archived: [], workspaceId: "w1", cost: null, running: 0, railOpen: false,
      onSelect() {}, onRename() {}, onArchive() {}, onDelete() {}, onSetRules() {}, onRestore() {}, onNew() {}, onPauseAll: async () => {}, onToggleRail() {}, onSetType() {},
      onShowTerminal() {}, onNewTerminal() {}, stripRef() {}, activeRef() {} } as never)} />,
  );
  try {
    // No need named (the old app, or once he cleared it): the bar is the reason's one place.
    draw();
    expect(document.querySelector("[data-project-step]")?.textContent).toBe("The harness is gone");
    for (const kind of ["failed", "stopped"] as const) {
      cleanup();
      own = kind;
      for (const layout of ["The harness is gone", undefined]) {
        cleanup();
        fromLayout = layout;
        draw();
        expect(document.querySelector("[data-project-step]")).toBeNull();
      }
    }
    fromLayout = "The harness is gone";
    // A question's line says no reason of the record's, so the bar keeps what the record says.
    cleanup();
    own = "asks";
    draw();
    expect(document.querySelector("[data-project-step]")?.textContent).toBe("The harness is gone");
  } finally { stop(); meta.mockRestore(); needLinePort.adds = null; }
});

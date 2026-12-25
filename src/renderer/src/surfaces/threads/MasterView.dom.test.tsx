// @vitest-environment jsdom
import { dueClock, etaTitle, etaWords } from "@shared/etaWords";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { resetTooltips } from "../../components/ui/tooltip";

// These keys are a Mac's (⌘): the suite runs on any machine, so it says which platform it means (lib/keys.ts).
vi.mock("../../lib/platform", () => ({ IS_MAC: true }));
import type { BatchState, BoardDigest } from "@server/shared/contract-batch";
import type { AgentEvent, EventRow } from "@server/shared/events";
import type { Session } from "../../lib/session";
import { resetWorkLog, setWorkLogShown, WORK_LOG_KEY } from "../../lib/threads/workLog";
import { masterFacesPort, type MasterPageProps } from "../../lib/threads/masterFacesPort";
import { needLinePort } from "../../lib/threads/needLinePort";
import type { Link } from "../../lib/tcserver/store";
import type { SessionMeta, ServerPush } from "../../lib/tcserver/types";
import { resetPlanCache } from "./master/runPlan/usePlan";

/**
 * The master view on a fixture batch: the sections, the rows' two lines
 * and per-type bodies, a plan and its build as one row, a child's full
 * view with Back, the title bar's menus (archive through `batch.archive`,
 * adopt through `batch.adopt`), the rules foot from `batch.get` and
 * `batch.setRules` with the master's step list, and the add sheet's
 * `session.create`. Then the batch across hosts: a second fake link, "The
 * box", offline then linked, whose rows carry the host's dot and name,
 * open on their host, count in the menus, and are archived through that
 * host's own `session.batch`; the add sheet's host row and the adopt
 * sheet's host names. The session store is real, fed through the fake
 * links; the board is one `batch.board` answer (the rows' digests) and the
 * `board` and `batch` pushes, never a row's transcript, context or notes.
 * The list is virtualized: the scroller is given a height, a fleet of 300
 * mounts only its window, and one child's meta re-renders its row alone.
 * The chat, the child's transcript and the heavy pickers are stand-ins.
 */

const { startThread, batch, link, boxLink, hosts, catalog, rowReads, shellRenders } = vi.hoisted(() => {
  class FakeLink implements Link {
    constructor(public environmentId: string) {}
    profile = "local" as const;
    connected = true;
    metas: Omit<SessionMeta, "environmentId">[] = [];
    rows = new Map<string, EventRow[]>();
    notes = new Map<string, string>();
    digests = new Map<string, unknown>();
    boardChildren: unknown[] = [];
    /** The head's status in the `batch.board` answer; undefined answers as an older host, with none. */
    status: unknown = undefined;
    /** The timeline's pages, by the `before` that asks for each ("head" for the newest). */
    timeline = new Map<number | "head", { entries: unknown[]; before: number | null; seen?: unknown; summary?: unknown }>();
    /** What he has seen of the master's account in the `batch.board` answer; undefined answers as an older host. */
    seen: unknown = undefined;
    /** Whether the master has ever run a batch, in the `batch.board` answer; undefined answers as an older host. */
    past: unknown = undefined;
    /** The batch's times in the `batch.board` answer; undefined answers as a host that keeps none. */
    eta: unknown = undefined;
    calls: { method: string; params: unknown }[] = [];
    /** A method the host refuses, with its words; a method's own answer. */
    fail = new Map<string, string>();
    answers = new Map<string, unknown>();
    /** A method whose answer the test settles by hand. */
    held = new Map<string, Promise<unknown>>();
    private pushListeners = new Set<(push: ServerPush) => void>();
    request<T>(method: string, params?: unknown): Promise<T> {
      this.calls.push({ method, params });
      if (this.fail.has(method)) return Promise.reject(new Error(this.fail.get(method)));
      if (this.answers.has(method)) return Promise.resolve(this.answers.get(method) as T);
      if (this.held.has(method)) return this.held.get(method) as Promise<T>;
      const p = (params ?? {}) as { sessionId?: string };
      if (method === "session.list") return Promise.resolve(this.metas as T);
      if (method === "session.events") return Promise.resolve((this.rows.get(p.sessionId ?? "") ?? []) as T);
      if (method === "session.notes.get") return Promise.resolve({ text: this.notes.get(p.sessionId ?? "") ?? "", updatedAt: null, path: null } as T);
      if (method === "batch.get") return Promise.resolve(batch as T);
      if (method === "batch.board")
        return Promise.resolve({
          children: this.boardChildren,
          digests: Object.fromEntries(this.digests),
          state: batch,
          ...(this.status !== undefined ? { status: this.status } : {}),
          ...(this.seen !== undefined ? { seen: this.seen } : {}),
          ...(this.past !== undefined ? { past: this.past } : {}),
          ...(this.eta !== undefined ? { eta: this.eta } : {}),
        } as T);
      // The host moves its mark to what he has seen and answers with it.
      if (method === "batch.seen") return Promise.resolve({ at: (params as { at: number }).at, lookedAt: Date.now() } as T);
      if (method === "batch.timeline" || method === "batch.log") {
        const before = (params as { before?: number }).before;
        return Promise.resolve((this.timeline.get(before ?? "head") ?? { entries: [], before: null }) as T);
      }
      if (method === "batch.clearNeed") return Promise.resolve(null as T);
      if (method === "queue.add") return Promise.resolve({ id: "q1", text: (params as { text: string }).text, createdAt: 1 } as T);
      if (method === "session.resume") return Promise.resolve(null as T);
      if (method === "batch.setRules") return Promise.resolve({ ...batch, rules: (params as { rules: unknown }).rules } as T);
      if (method === "batch.archive") return Promise.resolve({ attempted: [], succeeded: [], failed: [] } as T);
      if (method === "batch.adopt") {
        const ids = (params as { sessionIds: string[] }).sessionIds;
        return Promise.resolve({ adopted: ids.filter((id) => !id.includes(":")), refused: ids.filter((id) => id.includes(":")).map((id) => ({ sessionId: id, why: "unknown thread" })), state: batch } as T);
      }
      if (method === "resources.listAll") return Promise.resolve({ resources: [] } as T);
      return Promise.resolve(null as T);
    }
    onPush(l: (push: ServerPush) => void): () => void {
      this.pushListeners.add(l);
      return () => this.pushListeners.delete(l);
    }
    private openListeners = new Set<() => void>();
    onOpen(l?: () => void): () => void {
      if (l) this.openListeners.add(l);
      return () => void (l && this.openListeners.delete(l));
    }
    /** The link opens a new session, as after a drop. */
    reopen(): void {
      for (const l of [...this.openListeners]) l();
    }
    onClose(): () => void {
      return () => {};
    }
    push(push: ServerPush): void {
      for (const l of this.pushListeners) l(push);
    }
  }
  return {
  rowReads: [] as (string | null | undefined)[],
  /** The board view's renders, through its SplitShell. */
  shellRenders: { n: 0 },
  startThread: vi.fn(async () => ({ id: "new" })),
  link: new FakeLink("local"),
  boxLink: new FakeLink("box"),
  hosts: { environments: [{ id: "local", name: "This Mac" }], statuses: new Map<string, { transport: string; fresh: boolean }>() },
  catalog: { workspaces: [] as unknown[], projects: [] as unknown[] },
  batch: {
    masterId: "m",
    rules: {
      land: "as-they-finish",
      steps: [
        { id: "land", name: "Merging", kind: "land" },
        { id: "gate", name: "Gate", kind: "gate" },
        { id: "release", name: "Release", kind: "release" },
      ],
      then: "notify",
    },
    steps: [
      { id: "land", status: "passed", detail: "ios/foundations, ios/contract", at: 1, startedAt: 1_000_000, endedAt: 1_120_000 },
      { id: "gate", status: "running", detail: "", at: 2, startedAt: 1_120_000, progress: { done: 3, total: 7, label: "vitest" }, log: ["✓ typecheck 12s", "vitest: 3 of 7 files"] },
      { id: "release", status: "pending", detail: "", at: null, log: [] },
    ] as unknown as BatchState["steps"],
    landed: ["c-done"],
    pending: ["c-wait", "c-run", "c-queued"],
    held: [],
    blocked: null,
    finishedAt: null,
  } as BatchState,
  };
});



vi.mock("../../lib/connection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/connection")>()),
  registry: {
    environments: () => hosts.environments,
    link: (id: string) => (id === "box" ? boxLink : link),
    linkOf: (id: string) => (id === "box" ? boxLink : link),
    primaryEnvironmentId: "local",
    primary: () => link,
    // The window's own socket: no key, so every verb is offered (lib/linkMay.ts); it takes board orders unless a case
    // says its host is older (`orderHost`).
    statusOf: () => ({ transport: "open", lastHello: { caps: [], features: orderHost.features } }),
    onLink: (listener: (link: unknown, event: string) => void) => {
      listener(link, "added");
      return () => {};
    },
  },
}));
// Every row reads its own meta through useSessionMeta: counting the reads by
// id counts the rows' renders.
vi.mock("../../lib/tcserver/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/tcserver/store")>();
  return {
    ...actual,
    useSessionMeta: (id: string | null | undefined) => {
      rowReads.push(id);
      return actual.useSessionMeta(id);
    },
  };
});
// What the master's host names in its hello: a current host takes board orders (`queue.order`).
const orderHost = vi.hoisted(() => ({ features: ["queue.order"] as string[] }));
// The master's link as a case sets it: by default the window's own socket (no key, every verb) and open.
const access = vi.hoisted(() => ({ hello: null as unknown, held: null as string | null }));
vi.mock("../../lib/connection/status", () => ({
  useEnvironments: () => hosts.environments,
  useEnvironmentStatuses: () => hosts.statuses,
  // The window's own socket: no key, so the board offers every verb (lib/linkMay.ts).
  useEnvironmentStatus: () => ({ transport: "open", lastHello: access.hello }),
}));
vi.mock("../../lib/connection/degraded", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/connection/degraded")>()),
  useHostHeld: () => access.held,
}));
// A computer's one state (lib/hostState.ts) as the cases set their hosts: its link from `hosts.statuses`, none for a
// computer the window does not hold.
vi.mock("../../lib/hostState", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/hostState")>();
  const { hostState } = await import("@shared/hostState");
  return {
    ...actual,
    hostStateNow: (id: string) => {
      const env = hosts.environments.find((e) => e.id === id);
      const status = hosts.statuses.get(id);
      return env ? hostState({ id, name: env.name, own: id === "local", link: { transport: (status?.transport ?? "offline") as never } }) : null;
    },
    // The key moves as the cases' hosts' states do: the board's row hosts read again on it alone.
    useHostStatesKey: () => [...hosts.statuses].map(([id, status]) => `${id}:${status.transport}`).join("\n"),
  };
});
vi.mock("../../lib/tcserver/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/tcserver/workspaces")>()),
  useWorkspaces: () => catalog.workspaces,
  useProjects: () => catalog.projects,
}));
vi.mock("../../lib/tcserver/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/tcserver/commands")>()),
  startThread: (...args: unknown[]) => startThread(...(args as [])),
}));
vi.mock("../../chrome/ModelPicker", () => ({ ModelPicker: () => <span data-model-picker /> }));
// Every toast a failed action raises, as its two lines.
const toasts = vi.hoisted(() => [] as { message: string; description?: string; plain?: true }[]);
vi.mock("../../components/ui/toaster", async (original) => ({
  ...(await original<typeof import("../../components/ui/toaster")>()),
  loadToast: () =>
    Promise.resolve(
      // A plain toast (`toast(message)`) is told apart from an error by `plain`.
      Object.assign((message: string) => void toasts.push({ message, plain: true }), { error: (message: string, opts?: { description?: string }) => toasts.push({ message, description: opts?.description }) }),
    ),
}));
// The composer a tab has (threadChat.tsx), as a field that hands its text
// to the thread the way the real one does: the intent from busy, the
// session it was mounted for, the caret when it is focused.
vi.mock("../../chrome/Composer", () => ({
  Composer: ({
    sessionId,
    busy,
    focused,
    onSubmit,
  }: {
    sessionId?: string;
    busy?: boolean;
    focused: boolean;
    onSubmit: (text: string, attachments: unknown[], intent: string) => void;
  }) => (
    <form
      data-composer-box
      data-composer-session={sessionId}
      onSubmit={(e) => {
        e.preventDefault();
        const field = e.currentTarget.querySelector("textarea")!;
        onSubmit(field.value, [], busy ? "steer" : "send");
        field.value = "";
      }}
    >
      <textarea data-composer-input aria-label="Message" autoFocus={focused} />
    </form>
  ),
}));
vi.mock("../../chrome/AppshotFlyIn", () => ({ AppshotFlyIn: () => null }));
vi.mock("../../chrome/ConnectionLine", () => ({ useEnvironmentBlock: () => ({ text: null, degraded: false, name: "" }), ConnectionLine: () => null }));
vi.mock("../../chrome/SessionReview", () => ({ SessionReview: () => null }));
vi.mock("../AgentTranscript", () => ({
  AgentTranscript: ({ sessionId }: { sessionId: string }) => <div data-transcript={sessionId} />,
}));
vi.mock("./ThreadView", () => ({
  ThreadView: ({ session, renderChat }: { session: Session; renderChat: () => React.ReactNode }) => (
    <div data-child-view={session.id} data-child-type={session.threadType ?? ""}>
      {renderChat()}
    </div>
  ),
}));
// SplitShell's contract as the view sees it: the board (and its header and
// fold toggle) only with `hasBoard`, the fold as data-folded; the real
// shell's fade and widths are SplitShell.dom.test.tsx's.
/** The shell's width as the view reads it: wide enough for the board beside the chat unless a test narrows it. */
const shell = vi.hoisted(() => ({ width: 1200 }));
vi.mock("./SplitShell", async (original) => ({
  ChatToggle: () => null,
  NARROW_FOLD: 680,
  useShellWidth: () => shell.width,
  // The real split state, so a test reads what MasterView holds across a child pane.
  useSplit: (await original<typeof import("./SplitShell")>()).useSplit,
  SplitShell: ({
    board,
    chat,
    hasBoard,
    collapsed,
    onToggleChat,
    title,
    detail,
    actions,
    splitState,
    narrowFold,
  }: {
    board: React.ReactNode;
    chat: React.ReactNode;
    hasBoard: boolean;
    collapsed: boolean;
    onToggleChat: (open: boolean) => void;
    title?: React.ReactNode;
    detail?: React.ReactNode;
    actions?: React.ReactNode;
    splitState?: { split: number; setSplit: (n: number) => void };
    narrowFold?: boolean;
  }) => (
    shellRenders.n++,
    <div data-narrow-fold={narrowFold ? "" : undefined}>
      {hasBoard ? (
        <div data-board data-folded={collapsed ? "" : undefined} data-split={splitState?.split}>
          <button type="button" aria-label="Drag the sash to 60%" onClick={() => splitState?.setSplit(60)} />
          {title !== undefined ? (
            <div data-view-header>
              <span data-view-title>{title}</span>
              {detail ? <span data-view-detail>{detail}</span> : null}
              {actions}
              <button type="button" aria-label="Conversation" aria-pressed={!collapsed} onClick={() => onToggleChat(collapsed)} />
            </div>
          ) : null}
          {board}
        </div>
      ) : null}
      <div data-chat>{chat}</div>
    </div>
  ),
}));

import * as commands from "../../lib/tcserver/commands";
import { ConnectionLostError } from "../../lib/connection/transport";
import { sessionStore } from "../../lib/tcserver/store";
import { openStamps } from "../../lib/openStamps";
import { resetNotesStore } from "../../lib/threadNotes";
import { resetChatFolds } from "../../lib/chatFold";
import { SessionActionsContext, type SessionActions } from "../threadChat";
import { ASK_STATUS, BOARD_MEASURE_CLASS, MasterView, runAgainWords } from "./MasterView";
import { ORDER_NEEDS_UPDATE } from "@shared/batchWords";
import { CLOCK_COLUMN_CLASS, COLUMNS_CLASS, COLUMN_GAP_CLASS, DONE_COLUMN_CLASS, LEAD_GRID_CLASS, MODEL_COLUMN_CLASS, MODEL_NAME_CLASS } from "./master/columns";
import { AgentsCue } from "../../chrome/AgentsCue";
import { rightPanel } from "../../lib/rightPanel";
import { BoardFolded, BoardLarge, BoardLargeLanded, BoardNight, BoardNightSeen, BoardPreview, BoardSmall, BoardStale, BoardWeekend, BoardWeekendRead } from "./master/board.preview";
import { pendingTranscriptJump, takeTranscriptJump } from "../../lib/transcriptJump";
import { VISIT_GAP_MS } from "./master/feedSeen";
import { resetBoardViews } from "./master/boardView";
import { ORDER_OPEN_MS, ORDER_SETTLE_MS } from "./master/heldOrder";
import { resetTaskFolds } from "./master/taskFold";
import { clockTime } from "../../lib/duration";
import { resetClock } from "../../lib/resetClock";
import { clockForTest } from "../../lib/turnClock";
import { rendererErrorLine } from "../../lib/rendererErrors";
import { PAUSE_ALL_BODY } from "../../lib/threadBatch";
import { COLUMN_GUTTER_CLASS, columnClass } from "./chatSlots";

// A landing early today: a Landed row's clock says it as a clock time (a landing
// before today says its day), in the app's one clock (lib/duration.ts).
const LANDED_AT = new Date().setHours(0, 1, 0, 0);
const LANDED = clockTime(LANDED_AT);

const meta = (over: Partial<SessionMeta>): SessionMeta =>
  ({
    environmentId: "local",
    parentId: null,
    projectId: "p1",
    workspaceId: null,
    threadType: "implementation",
    planPath: null,
    provider: "claude",
    model: "claude-opus-5-5",
    reasoning: "high",
    agentType: "implementer",
    cwd: "/repo/.claude/worktrees/x",
    archived: false,
    pinned: false,
    permission: "edits",
    fast: false,
    ultrafast: false,
    context1m: true,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: null,
    nativeId: null,
    masterId: "m",
    createdAt: 1,
    updatedAt: 2,
    ...over,
  }) as SessionMeta;

const master = {
  id: "m",
  environmentId: "local",
  title: "iOS batch 2",
  cwd: "/repo",
  projectId: "p1",
  workspaceId: null,
  status: "idle",
  blocks: [],
} as unknown as Session;

const props = {
  session: master,
  renderChat: () => <div data-testid="chat">chat</div>,
  composing: false,
  onArmNewPass: () => {},
  onOpenFile: () => {},
  onOpenDiff: () => {},
  onOpenSession: vi.fn(),
};

/** App's handlers as the panes get them: a send or a steer on the thread's own link. */
const sent: { id: string; text: string; intent?: string }[] = [];
const actions = {
  onSubmit: (id: string, text: string, _attachments: unknown[], options?: { intent?: string }) => {
    sent.push({ id, text, intent: options?.intent });
    const session = sessionStore.get(id)!;
    void (options?.intent === "steer" ? commands.steer(session, text) : commands.send(session, text)).catch(() => undefined);
  },
  onStop: () => {},
  onApproval: () => {},
  onCwdChange: () => {},
  onBranchChange: () => {},
  onModelChange: () => {},
  onModelSettingsChange: () => {},
  onRuntimeModeChange: () => {},
  onThreadTypeChange: () => {},
  onNewTerminal: () => {},
} as unknown as SessionActions;

const renderView = () =>
  render(
    <SessionActionsContext.Provider value={actions}>
      <MasterView {...props} />
    </SessionActionsContext.Provider>,
  );

const flush = async (): Promise<void> => {
  await act(() => new Promise<void>((r) => setTimeout(r, 0)));
};
/** The confirm rides the lazy dialogs chunk, whose first load passed 3 s on the box at a load of 45. */
const confirmDialog = () => screen.findByRole("alertdialog", undefined, { timeout: 10_000 });
/** Opens a Select and chooses the option named; Base UI commits a mouse
 *  choice only when the press started on the item. */
async function pick(trigger: HTMLElement, name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(trigger);
  });
  const option = await screen.findByRole("option", { name });
  await act(async () => {
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
  });
}

/** A thread's time from its host with the host's percent in its parts (etaPercent.ts `percentOf`): `percent` of an
 *  hour's expected work behind it, its worked clock standing still unless `rate` says it runs. Done in 40 minutes. */
const withPercent = (percent: number, rate = 0) => {
  const t = Date.now();
  return { at: t + 40 * 60_000, low: t, high: t + 80 * 60_000, asOf: t, basis: { from: "history", samples: 40 }, progress: { worked: percent * 36_000, total: 3_600_000, rate } };
};

const rows = (sessionId: string, events: AgentEvent[]): EventRow[] =>
  events.map((event, i) => ({ sessionId, seq: i + 1, ts: 1_000 + i, event }));

/** The board's section headers, in order. */
const headers = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-group-header]")];
const header = (group: string): HTMLElement => document.querySelector<HTMLElement>(`[data-group-header='${group}']`)!;
/** A heading's name: its word, the column words over Working's rows apart (they are the heading's, not its name). */
const headingName = (h: HTMLElement): string | null => h.getAttribute("aria-label") ?? h.textContent;
/** The words a heading stands over its rows' columns, by column: Model, Done and Done by. */
const columnWords = (h: HTMLElement) => ({
  model: h.querySelector("[data-group-head='model']")?.textContent ?? null,
  done: h.querySelector("[data-group-head='done']")?.textContent ?? null,
  times: h.querySelector("[data-group-times]")?.textContent ?? null,
});
/** The rows of one section. */
const rowsIn = (group: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(`[data-group='${group}'] [role='button'][tabindex='0']`)];
/** What a board must never ask a host for. */
const PER_ROW_READS = ["session.events", "session.tail", "session.head", "session.context", "session.notes.get"];

// jsdom has no layout: the virtualizer reads the scroller's height from offsetHeight.
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
/** jsdom has no Element.scrollTo; the board calls it as a visit opens on unseen updates. Each call, by its element. */
const scrolledTo: { el: Element; options: unknown }[] = [];
const hadElementScrollTo = Object.prototype.hasOwnProperty.call(Element.prototype, "scrollTo");
beforeAll(() => {
  if (!hadElementScrollTo)
    Element.prototype.scrollTo = function (this: Element, options?: ScrollToOptions | number) {
      scrolledTo.push({ el: this, options });
    } as Element["scrollTo"];
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute("data-board-scroller") ? 600 : 0;
    },
  });
});
afterAll(() => {
  if (!hadElementScrollTo) delete (Element.prototype as { scrollTo?: unknown }).scrollTo;
  if (offsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
});

beforeEach(() => {
  // Each test starts with the tooltips cold, as a window does: a wake left by the last test would turn a status
  // mark into a tooltip trigger under it.
  resetTooltips();
  sessionStore.reset();
  resetNotesStore();
  for (const l of [link, boxLink]) {
    l.calls = [];
    l.metas = [];
    l.rows.clear();
    l.notes.clear();
    l.digests.clear();
    l.boardChildren = [];
    l.status = undefined;
    l.seen = undefined;
    l.past = undefined;
    l.eta = undefined;
    l.timeline.clear();
    l.fail.clear();
    l.answers.clear();
    l.held.clear();
  }
  toasts.length = 0;
  orderHost.features = ["queue.order"];
  scrolledTo.length = 0;
  rowReads.length = 0;
  sent.length = 0;
  hosts.environments = [{ id: "local", name: "This Mac" }];
  hosts.statuses = new Map([["local", { transport: "open", fresh: true }]]);
  catalog.workspaces = [];
  catalog.projects = [];
  startThread.mockClear();
  // How he left the board, and when he last looked: each case opens the board afresh.
  resetBoardViews();
  resetTaskFolds();
  localStorage.removeItem("docket.board.looked.m");
  shell.width = 1200;
});
afterEach(() => {
  cleanup();
  sessionStore.reset();
  batch.steps = RUNNING_STEPS;
  delete (batch as { needs?: unknown }).needs;
  resetChatFolds();
});

/** The store lists the fixture through the link; every row's transcript
 *  is fetched from `link.rows`, so the bodies fold from events. */
function seed(children: SessionMeta[]): void {
  const all = [meta({ id: "m", title: "iOS batch 2", cwd: "/repo", masterId: null as unknown as string, isMaster: true, status: "idle" }), ...children];
  link.metas = all.map(({ environmentId: _e, ...wire }) => wire);
  sessionStore.attach(link);
}

/** A second host, "The box": saved, with the project's paired copy, its
 *  rows listed through its own link, offline unless `linked`. */
function seedBox(children: SessionMeta[], linked = false): void {
  hosts.environments = [
    { id: "local", name: "This Mac" },
    { id: "box", name: "The box" },
  ];
  hosts.statuses = new Map([
    ["local", { transport: "open", fresh: true }],
    ["box", linked ? { transport: "open", fresh: true } : { transport: "offline", fresh: false }],
  ]);
  catalog.workspaces = [
    { id: "w1", environmentId: "local", path: "/repo", githubRepo: "me/app", name: "repo" },
    { id: "w2", environmentId: "box", path: "/srv/repo", githubRepo: "me/app", name: "repo" },
  ];
  catalog.projects = [
    { id: "p1", environmentId: "local", cwd: "/repo" },
    { id: "p1-box", environmentId: "box", cwd: "/srv/repo" },
  ];
  boxLink.metas = children.map(({ environmentId: _e, ...wire }) => wire);
  sessionStore.attach(boxLink);
}

const boxMeta = (over: Partial<SessionMeta>): SessionMeta => meta({ environmentId: "box", projectId: "p1-box", cwd: "/srv/repo/.claude/worktrees/x", ...over });

/** The fixture's steps (the gate running), and the same with every step
 *  settled: with no running step an empty batch draws no board. */
const RUNNING_STEPS = batch.steps;
const SETTLED_STEPS = RUNNING_STEPS.map((s) => (s.status === "running" ? { ...s, status: "passed", endedAt: 1_200_000 } : s)) as BatchState["steps"];
const settleSteps = (): void => {
  batch.steps = SETTLED_STEPS;
};

describe("the master view", () => {
  it("clips horizontal overhang in its board scroller", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    expect(document.querySelector("[data-board-scroller]")?.classList.contains("overflow-x-hidden")).toBe(true);
  });

  it("keeps its board whole in a narrow pane: the shell folds the chat over it rather than shrinking the board and its header away", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    expect(document.querySelector("[data-narrow-fold]")).not.toBeNull();
  });

  it("a master with no child and no running step is its transcript alone: no board, header, sash or foot", async () => {
    settleSteps();
    seed([]);
    renderView();
    await flush();
    expect(screen.getByTestId("chat")).toBeTruthy();
    expect(document.querySelector("[data-board]")).toBeNull();
    expect(document.querySelector("[data-view-header]")).toBeNull();
    expect(document.querySelector("[data-batch-foot]")).toBeNull();
  });

  it("the first child arriving by push brings the board with the chat open, even when the fold was left closed", async () => {
    settleSteps();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(true);
    act(() => link.push({ push: "session-removed", sessionIds: ["c-run"] } as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(document.querySelector("[data-board]")).toBeNull();
    const { environmentId: _e, ...wire } = meta({ id: "c-next", title: "Settings screen", status: "starting", createdAt: 3 });
    act(() => link.push({ push: "session", session: wire } as unknown as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.getByRole("button", { name: /Settings screen/ })).toBeTruthy();
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(false);
  });

  it("a master restored with children and a closed fold opens folded", async () => {
    settleSteps();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const first = renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    first.unmount();
    renderView();
    await flush();
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(true);
    expect(screen.getByRole("button", { name: /Home/ })).toBeTruthy();
  });

  it("the batch emptying takes the board away at once, unless a step still runs, which stays as its row under Working; the step ending then takes it", async () => {
    settleSteps();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    expect(document.querySelector("[data-board]")).toBeTruthy();
    act(() => link.push({ push: "session-removed", sessionIds: ["c-run"] } as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(document.querySelector("[data-board]")).toBeNull();
    cleanup();
    sessionStore.reset();

    batch.steps = RUNNING_STEPS;
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    act(() => link.push({ push: "session-removed", sessionIds: ["c-run"] } as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(document.querySelector("[data-board]")).toBeTruthy();
    // No thread is left: the running gate is the board's one row.
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["working"]);
    expect(document.querySelectorAll("[data-status]")).toHaveLength(0);
    expect(document.querySelector("[data-group='working'] [data-kind='step'][data-step='gate']")).toBeTruthy();
    act(() => link.push({ push: "batch", state: { ...batch, steps: SETTLED_STEPS } } as unknown as ServerPush));
    await flush();
    expect(document.querySelector("[data-board]")).toBeNull();
  });

  it("a master that has said something of a batch with a past keeps its head and Updates once the last thread is archived", async () => {
    settleSteps();
    const said = { line: "Home is done. Nothing is left to do.", at: Date.now() - 60_000, movedAt: null, stale: false };
    link.status = said;
    link.timeline.set("head", { entries: [{ kind: "status", at: said.at, text: said.line }, { kind: "status", at: Date.now() - 30 * 60_000, text: "Started Home." }], before: null });
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    act(() => link.push({ push: "session-removed", sessionIds: ["c-run"] } as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    // No row is left; the board stays for what the master said.
    expect(document.querySelectorAll("[data-status]")).toHaveLength(0);
    expect(document.querySelector("[data-board]")).toBeTruthy();
    expect(document.querySelector("[data-status-head] [data-status-words]")?.textContent).toBe(said.line);
    expect(document.querySelector("[data-group-header='updates']")).toBeTruthy();
    expect(document.querySelector("[data-account='update']")?.textContent).toContain("Started Home.");
  });

  it("from a host that says nothing of its past: a master with a status but a batch with no past and no row is its transcript alone", async () => {
    const was = { landed: batch.landed, steps: batch.steps, finishedAt: batch.finishedAt };
    onTestFinished(() => void Object.assign(batch, was));
    // Nothing landed, every step pending, not finished: the batch has started nothing.
    batch.landed = [];
    batch.finishedAt = null;
    batch.steps = RUNNING_STEPS.map((step) => ({ ...step, status: "pending", startedAt: undefined, endedAt: undefined })) as BatchState["steps"];
    link.status = { line: "Planning the batch.", at: Date.now() - 60_000, movedAt: null, stale: false };
    // A mark with no look yet is no look.
    link.seen = { at: 0, lookedAt: 0 };
    seed([]);
    renderView();
    await flush();
    await flush();
    expect(screen.getByTestId("chat")).toBeTruthy();
    expect(document.querySelector("[data-board]")).toBeNull();
    expect(document.querySelector("[data-status-head]")).toBeNull();
  });

  it("from a host that says nothing of its past: a master with a status whose board he has looked at before keeps it, though the batch has no past and no row", async () => {
    const was = { landed: batch.landed, steps: batch.steps, finishedAt: batch.finishedAt };
    onTestFinished(() => void Object.assign(batch, was));
    batch.landed = [];
    batch.finishedAt = null;
    batch.steps = RUNNING_STEPS.map((step) => ({ ...step, status: "pending", startedAt: undefined, endedAt: undefined })) as BatchState["steps"];
    const said = { line: "Planning the batch.", at: Date.now() - 60_000, movedAt: null, stale: false };
    link.status = said;
    // The host's mark says he looked at this board.
    link.seen = { at: said.at, lookedAt: Date.now() - 30_000 };
    seed([]);
    renderView();
    await flush();
    await flush();
    expect(document.querySelector("[data-board]")).toBeTruthy();
    expect(document.querySelector("[data-status-head] [data-status-words]")?.textContent).toBe("Planning the batch.");
  });

  /** A batch that, as this window knows it, has started nothing: nothing landed, every step pending, not finished. */
  function noLocalPast() {
    const was = { landed: batch.landed, steps: batch.steps, finishedAt: batch.finishedAt };
    onTestFinished(() => void Object.assign(batch, was));
    batch.landed = [];
    batch.finishedAt = null;
    batch.steps = RUNNING_STEPS.map((step) => ({ ...step, status: "pending", startedAt: undefined, endedAt: undefined })) as BatchState["steps"];
  }

  it("the host saying the master has run a batch keeps the board with no row and no status: the head says No status yet, and Updates lists the history", async () => {
    noLocalPast();
    link.past = true;
    link.seen = { at: Date.now(), lookedAt: Date.now() };
    link.timeline.set("head", { entries: [{ kind: "status", at: Date.now() - 60 * 60_000, text: "Everything is merged." }], before: null });
    seed([]);
    renderView();
    await flush();
    await flush();
    expect(document.querySelector("[data-board]")).toBeTruthy();
    expect(document.querySelector("[data-status-head] [data-status-words]")?.textContent).toBe("No status yet");
    expect(document.querySelector("[data-group-header='updates']")).toBeTruthy();
    expect(document.querySelector("[data-account='update']")?.textContent).toContain("Everything is merged.");
  });

  it("the host saying the master has run no batch, with a status and nothing else, leaves the transcript alone", async () => {
    noLocalPast();
    link.past = false;
    link.seen = { at: 0, lookedAt: 0 };
    link.status = { line: "Planning the batch.", at: Date.now() - 60_000, movedAt: null, stale: false };
    seed([]);
    renderView();
    await flush();
    await flush();
    expect(screen.getByTestId("chat")).toBeTruthy();
    expect(document.querySelector("[data-board]")).toBeNull();
  });

  it("from a host that says nothing of its past: a batch with a past and no status, its last thread gone, takes the board away", async () => {
    settleSteps();
    seed([]);
    renderView();
    await flush();
    await flush();
    expect(document.querySelector("[data-board]")).toBeNull();
  });

  it("a child known only from the batch.board answer brings the board when the answer lands", async () => {
    settleSteps();
    seed([]);
    const { environmentId: _e, ...wire } = meta({ id: "c-far", title: "Far child", status: "running" });
    let answer: (v: unknown) => void = () => {};
    const request = link.request.bind(link);
    const spy = vi.spyOn(link, "request").mockImplementation(((method: string, params?: unknown) =>
      method === "batch.board" ? new Promise<unknown>((r) => (answer = r)) : request(method, params)) as typeof link.request);
    try {
      renderView();
      await flush();
      expect(document.querySelector("[data-board]")).toBeNull();
      await act(async () => answer({ children: [wire], digests: {}, state: batch }));
      await flush();
      expect(document.querySelector("[data-board]")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Far child/ })).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it("Add thread on the board opens the add sheet through the batch's add dialog", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    const head = document.querySelector("[data-view-header]") as HTMLElement;
    fireEvent.click(within(head).getByRole("button", { name: "Add thread" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New batch thread…" }));
    expect(within(await screen.findByRole("dialog")).getByText("Add a thread to iOS batch 2")).toBeTruthy();
  });

  it("a master woken only by its batch's reports (no user-text in its log) loads as a thread with rows and draws its board", async () => {
    seed([meta({ id: "c-run", title: "Home screen", status: "running" })]);
    link.rows.set(
      "m",
      rows("m", [
        { type: "agent-report", agentId: "c-run", title: "Home screen", status: "idle" },
        { type: "assistant-text", text: "Home landed; waiting on the rest.", delta: false, msgId: "a1", blockIndex: 0 },
        { type: "turn-complete" },
      ] as AgentEvent[]),
    );
    await sessionStore.ready();
    await sessionStore.ensureLoaded("m");
    const loaded = sessionStore.get("m")!;
    expect(loaded.blocks.length).toBeGreaterThan(0);
    expect(loaded.load).toMatchObject({ phase: "loaded", empty: false });
    render(
      <SessionActionsContext.Provider value={actions}>
        <MasterView {...props} session={loaded} />
      </SessionActionsContext.Provider>,
    );
    await flush();
    expect(document.querySelector("[data-board]")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Home screen/ })).toBeTruthy();
  });

  it("groups the rows under Needs you, Working, Waiting and Landed with no counts, nothing in the title bar", async () => {
    seed([
      meta({ id: "c-wait", title: "Live Activity strip", status: "waiting", createdAt: 3 }),
      meta({ id: "c-run", title: "Home screen", status: "running", createdAt: 1, activity: "Running ios:test:client" }),
      meta({ id: "c-queued", title: "Inbox swipe", status: "queued", createdAt: 4, activity: "Queued · waiting for Home", after: "c-run" }),
      meta({ id: "c-done", title: "Design foundations", status: "idle", createdAt: 2, updatedAt: LANDED_AT }),
    ]);
    renderView();
    await flush();
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["needs", "working", "waiting", "landed"]);
    expect(headers().map(headingName)).toEqual(["Needs you", "Working", "Waiting", "Finished"]);
    expect(header("working").tagName).toBe("H3");
    // Working's heading stands Model and Done over its rows' columns though this host keeps no times (no Done by);
    // the others have no such columns, and none says a count.
    expect(columnWords(header("working"))).toEqual({ model: "Model", done: "Done", times: null });
    expect(header("working").querySelector("[data-group-columns]")).toBeTruthy();
    for (const group of ["needs", "waiting", "landed"]) expect(header(group).querySelector("[data-group-columns]")).toBeNull();
    for (const h of headers()) expect(h.textContent).not.toMatch(/\d/);
    expect(document.querySelector("[data-view-detail]")).toBeNull();
    // A live row's line two: the activity of a running one. A waiting one's cause on its one line: its sibling, without the
    // scheduler's lead. A landed one says nothing; its clock says when it landed, and no line says "Landed" with a time.
    expect(screen.getByText("Running ios:test:client")).toBeTruthy();
    const queued = screen.getByRole("button", { name: /Inbox swipe/ });
    expect(queued.hasAttribute("data-dense")).toBe(true);
    expect(queued.querySelector("[data-row-status]")?.textContent).toBe("Waiting for Home");
    const done = screen.getByRole("button", { name: /Design foundations/ });
    expect(done.hasAttribute("data-dense")).toBe(true);
    expect(done.querySelector("[data-clock]")?.textContent).toBe(LANDED);
    expect(screen.queryByText(`Landed ${LANDED}`)).toBeNull();
    // The model in its own column on every row, live or dense: the provider's mark and the model; effort and context live in its tooltip.
    expect(screen.getAllByText("Opus 5.5")).toHaveLength(4);
    expect(document.querySelectorAll("[data-status] [data-model-column]")).toHaveLength(4);
    expect(screen.queryByText("high 1M")).toBeNull();
    // The type is the glyph's name, never a word beside the title.
    expect(screen.queryByText("Implementation")).toBeNull();
    expect(screen.getAllByRole("img", { name: "Implementation" })).toHaveLength(4);
    // No host word: every child is on the master's host.
    expect(screen.queryByText("This Mac")).toBeNull();
  });

  it("every live row hangs the status vocabulary's glyph in the glyph column; a dense Waiting or Landed row hangs none", async () => {
    seed([
      meta({ id: "c-wait", title: "A", status: "waiting", createdAt: 1 }),
      meta({ id: "c-run", title: "B", status: "running", createdAt: 2 }),
      meta({ id: "c-err", title: "C", status: "error", createdAt: 3 }),
      meta({ id: "c-pause", title: "D", status: "paused", createdAt: 4 }),
      meta({ id: "c-q", title: "E", status: "queued", createdAt: 5 }),
      meta({ id: "c-idle", title: "F", status: "idle", createdAt: 6 }),
    ]);
    renderView();
    await flush();
    const states = Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>("[data-status]")].map((row) => [
        row.getAttribute("data-status"),
        row.querySelector("[data-row-glyph] [data-slot=status-mark]")?.getAttribute("data-state"),
      ]),
    );
    expect(states).toEqual({ waiting: "waiting", running: "working", error: "failed", paused: "paused", queued: undefined, idle: undefined });
    for (const status of ["queued", "idle"]) {
      const row = document.querySelector(`[data-status='${status}']`)!;
      expect(row.hasAttribute("data-dense")).toBe(true);
      expect(row.querySelector("[data-row-glyph]")).toBeNull();
    }
  });

  it("lays a Working row on the board's columns: the lead, then the thread, Model, Done and Done by; the title truncates and the model's name gives way under 38rem, its mark never", async () => {
    seed([meta({ id: "c-run", title: "A batch thread with a long title", status: "running", createdAt: 1 })]);
    renderView();
    await flush();
    const row = document.querySelector<HTMLElement>("[data-status=running]")!;
    const classes = (el: Element) => el.className.split(/\s+/);
    // The row is the lead column and the rest; the rest is the thread's column and the three fixed ones.
    expect(classes(row)).toEqual(expect.arrayContaining(LEAD_GRID_CLASS.split(" ")));
    const lead = row.querySelector<HTMLElement>("[data-row-lead]")!;
    expect(lead.querySelector("[data-row-glyph]")).toBeTruthy();
    const columns = lead.nextElementSibling as HTMLElement;
    expect(classes(columns)).toEqual(expect.arrayContaining([...COLUMNS_CLASS.split(" "), COLUMN_GAP_CLASS]));
    const title = row.querySelector("[data-row-title]")!;
    expect(classes(title)).toEqual(expect.arrayContaining(["truncate", "min-w-0"]));
    // In order: the thread (its title and line), Model, Done, Done by.
    const cells = [...columns.children] as HTMLElement[];
    expect(cells).toHaveLength(4);
    expect(cells[0]!.contains(title)).toBe(true);
    expect(cells[0]!.querySelector("[data-row-status]")).toBeTruthy();
    expect(cells[1]!.hasAttribute("data-model-column")).toBe(true);
    expect(classes(cells[1]!)).toEqual(expect.arrayContaining(MODEL_COLUMN_CLASS.split(" ")));
    expect(classes(cells[2]!)).toEqual(expect.arrayContaining(DONE_COLUMN_CLASS.split(" ")));
    expect(cells[3]!.hasAttribute("data-due-cell")).toBe(true);
    expect(classes(cells[3]!.querySelector("[data-clock]")!)).toEqual(expect.arrayContaining(CLOCK_COLUMN_CLASS.split(" ")));
    // The model's name and effort hide under 38rem; the provider's mark has no such class.
    const model = cells[1]!;
    expect(classes(model.querySelector("[data-model-name]")!)).toContain(MODEL_NAME_CLASS);
    expect(model.querySelector("[data-model-name]")?.textContent).toBe("Opus 5.5");
    // The hover actions stand in the Model column, never over the figures.
    expect(model.querySelector("[data-actions]")).toBeTruthy();
    expect(cells[2]!.querySelector("[data-actions]")).toBeNull();
    expect(cells[3]!.querySelector("[data-actions]")).toBeNull();
  });

  it("a landed row is one dense line: no glyph and no line, the state word kept for readers, its clock when it landed", async () => {
    seed([meta({ id: "c-done", title: "Design foundations", status: "idle", createdAt: 2, updatedAt: LANDED_AT })]);
    renderView();
    await flush();
    const row = screen.getByRole("button", { name: /Design foundations/ });
    expect(row.getAttribute("data-group")).toBe("landed");
    expect(row.hasAttribute("data-dense")).toBe(true);
    expect(row.querySelector("[data-row-glyph]")).toBeNull();
    const status = row.querySelector("[data-row-status]")!;
    expect(status.className).toBe("sr-only");
    expect(status.textContent).toBe("Done");
    expect(row.querySelector("[data-clock]")?.textContent).toBe(LANDED);
    // Seen on a first look (he had never looked): its title is muted.
    expect(row.hasAttribute("data-fresh")).toBe(false);
    expect(row.querySelector("[data-row-title]")!.className).toContain("text-muted-foreground");
  });

  it("a settled row with nothing to say draws line one alone, the state word kept for readers", async () => {
    seed([meta({ id: "c-chat", title: "Quick question", status: "idle", threadType: "chat", createdAt: 2 })]);
    renderView();
    await flush();
    const row = screen.getByRole("button", { name: /Quick question/ });
    expect(row.querySelector("[data-row-glyph]")).toBeNull();
    const status = row.querySelector("[data-row-status]")!;
    expect(status.className).toBe("sr-only");
    expect(status.textContent).toBe("Done");
  });

  it("the child that blocks the batch says why on its second line; a busy child under Working says its whole line, a paused one its word", async () => {
    seed([
      meta({ id: "c-stuck", title: "C3", status: "idle", createdAt: 1 }),
      meta({ id: "c-watch", title: "Sleeper", status: "watching", activity: "Waiting on Sleep 180 seconds in the background", createdAt: 2 }),
      meta({ id: "c-held", title: "Held", status: "paused", activity: "Running bun test", createdAt: 3 }),
    ]);
    renderView();
    await flush();
    act(() => {
      link.push({ push: "batch", state: { ...batch, blocked: { sessionId: "c-stuck", why: "no-turn" } } } as unknown as ServerPush);
    });
    await flush();
    const line = (name: RegExp) => screen.getByRole("button", { name }).querySelector("[data-row-status]")!;
    expect(line(/C3/).textContent).toBe("Ended its turn without completing");
    // Busy without talking: its state is the glyph's in the lead column, and its line the whole sentence, plain, with
    // no word before it.
    const sleeper = screen.getByRole("button", { name: /Sleeper/ });
    expect(sleeper.querySelector("[data-row-lead] [data-row-glyph] [data-slot=status-mark]")?.getAttribute("data-state")).toBe("watching");
    const watching = line(/Sleeper/);
    expect(watching.querySelector("[data-slot=status-word]")).toBeNull();
    expect(watching.querySelector("[data-row-said]")?.textContent).toBe("Waiting on Sleep 180 seconds in the background");
    const paused = line(/Held/);
    expect(paused.querySelector("[data-slot=status-word]")?.textContent).toBe("Paused");
    expect(paused.querySelector("[data-slot=status-detail]")?.textContent).toBe("Running bun test");
  });

  it("a Working child whose run has gone quiet ends its line in the quiet fact; a Waiting or Landed one with the same run does not", async () => {
    settleSteps();
    const quiet = { line: "Running the upload test on a slow link", since: Date.now() - 30 * 60_000, item: "t1", quietSince: Date.now() - 11 * 60_000 };
    seed([
      meta({ id: "c-run", title: "Uploads", status: "running", threadType: "chat", busyWith: quiet, createdAt: 1 } as Partial<SessionMeta>),
      meta({ id: "c-queued", title: "Queued one", status: "queued", threadType: "chat", busyWith: quiet, createdAt: 2 } as Partial<SessionMeta>),
      meta({ id: "c-done", title: "Done one", status: "idle", threadType: "chat", busyWith: quiet, createdAt: 3, updatedAt: Date.now() } as Partial<SessionMeta>),
    ]);
    renderView();
    await flush();
    const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-menu-id='${id}']`)!;
    expect(rowOf("c-run").getAttribute("data-group")).toBe("working");
    // Apart from the line: under the finish, on the Done by edge; the line is the sentence alone.
    expect(rowOf("c-run").querySelector("[data-due-cell] [data-line-fact][data-quiet]")?.textContent).toBe("no output for 11m");
    expect(rowOf("c-run").querySelector("[data-row-status] [data-row-said]")?.textContent).toBe("Running the upload test on a slow link");
    expect(rowOf("c-queued").getAttribute("data-group")).toBe("waiting");
    expect(rowOf("c-queued").querySelector("[data-quiet]")).toBeNull();
    expect(rowOf("c-done").getAttribute("data-group")).toBe("landed");
    expect(rowOf("c-done").querySelector("[data-quiet]")).toBeNull();
    expect(rowOf("c-done").querySelector("[data-line-fact]")).toBeNull();
  });

  it("a Working child both late and gone quiet says both under its finish, on the Done by edge: the clock, how late, then the amber fact", async () => {
    settleSteps();
    const t = Date.now();
    const quiet = { line: "Running the upload test on a slow link", since: t - 30 * 60_000, item: "t1", quietSince: t - 11 * 60_000 };
    seed([
      meta({ id: "c-run", title: "Uploads", status: "running", threadType: "chat", busyWith: quiet, createdAt: 1 } as Partial<SessionMeta>),
      meta({ id: "c-late", title: "Downloads", status: "running", threadType: "chat", createdAt: 2 }),
    ]);
    const late = { at: t + 40 * 60_000, low: t, high: t + 80 * 60_000, asOf: t, slip: 25 * 60_000, basis: { from: "history", samples: 40 } };
    link.digests.set("c-run", { eta: late });
    link.digests.set("c-late", { eta: late });
    link.eta = { finish: { at: t + 100 * 60_000, low: t, high: t + 200 * 60_000, asOf: t, basis: { from: "history", samples: 40 } }, coming: [] };
    renderView();
    await flush();
    await flush();
    const row = document.querySelector<HTMLElement>("[data-menu-id='c-run']")!;
    const cell = row.querySelector<HTMLElement>("[data-due-cell]")!;
    expect([...cell.children].map((c) => (c.hasAttribute("data-clock") ? "clock" : c.hasAttribute("data-line-late") ? "late" : c.hasAttribute("data-quiet") ? "quiet" : "?"))).toEqual(["clock", "late", "quiet"]);
    expect(cell.querySelector("[data-line-late]")?.textContent).toBe("25 min late");
    expect(cell.querySelector("[data-quiet]")?.textContent).toBe("no output for 11m");
    // Read off a finish that may itself be later, the slip is muted with it; on a row still talking it is a fact, in
    // the foreground, with no quiet fact under it.
    const classes = (el: Element | null | undefined) => el?.className.split(/\s+/) ?? [];
    expect(classes(cell.querySelector("[data-line-late]"))).toContain("text-muted-foreground");
    expect(classes(cell.querySelector("[data-line-late]"))).not.toContain("text-foreground");
    const sure = document.querySelector<HTMLElement>("[data-menu-id='c-late'] [data-due-cell]")!;
    expect(sure.querySelector("[data-line-late]")?.textContent).toBe("25 min late");
    expect(classes(sure.querySelector("[data-line-late]"))).toContain("text-foreground");
    expect(classes(sure.querySelector("[data-line-late]"))).not.toContain("text-muted-foreground");
    expect(sure.querySelector("[data-quiet]")).toBeNull();
    expect(sure.querySelector("[data-clock]")?.hasAttribute("data-unsure")).toBe(false);
    // Gone quiet, the finish may well be later: it reads unsure, muted.
    const clock = cell.querySelector<HTMLElement>("[data-clock]")!;
    expect(clock.hasAttribute("data-unsure")).toBe(true);
    expect(clock.textContent).toBe(`Done by ${dueClock(t + 40 * 60_000, Date.now())}`);
    // The line is the sentence alone; a reader hears it, then how late, then the fact, in the line's one name.
    expect(row.querySelector("[data-row-said]")?.textContent).toBe("Running the upload test on a slow link");
    const label = row.querySelector("[data-row-status]")?.getAttribute("aria-label") ?? "";
    expect(label.indexOf("25 min late")).toBeGreaterThan(label.indexOf("Running the upload test"));
    expect(label.indexOf("no output for 11m")).toBeGreaterThan(label.indexOf("25 min late"));
  });

  it("a Working child with no status, whose run printed a moment ago with a count, says the count with its line as one sentence", async () => {
    settleSteps();
    const counting = { line: "Running the sign-in tests on a phone", since: Date.now() - 10 * 60_000, item: "t1", lastOutputAt: Date.now() - 20_000, count: { done: 14, total: 40 } };
    seed([meta({ id: "c-run", title: "Sign-in", status: "running", threadType: "chat", busyWith: counting, createdAt: 1 } as Partial<SessionMeta>)]);
    renderView();
    await flush();
    const row = document.querySelector<HTMLElement>("[data-menu-id='c-run']")!;
    // One text, one size: no fact apart, nothing late or quiet under the clock.
    // The count never breaks across lines: its words are joined by no-break spaces, after an ordinary comma and space.
    expect(row.querySelector("[data-row-said]")?.textContent).toBe("Running the sign-in tests on a phone, 14\u00a0of\u00a040");
    expect(row.querySelector("[data-line-fact]")).toBeNull();
    expect(row.querySelector("[data-line-late]")).toBeNull();
    // A reader hears the sentence and its count once, in the line's name.
    expect(row.querySelector("[data-row-status]")?.getAttribute("aria-label")).toContain("14 of 40");
  });

  it("a settled child whose subagents still work sits under Working and says what it waits on, then moves to Landed once they settle", async () => {
    // No step runs: the groups are the thread's alone.
    settleSteps();
    const agents = { tasks: [], agents: ["sub-1"], batch: null, watchingSince: 1 };
    seed([meta({ id: "c-over", title: "Overseer", status: "idle", background: agents } as Partial<SessionMeta>)]);
    renderView();
    await flush();
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["working"]);
    const row = () => screen.getByRole("button", { name: /Overseer/ }).querySelector("[data-row-status]")!;
    expect(row().querySelector("[data-slot=status-word]")).toBeNull();
    expect(row().querySelector("[data-row-said]")?.textContent).toBe("Waiting on a subagent");
    const { environmentId: _e, ...settled } = meta({ id: "c-over", title: "Overseer", status: "idle", background: { ...agents, agents: [] } } as Partial<SessionMeta>);
    act(() => link.push({ push: "session", session: settled } as unknown as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["landed"]);
  });

  it("draws no section that is empty", async () => {
    settleSteps();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["working"]);
  });

  it("an implementation row's Done column says the host's percent, its bar, and the 1 of 3 tally that opens the list in place; the list stays folded until that press, naming the task in hand once", async () => {
    seed([
      meta({ id: "c-impl", title: "Home screen", status: "running", activity: "Running bun" }),
      meta({ id: "c-chat", title: "A question", status: "running", threadType: "chat", activity: "Reading" }),
    ]);
    const todos = [
      { content: "Read the brief", status: "completed" },
      { content: "Write the view", status: "in_progress" },
      { content: "Tests", status: "pending" },
    ];
    // The host says how far through its run the build is: 45%, its own number, not the share of tasks ticked.
    link.digests.set("c-impl", { todos, eta: withPercent(45) });
    link.digests.set("c-chat", { todos });
    renderView();
    await flush();
    await flush();
    const impl = () => screen.getByRole("button", { name: /Home screen/ });
    // Its Done column: the percent, the bar under it, and under the bar the tally that is the list's press.
    const done = () => impl().querySelector<HTMLElement>("[data-done='']")!;
    expect([...done().children].map((c) => (c.hasAttribute("data-percent") ? "percent" : c.querySelector("[data-bar]") ? "bar" : c.hasAttribute("data-task-press") ? "press" : "?"))).toEqual(["percent", "bar", "press"]);
    expect(done().querySelector("[data-percent]")?.textContent).toBe("45% done");
    // The bar fills to the percent, in its percent's band while the thread works (45: orange).
    expect(done().querySelector("[data-bar]")?.getAttribute("data-fill")).toBe("done-some");
    expect(done().querySelector<HTMLElement>("[data-bar] [data-slot=progress-indicator]")?.style.transform).toBe("translateX(-55%)");
    expect(done().querySelector("[data-task-press] [data-bar-tally]")?.textContent).toBe("1 of 3 tasks");
    expect(impl().querySelector("[data-tally]")).toBeNull();
    // The row's line under its title is the task in hand, in the thread's column, not beside the bar. Its glyph names
    // the status for a reader, so the words on screen are hidden from one.
    expect(impl().querySelector("[data-row-status] [data-row-said]")?.textContent).toBe("Write the view");
    expect(impl().querySelector("[data-row-status]")?.getAttribute("aria-hidden")).toBe("true");
    expect(impl().querySelector("[data-row-glyph] [data-slot=status-mark]")?.getAttribute("aria-label")).toContain("Write the view");
    expect(done().textContent).not.toContain("Write the view");
    // Folded at rest: no list, the task in hand said once, by the line.
    const toggle = () => done().querySelector<HTMLElement>("[data-task-press]")!;
    expect(toggle().getAttribute("aria-label")).toBe("Tasks: 1 of 3 done");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(impl().querySelector("[data-task-fold]")).toBeNull();
    expect(within(impl()).queryAllByRole("listitem")).toHaveLength(0);
    expect(within(impl()).getAllByText("Write the view")).toHaveLength(1);
    // His press opens it in place, without opening the thread; the list names the task in hand, so the line leaves it to the list.
    fireEvent.click(toggle());
    await flush();
    expect(document.querySelector("[data-child-pane]")).toBeNull();
    expect(document.querySelector("[data-child-view]")).toBeNull();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    const fold = impl().querySelector<HTMLElement>("[data-task-fold]")!;
    expect(fold.className.split(/\s+/)).toContain("col-span-full");
    expect(within(fold).getAllByRole("listitem")).toHaveLength(3);
    expect(within(impl()).getAllByText("Write the view")).toHaveLength(1);
    expect(impl().querySelector("[data-row-said]")).toBeNull();
    // A second press folds it again.
    fireEvent.click(toggle());
    await flush();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-child-pane]")).toBeNull();
    // A chat has no bar: it keeps its activity as its line, and the tally stands alone in its Done column.
    const chat = screen.getByRole("button", { name: /A question/ });
    expect(chat.querySelector("[data-row-status]")?.textContent).toBe("Reading");
    expect(chat.querySelector("[data-done]")).toBeNull();
    expect(chat.querySelector("[data-tally='']")?.textContent).toBe("1 of 3 tasks");
    // The row's own press still opens the thread, pressing it on screen and stamping its open clock immediately.
    const pressOnScreen = vi.spyOn(sessionStore, "pressOnScreen");
    const stampPress = vi.spyOn(openStamps, "press");
    try {
      fireEvent.click(impl());
      await flush();
      expect(document.querySelector("[data-child-pane='c-impl']")).toBeTruthy();
      expect(pressOnScreen).toHaveBeenCalledWith("c-impl");
      expect(stampPress).toHaveBeenCalledWith("c-impl");
    } finally {
      pressOnScreen.mockRestore();
      stampPress.mockRestore();
    }
  });

  it("research and orchestration rows say their summary once settled and their activity while working, from the one answer", async () => {
    seed([
      meta({ id: "c-res", title: "Pricing survey", status: "idle", threadType: "research" }),
      meta({ id: "c-orc", title: "The fleet", status: "running", threadType: "orchestration", activity: "Running bun" }),
    ]);
    link.digests.set("c-res", { state: "Three sources read, two to go", last: "Reading the fourth." });
    link.digests.set("c-orc", { last: "Spawned three implementers." });
    renderView();
    await flush();
    await flush();
    expect(screen.getByRole("button", { name: /Pricing survey/ }).querySelector("[data-row-status]")?.textContent).toBe("Three sources read, two to go");
    const fleet = screen.getByRole("button", { name: /The fleet/ });
    expect(fleet.querySelector("[data-row-status]")?.textContent).toBe("Running bun");
    expect(within(fleet).queryByText("Spawned three implementers.")).toBeNull();
    // One batch.board, and nothing per row: no transcript, context or notes.
    expect(link.calls.filter((c) => c.method === "batch.board")).toHaveLength(1);
    expect(link.calls.filter((c) => PER_ROW_READS.includes(c.method))).toEqual([]);
  });

  it("a waiting row reads its question and an errored one its failure, with no lead before them", async () => {
    seed([
      meta({ id: "c-ask", title: "Live Activity", status: "waiting", createdAt: 1 }),
      meta({ id: "c-err", title: "Inbox", status: "error", createdAt: 2 }),
      meta({ id: "c-ok", title: "Tabs", status: "waiting", createdAt: 3, activity: "Bash" }),
    ]);
    link.digests.set("c-ask", { question: "Which build, ad hoc or debug?" });
    link.digests.set("c-err", { failure: "Rate limited until 14:00" });
    renderView();
    await flush();
    // Under Needs you a waiting row says its detail alone, in amber; a failed one says its word first.
    const askRow = screen.getByRole("button", { name: /Live Activity/ });
    const ask = askRow.querySelector("[data-row-status]")!;
    expect(ask.textContent).toBe("Which build, ad hoc or debug?");
    expect(askRow.querySelector("[data-row-glyph] [data-slot=status-mark]")?.getAttribute("data-state")).toBe("waiting");
    expect(ask.querySelector("[data-slot=status-mark]")?.className).toContain("text-warning");
    // A question is said whole at every width (up to four lines), not cut to one in a wide pane.
    const askLine = ask.querySelector("[data-slot=status-mark]")!.className.split(/\s+/);
    expect(askLine).toEqual(expect.arrayContaining(["**:data-[slot=status-detail]:line-clamp-4", "**:data-[slot=status-detail]:whitespace-normal"]));
    expect(askLine.filter((c) => c.startsWith("@max-[32rem]:**:data-[slot=status-detail]"))).toEqual([]);
    const errRow = screen.getByRole("button", { name: /Inbox/ });
    const err = errRow.querySelector("[data-row-status]")!;
    expect(err.textContent).toBe("FailedRate limited until 14:00");
    expect(err.querySelector("[data-slot=status-word]")?.className).toContain("font-medium");
    expect(errRow.querySelector("[data-row-glyph] [data-slot=status-mark]")?.getAttribute("data-state")).toBe("failed");
    expect(screen.getByRole("button", { name: /Tabs/ }).querySelector("[data-row-status]")?.textContent).toBe("Approve Bash");
  });

  it("hover shows Message, the state's one verb and ⋯, and ⋯ opens the row's menu", async () => {
    seed([
      meta({ id: "c-run", title: "Home", status: "running", busySince: 1, createdAt: 1 }),
      meta({ id: "c-pause", title: "Paused one", status: "paused", createdAt: 2 }),
      meta({ id: "c-idle", title: "Idle one", status: "idle", createdAt: 3 }),
    ]);
    renderView();
    await flush();
    const actionsOf = (name: RegExp) =>
      [...screen.getByRole("button", { name }).querySelectorAll<HTMLElement>("[data-actions] button")].map((b) => b.getAttribute("aria-label"));
    expect(actionsOf(/Home/)).toEqual(["Message", "Pause", "Thread actions"]);
    expect(actionsOf(/Paused one/)).toEqual(["Message", "Continue", "Thread actions"]);
    expect(actionsOf(/Idle one/)).toEqual(["Message", "Thread actions"]);
    const pause = vi.spyOn(commands, "pause").mockResolvedValue(undefined as never);
    fireEvent.click(within(screen.getByRole("button", { name: /Home/ })).getByRole("button", { name: "Pause" }));
    expect(pause).toHaveBeenCalledWith("c-run");
    pause.mockRestore();
    fireEvent.click(within(screen.getByRole("button", { name: /Idle one/ })).getByRole("button", { name: "Thread actions" }));
    expect(await screen.findByRole("menu", { name: "Thread actions" })).toBeTruthy();
    // Neither click opened the thread.
    expect(document.querySelector("[data-child-pane]")).toBeNull();
  });

  it("picking Stop from a row's ⋯ stops the thread and does not open it; a plain click still opens", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", busySince: 1, createdAt: 1 })]);
    renderView();
    await flush();
    fireEvent.click(within(screen.getByRole("button", { name: /Home/ })).getByRole("button", { name: "Thread actions" }));
    const menu = await screen.findByRole("menu", { name: "Thread actions" });
    fireEvent.click(within(menu).getByText("Stop"));
    await flush();
    expect(link.calls.some((c) => c.method === "session.interrupt")).toBe(true);
    expect(document.querySelector("[data-child-pane]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Home/ }));
    expect(document.querySelector("[data-child-pane='c-run']")).toBeTruthy();
  });

  it("the board's text has no middle dot or bullet", async () => {
    seed([
      meta({ id: "c-run", title: "Home", status: "running", activity: "Running ios:test", createdAt: 1 }),
      meta({ id: "c-q", title: "Queued one", status: "queued", activity: "Queued · waiting for Home", createdAt: 2 }),
      meta({ id: "a1", title: "Agent", status: "running", parentId: "c-run", masterId: null as unknown as string, createdAt: 3 }),
      ...["a2", "a3", "a4"].map((id, i) => meta({ id, title: id, status: "running", parentId: "c-run", masterId: null as unknown as string, createdAt: 4 + i })),
      meta({ id: "a5", title: "a5", status: "idle", parentId: "c-run", masterId: null as unknown as string, createdAt: 9 }),
    ]);
    renderView();
    await flush();
    const board = document.querySelector("[data-board-scroller]")!.textContent ?? "";
    // Four live agents past a cap of three, the settled fifth uncounted.
    expect(document.querySelector("[data-agents-tail]")?.textContent).toBe("1 more");
    // In a narrow board each agent is two lines: 4px parts one agent from the next, more than the gap inside one.
    expect(document.querySelector("[data-agents]")!.className.split(/\s+/)).toContain("@max-[28rem]:gap-1");
    expect(board).not.toMatch(/[·•—]/);
  });

  it("a working row has one moving mark, its glyph on line two; its subagents' lines draw working as a dot, its word in the name alone; settled and queued rows never move", async () => {
    seed([
      meta({ id: "c-run", title: "Home", status: "running", activity: "Running ios:test", createdAt: 1 }),
      meta({ id: "a1", title: "Rail rows", status: "running", parentId: "c-run", masterId: null as unknown as string, activity: "Editing Rail.tsx", createdAt: 2 }),
      meta({ id: "c-q", title: "Queued one", status: "queued", statusDetail: "Waiting for Home", activity: "Queued  waiting for Home", after: "c-run", createdAt: 3 }),
      meta({ id: "c-done", title: "Done one", status: "idle", createdAt: 4 }),
    ]);
    renderView();
    await flush();
    const spinning = (el: Element) => [...el.querySelectorAll("[data-slot=spinner][data-turning]")];
    const run = document.querySelector("[data-status][data-menu-id='c-run']")!;
    expect(spinning(run)).toHaveLength(1);
    expect(spinning(run)[0]!.closest("[data-row-glyph]")).toBeTruthy();
    const line = run.querySelector("[data-agent='a1']")!;
    expect(line.querySelector("[data-slot=spinner]")).toBeNull();
    expect(line.querySelector("[data-slot=working-dot]")).toBeTruthy();
    expect(line.querySelector("[data-slot=status-word]")).toBeNull();
    expect(line.querySelector("[data-agent-what]")?.getAttribute("aria-label")).toBe("Working: Editing Rail.tsx");
    expect(line.querySelector("[data-slot=status-detail]")?.textContent).toBe("Editing Rail.tsx");
    for (const name of [/Queued one/, /Done one/]) expect(spinning(screen.getByRole("button", { name }))).toHaveLength(0);
    // The queued row waits on a sibling the host names by its detail: it says that detail as written.
    expect(screen.getByRole("button", { name: /Queued one/ }).querySelector("[data-row-status]")?.textContent).toBe("Waiting for Home");
  });

  it("a child watching its working subagent keeps its ring; the subagent's line draws the dot and nothing in the row turns", async () => {
    seed([
      meta({ id: "c-watch", title: "Home", status: "watching", createdAt: 1 }),
      meta({ id: "a1", title: "Rail rows", status: "running", parentId: "c-watch", masterId: null as unknown as string, activity: "Editing Rail.tsx", createdAt: 2 }),
    ]);
    renderView();
    await flush();
    const row = document.querySelector("[data-status][data-menu-id='c-watch']")!;
    expect(row.querySelector("[data-row-glyph] [data-slot=status-mark]")?.getAttribute("data-state")).toBe("watching");
    expect(row.querySelector("[data-slot=spinner]")).toBeNull();
    const line = row.querySelector("[data-agent='a1']")!;
    expect(line.querySelector("[data-slot=working-dot]")).toBeTruthy();
    expect(line.querySelector("[data-slot=status-word]")).toBeNull();
    // The glyph sits 8px from the title, and the 20px line answers a 24px target.
    expect(line.querySelector("[data-agent-thread]")!.className.split(/\s+/)).toEqual(expect.arrayContaining(["gap-2"]));
    expect(line.className.split(/\s+/)).toEqual(expect.arrayContaining(["relative", "after:absolute", "after:-inset-y-0.5"]));
    // The name stands in the thread's column and what it does from the Model column's edge (MasterRow.columns.dom.test.tsx).
    expect(line.querySelector("[data-agent-title]")!.className.split(/\s+/)).toEqual(expect.arrayContaining(["truncate"]));
    expect(line.querySelector("[data-agent-what]")!.className.split(/\s+/)).not.toContain("-ms-1");
  });

  it("no text on the board holds two spaces in a row, and every detail starts with its capital", async () => {
    seed([
      meta({ id: "c-run", title: "Home", status: "running", activity: "Running ios:test", createdAt: 1 }),
      meta({ id: "c-wait", title: "Tabs", status: "waiting", activity: "Bash", createdAt: 2 }),
      meta({ id: "c-q", title: "Queued one", status: "queued", activity: "Queued  waiting for Home", createdAt: 3 }),
      meta({ id: "c-w", title: "Sleeper", status: "watching", activity: "Waiting on sleep 45 seconds", statusDetail: "Sleep 45 seconds", createdAt: 4 }),
      meta({ id: "c-done", title: "Landed one", status: "idle", createdAt: 5 }),
    ]);
    renderView();
    await flush();
    const board = document.querySelector("[data-board]")!;
    const walker = document.createTreeWalker(board, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) expect(node.textContent ?? "").not.toMatch(/\S {2,}\S/);
    // A live row's detail, a Working row's plain sentence, and a dense row's cause.
    const details = [
      ...[...board.querySelectorAll("[data-row-status] [data-slot=status-detail], [data-row-status] [data-row-said]")].map((d) => d.textContent ?? ""),
      ...[...board.querySelectorAll("[data-dense] [data-row-status]:not(.sr-only)")].map((d) => d.textContent ?? ""),
    ];
    expect(details.length).toBeGreaterThan(3);
    for (const d of details) expect(d[0], d).toBe(d[0]!.toUpperCase());
  });

  it("a child the answer names before the store has it is a row, and leaves when its host removes it", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    const { environmentId: _e, ...wire } = meta({ id: "c-new", title: "Just started", status: "starting", createdAt: 2 });
    link.boardChildren = [wire];
    renderView();
    await flush();
    expect(screen.getByRole("button", { name: /Just started/ })).toBeTruthy();
    act(() => link.push({ push: "session-removed", sessionIds: ["c-new"] } as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByRole("button", { name: /Just started/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Home/ })).toBeTruthy();
  });

  it("a board push changes that one row's digest", async () => {
    seed([meta({ id: "c-impl", title: "Home screen", status: "running", createdAt: 1 }), meta({ id: "c-two", title: "Inbox", status: "running", createdAt: 2 })]);
    link.digests.set("c-impl", { todos: [{ content: "Write the view", status: "in_progress" }], eta: withPercent(10) });
    renderView();
    await flush();
    const impl = () => screen.getByRole("button", { name: /Home screen/ });
    const tally = () => impl().querySelector("[data-done=''] [data-bar-tally]")?.textContent;
    const percent = () => impl().querySelector("[data-done=''] [data-percent]")?.textContent;
    const fill = () => impl().querySelector<HTMLElement>("[data-done=''] [data-bar] [data-slot=progress-indicator]")?.style.transform;
    expect(tally()).toBe("0 of 1 task");
    expect(percent()).toBe("10% done");
    expect(fill()).toBe("translateX(-90%)");
    rowReads.length = 0;
    // The host's percent moves with its push: the figure and the bar's fill with it.
    const digest = { todos: [{ content: "Write the view", status: "completed" }, { content: "Tests", status: "in_progress" }], eta: withPercent(62) } as BoardDigest;
    act(() => link.push({ push: "board", masterId: "m", sessionId: "c-impl", digest } as ServerPush));
    expect(tally()).toBe("1 of 2 tasks");
    expect(percent()).toBe("62% done");
    expect(fill()).toBe("translateX(-38%)");
    // The folded row's line names the new task in hand, once.
    expect(within(impl()).getAllByText("Tests")).toHaveLength(1);
    expect(impl().querySelector("[data-row-said]")?.textContent).toBe("Tests");
    // Only that row rendered again; another master's push changes nothing.
    expect(new Set(rowReads.filter(Boolean))).toEqual(new Set(["c-impl"]));
    act(() => link.push({ push: "board", masterId: "other", sessionId: "c-impl", digest: {} } as ServerPush));
    expect(tally()).toBe("1 of 2 tasks");
  });

  it("scrolling the board renders its list alone, never the board around it", async () => {
    seed(Array.from({ length: 6 }, (_, i) => meta({ id: `c-${i}`, title: `Thread ${i}`, status: "running", createdAt: i })));
    renderView();
    await flush();
    const scroller = document.querySelector<HTMLElement>("[data-board-scroller]")!;
    let top = 0;
    Object.defineProperty(scroller, "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
    const shell = shellRenders.n;
    rowReads.length = 0;
    // Each wheel tick is a scroll, and the virtualizer's isScrolling turns on, then off once it rests.
    for (let i = 1; i <= 5; i++) {
      top = i * 40;
      act(() => void fireEvent.scroll(scroller));
    }
    await act(() => new Promise((r) => setTimeout(r, 250)));
    expect(shellRenders.n).toBe(shell);
    expect(rowReads).toEqual([]);
    expect(screen.getByRole("button", { name: /Thread 5/ })).toBeTruthy();
  });

  it("a plan and the build it started are one row, keeping the plan's title", async () => {
    seed([
      meta({ id: "c-plan", title: "Search screen", status: "idle", threadType: "planning", archived: true, implementationId: "c-build", createdAt: 1 }),
      meta({ id: "c-build", title: "Search: the results screen", status: "running", planThreadId: "c-plan", createdAt: 5 }),
      meta({ id: "c-other", title: "Inbox", status: "running", createdAt: 3 }),
    ]);
    renderView();
    await flush();
    const titles = screen.getAllByRole("button", { name: /Search|Inbox/ }).map((b) => b.querySelector("[data-row-title]")?.textContent);
    expect(titles).toEqual(["Search screen", "Inbox"]);
    expect(screen.queryByText("Search: the results screen")).toBeNull();
    const row = screen.getByRole("button", { name: /Search screen/ }).closest("[data-plan]");
    expect(row?.getAttribute("data-plan")).toBe("c-plan");
    expect(row?.getAttribute("data-type")).toBe("implementation");
  });

  it("a finished batch whose plans started several builds each opens: a row per build, the subagents under them, nothing loops", async () => {
    // "Update 35 more" on the box: 30 finished plans, 34 builds (one plan
    // started three, two started two), about seven settled subagents per
    // build, the master watching, the project's archived threads beside it.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const plans = Array.from({ length: 30 }, (_, i) =>
      meta({ id: `p${i}`, title: `Lane ${i}`, status: "idle", threadType: "planning", implementationId: `b${i}`, planCompletedAt: 10 + i, createdAt: 10 + i }),
    );
    const buildsOf = (i: number) => (i === 0 ? 3 : i === 1 || i === 2 ? 2 : 1);
    const builds = plans.flatMap((plan, i) =>
      Array.from({ length: buildsOf(i) }, (_, j) => meta({ id: j === 0 ? `b${i}` : `b${i}-${j}`, title: `Lane ${i} build ${j}`, status: "idle", planThreadId: plan.id, createdAt: 100 + i * 3 + j })),
    );
    const agents = builds.flatMap((b) =>
      Array.from({ length: 7 }, (_, k) => meta({ id: `${b.id}-a${k}`, parentId: b.id, masterId: null as unknown as string, status: "idle", threadType: null as unknown as SessionMeta["threadType"], title: `Agent ${k}` })),
    );
    const archived = Array.from({ length: 20 }, (_, i) => meta({ id: `old${i}`, title: `Old ${i}`, status: "idle", archived: true, masterId: null as unknown as string }));
    seed([...plans, ...builds, ...agents, ...archived]);
    renderView();
    await flush();
    const said = errors.mock.calls.map((c) => String(c[0]));
    errors.mockRestore();
    expect(said.filter((s) => /getSnapshot should be cached|Maximum update depth|same key/.test(s))).toEqual([]);
    expect(builds).toHaveLength(34);
    // No tally in the title bar; every build is a Landed row, the 34 he has seen folded behind one line.
    expect(document.querySelector("[data-view-detail]")).toBeNull();
    expect(header("landed").textContent).toBe("Finished");
    expect(document.querySelector("[data-fold='landed']")?.textContent).toBe("34 earlier");
  });

  it("a board that throws leaves the master's chat under one line with Retry, tagged with the thread, and Retry brings the board back", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const broke = new Error("board broke");
    const metas = vi.spyOn(sessionStore, "metas").mockImplementation(() => {
      throw broke;
    });
    renderView();
    await flush();
    expect(document.querySelector("[data-board]")).toBeNull();
    expect(screen.getByTestId("chat")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load the board");
    // On the load line's grid (NoRowsLine's): the column's gutter outside, the column inside, Retry ending on its edge.
    const line = screen.getByRole("alert");
    expect(line.className).toContain(columnClass());
    expect(line.parentElement!.className).toContain(COLUMN_GUTTER_CLASS);
    expect(screen.getByRole("button", { name: "Retry" }).className.split(/\s+/)).toContain("-me-2");
    expect(rendererErrorLine("caught", broke)).toMatch(/ thread=m view=master$/);
    metas.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    errors.mockRestore();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector("[data-board]")).not.toBeNull();
    expect(screen.getByRole("button", { name: /Home/ })).toBeTruthy();
  });

  it("a row opens its thread's full view in the board's place, and Back or Escape returns to the board where it was", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" }), meta({ id: "c-two", title: "Inbox", status: "running" })]);
    renderView();
    await flush();
    expect(screen.getByTestId("chat")).toBeTruthy();
    const scroller = document.querySelector("[data-board-scroller]") as HTMLElement;
    scroller.scrollTop = 140;
    fireEvent.click(screen.getByRole("button", { name: /Home/ }));
    await flush();
    const pane = document.querySelector("[data-child-pane='c-run']");
    expect(pane).toBeTruthy();
    // The whole view: no board, no master chat beside it.
    expect(screen.queryByTestId("chat")).toBeNull();
    expect(document.querySelector("[data-board]")).toBeNull();
    expect(document.querySelector("[data-child-view='c-run']")).toBeTruthy();
    // The transcript mounts in the pane's deferred pass, a frame after the header.
    await waitFor(() => expect(document.querySelector("[data-transcript='c-run']")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Back" }).closest("[data-child-pane]")?.textContent).not.toContain("Implementation");
    // Nothing opened a tab.
    expect(props.onOpenSession).not.toHaveBeenCalled();
    fireEvent.keyDown(pane!, { key: "Escape" });
    expect(screen.getByTestId("chat")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Inbox/ })).toBeTruthy();
    expect((document.querySelector("[data-board-scroller]") as HTMLElement).scrollTop).toBe(140);
    fireEvent.click(screen.getByRole("button", { name: /Home/ }));
    await flush();
    fireEvent.keyDown(document.querySelector("[data-child-pane='c-run']")!, { key: "Enter", metaKey: true });
    expect(screen.getByTestId("chat")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Home/ }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(screen.getByTestId("chat")).toBeTruthy();
  });

  it("Back keeps the split the person set, and lands on the row that opened the child even after it moved section", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" }), meta({ id: "c-two", title: "Inbox", status: "running" })]);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Drag the sash to 60%" }));
    expect(document.querySelector("[data-board]")!.getAttribute("data-split")).toBe("60");
    fireEvent.click(screen.getByRole("button", { name: /Inbox/ }));
    await flush();
    expect(document.querySelector("[data-board]")).toBeNull();
    // While the child is open, Inbox settles and moves to Landed.
    const { environmentId: _e, ...settled } = meta({ id: "c-two", title: "Inbox", status: "done" });
    act(() => link.push({ push: "session", session: settled } as unknown as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    await flush();
    expect(document.querySelector("[data-board]")!.getAttribute("data-split")).toBe("60");
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["working", "landed"]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Inbox/ }));
  });

  it("Back brings back and focuses the row that opened the child when it moved past the rows the list had drawn", async () => {
    // A board 400px tall, so the list draws a window of its rows, and a scroller that scrolls.
    const tall = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-board-scroller") ? 400 : 0;
    });
    const board = (el: Element) => el.hasAttribute("data-board-scroller");
    const client = vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
      return board(this) ? 400 : 0;
    });
    const content = vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
      return board(this) ? 2_000 : 0;
    });
    const tops = new WeakMap<Element, number>();
    const top = vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(function (this: Element) {
      return tops.get(this) ?? 0;
    });
    const setTop = vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(function (this: Element, v: number) {
      tops.set(this, v);
    });
    const hadScrollTo = Object.prototype.hasOwnProperty.call(Element.prototype, "scrollTo");
    const scrollTo = Element.prototype.scrollTo;
    Element.prototype.scrollTo = function (this: Element, options?: ScrollToOptions | number) {
      tops.set(this, typeof options === "object" ? (options.top ?? 0) : 0);
      this.dispatchEvent(new Event("scroll"));
    } as Element["scrollTo"];
    onTestFinished(() => {
      tall.mockRestore();
      client.mockRestore();
      content.mockRestore();
      top.mockRestore();
      setTop.mockRestore();
      if (hadScrollTo) Element.prototype.scrollTo = scrollTo;
      else delete (Element.prototype as { scrollTo?: unknown }).scrollTo;
    });
    const title = (i: number) => `Row ${String.fromCharCode(65 + i)} task`;
    seed(Array.from({ length: 16 }, (_, i) => meta({ id: `c-${i}`, title: title(i), status: "running", createdAt: i })));
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Row A task/ }));
    await flush();
    // While the child is open, it settles and moves to Landed, after every running row.
    const { environmentId: _e, ...settled } = meta({ id: "c-0", title: title(0), status: "done", createdAt: 0 });
    act(() => link.push({ push: "session", session: settled } as unknown as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    // The list scrolls to the row, draws it, and the next frame focuses it.
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Row A task/ }));
  });

  it("the title bar's menu archives the done threads or every one through batch.archive, with the live count", async () => {
    seed([
      meta({ id: "c-run", title: "Home", status: "running" }),
      meta({ id: "c-done", title: "Done one", status: "idle" }),
      meta({ id: "c-done2", title: "Done two", status: "done" }),
      meta({ id: "c-stop", title: "Stopped", status: "stopped" }),
    ]);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive done…" }));
    let dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Archive 2 done threads?")).toBeTruthy();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive 2" }));
    await flush();
    expect(link.calls.find((c) => c.method === "batch.archive")?.params).toEqual({ masterId: "m", which: "done" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive all…" }));
    dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Archive all 4 threads?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive 4" }));
    await flush();
    expect(link.calls.filter((c) => c.method === "batch.archive").at(-1)?.params).toEqual({ masterId: "m", which: "all" });
  });

  it("Archive done's count is the live list plus the host's shelf extras: a push while the dialog is open adds, a removal leaves, and nothing stale comes back (I R12-S1, R13-S4, R11-O5)", async () => {
    seed([
      meta({ id: "c-run", title: "Working", status: "running" }),
      meta({ id: "c-done", title: "Done one", status: "idle" }),
    ]);
    // The cached state says nothing is eligible; the menu's own ask answers with a shelved extra the board has not
    // caught up with (R11-O5). An old-style answer naming a live id must never re-add one the live list drops.
    (batch as { done?: string[] }).done = ["c-run"];
    onTestFinished(() => {
      delete (batch as { done?: string[] }).done;
    });
    link.answers.set("batch.done", { done: ["c-done", "c-run"] });
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    await flush();
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive done…" }));
    const dialog = screen.getByRole("dialog");
    // The live id rode the live list; the fresh answer added only the extra the live list lacked.
    expect(within(dialog).getByText("Archive 2 done threads?")).toBeTruthy();
    // The live list drops the ordinary row while the dialog is open (a follow-up took it): the count follows — the
    // press-time answer never puts it back (I R13-S4).
    act(() => link.push({ push: "batch", state: { ...batch, done: [] } } as unknown as ServerPush));
    await flush();
    expect(within(dialog).getByText("Archive 1 done thread?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive 1" }));
    await flush();
    expect(link.calls.find((c) => c.method === "batch.archive")?.params).toEqual({ masterId: "m", which: "done" });
  });

  it("draws no Batch actions and no Add thread for a key that may only read", async () => {
    access.hello = { environmentId: "local", contract: 1, caps: ["read"], key: { id: "k" } };
    onTestFinished(() => {
      access.hello = null;
    });
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    const head = document.querySelector("[data-view-header]") as HTMLElement;
    expect(within(head).queryByRole("button", { name: "Batch actions" })).toBeNull();
    expect(within(head).queryByRole("button", { name: "Add thread" })).toBeNull();
  });

  it("holds Batch actions and Add thread while the master's host is away, the link's words their tooltip", async () => {
    access.held = "This Mac is not connected";
    onTestFinished(() => {
      access.held = null;
    });
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    const head = document.querySelector("[data-view-header]") as HTMLElement;
    for (const name of ["Batch actions", "Add thread"]) {
      const button = within(head).getByRole("button", { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.closest("[data-held]")).toBeTruthy();
      fireEvent.click(button);
    }
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("Add existing thread… lists the project's roots in no batch and adopts the picked ones through batch.adopt", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.metas.push(
      ...[
        meta({ id: "free", title: "A stray chat", threadType: "chat", masterId: null as unknown as string, createdAt: 9 }),
        meta({ id: "free2", title: "Another", masterId: null as unknown as string, createdAt: 10 }),
        meta({ id: "taken", title: "In another batch", masterId: "m2", createdAt: 11 }),
      ].map(({ environmentId: _e, ...wire }) => wire),
    );
    sessionStore.attach(link);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Add thread" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add existing thread…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("checkbox").map((c) => c.closest("label")?.textContent)).toEqual(["A stray chatChat", "AnotherImplementation"]);
    expect(within(dialog).queryByText("In another batch")).toBeNull();
    expect(within(dialog).getByText("A stray chat").closest("label")!.querySelector("svg[data-type-glyph]")?.getAttribute("class")).toContain("text-type-chat");
    expect(within(dialog).getByText("Another").closest("label")!.querySelector("svg[data-type-glyph]")?.getAttribute("class")).toContain("text-type-implementation");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /A stray chat/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await flush();
    expect(link.calls.find((c) => c.method === "batch.adopt")?.params).toEqual({ masterId: "m", sessionIds: ["free"] });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the child pane has the thread's own composer: Message lands in it, a send goes to the thread, and ⌘↩ in it is the composer's", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "idle" })]);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Message" }));
    await flush();
    const pane = document.querySelector("[data-child-pane='c-run']")!;
    const box = pane.querySelector("[data-composer-box]")!;
    expect(box.getAttribute("data-composer-session")).toBe("c-run");
    const field = within(pane as HTMLElement).getByLabelText("Message") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);
    // ⌘↩ inside the composer never leaves the pane.
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    expect(document.querySelector("[data-child-pane='c-run']")).toBeTruthy();
    field.value = "Ship it";
    fireEvent.submit(box);
    await flush();
    expect(sent).toEqual([{ id: "c-run", text: "Ship it", intent: "send" }]);
    expect(link.calls.some((c) => c.method === "session.send" && (c.params as { text: string }).text === "Ship it")).toBe(true);
  });

  it("a row's right-click menu leads with Open and New pass…, and its dialog sends into that thread on its own host and closes", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox([boxMeta({ id: "c-box", title: "Inbox", status: "idle" })], true);
    renderView();
    await flush();
    fireEvent.contextMenu(screen.getByRole("button", { name: /Inbox/ }));
    const menu = await screen.findByRole("menu", { name: "Thread actions" });
    const labels = within(menu).getAllByRole("menuitem").map((i) => i.textContent);
    expect(labels.slice(0, 2)).toEqual(["Open", "New pass…"]);
    expect(labels).toContain("Rename…");
    expect(labels).toContain("Archive");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "New pass…" }));
    await flush();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Inbox")).toBeTruthy();
    const pass = dialog.querySelector("[data-new-pass='c-box']")!;
    expect(pass.getAttribute("data-new-pass-host")).toBe("box");
    expect(pass.querySelector("[data-composer-box]")?.getAttribute("data-composer-session")).toBe("c-box");
    const field = within(dialog).getByLabelText("Message") as HTMLTextAreaElement;
    field.value = "Second pass: the empty state";
    fireEvent.submit(field.closest("form")!);
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toEqual([{ id: "c-box", text: "Second pass: the empty state", intent: "send" }]);
    // The turn went to the box, never to the master's host.
    expect(boxLink.calls.some((c) => c.method === "session.send" && (c.params as { sessionId: string }).sessionId === "c-box")).toBe(true);
    expect(link.calls.some((c) => c.method === "session.send")).toBe(false);
  });

  it("New pass on a running thread steers it, and Escape closes the dialog", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    sessionStore.patch("c-run", { busy: true });
    renderView();
    await flush();
    fireEvent.contextMenu(screen.getByRole("button", { name: /Home/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New pass…" }));
    await flush();
    let field = within(screen.getByRole("dialog")).getByLabelText("Message") as HTMLTextAreaElement;
    field.value = "Also the footer";
    fireEvent.submit(field.closest("form")!);
    await flush();
    expect(sent.at(-1)).toEqual({ id: "c-run", text: "Also the footer", intent: "steer" });
    fireEvent.contextMenu(screen.getByRole("button", { name: /Home/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New pass…" }));
    await flush();
    field = within(screen.getByRole("dialog")).getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toHaveLength(1);
  });

  it("reads batch.board once: the running step is a row under Working, its progress on line two and its console under it on a press; pending and passed steps are not on the board", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    expect(link.calls.some((c) => c.method === "batch.board" && (c.params as { masterId: string }).masterId === "m")).toBe(true);
    expect(link.calls.some((c) => c.method === "batch.get")).toBe(false);
    // The "When done" foot is gone: no heading, no list of steps, no "Then" line.
    expect(document.querySelector("[data-batch-foot]")).toBeNull();
    expect(document.querySelector("[data-then]")).toBeNull();
    expect(screen.queryByRole("heading", { name: "When done" })).toBeNull();
    // Land passed and Release pending: neither is a row. The gate runs: it is, first under Working.
    expect([...document.querySelectorAll("[data-kind='step']")].map((r) => `${r.getAttribute("data-step")}:${r.getAttribute("data-step-status")}`)).toEqual(["gate:running"]);
    const gate = document.querySelector<HTMLElement>("[data-step='gate']")!;
    expect(gate.closest("[data-group]")?.getAttribute("data-group")).toBe("working");
    // The stored Gate reads as Tests, and its count is of its checks.
    expect(gate.querySelector("[data-row-title]")?.textContent).toBe("Tests");
    expect(gate.querySelector("[data-step-detail] [data-slot=status-detail]")?.textContent).toBe("3 of 7 checks");
    expect(gate.querySelector("[role='progressbar']")).toBeNull();
    // Its console is closed at rest, and a press of the row opens it.
    expect(document.querySelectorAll("[data-console]")).toHaveLength(0);
    expect(gate.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(gate);
    await flush();
    expect(gate.querySelector("[data-console='gate']")?.textContent).toBe("✓ typecheck 12s\nvitest: 3 of 7 files");
    expect(document.querySelectorAll("[data-console]")).toHaveLength(1);
    // The running step comes before the threads under Working.
    const working = [...document.querySelectorAll("[data-group='working']")];
    expect(working.findIndex((el) => el.querySelector("[data-step='gate']"))).toBeLessThan(working.findIndex((el) => el.querySelector("[data-menu-id='c-run']")));
  });

  it("the rows and the steps paint at once; only the head's status is bones until batch.board answers", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = { line: "Home is half done and the gate runs.", at: Date.now() - 60_000, movedAt: null, stale: false };
    let answer: (v: unknown) => void = () => {};
    const request = link.request.bind(link);
    const spy = vi.spyOn(link, "request").mockImplementation(((method: string, params?: unknown) =>
      method === "batch.board" ? new Promise<unknown>((r) => (answer = r)) : request(method, params)) as typeof link.request);
    try {
      renderView();
      await flush();
      // One busy region, the head's status; the row it knows from the store is already drawn, and nothing turns in the head.
      const head = document.querySelector<HTMLElement>("[data-status-head]")!;
      expect(document.querySelectorAll("[aria-busy=true]")).toHaveLength(1);
      expect(document.querySelector("[aria-busy=true]")?.closest("[data-status-head]")).toBe(head);
      expect(head.querySelector("[data-region][data-bones]")).toBeTruthy();
      expect(head.textContent).not.toContain("Home is half done");
      // The head's bones are the head drawn from a sample (its age with it), in the inert drawing alone.
      expect([...head.querySelectorAll("[data-status-age]")].every((el) => el.closest("[skullet-loading]"))).toBe(true);
      expect(head.querySelector("[data-turning]")).toBeNull();
      expect(screen.getByRole("button", { name: /Home/ })).toBeTruthy();
      await act(async () => answer({ children: [], digests: {}, state: batch, status: link.status }));
      await flush();
      expect(document.querySelector("[aria-busy=true]")).toBeNull();
      expect(head.querySelector("[data-status-words]")?.textContent).toBe("Home is half done and the gate runs.");
      expect(head.querySelector("[data-status-age]")?.textContent).toBe("Updated 1 min ago");
    } finally {
      spy.mockRestore();
    }
  });

  it("both batch reads failing on first open keep the rows, say so in the head with Retry, and draw no step from the default rules until a good read", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = { line: "Home is half done.", at: Date.now(), movedAt: null, stale: false };
    let fail = true;
    const request = link.request.bind(link);
    const spy = vi.spyOn(link, "request").mockImplementation(((method: string, params?: unknown) =>
      fail && (method === "batch.board" || method === "batch.get" || method === "batch.timeline") ? Promise.reject(new Error("socket closed")) : request(method, params)) as typeof link.request);
    try {
      renderView();
      await flush();
      const head = document.querySelector<HTMLElement>("[data-status-head]")!;
      // The row it knows from the store stays; the head says the batch did not load, and no step is drawn from defaults.
      expect(screen.getByRole("button", { name: /Home/ })).toBeTruthy();
      expect(head.querySelector("[data-board-read-failed]")).toBeTruthy();
      expect(within(head).getByRole("alert").textContent).toBe("Couldn't load the batch");
      // One cause, one red line: the updates' read failed with it, and the head's Retry asks both.
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
      expect(document.querySelector("[data-account='failed']")).toBeNull();
      expect(document.querySelectorAll("[data-kind='step']")).toHaveLength(0);
      expect(head.querySelector("[data-status-words]")).toBeNull();
      // Retry reads again; a good answer brings the status and the running step.
      fail = false;
      await act(async () => fireEvent.click(within(head).getByRole("button", { name: "Retry" })));
      await flush();
      expect(head.querySelector("[data-board-read-failed]")).toBeNull();
      expect(head.querySelector("[data-status-words]")?.textContent).toBe("Home is half done.");
      expect([...document.querySelectorAll("[data-kind='step']")].map((r) => r.getAttribute("data-step"))).toEqual(["gate"]);
    } finally {
      spy.mockRestore();
    }
  });

  // When done… waits for the batch's own rules: before a good read the dialog would open on the defaults, and Save
  // would write them over the host's.
  it("both batch reads failing hold When done… until a good read, so the default rules are never offered for Save", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const request = link.request.bind(link);
    const spy = vi.spyOn(link, "request").mockImplementation(((method: string, params?: unknown) =>
      method === "batch.board" || method === "batch.get" ? Promise.reject(new Error("socket closed")) : request(method, params)) as typeof link.request);
    try {
      renderView();
      await flush();
      fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
      const menu = await screen.findByRole("menu", { name: "Batch actions" });
      expect(within(menu).queryByRole("menuitem", { name: "When done…" })).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("the land step is no row while it waits or runs, its landings being the threads' own rows; failed, it is a row under Needs you with Run again", async () => {
    settleSteps();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    const push = (land: string, steps: unknown[]) =>
      act(() => {
        link.push({ push: "batch", state: { ...batch, rules: { ...batch.rules, land }, steps } } as unknown as ServerPush);
      });
    // The host's step carries its name and kind (contract-batch.ts BatchStepSchema).
    const land = { id: "land", name: "Merging", kind: "land" };
    push("as-they-finish", [{ ...land, status: "pending", detail: "", at: null, log: [] }]);
    expect(document.querySelector("[data-step='land']")).toBeNull();
    push("as-they-finish", [{ ...land, status: "running", detail: "", at: 1, startedAt: 1, progress: { done: 1, total: 4 }, log: [] }]);
    expect(document.querySelector("[data-step='land']")).toBeNull();
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["working"]);
    // A landing that failed is his to act on: nothing else on the board would say it.
    push("as-they-finish", [{ ...land, status: "failed", detail: "Merge conflict in Rail.tsx", at: 1, startedAt: 1, endedAt: 2, log: [] }]);
    const failed = document.querySelector("[data-step='land']") as HTMLElement;
    expect(failed.closest("[data-group]")?.getAttribute("data-group")).toBe("needs");
    expect(failed.querySelector("[data-step-detail]")?.textContent).toContain("Merge conflict in Rail.tsx");
    expect(failed.querySelector("[data-fix]")?.textContent).toBe("Run again");
  });

  it("the running step's clock ticks every second from startedAt", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    try {
      vi.setSystemTime(batch.steps[1].startedAt! + 65_000);
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      renderView();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      const clock = () => document.querySelector("[data-step='gate'] [data-clock]")?.textContent;
      expect(clock()).toBe("1m 5s");
      await act(async () => {
        vi.advanceTimersByTime(1_000);
      });
      expect(clock()).toBe("1m 6s");
      await act(async () => {
        vi.advanceTimersByTime(2_000);
      });
      expect(clock()).toBe("1m 8s");
    } finally {
      vi.useRealTimers();
    }
  });

  it("the console follows new lines until the person scrolls up, and a running gate has no Stop: the host cannot stop one", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    fireEvent.click(document.querySelector<HTMLElement>("[data-step='gate']")!);
    await flush();
    const log = document.querySelector("[data-log]") as HTMLPreElement;
    // jsdom has no layout: give the scroller a size and watch where it lands.
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 400 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 100 });
    const push = (lines: string[]) =>
      act(() => {
        link.push({ push: "batch", state: { ...batch, steps: batch.steps.map((s) => (s.id === "gate" ? { ...s, log: lines } : s)) } } as unknown as ServerPush);
      });
    push(["a", "b", "c"]);
    expect(log.scrollTop).toBe(400);
    // The person scrolls up: the next lines leave the view where it is.
    log.scrollTop = 120;
    fireEvent.scroll(log);
    push(["a", "b", "c", "d"]);
    expect(log.scrollTop).toBe(120);
    // Back at the bottom, it follows again.
    log.scrollTop = 300;
    fireEvent.scroll(log);
    push(["a", "b", "c", "d", "e"]);
    expect(log.scrollTop).toBe(400);
    // A host's push carries only the new lines, numbered from the step's start.
    act(() => {
      link.push({ push: "batch", state: { ...batch, steps: batch.steps.map((s) => (s.id === "gate" ? { ...s, log: { from: 5, lines: ["f"] } } : s)) } } as unknown as ServerPush);
    });
    expect(log.textContent).toBe("a\nb\nc\nd\ne\nf");
    // One that starts past what is held asks batch.get for the whole state.
    act(() => {
      link.push({ push: "batch", state: { ...batch, steps: batch.steps.map((s) => (s.id === "gate" ? { ...s, log: { from: 40, lines: ["z"] } } : s)) } } as unknown as ServerPush);
    });
    await flush();
    expect(link.calls.some((c) => c.method === "batch.get")).toBe(true);
    // Stop is only on a step the host can stop (a shell step, the Mac's publish): the next test presses one.
    const gate = document.querySelector("[data-step='gate']") as HTMLElement;
    expect(within(gate).queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("a step is a row only while it runs: pending it is not drawn, running it joins Working with its console behind a press, passed it leaves", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    const pushSteps = (steps: unknown[]) =>
      act(() => {
        link.push({ push: "batch", state: { ...batch, steps } } as unknown as ServerPush);
      });
    const stepRows = () => [...document.querySelectorAll("[data-kind='step']")].map((r) => `${r.getAttribute("data-step")}:${r.getAttribute("data-step-status")}`);
    const t = batch.steps[1].startedAt!;
    pushSteps([
      { id: "land", status: "passed", detail: "", at: 1, startedAt: t - 120_000, endedAt: t },
      { id: "gate", status: "pending", detail: "", at: null, log: [] },
      { id: "release", status: "pending", detail: "", at: null, log: [] },
    ]);
    expect(stepRows()).toEqual([]);
    expect(document.querySelector("[data-console]")).toBeNull();
    pushSteps([
      { id: "land", status: "passed", detail: "", at: 1, startedAt: t - 120_000, endedAt: t },
      { id: "gate", status: "running", detail: "", at: 2, startedAt: t, log: ["starting"] },
      { id: "release", status: "pending", detail: "", at: null, log: [] },
    ]);
    expect(stepRows()).toEqual(["gate:running"]);
    // Closed at rest; a press of its row opens it.
    expect(document.querySelector("[data-console]")).toBeNull();
    fireEvent.click(document.querySelector<HTMLElement>("[data-step='gate']")!);
    await flush();
    expect(document.querySelector("[data-step='gate'] [data-console='gate']")?.textContent).toBe("starting");
    pushSteps([
      { id: "land", status: "passed", detail: "", at: 1, startedAt: t - 120_000, endedAt: t },
      { id: "gate", status: "passed", detail: "", at: 3, startedAt: t, endedAt: t + 252_000, log: ["starting", "done"] },
      { id: "release", status: "passed", detail: "release-278", at: 4, startedAt: t + 252_000, endedAt: t + 260_000 },
    ]);
    expect(stepRows()).toEqual([]);
    expect(document.querySelector("[data-console]")).toBeNull();
    // The thread's row stayed through it all.
    expect(screen.getByRole("button", { name: /Home/ })).toBeTruthy();
  });

  it("a running shell step reads by its name, its command shows once, as its console's first line, and its Stop stops that step", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    const rules = {
      land: "as-they-finish",
      then: "archive-children",
      summary: "Build, deploy to dev, smoke",
      steps: [
        { id: "land", name: "Merging", kind: "land" },
        { id: "build", name: "Build the plugin", kind: "shell", run: "gradle build" },
        { id: "deploy-dev", name: "Deploy to dev", kind: "shell", run: "./deploy dev" },
      ],
    };
    const t = batch.steps[1].startedAt!;
    act(() => {
      link.push({
        push: "batch",
        state: {
          ...batch,
          rules,
          steps: [
            { id: "land", status: "passed", detail: "", at: 1, startedAt: t - 120_000, endedAt: t },
            { id: "build", status: "running", detail: "", at: 2, startedAt: t, log: ["$ gradle build", "BUILD SUCCESSFUL"] },
            { id: "deploy-dev", status: "pending", detail: "", at: null, log: [] },
          ],
        },
      } as unknown as ServerPush);
    });
    const build = document.querySelector("[data-step='build']") as HTMLElement;
    expect(build.querySelector("[data-row-title]")?.textContent).toBe("Build the plugin");
    // At rest the command is nowhere on the board; the row's press opens the console that holds it.
    expect((document.querySelector("[data-board]")!.textContent ?? "").includes("gradle build")).toBe(false);
    fireEvent.click(build);
    await flush();
    expect(build.querySelector("[data-console='build']")?.textContent).toBe("$ gradle build\nBUILD SUCCESSFUL");
    expect((document.querySelector("[data-board]")!.textContent ?? "").split("gradle build")).toHaveLength(2);
    // The next step waits its turn off the board.
    expect(document.querySelector("[data-step='deploy-dev']")).toBeNull();
    fireEvent.click(within(build).getByRole("button", { name: "Stop" }));
    await flush();
    expect(link.calls.find((c) => c.method === "batch.stopStep")?.params).toEqual({ masterId: "m", stepId: "build" });
  });

  it("a failed step is a row under Needs you: the failure in red after Failed, Run again sends the master his message, and a press on the row opens and folds its log", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    const t = batch.steps[1].startedAt!;
    act(() => {
      link.push({
        push: "batch",
        state: {
          ...batch,
          steps: [
            { id: "land", status: "passed", detail: "", at: 1, startedAt: t - 120_000, endedAt: t },
            { id: "gate", status: "failed", detail: "Gate failed at vitest.", at: 3, startedAt: t, endedAt: t + 30_000, log: ["✓ typecheck 12s", "✗ vitest: 2 failed", "Gate failed at vitest."] },
            { id: "release", status: "skipped", detail: "", at: 4 },
          ],
        },
      } as unknown as ServerPush);
    });
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["needs", "working"]);
    const gate = document.querySelector("[data-step='gate']") as HTMLElement;
    expect(gate.closest("[data-group]")?.getAttribute("data-group")).toBe("needs");
    const detail = gate.querySelector("[data-step-detail]")!;
    expect(detail.querySelector("[data-slot=status-word]")?.textContent).toBe("Failed");
    expect(detail.querySelector("[data-slot=status-detail]")?.textContent).toBe("Gate failed at vitest");
    expect(detail.querySelector("[data-slot=status-mark]")?.className).toContain("text-destructive");
    // Said once, on its row; no Stop on a step that is not running; skipped steps are not drawn.
    expect((document.querySelector("[data-board]")!.textContent ?? "").toLowerCase().split("gate failed at vitest")).toHaveLength(2);
    expect(within(gate).queryByRole("button", { name: "Stop" })).toBeNull();
    expect(document.querySelector("[data-step='release']")).toBeNull();
    // The log is folded at rest and opens on a press of the row, without the failure's repeat.
    expect(gate.getAttribute("role")).toBe("button");
    expect(gate.getAttribute("aria-expanded")).toBe("false");
    expect(gate.querySelector("[data-console]")).toBeNull();
    fireEvent.click(gate);
    await flush();
    expect(gate.getAttribute("aria-expanded")).toBe("true");
    expect(gate.querySelector("[data-log]")?.textContent).toBe("✓ typecheck 12s\n✗ vitest: 2 failed");
    fireEvent.click(gate);
    expect(gate.getAttribute("aria-expanded")).toBe("false");
    // Run again at rest, the one fix: his word to the master, which runs the batch. It starts no step itself; the chat
    // he had folded opens on his message, so the press is seen to have gone (R1-O4).
    const conversation = screen.getByRole("button", { name: "Conversation" });
    fireEvent.click(conversation);
    await flush();
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(true);
    const again = gate.querySelector<HTMLElement>("[data-fix]")!;
    expect(again.textContent).toBe("Run again");
    fireEvent.click(again);
    await flush();
    expect(link.calls.filter((c) => c.method === "queue.add").map((c) => c.params)).toEqual([{ sessionId: "m", text: runAgainWords("Gate"), steer: true, order: true }]);
    expect(runAgainWords("Gate")).toBe("Run the batch's Gate step again.");
    expect(gate.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(false);
    expect(toasts).toEqual([]);
    // A message the host refuses says so, once.
    link.fail.set("queue.add", "the master is moving to another host");
    fireEvent.click(gate.querySelector<HTMLElement>("[data-fix]")!);
    await flush();
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]).toMatchObject({ message: "Couldn't ask for it again" });
  });

  it("a failed step whose log is only its detail says it once, on its row, with no console and no press to open one", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    const t = batch.steps[1].startedAt!;
    const missing = 'error: Module not found "scripts/gate.ts"';
    act(() => {
      link.push({
        push: "batch",
        state: {
          ...batch,
          steps: [
            { id: "land", status: "passed", detail: "nothing landed", at: 1, startedAt: t, endedAt: t },
            { id: "gate", status: "failed", detail: missing, at: 3, startedAt: t, endedAt: t, log: [missing] },
            { id: "release", status: "pending", detail: "", at: null, log: [] },
          ],
        },
      } as unknown as ServerPush);
    });
    const gate = document.querySelector("[data-step='gate']") as HTMLElement;
    // Said in words: no runtime lead, no path.
    expect(gate.querySelector("[data-step-detail] [data-slot=status-detail]")?.textContent).toBe("The script is missing");
    expect(gate.querySelector("[data-console]")).toBeNull();
    expect(gate.hasAttribute("role")).toBe(false);
    expect(gate.hasAttribute("aria-expanded")).toBe(false);
    fireEvent.click(gate);
    expect(gate.querySelector("[data-console]")).toBeNull();
    const board = document.querySelector("[data-board]")!.textContent ?? "";
    expect(board).not.toContain("scripts/gate.ts");
    expect(board.split("The script is missing")).toHaveLength(2);
  });

  it("When done… in the Batch actions menu opens the rules: the steps reorder, a built-in and a shell step are added, one is removed, and Save writes the list", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "When done…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("When the threads are done")).toBeTruthy();
    const ids = () => [...dialog.querySelectorAll("[data-rule-step]")].map((li) => li.getAttribute("data-rule-step"));
    expect(ids()).toEqual(["land", "gate", "release"]);
    // Land is pinned first: no controls of its own, and the row under it cannot pass it.
    expect(within(dialog).queryByRole("button", { name: "Move Merging up" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Move Gate up" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Move Release up" }));
    expect(ids()).toEqual(["land", "release", "gate"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove Gate" }));
    expect(ids()).toEqual(["land", "release"]);
    // A built-in kind lands at once with its name.
    await pick(await within(dialog).findByRole("combobox", { name: "Add a step" }), "Deploy to the box");
    expect(ids()).toEqual(["land", "release", "deploy"]);
    // A shell step asks for a name and a command first; Add stays off until both are there.
    await pick(await within(dialog).findByRole("combobox", { name: "Add a step" }), "Shell command");
    const addStep = within(dialog).getByRole("button", { name: "Add step" });
    expect(addStep.hasAttribute("disabled")).toBe(true);
    // A label a field, plain words, no exit codes in a placeholder: the pass rule is the field's hint.
    expect(within(dialog).getByText("Command").tagName).toBe("LABEL");
    expect(within(dialog).getByLabelText("Command").getAttribute("placeholder")).not.toMatch(/exit|,/);
    expect(within(dialog).getByLabelText("Folder").getAttribute("placeholder")).toBe("The project");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Smoke test" } });
    fireEvent.change(within(dialog).getByLabelText("Command"), { target: { value: "bun run smoke" } });
    fireEvent.change(within(dialog).getByLabelText("Folder"), { target: { value: "/srv/plugin" } });
    fireEvent.click(addStep);
    expect(ids()).toEqual(["land", "release", "deploy", "shell"]);
    expect(dialog.querySelector("[data-rule-step='shell'] [data-rule-line]")?.textContent).toBe("bun run smoke");
    fireEvent.change(within(dialog).getByLabelText("Step 3 name"), { target: { value: "Deploy to the box" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "All at once" }));
    fireEvent.change(within(dialog).getByPlaceholderText(/One line/), { target: { value: "Land all seven" } });
    // The form is the rules: no sentence under it reads them back.
    expect(dialog.querySelector("[data-rules-preview]")).toBeNull();
    // A step whose name is its kind's words says them once (the shell step keeps its command beside its name).
    expect(dialog.querySelector("[data-rule-step='release'] [data-rule-line]")).toBeNull();
    expect(dialog.querySelector("[data-rule-step='deploy'] [data-rule-line]")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await flush();
    const call = link.calls.find((c) => c.method === "batch.setRules");
    expect(call?.params).toEqual({
      masterId: "m",
      rules: {
        land: "all-at-once",
        then: "notify",
        summary: "Land all seven",
        steps: [
          { id: "land", name: "Merging", kind: "land" },
          { id: "release", name: "Release", kind: "release" },
          { id: "deploy", name: "Deploy to the box", kind: "deploy" },
          { id: "shell", name: "Smoke test", kind: "shell", run: "bun run smoke", cwd: "/srv/plugin" },
        ],
      },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Save stays off while a step has no name", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "When done…" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Step 2 name"), { target: { value: " " } });
    expect(within(dialog).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  });

  it("the add sheet creates the thread under the master with the brief as its first message", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Add thread" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New batch thread…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Add a thread to iOS batch 2")).toBeTruthy();
    // The brief has focus; every effort of the model's own ladder is offered.
    expect(document.activeElement).toBe(within(dialog).getByLabelText("Brief"));
    expect(within(within(dialog).getByRole("group", { name: "Effort" })).getAllByRole("button", { name: /Low|Medium|High|Max/ }).length).toBeGreaterThanOrEqual(3);
    fireEvent.click(within(dialog).getByRole("button", { name: "Plan" }));
    await pick(within(dialog).getByRole("combobox", { name: "After" }), "Home");
    fireEvent.change(within(dialog).getByLabelText("Brief"), { target: { value: "Search: the results screen." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await flush();
    expect(startThread).toHaveBeenCalledTimes(1);
    const [params, brief] = startThread.mock.calls[0] as unknown as [Record<string, unknown>, string];
    expect(brief).toBe("Search: the results screen.");
    expect(params).toMatchObject({
      environmentId: "local",
      threadType: "planning",
      provider: "claude",
      projectId: "p1",
      masterId: "m",
      after: "c-run",
      queue: true,
    });
    expect(params).not.toHaveProperty("parentId");
    // Nothing optimistic: the row arrives from the host's push.
    expect(screen.queryByRole("button", { name: /Search: the results screen/ })).toBeNull();
    expect(headers()).toHaveLength(1);
  });

  it("a queued row offers Start now on hover and Remove from queue in its menu", async () => {
    seed([meta({ id: "c-q", title: "Inbox", status: "queued", activity: "Queued · waiting for Home", after: "c-run" })]);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Start now" }));
    await flush();
    expect(link.calls.some((c) => c.method === "session.start" && (c.params as { sessionId: string }).sessionId === "c-q")).toBe(true);
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    fireEvent.click(within(screen.getByRole("button", { name: /Inbox/ })).getByRole("button", { name: "Thread actions" }));
    await flush();
    fireEvent.click(within(screen.getByRole("menu", { name: "Thread actions" })).getByText("Remove from queue"));
    await flush();
    expect(link.calls.find((c) => c.method === "session.batch")?.params).toMatchObject({ action: "stop", ids: ["c-q"] });
  });

  it("a queued row the board's answer names before the store has it still opens its menu and leaves the queue on its host", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    const { environmentId: _e, ...wire } = meta({ id: "c-new", title: "Just queued", status: "queued", activity: "Queued · waiting for Home", createdAt: 2 });
    link.boardChildren = [wire];
    renderView();
    await flush();
    fireEvent.click(within(screen.getByRole("button", { name: /Just queued/ })).getByRole("button", { name: "Thread actions" }));
    fireEvent.click(within(await screen.findByRole("menu", { name: "Thread actions" })).getByText("Remove from queue"));
    await flush();
    expect(link.calls.find((c) => c.method === "session.batch")?.params).toMatchObject({ action: "stop", ids: ["c-new"] });
  });

  it("the header carries the master's title and no tally, then the menus, the Board fold and the Conversation fold; the summary is not on the board", async () => {
    seed([
      meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 }),
      meta({ id: "c-a", title: "A", status: "idle", createdAt: 2 }),
      meta({ id: "c-b", title: "B", status: "done", createdAt: 3 }),
      meta({ id: "c-q", title: "Q", status: "queued", createdAt: 4 }),
      meta({ id: "c-s", title: "S", status: "stopped", createdAt: 5 }),
      meta({ id: "c-w", title: "W", status: "waiting", createdAt: 6 }),
      meta({ id: "c-e", title: "E", status: "error", createdAt: 7 }),
    ]);
    renderView();
    await flush();
    act(() => {
      link.push({ push: "batch", state: { ...batch, rules: { ...batch.rules, summary: "Gate, release, publish" } } } as unknown as ServerPush);
    });
    const head = document.querySelector("[data-view-header]") as HTMLElement;
    expect(head.querySelector("[data-view-title]")?.textContent).toBe("iOS batch 2");
    // No count in the title bar: the board's groups say where the threads stand.
    expect(head.querySelector("[data-view-detail]")).toBeNull();
    expect(head.textContent).not.toMatch(/\d\/\d/);
    // The shell is mocked here (SplitShell.dom.test.tsx holds the toggle's size): the view's two menus are 28px squares.
    const controls = [...head.querySelectorAll<HTMLElement>("button")];
    expect(controls.map((b) => b.getAttribute("aria-label"))).toEqual(["Batch actions", "Add thread", "Board", "Conversation"]);
    expect(controls.slice(0, 2).every((b) => b.className.includes("size-7"))).toBe(true);
    expect(within(head).getByRole("button", { name: "Board" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(head).getByRole("button", { name: "Add thread" }));
    const menu = await screen.findByRole("menu", { name: "Add thread" });
    expect(within(menu).getByRole("menuitem", { name: "New batch thread…" })).toBeTruthy();
    // The summary lives in the rules dialog and the master's chat, never on the board.
    expect(document.querySelector("[data-board]")?.textContent).not.toContain("Gate, release, publish");
  });
});

describe("Stop, archive and delete a batch thread from the board", () => {
  const rowMenu = async (name: RegExp): Promise<HTMLElement> => {
    fireEvent.click(within(screen.getByRole("button", { name })).getByRole("button", { name: "Thread actions" }));
    return screen.findByRole("menu", { name: "Thread actions" });
  };
  const listed = (sessionId: string, environmentId: string, status: SessionMeta["status"], title: string) => ({ sessionId, environmentId, status, title, threadType: "implementation" as const, provider: "claude", model: "claude-opus-5-5" });
  afterEach(() => {
    delete (batch as { children?: unknown }).children;
  });

  it("Delete on a working thread of another host confirms naming it and that it stops first, goes to that host alone, and the row leaves at once", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "idle", createdAt: 1 })]);
    seedBox([boxMeta({ id: "b-run", title: "Box build", status: "running", busySince: 1, createdAt: 2 })], true);
    // The batch's own list still names it until the next answer.
    (batch as { children?: unknown }).children = [listed("c-home", "local", "idle", "Home"), listed("b-run", "box", "running", "Box build")];
    renderView();
    await flush();
    fireEvent.click(within(await rowMenu(/Box build/)).getByText("Delete…"));
    const dialog = await confirmDialog();
    expect(within(dialog).getByText("Delete Box build?")).toBeTruthy();
    expect(within(dialog).getByText("It stops first, and its transcript is gone for good.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete thread" }));
    await flush();
    expect(boxLink.calls.filter((c) => c.method === "session.delete").map((c) => c.params)).toEqual([{ sessionId: "b-run" }]);
    expect(link.calls.some((c) => c.method === "session.delete")).toBe(false);
    // The host removes it: the row goes though the batch's list has not caught up.
    act(() => boxLink.push({ push: "session-removed", sessionIds: ["b-run"] } as ServerPush));
    await flush();
    await waitFor(() => expect(document.querySelector("[data-menu-id='b-run']")).toBeNull());
    expect(screen.queryByRole("button", { name: /Box build/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Home/ })).toBeTruthy();
    expect(toasts).toEqual([]);
  });

  it("a Delete the host refuses says why in the confirm, which stays open, and the row stays", async () => {
    seed([meta({ id: "c-done", title: "Finished", status: "idle", createdAt: 1 })]);
    link.fail.set("session.delete", "forbidden: session.delete needs admin");
    renderView();
    await flush();
    fireEvent.click(within(await rowMenu(/Finished/)).getByText("Delete…"));
    const dialog = await confirmDialog();
    expect(within(dialog).getByText("Its transcript is gone for good.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete thread" }));
    await flush();
    // The confirm waits for the host's answer: the refusal is its red line, in words, and no toast repeats it.
    await waitFor(() => expect(within(dialog).getByText(/^This computer's key may not do that/)).toBeTruthy());
    expect(dialog.textContent).not.toContain("session.delete");
    expect(toasts).toEqual([]);
    // The row is still on the board, behind the open confirm.
    expect(screen.getByRole("button", { name: /Finished/, hidden: true })).toBeTruthy();
  });

  it("Remove from queue whose answer names the thread as failed says why; Archive reaches the row's own host", async () => {
    seed([meta({ id: "c-q", title: "Inbox", status: "queued", createdAt: 1 })]);
    seedBox([boxMeta({ id: "b-done", title: "Box done", status: "idle", createdAt: 2 })], true);
    link.answers.set("session.batch", { attempted: ["c-q"], succeeded: [], failed: [{ sessionId: "c-q", error: "this thread is moving to another host; try again once it lands" }] });
    renderView();
    await flush();
    fireEvent.click(within(await rowMenu(/Inbox/)).getByText("Remove from queue"));
    await flush();
    await waitFor(() =>
      expect(toasts).toEqual([{ message: "Couldn't remove it from the queue", description: "Inbox: This thread is moving to another host; try again once it lands" }]),
    );
    fireEvent.click(within(await rowMenu(/Box done/)).getByText("Archive"));
    await flush();
    expect(boxLink.calls.filter((c) => c.method === "session.archive").map((c) => c.params)).toEqual([{ sessionId: "b-done", archived: true }]);
    expect(link.calls.some((c) => c.method === "session.archive")).toBe(false);
  });

  it("Pause all that a host refuses for a thread says which and why, never in silence", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    link.answers.set("session.batch", { attempted: ["c-run"], succeeded: [], failed: [{ sessionId: "c-run", error: "this thread is moving to another host; try again once it lands" }] });
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pause all…" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: /^Pause \d+$/ }));
    await flush();
    await waitFor(() =>
      expect(toasts).toEqual([{ message: "Couldn't pause it", description: "Home: This thread is moving to another host; try again once it lands" }]),
    );
  });

  it("Archive all that leaves a thread behind keeps its dialog open, naming the thread and why", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 }), meta({ id: "c-done", title: "Done one", status: "idle", createdAt: 2 })]);
    link.answers.set("batch.archive", { attempted: ["c-run", "c-done"], succeeded: ["c-done"], failed: [{ sessionId: "c-run", error: "this thread is moving to another host; try again once it lands" }] });
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive all…" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive 2" }));
    await flush();
    expect(await within(screen.getByRole("dialog")).findByText("Home: This thread is moving to another host; try again once it lands")).toBeTruthy();
  });

  it("Stop on a subagent line stops that subagent alone, never the batch thread above it", async () => {
    seed([
      meta({ id: "c-run", title: "Home", status: "running", busySince: 1, createdAt: 1 }),
      meta({ id: "a1", title: "Rail rows", status: "running", busySince: 1, parentId: "c-run", masterId: null as unknown as string, createdAt: 2 }),
    ]);
    renderView();
    await flush();
    fireEvent.contextMenu(document.querySelector("[data-agent='a1']")!);
    fireEvent.click(within(await screen.findByRole("menu", { name: "Thread actions" })).getByText("Stop"));
    await flush();
    expect(link.calls.filter((c) => c.method === "session.interrupt").map((c) => c.params)).toEqual([{ sessionId: "a1", subtree: true }]);
  });
});

describe("the right panel follows the thread the pane shows", () => {
  beforeEach(() => rightPanel.reset());
  const renderWithCue = () =>
    render(
      <SessionActionsContext.Provider value={actions}>
        <AgentsCue threadId="m" />
        <MasterView {...props} />
      </SessionActionsContext.Provider>,
    );
  // The cue's line (its words morph on screen; the line is the count at once).
  const cue = () => document.querySelector("[aria-label^='Agents']")?.getAttribute("aria-label") ?? null;

  it("a child opened from the board hands the pane's panel and agents cue to the child; Back gives them back to the master", async () => {
    seed([
      meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 }),
      meta({ id: "k1", title: "Rail rows", status: "running", busySince: 1, parentId: "c-run", masterId: null as unknown as string, createdAt: 2 }),
      meta({ id: "k2", title: "Inbox rows", status: "running", busySince: 1, parentId: "c-run", masterId: null as unknown as string, createdAt: 3 }),
      meta({ id: "own", title: "Survey", status: "running", busySince: 1, parentId: "m", masterId: null as unknown as string, createdAt: 4 }),
    ]);
    rightPanel.open("m", "notes");
    renderWithCue();
    await flush();
    expect(rightPanel.shownThread("m")).toBeNull();
    expect(cue()).toBe("Agents: 1 working on Claude Code");
    fireEvent.click(screen.getByRole("button", { name: /Home/ }));
    await flush();
    expect(rightPanel.shownThread("m")).toEqual({ id: "c-run", environmentId: "local" });
    // The child's two subagents, never the master's own one.
    expect(cue()).toBe("Agents: 2 working on Claude Code");
    // The panel stays open; its section memory is the child's.
    expect(rightPanel.get("m")).toMatchObject({ open: true, section: null });
    rightPanel.set("m", { section: "activity" });
    expect(rightPanel.get("c-run").section).toBe("activity");
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    await flush();
    expect(rightPanel.shownThread("m")).toBeNull();
    expect(rightPanel.get("m")).toMatchObject({ open: true, section: "notes" });
    expect(cue()).toBe("Agents: 1 working on Claude Code");
  });

  it("a subagent line under a row hands the panel to that subagent, on its host", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    seedBox([
      boxMeta({ id: "a1", title: "Rail rows", status: "running", busySince: 1, parentId: "c-run", masterId: null as unknown as string, createdAt: 2 }),
      boxMeta({ id: "g1", title: "Grandchild", status: "running", busySince: 1, parentId: "a1", masterId: null as unknown as string, createdAt: 3 }),
    ], true);
    renderWithCue();
    await flush();
    fireEvent.click(document.querySelector("[data-agent='a1']")!);
    await flush();
    expect(rightPanel.shownThread("m")).toEqual({ id: "a1", environmentId: "box" });
    expect(cue()).toBe("Agents: 1 working on Claude Code");
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    await flush();
    expect(rightPanel.shownThread("m")).toBeNull();
  });

  it("leaving the master's view forgets the shown thread", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    const { unmount } = renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Home/ }));
    await flush();
    expect(rightPanel.shownThread("m")?.id).toBe("c-run");
    unmount();
    expect(rightPanel.shownThread("m")).toBeNull();
  });
});

describe("the board's static preview", () => {
  const groupOf = (id: string) => document.querySelector(`[data-menu-id='${id}']`)?.getAttribute("data-group");

  it("draws the fixture through the board's own rules: its four groups, a limit as one Needs you row, the running step's row with its console, all in the vocabulary", () => {
    render(<BoardPreview />);
    expect(headers().map(headingName)).toEqual(["Needs you", "Working", "Waiting", "Finished"]);
    expect([columnWords(header("working")).model, columnWords(header("working")).done]).toEqual(["Model", "Done"]);
    // Each thread where it waits on him, works, only waits, or has landed.
    expect(Object.fromEntries(["pricing", "home", "sleeper", "tabs", "inbox", "search", "foundations"].map((id) => [id, groupOf(id)]))).toEqual({
      pricing: "needs",
      // Its subagent asks him to approve a command: the row is his to answer (R1-O6).
      home: "needs",
      sleeper: "working",
      tabs: "working",
      inbox: "waiting",
      search: "waiting",
      foundations: "landed",
    });
    // The thread stopped on its limit waits; the limit is the one row that asks him, with its one press at rest.
    const limit = document.querySelector<HTMLElement>("[data-kind='limit']")!;
    expect(limit.querySelector("[data-row-title]")?.textContent).toBe("Opus 5.5 limit");
    expect(limit.textContent).toContain("Inbox swipe waits");
    expect(limit.querySelector("[data-fix]")?.textContent).toBe("Resume");
    // Waiting and Landed rows are one line; the live rows two.
    expect([...document.querySelectorAll("[data-dense]")].map((r) => r.getAttribute("data-menu-id"))).toEqual(["inbox", "search", "foundations"]);
    expect(document.querySelector("[data-menu-id='inbox'] [data-row-status]")?.textContent).toBe("Opus 5.5 limit");
    // The running shell step is a row, its console behind its press; the pending gate and the passed land step are not.
    expect([...document.querySelectorAll("[data-kind='step']")].map((s) => s.getAttribute("data-step"))).toEqual(["smoke"]);
    expect(document.querySelector("[data-console='smoke']")).toBeNull();
    fireEvent.click(document.querySelector<HTMLElement>("[data-step='smoke']")!);
    expect(document.querySelector("[data-step='smoke'] [data-console='smoke']")?.textContent?.split("\n")).toHaveLength(8);
    // Home, under Needs you for its subagent's ask, says its tally in words and draws no bar (a bar is Working's); the
    // landed one neither.
    expect(document.querySelector("[data-bar-tally]")).toBeNull();
    expect(document.querySelector("[data-menu-id='home'] [data-tally]")?.textContent).toBe("2 of 7 tasks");
    expect(document.querySelector("[data-menu-id='foundations'] [data-tally]")).toBeNull();
    // Home's three subagents all have lines, the settled one uncounted: no tail.
    expect(document.querySelector("[data-agents-tail]")).toBeNull();
    expect(document.body.textContent).not.toMatch(/[·•—]/);
  });

  it("BoardLarge folds the queue behind 57 more in the queue and the seen landings behind 54 earlier, the fresh six bright", () => {
    render(<BoardLarge />);
    expect(document.querySelector("[data-fold='queue']")?.textContent).toBe("57 more in the queue");
    expect(document.querySelector("[data-fold='landed']")?.textContent).toBe("54 earlier");
    for (const fold of document.querySelectorAll("[data-fold]")) expect(fold.getAttribute("aria-expanded")).toBe("false");
    // Six landed since he last looked, and only those show; their titles are not muted.
    const fresh = [...document.querySelectorAll<HTMLElement>("[data-group='landed'][data-menu-id]")];
    expect(fresh).toHaveLength(6);
    expect(fresh.every((row) => row.hasAttribute("data-fresh") && !row.querySelector("[data-row-title]")!.className.includes("text-muted-foreground"))).toBe(true);
    // Waiting: the ten rows with a cause of their own, then the queue's next three.
    expect(document.querySelectorAll("[data-group='waiting'][data-menu-id]")).toHaveLength(13);
    // Fable's limit holds three threads until its reset; the failed step asks for Run again under Needs you, the gate runs.
    const limit = document.querySelector<HTMLElement>("[data-kind='limit']")!;
    expect(limit.querySelector("[data-row-title]")?.textContent).toBe("Fable 5.2 limit");
    expect(limit.textContent).toContain(`3 threads wait until ${clockTime(new Date(2026, 11, 6, 22, 0).getTime())}`);
    expect(limit.querySelector("[data-fix]")?.textContent).toBe("Resume all");
    expect(document.querySelector("[data-step='shots'] [data-fix]")?.textContent).toBe("Run again");
    expect(document.querySelector("[data-step='gate'] [data-console='gate']")).toBeNull();
    fireEvent.click(document.querySelector<HTMLElement>("[data-step='gate']")!);
    expect(document.querySelector("[data-step='gate'] [data-console='gate']")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/[·•—]/);
  });

  it("BoardLargeLanded starts at Waiting: the queue's three, its fold, then Landed's fresh rows and its fold", () => {
    render(<BoardLargeLanded />);
    expect(document.querySelector("[data-board-scroller] [data-group-header]")?.getAttribute("data-group-header")).toBe("waiting");
    expect(document.querySelector("[data-board-scroller] [data-group-header]")?.className).toContain("h-7");
    expect([...document.querySelectorAll("[data-board-scroller] [data-group-header]")].map((h) => h.textContent)).toEqual(["Waiting", "Finished"]);
  });

  it("BoardSmall heads the board with the status and its age, no switch; a needs-you item and a sub-master row with its own line", () => {
    render(<BoardSmall />);
    const head = document.querySelector<HTMLElement>("[data-status-head]")!;
    expect(head.querySelector("[data-status-words]")?.textContent).toBe("The new styles are in and the tests are running. I need your pick of the watch face looks.");
    expect(head.querySelector("[data-status-age]")?.textContent).toBe("Updated 2 min ago");
    expect(within(head).queryByRole("tablist")).toBeNull();
    expect(head.querySelector("[data-ask]")).toBeNull();
    const need = document.querySelector<HTMLElement>("[data-need='n1']")!;
    expect(need.querySelector("[data-row-title]")?.textContent).toBe("Enter the code Apple sent to your phone");
    expect(need.querySelector("[data-need-detail]")?.textContent).toBe("Push notifications, on the Mac");
    // The watch app is a master of its own batch: a star, and its own status with no word before it.
    const watch = document.querySelector<HTMLElement>("[data-menu-id='watch']")!;
    expect(watch.getAttribute("data-kind")).toBe("master");
    expect(watch.querySelector("[role=img][aria-label='Master']")).toBeTruthy();
    // Its State line as written, less the full stop a detail never ends on.
    expect(watch.querySelector("[data-row-status]")?.textContent).toBe("Four of nine parts are done. Complications is being reviewed");
    expect(watch.querySelector("[data-row-status] [data-slot=status-word]")).toBeNull();
    // The fresh landing since 8:55 PM is bright; the one before it is muted.
    expect(document.querySelector("[data-menu-id='tokens']")?.hasAttribute("data-fresh")).toBe(true);
    expect(document.querySelector("[data-menu-id='foundations']")?.hasAttribute("data-fresh")).toBe(false);
  });

  it("BoardNight lists Updates under Needs you, the unseen updates above the rule, and marks the rows whose lines are new", () => {
    render(<BoardNight />);
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["needs", "updates", "working", "waiting", "landed"]);
    const account = [...document.querySelectorAll<HTMLElement>("[data-account]")];
    const rule = account.findIndex((a) => a.getAttribute("data-account") === "rule");
    expect(rule).toBeGreaterThan(0);
    const above = account.slice(0, rule).filter((a) => a.getAttribute("data-account") === "update");
    expect(above.length).toBeGreaterThan(0);
    expect(above.every((a) => a.hasAttribute("data-unseen"))).toBe(true);
    expect(account[rule].textContent).toContain(`You last looked yesterday at ${clockTime(new Date(2026, 11, 6, 22, 41).getTime())}`);
    // The head's update is said once, in the head.
    const words = document.querySelector("[data-status-head] [data-status-words]")!;
    expect(words.hasAttribute("data-unseen")).toBe(true);
    expect(account.some((a) => a.textContent?.includes(words.textContent!))).toBe(false);
    // The threads' lines stay folded until he asks for them.
    expect(document.querySelector("[data-account='said']")).toBeNull();
    // The rows whose own line he has not seen say it in the foreground; the iPad's, older than his look, does not.
    expect(document.querySelectorAll("[data-new-line]").length).toBeGreaterThan(0);
    expect(document.querySelector("[data-menu-id='ipad']")?.hasAttribute("data-new-line")).toBe(false);
    expect(document.body.textContent).not.toMatch(/[·•—]/);
  });

  it("BoardNight's Working rows: one with no status says what it runs, one gone quiet ends in the amber fact", () => {
    render(<BoardNight />);
    const signin = document.querySelector<HTMLElement>("[data-menu-id='signin']")!;
    expect(signin.getAttribute("data-group")).toBe("working");
    // Its line is the busy line: the count it printed a moment ago is part of the sentence.
    expect(signin.querySelector("[data-row-status] [data-row-said]")?.textContent).toBe("Running the sign-in tests on a phone, 14\u00a0of\u00a040");
    expect(signin.querySelector("[data-quiet]")).toBeNull();
    expect(signin.querySelector("[data-line-fact]")).toBeNull();
    const files = document.querySelector<HTMLElement>("[data-menu-id='files']")!;
    // Its own status stays its line, under the title; when it was said stands in the lead column, under the glyphs;
    // the quiet fact stands under the finish on the Done by edge.
    expect(files.querySelector("[data-row-status] [data-row-said]")?.textContent).toBe("Large files stall on cellular; trying smaller pieces");
    expect(files.querySelector("[data-row-lead] [data-line-age]")?.textContent).toBe("7 min ago");
    expect(files.querySelector("[data-row-status] [data-line-age]")).toBeNull();
    // In a pane under 28rem the lead column is the glyph's alone: the age goes under the sentence, on its edge.
    const under = files.querySelector<HTMLElement>("[data-line-age='under']")!;
    expect(under.textContent).toBe("7 min ago");
    expect(under.previousElementSibling?.hasAttribute("data-row-status")).toBe(true);
    expect(under.className.split(/\s+/)).toEqual(expect.arrayContaining(["hidden", "@max-[28rem]:block"]));
    expect(files.querySelector("[data-due-cell] [data-line-fact][data-quiet]")?.textContent).toBe("no output for 11m");
    expect(files.querySelector("[data-row-said]")?.textContent).not.toContain("no output");
    // No row on the board says Watching.
    expect([...document.querySelectorAll("[data-slot=status-word]")].map((w) => w.textContent)).not.toContain("Watching");
  });

  it("BoardNightSeen draws no rule and nothing unseen: what he has seen waits behind Earlier updates", () => {
    render(<BoardNightSeen />);
    expect(document.querySelector("[data-group-header='updates']")).toBeTruthy();
    expect(document.querySelector("[data-account='rule']")).toBeNull();
    expect(document.querySelector("[data-unseen]")).toBeNull();
    expect(document.querySelector("[data-new-line]")).toBeNull();
    expect(document.querySelector("[data-fold='earlier']")?.textContent).toBe("Earlier updates");
  });

  it("BoardWeekendRead: the five he read stand under the rule, the four he never reached above it, the rule saying no time", () => {
    render(<BoardWeekendRead />);
    const account = [...document.querySelectorAll<HTMLElement>("[data-account]")];
    const rule = account.findIndex((a) => a.getAttribute("data-account") === "rule");
    const above = account.slice(0, rule).filter((a) => a.getAttribute("data-account") === "update");
    expect(above).toHaveLength(4);
    expect(above.every((a) => a.hasAttribute("data-unseen"))).toBe(true);
    // His look did not reach them: the rule names no time, and he has looked, so it is not New to you either.
    expect(account[rule].textContent).not.toContain("You last looked");
    expect(account[rule].textContent).not.toContain("New to you");
    expect(document.querySelector("[data-fold='unseen']")).toBeNull();
    // The head's update came after his look: unseen.
    expect(document.querySelector("[data-status-head] [data-status-words]")?.hasAttribute("data-unseen")).toBe(true);
  });

  it("BoardWeekend folds the unseen updates past the newest five behind 4 more", () => {
    render(<BoardWeekend />);
    const more = document.querySelector<HTMLElement>("[data-fold='unseen']")!;
    expect(more.textContent).toBe("4 more");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    // The fold sits above the rule: it is what is unseen.
    expect(more.compareDocumentPosition(document.querySelector("[data-account='rule']")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("BoardStale marks the age stale and offers Ask", () => {
    render(<BoardStale />);
    const head = document.querySelector<HTMLElement>("[data-status-head]")!;
    expect(head.hasAttribute("data-stale")).toBe(true);
    expect(head.querySelector("[data-status-age]")?.hasAttribute("data-stale")).toBe(true);
    expect(within(head).getByRole("button", { name: "Ask for an update" })).toBeTruthy();
  });

  it("BoardFolded puts the status and what needs him above the composer, with the way back", () => {
    render(<BoardFolded />);
    const strip = document.querySelector<HTMLElement>("[data-status-strip]")!;
    expect(strip.querySelector("[data-status-words]")?.textContent).toContain("The new styles are in");
    expect(strip.querySelector("[data-strip-needs]")?.textContent).toContain("Enter the code Apple sent to your phone, Watch face looks, Fable 5.2 limit");
    // One press, named for what it does.
    expect(within(strip).getAllByRole("button")).toHaveLength(1);
    expect(within(strip).getByRole("button", { name: /^Show the board\./ })).toBeTruthy();
  });
});

describe("the board's first paint", () => {
  it("is reported once per open as board-paint with the row count, a trip into a child and back not counting", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 }), meta({ id: "c-two", title: "Inbox", status: "running", createdAt: 2 })]);
    // The store holds the batch's rows before a board opens, as the rail has listed them; the board answers in the same render it lands.
    await sessionStore.ready();
    renderView();
    await act(() => new Promise((r) => setTimeout(r, 50)));
    const reports = () => link.calls.filter((c) => c.method === "stall.report").map((c) => (c.params as { line: string }).line);
    expect(reports()).toHaveLength(1);
    expect(reports()[0]).toMatch(/^board-paint master=m n=2 ms=\d+ answer=\d+ render=\d+$/);
    fireEvent.click(screen.getByRole("button", { name: /Home/ }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(reports()).toHaveLength(1);
  });
});

describe("a fleet of 300", () => {
  const fleet = () =>
    Array.from({ length: 300 }, (_, i) => meta({ id: `f${i}`, title: `Thread ${i}`, status: "running", createdAt: i + 1 }));

  it("mounts only the rows on screen, from one answer and nothing per row", async () => {
    seed(fleet());
    renderView();
    await flush();
    const mounted = document.querySelectorAll("[data-status]");
    expect(mounted.length).toBeGreaterThan(5);
    expect(mounted.length).toBeLessThan(30);
    // The heading's word with no count; Model and Done over the columns, no Done by from a host that keeps no times.
    expect(headingName(header("working"))).toBe("Working");
    expect(columnWords(header("working"))).toEqual({ model: "Model", done: "Done", times: null });
    // The list is as tall as every row (a Working row's first guess is 60px), though most are not in the DOM.
    const sized = document.querySelector("[data-board-scroller] > div") as HTMLElement;
    expect(parseInt(sized.style.height, 10)).toBeGreaterThanOrEqual(300 * 60);
    expect(link.calls.filter((c) => PER_ROW_READS.includes(c.method))).toEqual([]);
    expect(link.calls.filter((c) => c.method === "batch.board")).toHaveLength(1);
  });

  it("one child's meta change renders that row again and no other", async () => {
    seed(fleet());
    renderView();
    await flush();
    rowReads.length = 0;
    const { environmentId: _e, ...wire } = meta({ id: "f2", title: "Thread 2", status: "running", createdAt: 3, activity: "Running lint" });
    act(() => link.push({ push: "session", session: wire } as unknown as ServerPush));
    // The store tells meta listeners once per frame.
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.getByText("Running lint")).toBeTruthy();
    expect(rowReads.filter((id) => id && id !== "f2")).toEqual([]);
    expect(rowReads.filter((id) => id === "f2").length).toBeGreaterThan(0);
  });
});

describe("a row's subagents", () => {
  const agent = (id: string, parentId: string, status: SessionMeta["status"], over: Partial<SessionMeta> = {}) =>
    meta({ id, parentId, masterId: null as unknown as string, status, threadType: null as unknown as SessionMeta["threadType"], ...over });
  const rowOf = (title: RegExp): HTMLElement => screen.getAllByRole("button", { name: title })[0]!.closest("[data-status]") as HTMLElement;
  const linesOf = (title: RegExp): string[] =>
    [...rowOf(title).querySelectorAll("[data-agent]")].map((l) => `${l.querySelector("[data-slot=status-mark]")?.getAttribute("data-state")} ${l.textContent}`);
  const tailOf = (title: RegExp): string | null => rowOf(title).querySelector("[data-agents-tail]")?.textContent ?? null;

  it("lists the whole tree's live agents under the row, the person's first, archived and settled ones left out, uncounted; a row with none shows nothing", async () => {
    seed([
      meta({ id: "c-impl", title: "Home screen", status: "running" }),
      meta({ id: "c-chat", title: "A question", status: "running", threadType: "chat", createdAt: 2 }),
      agent("a1", "c-impl", "running", { title: "Rail rows", activity: "Editing Rail.tsx", createdAt: 3 }),
      agent("a11", "a1", "waiting", { title: "Tests", activity: "Bash", createdAt: 4 }),
      agent("a111", "a11", "error", { title: "Lint", failure: { summary: "Usage cap" } as SessionMeta["failure"], createdAt: 5 }),
      agent("a2", "c-impl", "idle", { title: "Old" }),
      agent("a3", "c-impl", "running", { archived: true, title: "Gone" }),
    ]);
    renderView();
    await flush();
    expect(linesOf(/Home screen/)).toEqual([
      "waiting TestsNeeds youApprove Bash",
      "failed LintFailedUsage cap",
      // Working says no word on an agent line (beside the title it read as one run-on title, O F6.2); its name keeps it.
      "working Rail rowsEditing Rail.tsx",
    ]);
    const working = rowOf(/Home screen/).querySelector("[data-agent='a1']")!;
    expect(working.querySelector("[data-slot=status-word]")).toBeNull();
    expect(screen.getByRole("button", { name: /^Rail rows\s?Working: Editing Rail\.tsx$/ })).toBe(working);
    const waiting = rowOf(/Home screen/).querySelector("[data-agent='a11'] [data-agent-what]")!;
    expect(waiting.className).toContain("text-warning");
    expect(rowOf(/Home screen/).querySelector("[data-agent='a111'] [data-agent-what]")!.className).toContain("text-destructive");
    // Every live agent has its line, and the settled one is no part of the board: no tail.
    expect(tailOf(/Home screen/)).toBeNull();
    expect(rowOf(/A question/).querySelector("[data-agents]")).toBeNull();
    // Agents are not rows of the board.
    expect(document.querySelectorAll("[data-status]")).toHaveLength(2);
  });

  it("a row's type glyph is its type's tint; a subagent line leads with its status glyph, working as a dot, and no role or type glyph", async () => {
    seed([
      meta({ id: "c-impl", title: "Home screen", status: "running" }),
      agent("a1", "c-impl", "running", { title: "Rail rows" }),
      agent("a2", "c-impl", "running", { title: "Survey", agentType: null as unknown as SessionMeta["agentType"], threadType: "research", createdAt: 2 }),
    ]);
    renderView();
    await flush();
    const row = rowOf(/Home screen/);
    expect(row.querySelector("[role=img] svg[data-type-glyph]")?.getAttribute("class")).toContain("text-type-implementation");
    for (const id of ["a1", "a2"]) {
      // Working leads as the dot alone: no svg at all, so no role or type glyph.
      const line = row.querySelector(`[data-agent='${id}']`)!;
      expect(line.querySelectorAll("svg")).toHaveLength(0);
      expect(line.querySelector("[data-slot=status-mark] [data-slot=working-dot]")).toBeTruthy();
    }
  });

  it("caps the lines at three and counts the rest", async () => {
    seed([
      meta({ id: "c-impl", title: "Home screen", status: "running" }),
      ...[1, 2, 3, 4, 5].map((i) => agent(`a${i}`, "c-impl", "running", { title: `Agent ${i}`, createdAt: i })),
    ]);
    renderView();
    await flush();
    expect(linesOf(/Home screen/)).toHaveLength(3);
    expect(tailOf(/Home screen/)).toBe("2 more");
    // The tail starts on the titles' edge: the 14px glyph and its 8px gap (O F6.3).
    expect(rowOf(/Home screen/).querySelector("[data-agents-tail]")!.className).toContain("pl-[22px]");
  });

  it("a line opens its agent in the board's place, never the row", async () => {
    seed([meta({ id: "c-impl", title: "Home screen", status: "running" }), agent("a1", "c-impl", "waiting", { title: "Tests" })]);
    renderView();
    await flush();
    fireEvent.click(document.querySelector("[data-agent='a1']")!);
    await flush();
    expect(document.querySelector("[data-child-pane='a1']")).toBeTruthy();
    expect(document.querySelector("[data-child-pane='c-impl']")).toBeNull();
    expect(props.onOpenSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(screen.getByTestId("chat")).toBeTruthy();
  });

  it("follows the agents live and renders only the row whose agents changed", async () => {
    seed([
      meta({ id: "c-impl", title: "Home screen", status: "running" }),
      meta({ id: "c-other", title: "Search", status: "running", createdAt: 2 }),
      agent("a1", "c-impl", "running", { title: "Rail", activity: "Reading a.ts" }),
    ]);
    renderView();
    await flush();
    expect(linesOf(/Home screen/)).toEqual(["working RailReading a.ts"]);
    rowReads.length = 0;
    const { environmentId: _e, ...wire } = agent("a1", "c-impl", "running", { title: "Rail", activity: "Editing a.ts" });
    act(() => link.push({ push: "session", session: wire } as unknown as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(linesOf(/Home screen/)).toEqual(["working RailEditing a.ts"]);
    expect(rowReads.filter((id) => id === "c-other")).toEqual([]);
    const { environmentId: _g, ...settled } = agent("a1", "c-impl", "idle", { title: "Rail" });
    act(() => link.push({ push: "session", session: settled } as unknown as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(rowOf(/Home screen/).querySelector("[data-agents]")).toBeNull();
    const { environmentId: _f, ...spawned } = agent("a2", "c-other", "starting", { createdAt: 9 });
    act(() => link.push({ push: "session", session: spawned } as unknown as ServerPush));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(linesOf(/Search/)).toEqual(["working Subagent"]);
  });
});

describe("the batch across hosts", () => {
  it("a child on another host carries that host's glyph, under the offline tint while the host is out of reach", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox([boxMeta({ id: "c-box", title: "Inbox", status: "running", model: "gpt-6.1-sol", provider: "codex" })]);
    const { rerender } = renderView();
    await flush();
    // The running step's row is a press of its own now (its console), first under Working.
    expect(rowsIn("working").map((r) => r.querySelector("[data-row-title]")?.textContent)).toEqual(["Tests", "Home", "Inbox"]);
    const home = screen.getByRole("button", { name: /Home/ }).closest("[data-status]")!;
    const box = screen.getByRole("button", { name: /Inbox/ }).closest("[data-status]")!;
    expect(home.getAttribute("data-host")).toBeNull();
    expect(home.textContent).not.toContain("The box");
    expect(box.getAttribute("data-host")).toBe("box");
    expect(box.getAttribute("data-host-offline")).toBe("true");
    // boards-04: muted by its title's role, never the row as an opacity; its verbs give way to Message alone.
    expect(box.className).not.toContain("opacity-50");
    expect(box.querySelector("[data-row-title]")!.className).toContain("text-muted-foreground");
    // Every row draws its host's glyph, the name on hover; the offline row says so instead.
    expect(home.querySelector("[data-row-title] + [data-host-glyph]")?.getAttribute("aria-label")).toBe("This Mac");
    const glyph = box.querySelector("[data-row-title] + [data-host-glyph]")!;
    expect(glyph.getAttribute("data-host-glyph")).toBe("box");
    expect(glyph.getAttribute("aria-label")).toBe("The box is offline");
    expect(box.querySelector("[data-model]")!.textContent).not.toContain("The box");
    // The host comes back: the tint lifts and the glyph names it.
    hosts.statuses = new Map([
      ["local", { transport: "open", fresh: true }],
      ["box", { transport: "open", fresh: true }],
    ]);
    rerender(
      <SessionActionsContext.Provider value={actions}>
        <MasterView {...props} />
      </SessionActionsContext.Provider>,
    );
    const again = screen.getByRole("button", { name: /Inbox/ }).closest("[data-status]")!;
    expect(again.getAttribute("data-host-offline")).toBeNull();
    expect(again.className).not.toContain("opacity-50");
    expect(again.querySelector("[data-row-title] + [data-host-glyph]")?.getAttribute("aria-label")).toBe("The box");
  });

  it("a child out of reach blocks the batch on the box: its row says so with the host's name lower case mid-line, and it is not his to fix", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox([boxMeta({ id: "c-box", title: "Inbox", status: "idle" })]);
    renderView();
    await flush();
    act(() => {
      link.push({ push: "batch", state: { ...batch, children: [{ environmentId: "box", sessionId: "c-box", title: "Inbox" }], blocked: { sessionId: "box:c-box", why: "unreachable", environmentId: "box" } } } as unknown as ServerPush);
    });
    await flush();
    const row = screen.getByRole("button", { name: /Inbox/ });
    expect(row.querySelector("[data-row-status]")!.textContent).toBe("Is out of reach on the box");
    // A host out of reach is a wait, never a press of his: the row is not under Needs you, and the foot's Blocked line is gone.
    expect(row.getAttribute("data-group")).not.toBe("needs");
    expect(headers().map((h) => h.getAttribute("data-group-header"))).not.toContain("needs");
    expect(document.querySelector("[data-blocked]")).toBeNull();
    expect(document.querySelector("[data-board]")!.textContent).not.toContain("Blocked");
  });

  it("a child on another host lists its subagents from that host's rows, with the host's glyph", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox(
      [
        boxMeta({ id: "c-box", title: "Inbox", status: "running" }),
        boxMeta({ id: "b1", parentId: "c-box", masterId: null as unknown as string, status: "running" }),
        boxMeta({ id: "b11", parentId: "b1", masterId: null as unknown as string, status: "waiting" }),
      ],
      true,
    );
    renderView();
    await flush();
    const inbox = screen.getByRole("button", { name: /Inbox/ });
    expect([...inbox.querySelectorAll("[data-agent]")].map((l) => l.getAttribute("data-agent"))).toEqual(["b11", "b1"]);
    expect(inbox.querySelector("[data-agent='b1'] [data-host-glyph]")?.getAttribute("data-host-glyph")).toBe("box");
    expect(screen.getByRole("button", { name: /Home/ }).querySelector("[data-agents]")).toBeNull();
  });

  it("a row of another host reads its digest from that host's batch.board, and an offline host is not asked", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox([boxMeta({ id: "c-box", title: "Inbox", status: "running" })], true);
    boxLink.digests.set("c-box", { todos: [{ content: "Swipe", status: "in_progress" }, { content: "Tests", status: "pending" }] });
    renderView();
    await flush();
    const box = screen.getByRole("button", { name: /Inbox/ });
    const tally = () => screen.getByRole("button", { name: /Inbox/ }).querySelector("[data-done=''] [data-bar-tally]")?.textContent;
    expect(tally()).toBe("0 of 2 tasks");
    expect(within(box).getAllByText("Swipe")).toHaveLength(1);
    expect(boxLink.calls.filter((c) => c.method === "batch.board").map((c) => c.params)).toEqual([{ masterId: "m" }]);
    // Its board push moves the row; nothing is read per row on either host.
    act(() => boxLink.push({ push: "board", masterId: "m", sessionId: "c-box", digest: { todos: [{ content: "Swipe", status: "completed" }] } } as ServerPush));
    expect(tally()).toBe("1 of 1 task");
    expect([...link.calls, ...boxLink.calls].filter((c) => PER_ROW_READS.includes(c.method))).toEqual([]);
    cleanup();
    boxLink.calls = [];
    hosts.statuses = new Map([
      ["local", { transport: "open", fresh: true }],
      ["box", { transport: "offline", fresh: false }],
    ]);
    renderView();
    await flush();
    expect(boxLink.calls.some((c) => c.method === "batch.board")).toBe(false);
  });

  it("a row of another host opens its view on that host", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox([boxMeta({ id: "c-box", title: "Inbox", status: "running" })], true);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Inbox/ }));
    await flush();
    const pane = document.querySelector("[data-child-pane='c-box']")!;
    expect(pane.getAttribute("data-child-host")).toBe("box");
    // The transcript mounts in the pane's deferred pass, a frame after the header.
    await waitFor(() => expect(document.querySelector("[data-transcript='c-box']")).toBeTruthy());
    // Its transcript was asked of the box, not the master's host.
    expect(boxLink.calls.some((c) => c.method === "session.events" && (c.params as { sessionId: string }).sessionId === "c-box")).toBe(true);
    expect(link.calls.some((c) => c.method === "session.events" && (c.params as { sessionId: string }).sessionId === "c-box")).toBe(false);
  });

  it("the add sheet offers the linked hosts, the master's first, and starts the thread on the chosen one with the master as its starter", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox([], true);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Add thread" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New batch thread…" }));
    const dialog = screen.getByRole("dialog");
    const hostRow = within(dialog).getByRole("group", { name: "Host" });
    expect(within(hostRow).getAllByRole("button").map((r) => r.textContent)).toEqual(["This Mac", "The box"]);
    expect(within(hostRow).getByRole("button", { name: "This Mac" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(hostRow).getByRole("button", { name: "The box" }));
    fireEvent.change(within(dialog).getByLabelText("Brief"), { target: { value: "Search: the results screen." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await flush();
    expect(startThread).toHaveBeenCalledTimes(1);
    const [params] = startThread.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(params).toMatchObject({ environmentId: "box", projectId: "p1-box", masterId: "m", startedBy: "m", queue: true });
  });

  it("the add sheet hides the host row while the other host is offline", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox([]);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Add thread" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New batch thread…" }));
    expect(within(screen.getByRole("dialog")).queryByRole("group", { name: "Host" })).toBeNull();
  });

  it("Add existing thread… names each candidate's host across hosts, adopts a remote one in the cross-host id form, and reads the refusal", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    link.metas.push(...[meta({ id: "free", title: "A stray chat", threadType: "chat", masterId: null as unknown as string, createdAt: 9 })].map(({ environmentId: _e, ...wire }) => wire));
    sessionStore.attach(link);
    seedBox([boxMeta({ id: "free-box", title: "Box stray", masterId: null as unknown as string, createdAt: 10 })], true);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Add thread" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add existing thread…" }));
    const dialog = screen.getByRole("dialog");
    const labels = within(dialog).getAllByRole("checkbox").map((c) => c.closest("label")!);
    expect(labels.map((l) => l.textContent)).toEqual(["A stray chatChatThis Mac", "Box strayImplementationThe box"]);
    expect(labels[1].querySelector("[data-host]")?.getAttribute("data-host")).toBe("box");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Box stray/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await flush();
    expect(link.calls.find((c) => c.method === "batch.adopt")?.params).toEqual({ masterId: "m", sessionIds: ["box:free-box"] });
    expect(boxLink.calls.some((c) => c.method === "batch.adopt")).toBe(false);
    // The host's refusal, by the thread's title, keeps the sheet open.
    expect(within(screen.getByRole("dialog")).getByText(/Box stray: unknown thread/)).toBeTruthy();
  });

  it("the menu counts rows of every host: Pause all pauses on each host; Archive done and all are one batch.archive on the master's host, which reaches the box itself (R1-S1)", async () => {
    seed([
      meta({ id: "c-run", title: "Home", status: "running" }),
      meta({ id: "c-done", title: "Done one", status: "idle" }),
    ]);
    seedBox(
      [
        boxMeta({ id: "b-run", title: "Box running", status: "running" }),
        boxMeta({ id: "b-done", title: "Box done", status: "done" }),
      ],
      true,
    );
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pause all…" }));
    let dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText("Pause 2 running threads?")).toBeTruthy();
    // The rail's words for the same confirm: one line, the count on the button.
    expect(within(dialog).getByText(PAUSE_ALL_BODY)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Pause 2" }));
    await flush();
    expect(link.calls.find((c) => c.method === "session.batch")?.params).toEqual({ action: "pause", ids: ["c-run"] });
    expect(boxLink.calls.find((c) => c.method === "session.batch")?.params).toEqual({ action: "pause", ids: ["b-run"] });

    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive done…" }));
    dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Archive 2 done threads?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive 2" }));
    await flush();
    expect(link.calls.find((c) => c.method === "batch.archive")?.params).toEqual({ masterId: "m", which: "done" });
    // No second archive from this window: the box's thread is the master's host's to archive, only while at rest.
    expect(boxLink.calls.filter((c) => c.method === "session.batch").map((c) => (c.params as { action: string }).action)).toEqual(["pause"]);
    expect(boxLink.calls.some((c) => c.method === "batch.archive")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive all…" }));
    dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Archive all 4 threads?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive 4" }));
    await flush();
    expect(link.calls.filter((c) => c.method === "batch.archive").at(-1)?.params).toEqual({ masterId: "m", which: "all" });
    expect(boxLink.calls.filter((c) => c.method === "session.batch").map((c) => (c.params as { action: string }).action)).toEqual(["pause"]);
  });
});

describe("the board's head, its timeline, its fold and what the master raises", () => {
  /** A chat that draws the slot above its composer and a composer field, as the pane's column does (chatSlots.tsx). */
  const renderWithComposer = () =>
    render(
      <SessionActionsContext.Provider value={actions}>
        <MasterView
          {...props}
          renderChat={(opts?: { topSlot?: React.ReactNode }) => (
            <div data-testid="chat">
              <div data-top-slot>{opts?.topSlot}</div>
              <textarea data-composer-input aria-label="Master's message" />
            </div>
          )}
        />
      </SessionActionsContext.Provider>,
    );
  const head = () => document.querySelector<HTMLElement>("[data-status-head]")!;
  const status = (line: string, ago: number, movedAgo: number | null = null) => ({ line, at: Date.now() - ago, movedAt: movedAgo === null ? null : Date.now() - movedAgo, stale: false });
  const timelineReads = () => link.calls.filter((c) => c.method === "batch.timeline").map((c) => c.params);
  const settle = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

  it("heads the board with the master's status and its age; a board-status push changes the head alone, and another master's changes nothing", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Home is half done and the gate runs.", 2 * 60_000);
    renderView();
    await flush();
    expect(head().querySelector("[data-status-words]")?.textContent).toBe("Home is half done and the gate runs.");
    expect(head().querySelector("[data-status-age]")?.textContent).toBe("Updated 2 min ago");
    expect(head().hasAttribute("data-stale")).toBe(false);
    expect(head().querySelector("[data-ask]")).toBeNull();
    rowReads.length = 0;
    const shell = shellRenders.n;
    act(() => link.push({ push: "board-status", masterId: "m", status: status("Home landed; the gate runs on the merged tree.", 0) } as unknown as ServerPush));
    expect(head().querySelector("[data-status-words]")?.textContent).toBe("Home landed; the gate runs on the merged tree.");
    expect(head().querySelector("[data-status-age]")?.textContent).toBe("Updated just now");
    // No row drew it. The view reads the status once (the Updates leave the head's own update out): one render of the
    // shell, never one a row.
    expect(rowReads.filter(Boolean)).toEqual([]);
    expect(shellRenders.n).toBeLessThanOrEqual(shell + 1);
    act(() => link.push({ push: "board-status", masterId: "other", status: status("Not this board", 0) } as unknown as ServerPush));
    expect(head().querySelector("[data-status-words]")?.textContent).toBe("Home landed; the gate runs on the merged tree.");
  });

  it("says when the batch will be done, each row's finish under Done by and what has not started; a board-eta push moves them", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" }), meta({ id: "c-queued", title: "Search", status: "queued", createdAt: 2 })]);
    link.status = status("Home is half done.", 60_000);
    const t = Date.now();
    const eta = (minutes: number) => ({ at: t + minutes * 60_000, low: t + (minutes - 5) * 60_000, high: t + (minutes + 20) * 60_000, asOf: t, basis: { from: "history", samples: 40 } });
    link.digests.set("c-run", { eta: eta(40) });
    link.eta = {
      finish: eta(100),
      coming: [
        { kind: "step", id: "gate", title: "Gate", stepKind: "gate", eta: eta(45) },
        { kind: "planned", id: "p1", title: "Release notes", after: ["Search"], eta: eta(70) },
        { kind: "step", id: "release", title: "Release", stepKind: "release", eta: eta(100) },
      ],
    };
    renderView();
    await flush();
    const finish = () => head().querySelector<HTMLElement>("[data-finish]");
    const clockOf = (sel: string) => document.querySelector(`${sel} [data-clock]`)?.textContent;
    const said = (minutes: number) => `Done by ${dueClock(t + minutes * 60_000, Date.now())}`;
    // The batch's finish is a cell of the head: its quiet word ("Done about") over the clock, the two the head's old
    // phrase; the range and what it rests on its description. On time: nothing under the clock. No percent from this host.
    const cells = head().querySelector<HTMLElement>("[data-head-cells]")!;
    expect(cells.contains(finish())).toBe(true);
    expect([...finish()!.children].slice(0, 2).map((c) => c.textContent).join(" ")).toBe(`Done ${etaWords(t + 100 * 60_000, Date.now())}`);
    expect(finish()!.getAttribute("aria-description")).toBe(etaTitle(eta(100) as Parameters<typeof etaTitle>[0], Date.now()));
    expect(finish()!.querySelector("[data-finish-late]")).toBeNull();
    expect(cells.querySelector("[data-head-percent]")).toBeNull();
    // Beside the sentence, after it in reading order; the age stays under the sentence, out of the cells.
    expect(head().querySelector("[data-status-words]")!.compareDocumentPosition(cells) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cells.contains(head().querySelector("[data-status-age]"))).toBe(false);
    expect(head().querySelector("[data-no-finish]")).toBeNull();
    expect(document.querySelector("[data-group-header='working'] [data-group-times]")?.textContent).toBe("Done by");
    expect(document.querySelector("[data-group-header='waiting'] [data-group-times]")?.textContent).toBe("Done by");
    expect(clockOf("[data-menu-id='c-run']")).toBe(said(40));
    // The running gate is Working's own row: its clock is its finish, and it is not listed again as coming.
    expect(clockOf("[data-step='gate']")).toBe(said(45));
    // A waiting thread its host gave no time says none under the word.
    expect(clockOf("[data-menu-id='c-queued']")).toBe("");
    const coming = [...document.querySelectorAll("[data-coming]")];
    expect(coming.map((row) => [row.getAttribute("data-coming"), row.querySelector("[data-row-title]")?.textContent, row.querySelector("[data-row-status]")?.textContent, row.querySelector("[data-clock]")?.textContent])).toEqual([
      ["planned", "Release notes", "After Search", said(70)],
      ["step", "Release", "After the tests", said(100)],
    ]);
    // They stand under Waiting, after its thread.
    expect(document.querySelector("[data-menu-id='c-queued']")!.compareDocumentPosition(coming[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Another master's times change nothing; this one's losing its finish takes the head's away and keeps the rows.
    act(() => link.push({ push: "board-eta", masterId: "other", eta: { coming: [] } } as unknown as ServerPush));
    expect(finish()).not.toBeNull();
    act(() => link.push({ push: "board-eta", masterId: "m", eta: { coming: [{ kind: "planned", id: "p1", title: "Release notes", after: ["Search"] }] } } as unknown as ServerPush));
    expect(finish()).toBeNull();
    expect([...document.querySelectorAll("[data-coming]")].map((row) => row.querySelector("[data-clock]")?.textContent)).toEqual([""]);
    // Waiting has no finish under its word now: the word goes, and the queued row says how long again.
    expect(document.querySelector("[data-group-header='waiting'] [data-group-times]")).toBeNull();
    expect(document.querySelector("[data-group-header='working'] [data-group-times]")?.textContent).toBe("Done by");
  });

  it("the head's finish cell says how late the batch is under its clock, on the same edge", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Home is half done.", 60_000);
    const t = Date.now();
    link.eta = { finish: { at: t + 100 * 60_000, low: t, high: t + 200 * 60_000, asOf: t, slip: 25 * 60_000, basis: { from: "history", samples: 40 } }, coming: [] };
    renderView();
    await flush();
    const finish = head().querySelector<HTMLElement>("[data-head-cells] [data-finish]")!;
    expect(finish.hasAttribute("data-late")).toBe(true);
    expect(finish.lastElementChild?.getAttribute("data-finish-late")).not.toBeNull();
    expect(finish.querySelector("[data-finish-late]")?.textContent).toBe("25 min late");
  });

  it("with no finish and something holding the batch, the head says what holds it under the sentence and draws no cells; an expired finish draws neither", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Home is half done.", 60_000);
    link.eta = { heldBy: { title: "iPad layout", more: 0, why: "no-time" }, coming: [] };
    const view = renderView();
    await flush();
    expect(head().querySelector("[data-head-cells]")).toBeNull();
    const held = head().querySelector<HTMLElement>("[data-no-finish]")!;
    expect(held.textContent).toBe("No finish yet: iPad layout has no estimate");
    // Under the sentence, on the age's line, out of the sentence's own block.
    expect(head().querySelector("[data-status-words]")!.compareDocumentPosition(held) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing holds it and no finish: neither.
    view.unmount();
    link.eta = { coming: [] };
    const again = renderView();
    await flush();
    expect(head().querySelector("[data-head-cells]")).toBeNull();
    expect(head().querySelector("[data-no-finish]")).toBeNull();
    // A finish whose moment has passed, though something is named as holding: no cells, and no phrase either.
    again.unmount();
    const t = Date.now();
    link.eta = { finish: { at: t - 24 * 60 * 60_000, low: t - 25 * 60 * 60_000, high: t - 23 * 60 * 60_000, asOf: t - 26 * 60 * 60_000, basis: { from: "history", samples: 40 } }, heldBy: { title: "iPad layout", more: 0, why: "no-time" }, coming: [] };
    renderView();
    await flush();
    expect(head().querySelector("[data-head-cells]")).toBeNull();
    expect(head().querySelector("[data-finish]")).toBeNull();
    expect(head().querySelector("[data-no-finish]")).toBeNull();
  });

  it("says no finish and no Done by while the master's host is out of reach: every time it gave is from when it was last heard", async () => {
    access.held = "This Mac is not connected";
    onTestFinished(() => {
      access.held = null;
    });
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Home is half done.", 60_000);
    const t = Date.now();
    const eta = (minutes: number) => ({ at: t + minutes * 60_000, low: t, high: t + 2 * minutes * 60_000, asOf: t, basis: { from: "history", samples: 40 } });
    link.digests.set("c-run", { eta: eta(40) });
    link.eta = { finish: eta(100), coming: [{ kind: "planned", id: "p1", title: "Release notes", eta: eta(70) }] };
    renderView();
    await flush();
    expect(head().querySelector("[data-finish]")).toBeNull();
    expect(document.querySelector("[data-group-times]")).toBeNull();
    expect(document.querySelector("[data-menu-id='c-run'] [data-clock]")?.hasAttribute("data-due")).toBe(false);
    // What has not started is still listed, with no time.
    expect([...document.querySelectorAll("[data-coming]")].map((row) => [row.querySelector("[data-row-title]")?.textContent, row.querySelector("[data-clock]")?.textContent])).toEqual([["Release notes", ""]]);
  });

  it("holds no time across a new session of the link: none is shown until that session's own answer, and none from a host that then keeps none", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Home is half done.", 60_000);
    const t = Date.now();
    const eta = (minutes: number) => ({ at: t + minutes * 60_000, low: t, high: t + 2 * minutes * 60_000, asOf: t, basis: { from: "history", samples: 40 } });
    link.eta = { finish: eta(100), coming: [{ kind: "planned", id: "p1", title: "Release notes", eta: eta(70) }] };
    renderView();
    await flush();
    const finish = () => head().querySelector("[data-finish]");
    expect(finish()).not.toBeNull();
    // The link drops and opens again; the board's read is still out.
    let answer!: (value: unknown) => void;
    link.held.set("batch.board", new Promise((r) => (answer = r)));
    act(() => link.reopen());
    await flush();
    expect(finish()).toBeNull();
    expect(document.querySelector("[data-coming]")).toBeNull();
    // The host it came back to keeps no times: its answer has none, and none comes back.
    link.held.delete("batch.board");
    await act(async () => answer({ children: [], digests: {}, state: batch, status: link.status }));
    await flush();
    expect(finish()).toBeNull();
    expect(document.querySelector("[data-coming]")).toBeNull();
  });

  it("a limit that clears by itself says no time of its own under Done by: how long it has waited is no finish", async () => {
    const until = Date.now() + 2 * 3_600_000;
    const owed = { kind: "rate_limited", account: "Personal", summary: "Personal is out of Fable", cause: "", limit: { window: { model: "Fable" }, resetsAt: until, asOf: Date.now(), room: false, fallback: false }, resume: { made: 1, state: "owed" } } as SessionMeta["failure"];
    seed([meta({ id: "c-a", title: "Inbox swipe", model: "claude-fable-5-2", status: "error", canContinue: true, failure: owed, createdAt: 1 })]);
    link.digests.set("c-a", { since: Date.now() - 20 * 60_000, wait: { kind: "limit", until } });
    renderView();
    await flush();
    await flush();
    const limit = () => document.querySelector<HTMLElement>("[data-kind='limit']")!;
    expect(limit().querySelector("[data-clock]")?.textContent).toBe("20m");
    // The master names a thread it will start: Waiting's column is finish times now.
    const t = Date.now();
    act(() => link.push({ push: "board-eta", masterId: "m", eta: { coming: [{ kind: "planned", id: "p1", title: "Release notes", eta: { at: t + 3 * 3_600_000, low: t, high: t + 4 * 3_600_000, asOf: t, basis: { from: "estimates", samples: 0 } } }] } } as unknown as ServerPush));
    expect(document.querySelector("[data-group-header='waiting'] [data-group-times]")?.textContent).toBe("Done by");
    expect(limit().querySelector("[data-clock]")?.textContent).toBe("");
  });

  it("a master that has named the threads it will start has a board for them before the first one exists", async () => {
    settleSteps();
    seed([]);
    const t = Date.now();
    link.eta = { coming: [{ kind: "planned", id: "p1", title: "Release notes", after: [], eta: { at: t + 3_600_000, low: t, high: t + 2 * 3_600_000, asOf: t, basis: { from: "estimates", samples: 0 } } }] };
    renderView();
    await flush();
    expect(document.querySelector("[data-board]")).not.toBeNull();
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["waiting"]);
    expect([...document.querySelectorAll("[data-coming]")].map((row) => [row.querySelector("[data-row-title]")?.textContent, row.querySelector("[data-row-status]")?.textContent])).toEqual([["Release notes", "Not started"]]);
    // The plan is cleared: the master is its transcript alone again.
    act(() => link.push({ push: "board-eta", masterId: "m", eta: { coming: [] } } as unknown as ServerPush));
    expect(document.querySelector("[data-board]")).toBeNull();
  });

  it("draws no times from a host that keeps none: how long in every clock, no word over them, nothing coming", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Home is half done.", 60_000);
    renderView();
    await flush();
    expect(head().querySelector("[data-finish]")).toBeNull();
    expect(document.querySelector("[data-group-times]")).toBeNull();
    expect(document.querySelector("[data-coming]")).toBeNull();
    expect(document.querySelector("[data-menu-id='c-run'] [data-clock]")?.hasAttribute("data-due")).toBe(false);
  });

  it("says No status yet before the master has written one, with no age", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    renderView();
    await flush();
    expect(head().querySelector("[data-status-words]")?.textContent).toBe("No status yet");
    expect(head().querySelector("[data-status-age]")).toBeNull();
  });

  it("a status the batch has moved past reads stale, its age still quiet, and Ask sends the master ASK_STATUS as an order", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    // Written 30 minutes ago; a child moved 20 minutes ago (contract-batch.ts statusStale).
    link.status = status("Two landed.", 30 * 60_000, 20 * 60_000);
    renderView();
    await flush();
    expect(head().hasAttribute("data-stale")).toBe(true);
    const age = head().querySelector<HTMLElement>("[data-status-age]")!;
    expect(age.hasAttribute("data-stale")).toBe(true);
    expect(age.className).toContain("text-muted-foreground");
    expect(age.className).not.toContain("text-warning");
    fireEvent.click(within(head()).getByRole("button", { name: "Ask for an update" }));
    await flush();
    expect(link.calls.filter((c) => c.method === "queue.add").map((c) => c.params)).toEqual([{ sessionId: "m", text: ASK_STATUS, steer: true, order: true }]);
    expect(toasts).toEqual([]);
  });

  it("a host whose hello does not name queue.order (the schema before the order mark) gets no order: Ask sends nothing, says why and opens the chat", async () => {
    // The features a host listed before the order mark (886d05b19): its schema dropped `order` unread.
    orderHost.features = ["create.steps", "create.draft", "defaults.list", "rulesSync.plans", "rulesSync.review", "remote.ticket", "answer.parts", "ask", "rules.standing", "masters", "forward", "alsoSend", "forwardFiles", "queue.once"];
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Two landed.", 30 * 60_000, 20 * 60_000);
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    await flush();
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(true);
    fireEvent.click(within(head()).getByRole("button", { name: "Ask for an update" }));
    await flush();
    expect(link.calls.filter((c) => c.method === "queue.add")).toEqual([]);
    await waitFor(() => expect(toasts.map((t) => t.message)).toEqual(["Couldn't ask for an update"]));
    expect(toasts[0].description).toContain(ORDER_NEEDS_UPDATE.replace(/\.$/, ""));
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(false);
  });

  it("offers no Ask to a key that may not send to the master, stale or not", async () => {
    access.hello = { environmentId: "local", contract: 1, caps: ["read"], key: { id: "k" } };
    onTestFinished(() => {
      access.hello = null;
    });
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Two landed.", 30 * 60_000, 20 * 60_000);
    renderView();
    await flush();
    expect(head().hasAttribute("data-stale")).toBe(true);
    expect(head().querySelector("[data-ask]")).toBeNull();
  });

  /** The Updates section's rows, in order, by kind; its two folds as "more" and "earlier". */
  const accountKinds = () =>
    [...document.querySelectorAll<HTMLElement>("[data-account], [data-fold='unseen'], [data-fold='earlier']")].map((a) => a.getAttribute("data-account") ?? (a.getAttribute("data-fold") === "unseen" ? "more" : "earlier"));
  const updates = () => document.querySelector<HTMLElement>("[data-group-header='updates']");
  /** A night's account: the head's update, one unseen update, his message, a thread line, and one update he has seen. */
  function nightAccount() {
    const now = Date.now();
    const head = status("Home is half done.", 60_000);
    link.status = head;
    link.seen = { at: now - 30 * 60_000, lookedAt: now - 30 * 60_000 };
    link.timeline.set("head", {
      entries: [
        { kind: "status", at: head.at, text: head.line },
        { kind: "thread-status", at: now - 5 * 60_000, sessionId: "c-run", title: "Home", text: "Wiring the list" },
        { kind: "status", at: now - 10 * 60_000, text: "Search landed and the gate runs." },
        { kind: "message", at: now - 20 * 60_000, text: "Use Opus for the reviews", seq: 41 },
        { kind: "started", at: now - 25 * 60_000, sessionId: "c-run", title: "Home" },
        { kind: "status", at: now - 2 * 60 * 60_000, text: "Started three threads." },
      ],
      before: null,
    });
    return { head, newest: head.at, messageAt: now - 20 * 60_000, /** The two updates under the head's, by their times. */ updateAt: now - 10 * 60_000, oldestAt: now - 2 * 60 * 60_000 };
  }
  /** What the rule says of the night account's mark (30 minutes ago): its clock time, "yesterday" before it when a
   *  run just past midnight puts the mark on the day before. */
  const lastLooked = (): string => {
    const at = Date.now() - 30 * 60_000;
    return `You last looked ${new Date(at).toDateString() === new Date().toDateString() ? "" : "yesterday "}at ${clockTime(at)}`;
  };
  /** The kinds the account lists for entries at these times, with the day heading the list puts before the first
   *  entry of an earlier day (a run just past midnight puts one before an update of two hours ago). */
  const withDays = (entries: [string, number][]): string[] => {
    let day = new Date().toDateString();
    return entries.flatMap(([kind, at]) => {
      const d = new Date(at).toDateString();
      if (d === day) return [kind];
      day = d;
      return ["day", kind];
    });
  };
  /** Make the master's pane the one he attends: the focused pane, the window in front, him at the machine (feedSeen.ts). */
  async function attend() {
    commands.focusSignal.pane("local", "m");
    await act(async () => await Promise.resolve());
    onTestFinished(() => commands.focusSignal.left("m"));
    expect(commands.focusSignal.attended()).toBe("m");
  }

  it("reads batch.timeline once as the board shows and lists the master's updates under Updates, never the head's status or a thread starting; Earlier updates and Older page back", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const shown = status("Home is half done.", 60_000);
    link.status = shown;
    const t = Date.now() - 2 * 60_000;
    // His messages and the master's updates fill the first look, so it stops with a cursor for Older.
    const said = Array.from({ length: 20 }, (_, i) => ({ kind: "status", at: t - (i + 1) * 60_000, text: `Lane ${i} is done.` }));
    link.timeline.set("head", {
      entries: [{ kind: "status", at: shown.at, text: shown.line }, { kind: "message", at: t + 30_000, text: "Use Opus for the reviews" }, { kind: "started", at: t + 20_000, title: "Search screen" }, ...said],
      before: 500,
    });
    link.timeline.set(500, { entries: [{ kind: "status", at: t - 60 * 60_000, text: "Eight threads started." }], before: null });
    renderView();
    await flush();
    await flush();
    expect(timelineReads()).toEqual([{ masterId: "m" }]);
    // The rows stay: Updates is a section of the one list.
    expect(document.querySelector("[data-menu-id='c-run']")).toBeTruthy();
    expect(updates()).toBeTruthy();
    // No mark from the host (an older host): nothing reads unseen and there is no rule; the newest three updates are
    // listed as seen, his message between them, and the rest waits behind Earlier updates.
    expect(accountKinds()).toEqual(["you", "update", "update", "update", "earlier"]);
    expect(document.querySelector("[data-account='rule']")).toBeNull();
    expect(document.querySelector("[data-board-column='all'] [data-unseen]")).toBeNull();
    fireEvent.click(document.querySelector<HTMLElement>("[data-fold='earlier']")!);
    await flush();
    const list = document.querySelector<HTMLElement>("[data-board-column='all']")!;
    expect(list.textContent).toContain("Use Opus for the reviews");
    expect(list.textContent).toContain("Lane 0 is done.");
    // The head says the current status; the section does not say it again. A thread starting is not a line.
    expect([...list.querySelectorAll("[data-account='update']")].some((u) => u.textContent?.includes("Home is half done"))).toBe(false);
    expect(list.textContent).not.toContain("Search screen");
    fireEvent.click(list.querySelector<HTMLElement>("[data-account='older']")!);
    await flush();
    await flush();
    expect(timelineReads()).toEqual([{ masterId: "m" }, { masterId: "m", before: 500 }]);
    expect(list.textContent).toContain("Eight threads started.");
    expect(list.querySelector("[data-account='older']")).toBeNull();
  });

  // A layout's frame through the port, as One Docket binds its page at load (oneDocket/features/master/faces.tsx; the
  // page itself is proved in MasterPage.dom.test.tsx): the actions, the board, and the transcript only while its face is
  // in front (the fold, or a press that asks for the transcript).
  function StubPage({ actions, board, foot, transcript, toTranscript }: MasterPageProps) {
    const [open, setOpen] = useState(false);
    return (
      <div data-test-page>
        <div>{actions}</div>
        <button type="button" onClick={() => setOpen((o) => !o)}>
          Faces
        </button>
        {board}
        {foot("board")}
        {open || toTranscript > 0 ? transcript : null}
      </div>
    );
  }
  const onOneDocket = () => {
    masterFacesPort.faces = { Page: StubPage, RunPlan: () => <div data-test-run-plan /> };
    onTestFinished(() => void (masterFacesPort.faces = null));
    onTestFinished(() => {
      localStorage.removeItem(WORK_LOG_KEY);
      resetWorkLog();
    });
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const shown = status("Home is half done.", 60_000);
    link.status = shown;
    link.timeline.set("head", {
      entries: [
        { kind: "status", at: shown.at, text: shown.line },
        { kind: "said", at: shown.at - 60_000, text: "Two threads landed; the third waits on review.", seq: 12 },
        { kind: "asked", at: shown.at - 120_000, text: "Which look?", requestId: "q1", seq: 9 },
      ],
      before: null,
    } as never);
    return (session: Session = master) =>
      render(
        <SessionActionsContext.Provider value={actions}>
          <MasterView
            {...props}
            session={session}
            renderSlots={() => ({ transcript: <div data-testid="master-transcript" />, strip: null, composer: <textarea data-composer-input aria-label="Master's message" /> })}
          />
        </SessionActionsContext.Provider>,
      );
  };
  const logReads = () => link.calls.filter((c) => c.method === "batch.log").length;
  const column = () => document.querySelector<HTMLElement>("[data-board-column='all']")!;

  it("on One Docket's page reads the work log under Work log, with the master's transcript beside the board only while its face is in front", async () => {
    const view = onOneDocket();
    view();
    await flush();
    await flush();
    expect(link.calls.filter((c) => c.method === "batch.log").map((c) => c.params)).toEqual([{ masterId: "m" }]);
    expect(timelineReads()).toEqual([]);
    expect(column().textContent).toContain("Work log");
    expect(column().querySelector("[data-line='said']")?.textContent).toContain("Two threads landed; the third waits on review.");
    expect(column().querySelector("[data-line='asked']")?.textContent).toContain("Asked you");
    expect(document.querySelector("[data-test-run-plan]")).toBeTruthy();
    // The field docks under the board; the transcript is not mounted while its face is folded away.
    expect(screen.getByRole("textbox", { name: "Master's message" })).toBeTruthy();
    expect(screen.queryByTestId("master-transcript")).toBeNull();
    // The board's old fold is gone: the page's faces open the transcript beside the board, which stays.
    expect(screen.queryByRole("button", { name: "Transcript" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Faces" }));
    await flush();
    expect(screen.getByTestId("master-transcript")).toBeTruthy();
    expect(column()).toBeTruthy();
    // The heading's Hide is the log's one control: none in the header, and the ⋯ menu leaves Hide updates out (boardActions.test.ts).
    expect(screen.queryByRole("button", { name: "Work log" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hide work log" }).closest("[data-group-header='updates']")).toBeTruthy();
  });

  it("on One Docket's page a line of the log that asks for the master's transcript brings its face forward", async () => {
    onTestFinished(() => void takeTranscriptJump("m"));
    const view = onOneDocket();
    view();
    await flush();
    await flush();
    expect(screen.queryByTestId("master-transcript")).toBeNull();
    const asked = column().querySelector<HTMLElement>("[data-line='asked']")!;
    fireEvent.click(asked.closest("button") ?? asked.querySelector("button")!);
    await flush();
    expect(screen.getByTestId("master-transcript")).toBeTruthy();
    expect(pendingTranscriptJump("m")).toEqual({ sessionId: "m", seq: 9 });
    expect(column()).toBeTruthy();
  });

  it("on One Docket's page hides the work log from its own heading and shows it from the line in its place: the section is gone, its reads stop, and the choice outlasts the page", async () => {
    const view = onOneDocket();
    view();
    await flush();
    await flush();
    expect(logReads()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Hide work log" }));
    await flush();
    await settle(50);
    // One line where the heading stood, and nothing of the log; the focus goes from the press to the one that undoes it.
    const back = () => screen.getByRole("button", { name: "Show work log" });
    expect(document.activeElement).toBe(back());
    expect(screen.queryByRole("button", { name: "Hide work log" })).toBeNull();
    expect([...column().querySelectorAll("[data-account]")].map((el) => el.getAttribute("data-account"))).toEqual(["hidden"]);
    expect(localStorage.getItem(WORK_LOG_KEY)).toBe("false");
    // The batch moves: the log would be read again after its settle, and is not.
    act(() => link.push({ push: "board-status", masterId: "m", status: status("Home landed.", 0) } as unknown as ServerPush));
    await settle(600);
    expect(logReads()).toBe(1);
    // The board's head still says the master's status.
    expect(head().querySelector("[data-status-words]")?.textContent).toBe("Home landed.");
    // A new page, as after a restart: hidden from its first frame, read nothing.
    cleanup();
    link.calls = [];
    view();
    await flush();
    await flush();
    expect(logReads()).toBe(0);
    expect([...column().querySelectorAll("[data-account]")].map((el) => el.getAttribute("data-account"))).toEqual(["hidden"]);
    // A second master's page holds the same choice: its board alone, its log never read.
    cleanup();
    view({ ...master, id: "m2" } as Session);
    await flush();
    await flush();
    expect(column()).toBeTruthy();
    expect([...column().querySelectorAll("[data-account]")].map((el) => el.getAttribute("data-account"))).toEqual(["hidden"]);
    expect(back()).toBeTruthy();
    expect(logReads()).toBe(0);
    cleanup();
    view();
    await flush();
    await flush();
    // Shown again, it reads at once.
    fireEvent.click(back());
    await flush();
    await flush();
    expect(logReads()).toBe(1);
    expect(screen.getByRole("button", { name: "Hide work log" })).toBeTruthy();
    // Shown, the same move is read.
    act(() => link.push({ push: "board-status", masterId: "m", status: status("Home is in review.", 0) } as unknown as ServerPush));
    await settle(600);
    expect(logReads()).toBe(2);
  });

  it("on One Docket's page counts his looks while the work log is hidden: the board's seen mark keeps moving", async () => {
    const view = onOneDocket();
    const seenCalls = () => link.calls.filter((c) => c.method === "batch.seen").length;
    await attend();
    link.seen = { at: 0, lookedAt: 0 };
    act(() => setWorkLogShown(false));
    // A look of more than the dwell at the board alone is told to the host as he leaves.
    view();
    await flush();
    await settle(1_600);
    fireEvent.pointerMove(document.body);
    cleanup();
    await flush();
    expect(seenCalls()).toBeGreaterThan(0);
  });

  it("the timeline is read again once the batch moves, after its settle, and never for a step's log line", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Home is half done.", 60_000);
    renderView();
    await flush();
    expect(timelineReads()).toHaveLength(1);
    // A log line moves nothing the timeline says.
    act(() =>
      link.push({ push: "batch-delta", state: { ...batch, steps: batch.steps.map((s) => (s.id === "gate" ? { ...s, log: { from: 2, lines: ["vitest: file 4"] } } : s)) } } as unknown as ServerPush),
    );
    await settle(500);
    expect(timelineReads()).toHaveLength(1);
    // A new status does, once it has settled (400 ms), as one read.
    act(() => link.push({ push: "board-status", masterId: "m", status: status("Home landed.", 0) } as unknown as ServerPush));
    await settle(100);
    expect(timelineReads()).toHaveLength(1);
    await settle(450);
    expect(timelineReads()).toEqual([{ masterId: "m" }, { masterId: "m" }]);
    // And a step changing state.
    act(() => link.push({ push: "batch", state: { ...batch, steps: SETTLED_STEPS } } as unknown as ServerPush));
    await settle(550);
    expect(timelineReads()).toHaveLength(3);
  });

  it("a thread line opens its thread where a row would, when the board lists it", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.seen = { at: Date.now() - 10 * 60_000, lookedAt: Date.now() - 10 * 60_000 };
    // One update he has seen, so the section is there; the line came after it.
    link.timeline.set("head", { entries: [{ kind: "errored", at: Date.now() - 60_000, title: "Home", text: "Usage cap", sessionId: "c-run" }, { kind: "status", at: Date.now() - 20 * 60_000, text: "Home started." }], before: null });
    renderView();
    await flush();
    await flush();
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    const fact = document.querySelector<HTMLElement>("[data-account='said'][data-mark='failed']")!;
    expect(fact.textContent).toContain("Home failed: Usage cap");
    expect(fact.tagName).toBe("BUTTON");
    fireEvent.click(fact);
    await flush();
    expect(document.querySelector("[data-child-pane='c-run']")).toBeTruthy();
  });

  it("a line about a thread the board does not list is plain text, and the board folded and shown again draws what its store held at once", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.seen = { at: Date.now() - 10 * 60_000, lookedAt: Date.now() - 10 * 60_000 };
    link.timeline.set("head", { entries: [{ kind: "landed", at: Date.now() - 60_000, title: "Archived work", sessionId: "c-gone" }, { kind: "status", at: Date.now() - 20 * 60_000, text: "Home started." }], before: null });
    renderWithComposer();
    await flush();
    await flush();
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    const fact = () => document.querySelector<HTMLElement>("[data-account='said']");
    expect(fact()!.textContent).toContain("Archived work is done and merged");
    expect(fact()!.tagName).not.toBe("BUTTON");
    const reads = timelineReads().length;
    fireEvent.click(within(document.querySelector<HTMLElement>("[data-view-header]")!).getByRole("button", { name: "Board" }));
    await flush();
    expect(fact()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Show the board\./ }));
    // No bones and no wait: the store kept its page, and the lines he asked for are still shown.
    expect(fact()!.textContent).toContain("Archived work");
    await flush();
    expect(timelineReads().length).toBe(reads + 1);
  });

  it("a board 1440px wide is one column, above each other: the head, Needs you, Updates, Working, Waiting, Landed, on a centred measure", async () => {
    // jsdom has no layout: the shell and the board column (the head's parent) read as wide as asked.
    shell.width = 1440;
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.querySelector(":scope > [data-status-head]") ? 1440 : 0;
    });
    onTestFinished(() => width.mockRestore());
    seed([
      meta({ id: "c-ask", title: "Live Activity", status: "waiting", createdAt: 1 }),
      meta({ id: "c-run", title: "Home", status: "running", createdAt: 2 }),
      meta({ id: "c-queued", title: "Search", status: "queued", createdAt: 3, after: "c-run" }),
      meta({ id: "c-done", title: "Design foundations", status: "idle", createdAt: 4, updatedAt: LANDED_AT }),
    ]);
    nightAccount();
    renderView();
    await flush();
    await flush();
    // No second column, at any width: one list, named "all".
    expect(document.querySelector("[data-board-column='his']")).toBeNull();
    expect(document.querySelector("[data-board-column='work']")).toBeNull();
    const columns = [...document.querySelectorAll<HTMLElement>("[data-board-column]")];
    expect(columns.map((c) => c.getAttribute("data-board-column"))).toEqual(["all"]);
    expect(document.querySelectorAll("[data-board-scroller]")).toHaveLength(1);
    // The head stands above the list, and the sections follow one another down it.
    const list = columns[0]!;
    expect(head().compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...list.querySelectorAll("[data-group-header]")].map((h) => h.getAttribute("data-group-header"))).toEqual(["needs", "updates", "working", "waiting", "landed"]);
    const at = (el: Element | null) => [...list.querySelectorAll("[data-item-key]")].findIndex((item) => item === el || item.contains(el));
    const order = [list.querySelector("[data-menu-id='c-ask']"), list.querySelector("[data-account='update']"), list.querySelector("[data-menu-id='c-run']"), list.querySelector("[data-menu-id='c-queued']"), list.querySelector("[data-menu-id='c-done']")].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // A very wide pane gives the column a measure, centred, and the head's words keep the same one.
    const pane = list.querySelector<HTMLElement>("[data-board-pane]")!;
    expect(pane.className.split(/\s+/)).toEqual(expect.arrayContaining(BOARD_MEASURE_CLASS.split(" ")));
    expect(pane.className.split(/\s+/)).toEqual(expect.arrayContaining(["mx-auto", "max-w-[1120px]"]));
    expect(head().querySelector(".mx-auto.max-w-\\[1104px\\]")?.querySelector("[data-status-words]")).toBeTruthy();
  });

  it("a narrow board is one list with Updates between Needs you and Working", async () => {
    seed([meta({ id: "c-ask", title: "Live Activity", status: "waiting", createdAt: 1 }), meta({ id: "c-run", title: "Home", status: "running", createdAt: 2 })]);
    nightAccount();
    renderView();
    await flush();
    await flush();
    expect(document.querySelector("[data-board-column='his']")).toBeNull();
    const list = document.querySelector<HTMLElement>("[data-board-column='all']")!;
    expect([...list.querySelectorAll("[data-group-header]")].map((h) => h.getAttribute("data-group-header"))).toEqual(["needs", "updates", "working"]);
  });

  it("lists the unseen updates and his message above the rule, what he has seen behind Earlier updates, and the head's update unseen too", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    nightAccount();
    renderView();
    await flush();
    await flush();
    expect(updates()).toBeTruthy();
    expect(accountKinds()).toEqual(["update", "you", "rule", "earlier"]);
    const unseen = document.querySelector<HTMLElement>("[data-account='update']")!;
    expect(unseen.textContent).toContain("Search landed and the gate runs.");
    expect(unseen.hasAttribute("data-unseen")).toBe(true);
    expect(document.querySelector("[data-account='rule']")?.textContent).toContain(lastLooked());
    // The head's own update is newer than his mark: it reads unseen in the head, and is not listed again.
    expect(head().querySelector("[data-status-words]")?.hasAttribute("data-unseen")).toBe(true);
    expect(document.querySelector("[data-board-column='all']")!.textContent).not.toContain("Started three threads.");
    expect(document.querySelector("[data-account='said']")).toBeNull();
  });

  it("the Thread lines toggle puts the threads' lines in their place in time, and a second press takes them away", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    nightAccount();
    renderView();
    await flush();
    await flush();
    const press = () => document.querySelector<HTMLElement>("[data-thread-lines]")!;
    expect(press().getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(press());
    expect(press().getAttribute("aria-pressed")).toBe("true");
    // Newest first: Home's line (5 min ago) above the update (10 min ago).
    expect(accountKinds()).toEqual(["said", "update", "you", "rule", "earlier"]);
    // Who said it in a column of its own, then the words.
    const said = document.querySelector<HTMLElement>("[data-account='said']")!;
    expect(said.querySelector("[data-said-who]")?.textContent).toBe("Home");
    expect(said.querySelector("[data-said-text]")?.textContent).toBe("Wiring the list");
    expect(said.querySelector("[data-said-who]")!.compareDocumentPosition(said.querySelector("[data-said-text]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // His own message the same way: "You", then his words.
    const you = document.querySelector<HTMLElement>("[data-account='you']")!;
    expect(you.querySelector("[data-said-who]")?.textContent).toBe("You");
    expect(you.querySelector("[data-said-text]")?.textContent).toBe("Use Opus for the reviews");
    fireEvent.click(press());
    expect(press().getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector("[data-account='said']")).toBeNull();
  });

  it("Batch actions hides the whole Updates list and restores it with its filters", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    nightAccount();
    onTestFinished(() => localStorage.removeItem("docket.boardNoUpdates"));
    const toggle = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name }));
    };
    renderView();
    await flush();
    await flush();
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    const before = accountKinds();
    expect(before).toContain("said");
    toggle("Hide updates");
    await flush();
    expect(updates()).toBeNull();
    expect(accountKinds()).toEqual([]);
    expect(document.querySelector("[data-show-unseen]")).toBeNull();
    expect(head().textContent).toContain("Home is half done.");
    expect(document.querySelector("[data-group-header='working']")).toBeTruthy();
    toggle("Show updates");
    await flush();
    expect(updates()).toBeTruthy();
    expect(accountKinds()).toEqual(before);
  });

  it("the Updates heading holds two toggles, Show thread lines then Show my messages, each ruling its own thing; his messages hidden, the choice outlives the app's memory", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    nightAccount();
    onTestFinished(() => localStorage.removeItem("docket.boardNoMessages"));
    const view = renderView();
    await flush();
    await flush();
    const lines = () => document.querySelector<HTMLElement>("[data-thread-lines]")!;
    const mine = () => document.querySelector<HTMLElement>("[data-my-messages]")!;
    // Both in the heading, in that order, as presses that say whether they are on; no menu behind a ⋯.
    expect(updates()!.contains(lines())).toBe(true);
    expect(updates()!.contains(mine())).toBe(true);
    expect(lines().compareDocumentPosition(mine()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mine().textContent).toBe("Show my messages");
    expect(document.querySelector("[data-updates-menu]")).toBeNull();
    expect(within(updates()!).queryByRole("button", { name: "Updates options" })).toBeNull();
    // A board starts with his messages listed and the threads' lines folded.
    expect(mine().getAttribute("aria-pressed")).toBe("true");
    expect(lines().getAttribute("aria-pressed")).toBe("false");
    expect(accountKinds()).toEqual(["update", "you", "rule", "earlier"]);
    fireEvent.click(mine());
    await flush();
    // The update, the rule and the fold stand as they did; his message is no row, and nothing says one is hidden.
    // The threads' lines are untouched by it.
    expect(mine().getAttribute("aria-pressed")).toBe("false");
    expect(lines().getAttribute("aria-pressed")).toBe("false");
    expect(accountKinds()).toEqual(["update", "rule", "earlier"]);
    expect(document.querySelector("[data-account='rule']")?.textContent).toContain(lastLooked());
    expect(updates()!.textContent).not.toMatch(/hidden|\d/);
    expect(JSON.parse(localStorage.getItem("docket.boardNoMessages") ?? "null")).toEqual(["m"]);
    // The threads' lines are their own press: on, they come with his messages still hidden; off, they go again.
    fireEvent.click(lines());
    expect(lines().getAttribute("aria-pressed")).toBe("true");
    expect(mine().getAttribute("aria-pressed")).toBe("false");
    expect(accountKinds()).toEqual(["said", "update", "rule", "earlier"]);
    fireEvent.click(lines());
    expect(accountKinds()).toEqual(["update", "rule", "earlier"]);
    // A relaunch: the board opens with them hidden still.
    view.unmount();
    resetBoardViews();
    renderView();
    await flush();
    await flush();
    expect(mine().getAttribute("aria-pressed")).toBe("false");
    expect(accountKinds()).toEqual(["update", "rule", "earlier"]);
    fireEvent.click(mine());
    await flush();
    expect(mine().getAttribute("aria-pressed")).toBe("true");
    expect(accountKinds()).toEqual(["update", "you", "rule", "earlier"]);
    expect(localStorage.getItem("docket.boardNoMessages")).toBeNull();
    // With his messages listed, the threads' lines still come and go by their own press alone.
    fireEvent.click(lines());
    expect(accountKinds()).toEqual(["said", "update", "you", "rule", "earlier"]);
    expect(mine().getAttribute("aria-pressed")).toBe("true");
  });

  /** `batch.seen` answered by hand. */
  function holdSeen() {
    let answer: (seen: { at: number; lookedAt: number }) => void = () => {};
    let refuse: (err: Error) => void = () => {};
    link.held.set("batch.seen", new Promise((resolve, reject) => ((answer = resolve), (refuse = reject))));
    return { answer: (seen: { at: number; lookedAt: number }) => act(async () => answer(seen)), refuse: (why: string) => act(async () => refuse(new Error(why))) };
  }
  const seenCalls = () => link.calls.filter((c) => c.method === "batch.seen").map((c) => c.params);

  it("Mark seen tells the master's host the newest update's time; the split stays until the host answers, then goes", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const { newest, updateAt, messageAt, oldestAt } = nightAccount();
    const host = holdSeen();
    renderView();
    await flush();
    await flush();
    const press = document.querySelector<HTMLButtonElement>("[data-mark-seen]")!;
    fireEvent.click(press);
    expect(seenCalls()).toEqual([{ masterId: "m", at: newest }]);
    // Not before the host has answered: the rule, its busy press and the unseen weight stay.
    await flush();
    expect(document.querySelector("[data-account='rule']")).toBeTruthy();
    expect(press.getAttribute("aria-busy")).toBe("true");
    expect(document.querySelector("[data-account='update'][data-unseen]")).toBeTruthy();
    expect(head().querySelector("[data-status-words]")?.hasAttribute("data-unseen")).toBe(true);
    await host.answer({ at: newest, lookedAt: Date.now() });
    await flush();
    expect(document.querySelector("[data-account='rule']")).toBeNull();
    expect(document.querySelector("[data-unseen]")).toBeNull();
    // What he has now seen stays in view: two updates and his message, no fold.
    expect(accountKinds()).toEqual(withDays([["update", updateAt], ["you", messageAt], ["update", oldestAt]]));
    // The press left with the rule: the keyboard goes to the section's own press, there being no Earlier updates.
    await settle(50);
    expect(document.activeElement).toBe(document.querySelector("[data-thread-lines]"));
  });

  it("after Mark seen the keyboard goes to Earlier updates when there is one", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const { newest } = nightAccount();
    // Four updates he had seen: the oldest waits behind the fold once nothing is unseen.
    const page = link.timeline.get("head")!;
    page.entries.push(...[3, 4, 5].map((h) => ({ kind: "status", at: Date.now() - h * 60 * 60_000, text: `Seen ${h} hours ago.` })));
    renderView();
    await flush();
    await flush();
    fireEvent.click(document.querySelector<HTMLElement>("[data-mark-seen]")!);
    await flush();
    expect(seenCalls()).toEqual([{ masterId: "m", at: newest }]);
    expect(document.querySelector("[data-account='rule']")).toBeNull();
    await settle(50);
    expect(document.activeElement).toBe(document.querySelector("[data-fold='earlier']"));
  });

  it("a Mark seen the host refuses leaves the split and its press, and says so", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    nightAccount();
    const host = holdSeen();
    renderView();
    await flush();
    await flush();
    fireEvent.click(document.querySelector<HTMLElement>("[data-mark-seen]")!);
    await host.refuse("The master's host is not connected");
    await flush();
    expect(accountKinds()).toEqual(["update", "you", "rule", "earlier"]);
    const press = document.querySelector<HTMLButtonElement>("[data-mark-seen]")!;
    expect(press.disabled).toBe(false);
    await waitFor(() => expect(toasts.map((t) => t.message)).toEqual(["Couldn't mark the updates seen"]));
  });

  // R2-S3: the head's update alone unseen and nothing else to list: the head says it is new, and there is no Updates
  // section, no rule over nothing.
  it("with only the head's update unseen and nothing else to list, draws no Updates section: the head says it is new", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const head = status("Home is half done.", 60_000);
    link.status = head;
    link.seen = { at: head.at - 60_000, lookedAt: head.at - 60_000 };
    link.timeline.set("head", { entries: [{ kind: "status", at: head.at, text: head.line }], before: null });
    renderView();
    await flush();
    await flush();
    expect(updates()).toBeNull();
    expect(document.querySelector("[data-account='rule']")).toBeNull();
    expect(document.querySelector("[data-status-words]")?.hasAttribute("data-unseen")).toBe(true);
  });

  /** A night with eight of the master's updates unseen besides the head's: the oldest three fold behind "3 more". */
  function longNight() {
    const now = Date.now();
    const head = status("Home is half done.", 60_000);
    link.status = head;
    link.seen = { at: now - 60 * 60_000, lookedAt: now - 60 * 60_000 };
    const updatesOf = Array.from({ length: 8 }, (_, i) => ({ kind: "status", at: now - (5 + i) * 60_000, text: `Update ${String(i)}.` }));
    link.timeline.set("head", { entries: [{ kind: "status", at: head.at, text: head.line }, ...updatesOf, { kind: "status", at: now - 2 * 60 * 60_000, text: "Started three threads." }], before: null });
    return { head, now };
  }
  const showUnseen = () => document.querySelector<HTMLElement>("[data-status-head] [data-show-unseen]");

  it("the head offers Show unseen while more than its own update is unseen; the press opens N more and lands on the oldest unseen update", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    longNight();
    renderView();
    await flush();
    await flush();
    expect(document.querySelector("[data-fold='unseen']")?.getAttribute("aria-expanded")).toBe("false");
    // jsdom has no IntersectionObserver that answers: the rule is never in sight, so the press shows.
    expect(showUnseen()?.textContent).toBe("Show unseen");
    fireEvent.click(showUnseen()!);
    await settle(50);
    expect(document.querySelector("[data-fold='unseen']")?.getAttribute("aria-expanded")).toBe("true");
    // The oldest of the eight, the last unseen row above the rule.
    const unseenRows = [...document.querySelectorAll<HTMLElement>("[data-account='update'][data-unseen]")];
    expect(unseenRows).toHaveLength(8);
    expect(document.activeElement).toBe(unseenRows.at(-1));
    expect(document.activeElement?.textContent).toContain("Update 7.");
  });

  /** The window's clock, moved on by hand: a visit's gap is read from Date.now. */
  function clock() {
    const real = Date.now.bind(Date);
    let ahead = 0;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => real() + ahead);
    onTestFinished(() => spy.mockRestore());
    return { forward: (ms: number) => void (ahead += ms) };
  }
  /** He leaves the master's pane, and comes back after `away` ms. */
  async function awayFor(time: ReturnType<typeof clock>, away: number) {
    await act(async () => {
      commands.focusSignal.left("m");
      await Promise.resolve();
    });
    await flush();
    time.forward(away);
    await act(async () => {
      commands.focusSignal.pane("local", "m");
      await Promise.resolve();
    });
    await flush();
  }
  const unseenListed = () => document.querySelectorAll("[data-account='update'][data-unseen]").length;

  it("a new visit after he was away past the gap closes N more and Earlier updates, and keeps the thread lines on", async () => {
    const time = clock();
    await attend();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    longNight();
    renderView();
    await flush();
    await flush();
    expect(unseenListed()).toBe(5);
    fireEvent.click(document.querySelector<HTMLElement>("[data-fold='unseen']")!);
    fireEvent.click(document.querySelector<HTMLElement>("[data-fold='earlier']")!);
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    expect(unseenListed()).toBe(8);
    await awayFor(time, VISIT_GAP_MS + 1_000);
    // Back after the gap: a new visit, its folds closed, five rows listed again.
    expect(document.querySelector("[data-fold='unseen']")?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-fold='earlier']")?.getAttribute("aria-expanded")).toBe("false");
    expect(unseenListed()).toBe(5);
    expect(document.querySelector("[data-thread-lines]")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("a return inside the gap is the same visit: the folds he opened stay open", async () => {
    const time = clock();
    await attend();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    longNight();
    renderView();
    await flush();
    await flush();
    fireEvent.click(document.querySelector<HTMLElement>("[data-fold='unseen']")!);
    expect(unseenListed()).toBe(8);
    await awayFor(time, VISIT_GAP_MS - 10_000);
    expect(document.querySelector("[data-fold='unseen']")?.getAttribute("aria-expanded")).toBe("true");
    expect(unseenListed()).toBe(8);
  });

  it("a key that may only read has Show unseen too, and it lands on the oldest unseen update", async () => {
    access.hello = { environmentId: "local", contract: 1, caps: ["read"], key: { id: "k" } };
    onTestFinished(() => {
      access.hello = null;
    });
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    longNight();
    renderView();
    await flush();
    await flush();
    expect(document.querySelector("[data-mark-seen]")).toBeNull();
    fireEvent.click(showUnseen()!);
    await settle(50);
    expect(document.activeElement).toBe([...document.querySelectorAll("[data-account='update'][data-unseen]")].at(-1));
  });

  it("with the rule in sight, Show unseen stays while some unseen is folded, and goes once nothing is", async () => {
    // An observer that says every watched element is wholly in view: the rule is in sight.
    class InView {
      constructor(private readonly tell: IntersectionObserverCallback) {}
      observe(el: Element) {
        queueMicrotask(() => this.tell([{ target: el, isIntersecting: true, intersectionRatio: 1 } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver));
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", InView);
    onTestFinished(() => void vi.unstubAllGlobals());
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    longNight();
    renderView();
    await flush();
    await flush();
    // The rule is in sight, but three updates are behind a closed N more.
    expect(showUnseen()).toBeTruthy();
    fireEvent.click(document.querySelector<HTMLElement>("[data-fold='unseen']")!);
    await flush();
    // Nothing folded and the rule in sight: no press.
    expect(showUnseen()).toBeNull();
  });

  it("with older unseen updates still on the host, Show unseen lands on Load older updates", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const now = Date.now();
    const head = status("Home is half done.", 60_000);
    link.status = head;
    link.seen = { at: now - 5 * 60 * 60_000, lookedAt: now - 5 * 60 * 60_000 };
    // Every page held is newer than his mark, and the host never gets there: the unseen side ends in a press.
    link.timeline.set("head", { entries: [{ kind: "status", at: head.at, text: head.line }, { kind: "status", at: now - 10 * 60_000, text: "Search is done." }], before: 500 });
    link.timeline.set(500, { entries: [], before: 500 });
    renderView();
    await flush();
    await flush();
    const older = document.querySelector<HTMLElement>("[data-account='older'][data-unseen]");
    expect(older?.textContent).toBe("Load older updates");
    fireEvent.click(showUnseen()!);
    await settle(50);
    expect(document.activeElement).toBe(document.querySelector("[data-account='older'][data-unseen]"));
  });

  it("a master the host says has run a batch, with no status: the head says No status yet and offers Show unseen, which lands on the oldest unseen row", async () => {
    const was = { landed: batch.landed, steps: batch.steps, finishedAt: batch.finishedAt };
    onTestFinished(() => void Object.assign(batch, was));
    batch.landed = [];
    batch.finishedAt = null;
    batch.steps = RUNNING_STEPS.map((step) => ({ ...step, status: "pending", startedAt: undefined, endedAt: undefined })) as BatchState["steps"];
    const now = Date.now();
    link.past = true;
    link.seen = { at: now - 60 * 60_000, lookedAt: now - 60 * 60_000 };
    // Eight updates he has not seen: the oldest three behind "3 more".
    link.timeline.set("head", { entries: Array.from({ length: 8 }, (_, i) => ({ kind: "status", at: now - (5 + i) * 60_000, text: `Update ${String(i)}.` })), before: null });
    seed([]);
    renderView();
    await flush();
    await flush();
    expect(head().querySelector("[data-status-words]")?.textContent).toBe("No status yet");
    expect(head().querySelector("[data-status-age]")).toBeNull();
    expect(showUnseen()?.textContent).toBe("Show unseen");
    fireEvent.click(showUnseen()!);
    await settle(50);
    const unseenRows = [...document.querySelectorAll<HTMLElement>("[data-account='update'][data-unseen]")];
    expect(unseenRows).toHaveLength(8);
    expect(document.activeElement).toBe(unseenRows.at(-1));
    expect(document.activeElement?.textContent).toContain("Update 7.");
  });

  it("with every update held seen but the pages short of his mark, the loader and the rule are drawn and Show unseen lands on the loader", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const now = Date.now();
    const shown = status("Home is half done.", 60_000);
    link.status = shown;
    const held = [{ kind: "status", at: shown.at, text: shown.line }, ...[10, 20, 30].map((m) => ({ kind: "status", at: now - m * 60_000, text: `Read ${String(m)} min ago.` }))];
    // His mark is five hours back; every update held is newer and was read one by one.
    link.seen = { at: now - 5 * 60 * 60_000, lookedAt: now - 5 * 60_000, also: held.map((e) => e.at).sort((a, b) => a - b) };
    // The host never gets back to the mark: each older page is empty and points at itself.
    link.timeline.set("head", { entries: held, before: 500 });
    link.timeline.set(500, { entries: [], before: 500 });
    renderView();
    await flush();
    await flush();
    // Nothing held reads unseen, the head's update included.
    expect(document.querySelector("[data-account='update'][data-unseen], [data-status-words][data-unseen]")).toBeNull();
    expect(accountKinds()).toEqual(["older", "rule", "earlier"]);
    expect(document.querySelector("[data-account='older']")?.textContent).toBe("Load older updates");
    // No time is claimed while the oldest unseen one is unknown, and the fold holds what was seen.
    expect(document.querySelector("[data-account='rule']")?.textContent).not.toContain("You last looked");
    expect(document.querySelector("[data-fold='earlier']")?.textContent).toBe("Seen updates");
    expect(showUnseen()?.textContent).toBe("Show unseen");
    fireEvent.click(showUnseen()!);
    await settle(50);
    expect(document.activeElement).toBe(document.querySelector("[data-account='older']"));
  });

  it("the head offers no Show unseen when only its own update is unseen, or nothing is", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const { head } = nightAccount();
    // His mark between the unseen update and the head's: only the head's is new.
    link.seen = { at: head.at - 60_000, lookedAt: head.at - 60_000 };
    const one = renderView();
    await flush();
    await flush();
    expect(head && document.querySelector("[data-status-head] [data-status-words]")?.hasAttribute("data-unseen")).toBe(true);
    expect(showUnseen()).toBeNull();
    one.unmount();
    link.seen = { at: head.at, lookedAt: Date.now() };
    renderView();
    await flush();
    await flush();
    expect(document.querySelector("[data-unseen]")).toBeNull();
    expect(showUnseen()).toBeNull();
  });

  it("the Thread lines press opens N more when the newest line the threads wrote is behind it", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const { now } = longNight();
    // One line, among the three folded updates.
    link.timeline.get("head")!.entries.push({ kind: "thread-status", at: now - 11 * 60_000 + 30_000, sessionId: "c-run", title: "Home", text: "Wiring the list" });
    renderView();
    await flush();
    await flush();
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    expect(document.querySelector("[data-fold='unseen']")?.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector("[data-account='said']")?.textContent).toContain("Wiring the list");
  });

  it("while he attends the board, a board-seen push from another screen leaves the split as it was for this visit", async () => {
    await attend();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    nightAccount();
    renderView();
    await flush();
    await flush();
    expect(accountKinds()).toEqual(["update", "you", "rule", "earlier"]);
    act(() => link.push({ push: "board-seen", masterId: "m", seen: { at: Date.now(), lookedAt: Date.now() } } as unknown as ServerPush));
    await flush();
    // What was new when he came stays new until he leaves or presses Mark seen.
    expect(accountKinds()).toEqual(["update", "you", "rule", "earlier"]);
    expect(document.querySelector("[data-account='update']")?.hasAttribute("data-unseen")).toBe(true);
  });

  it("while he does not attend it, the board draws the host's mark as it moves", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const { updateAt, messageAt, oldestAt } = nightAccount();
    renderView();
    await flush();
    await flush();
    expect(accountKinds()).toEqual(["update", "you", "rule", "earlier"]);
    // Another master's mark moves nothing here.
    act(() => link.push({ push: "board-seen", masterId: "other", seen: { at: Date.now(), lookedAt: Date.now() } } as unknown as ServerPush));
    await flush();
    expect(accountKinds()).toEqual(["update", "you", "rule", "earlier"]);
    act(() => link.push({ push: "board-seen", masterId: "m", seen: { at: Date.now(), lookedAt: Date.now() } } as unknown as ServerPush));
    await flush();
    // All seen: the newest few stay in view, none of them unseen, no rule.
    expect(accountKinds()).toEqual(withDays([["update", updateAt], ["you", messageAt], ["update", oldestAt]]));
    expect(document.querySelector("[data-unseen]")).toBeNull();
  });

  it("the Thread lines press also opens Earlier updates when every line the threads wrote is behind it", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const now = Date.now();
    const head = status("Home is half done.", 60_000);
    link.status = head;
    link.seen = { at: now - 30 * 60_000, lookedAt: now - 30 * 60_000 };
    link.timeline.set("head", {
      entries: [
        { kind: "status", at: head.at, text: head.line },
        { kind: "status", at: now - 10 * 60_000, text: "Search is done." },
        // The one thread line is older than his mark: with something unseen it sits behind the fold.
        { kind: "thread-status", at: now - 40 * 60_000, sessionId: "c-run", title: "Home", text: "Wiring the list" },
        { kind: "status", at: now - 2 * 60 * 60_000, text: "Started three threads." },
      ],
      before: null,
    });
    renderView();
    await flush();
    await flush();
    expect(document.querySelector("[data-fold='earlier']")?.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    expect(document.querySelector("[data-fold='earlier']")?.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector("[data-account='said']")?.textContent).toContain("Wiring the list");
    // Off again: the fold he now has open stays as it is.
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    expect(document.querySelector("[data-account='said']")).toBeNull();
    expect(document.querySelector("[data-fold='earlier']")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps the Updates heading and its press while the threads have written lines, though no update is listed", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const head = status("Home is half done.", 60_000);
    link.status = head;
    link.seen = { at: head.at, lookedAt: Date.now() };
    link.timeline.set("head", { entries: [{ kind: "status", at: head.at, text: head.line }, { kind: "thread-status", at: Date.now() - 30_000, sessionId: "c-run", title: "Home", text: "Wiring the list" }], before: null });
    renderView();
    await flush();
    await flush();
    expect(updates()).toBeTruthy();
    expect(accountKinds()).toEqual([]);
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    expect(accountKinds()).toEqual(["said"]);
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    // Off again, the heading and its press stay: they are the one way back to the line.
    expect(updates()).toBeTruthy();
    expect(document.querySelector("[data-thread-lines]")).toBeTruthy();
  });

  it("draws no Updates section when the master has said nothing and the threads nothing", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.seen = { at: Date.now() - 60_000, lookedAt: Date.now() - 60_000 };
    link.timeline.set("head", { entries: [{ kind: "started", at: Date.now() - 30_000, sessionId: "c-run", title: "Home" }], before: null });
    renderView();
    await flush();
    await flush();
    expect(timelineReads()).toEqual([{ masterId: "m" }]);
    expect(updates()).toBeNull();
    expect(document.querySelector("[data-thread-lines]")).toBeNull();
  });

  it("a new visit with unseen updates opens the list at its top", async () => {
    await attend();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    nightAccount();
    renderView();
    await flush();
    await flush();
    const list = document.querySelector("[data-board-column='all'] [data-board-scroller]");
    expect(scrolledTo.some((call) => call.el === list && (call.options as ScrollToOptions).top === 0)).toBe(true);
  });

  it("a press on his message opens the chat and asks it to land on his row", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const { messageAt } = nightAccount();
    renderView();
    await flush();
    await flush();
    onTestFinished(() => void takeTranscriptJump("m"));
    // The chat folded first: the press brings it back.
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: `Go to your message of ${clockTime(messageAt)}: Use Opus for the reviews` }));
    expect(pendingTranscriptJump("m")).toEqual({ sessionId: "m", seq: 41 });
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(false);
  });

  it("a press on the master's update opens the chat, asks it to land where the update was posted, and tells the host he has seen it", async () => {
    await attend();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const now = Date.now();
    const head = status("Home is half done.", 60_000);
    link.status = head;
    link.seen = { at: now - 30 * 60_000, lookedAt: now - 30 * 60_000 };
    link.timeline.set("head", {
      entries: [
        { kind: "status", at: head.at, text: head.line, seq: 950 },
        { kind: "status", at: now - 10 * 60_000, text: "Search landed and the gate runs.", seq: 903 },
        // A post from before the rows the chat holds: its row is in history the chat has not read.
        { kind: "status", at: now - 9 * 60 * 60_000, text: "Started three threads.", seq: 4 },
      ],
      before: null,
    });
    renderView();
    await flush();
    await flush();
    onTestFinished(() => void takeTranscriptJump("m"));
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(true);
    const seenBefore = link.calls.filter((c) => c.method === "batch.seen").length;
    const press = document.querySelector<HTMLElement>("[data-account='update'][data-unseen]")!;
    expect(press.getAttribute("role")).toBe("button");
    fireEvent.click(press);
    expect(pendingTranscriptJump("m")).toEqual({ sessionId: "m", seq: 903 });
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(false);
    await flush();
    // The update he pressed is told to the host as one he read, with no wait for the dwell.
    const told = link.calls.filter((c) => c.method === "batch.seen").slice(seenBefore);
    expect(told.length).toBeGreaterThan(0);
    expect(JSON.stringify(told.at(-1)?.params)).toContain(String(now - 10 * 60_000));
    // A row in history the chat has not read is asked for the same way: the transcript pages toward it (lib/transcriptJump.ts).
    fireEvent.click(document.querySelector<HTMLElement>("[data-fold='earlier']")!);
    await flush();
    const old = [...document.querySelectorAll<HTMLElement>("[data-account='update']")].find((el) => el.textContent?.includes("Started three threads"))!;
    fireEvent.keyDown(old, { key: "Enter" });
    expect(pendingTranscriptJump("m")).toEqual({ sessionId: "m", seq: 4 });
  });

  it("a press on a thread's line opens that thread and asks it to land on the line's own row; a fact with no row is plain text", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const now = Date.now();
    link.status = status("Home is half done.", 60_000);
    link.seen = { at: now, lookedAt: now };
    link.timeline.set("head", {
      entries: [
        { kind: "thread-status", at: now - 5 * 60_000, sessionId: "c-run", title: "Home", text: "Wiring the list", seq: 61 },
        { kind: "step", at: now - 6 * 60_000, stepId: "gate", title: "Gate", stepStatus: "passed", text: "passed in 4m 12s" },
        { kind: "status", at: now - 10 * 60_000, text: "Search landed and the gate runs.", seq: 903 },
      ],
      before: null,
    });
    renderView();
    await flush();
    await flush();
    onTestFinished(() => void takeTranscriptJump("c-run"));
    fireEvent.click(document.querySelector<HTMLElement>("[data-thread-lines]")!);
    await flush();
    const lines = [...document.querySelectorAll<HTMLElement>("[data-account='said']")];
    const step = lines.find((el) => el.textContent?.includes("passed"))!;
    expect(step.tagName).toBe("DIV");
    expect(step.hasAttribute("role")).toBe(false);
    const said = lines.find((el) => el.textContent?.includes("Wiring the list"))!;
    expect(said.tagName).toBe("BUTTON");
    fireEvent.click(said);
    await flush();
    expect(document.querySelector("[data-child-view='c-run']")).toBeTruthy();
    expect(pendingTranscriptJump("c-run")).toEqual({ sessionId: "c-run", seq: 61 });
  });

  it("the Board toggle folds the board: the chat has the pane, the strip above its composer names what needs him, and its press brings the board back", async () => {
    seed([meta({ id: "c-ask", title: "Live Activity", status: "waiting", createdAt: 1 }), meta({ id: "c-run", title: "Home", status: "running", createdAt: 2 })]);
    link.status = status("Home is half done.", 2 * 60_000);
    renderWithComposer();
    await flush();
    expect(document.querySelector("[data-status-strip]")).toBeNull();
    // The chat folded first: folding the board opens it, so something always shows.
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(true);
    fireEvent.click(within(document.querySelector<HTMLElement>("[data-view-header]")!).getByRole("button", { name: "Board" }));
    await flush();
    // No board and no board header: the chat alone, the strip in its slot above the composer.
    expect(document.querySelector("[data-board]")).toBeNull();
    expect(document.querySelector("[data-view-header]")).toBeNull();
    const strip = document.querySelector<HTMLElement>("[data-top-slot] [data-status-strip]")!;
    expect(strip.querySelector("[data-status-words]")?.textContent).toBe("Home is half done.");
    expect(strip.querySelector("[data-status-age]")?.textContent).toBe("Updated 2 min ago");
    expect(strip.querySelector("[data-strip-needs]")?.textContent).toContain("Live Activity");
    expect(strip.querySelector("[data-strip-needs]")?.textContent).not.toContain("Home");
    fireEvent.click(strip.querySelector<HTMLElement>("[data-strip-press]")!);
    await flush();
    expect(document.querySelector("[data-board]")).toBeTruthy();
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(false);
    expect(document.querySelector("[data-status-strip]")).toBeNull();
    // Folded again, Show the board brings it back too.
    fireEvent.click(within(document.querySelector<HTMLElement>("[data-view-header]")!).getByRole("button", { name: "Board" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /^Show the board\./ }));
    await flush();
    expect(document.querySelector("[data-board]")).toBeTruthy();
  });

  it("in a pane narrower than the fold, Show the board from the strip folds the chat too; in a wide one the chat stays", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Home is half done.", 60_000);
    const showFrom = async () => {
      renderWithComposer();
      await flush();
      fireEvent.click(within(document.querySelector<HTMLElement>("[data-view-header]")!).getByRole("button", { name: "Board" }));
      await flush();
      fireEvent.click(document.querySelector<HTMLElement>("[data-strip-press]")!);
      await flush();
    };
    shell.width = 520;
    await showFrom();
    // The chat would lie over the board he asked for: it folds to its toggle.
    expect(document.querySelector("[data-board]")).toBeTruthy();
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(true);
    cleanup();
    resetBoardViews();
    resetChatFolds();
    shell.width = 1200;
    await showFrom();
    expect(document.querySelector("[data-board]")).toBeTruthy();
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(false);
  });

  it("the board stays folded across a remount of the same master, its strip above the composer", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = status("Home is half done.", 60_000);
    const first = renderWithComposer();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    await flush();
    first.unmount();
    renderWithComposer();
    await flush();
    expect(document.querySelector("[data-board]")).toBeNull();
    expect(document.querySelector("[data-status-strip]")).toBeTruthy();
  });

  it("a needs-you item the master raised leads Needs you; a press lands in the master's composer, Dismiss clears it on the host, and a push without it takes the row", async () => {
    seed([meta({ id: "c-ask", title: "Live Activity", status: "waiting", createdAt: 1 })]);
    (batch as { needs?: unknown }).needs = [{ id: "n1", title: "Enter the code Apple sent", detail: "Push notifications, on the Mac", at: Date.now() - 3 * 60_000 }];
    renderWithComposer();
    await flush();
    const need = () => document.querySelector<HTMLElement>("[data-need='n1']");
    expect(need()!.closest("[data-index]")?.getAttribute("data-index")).toBe("1");
    expect(header("needs").closest("[data-index]")?.getAttribute("data-index")).toBe("0");
    expect(need()!.querySelector("[data-row-title]")?.textContent).toBe("Enter the code Apple sent");
    expect(need()!.querySelector("[data-need-detail]")?.textContent).toBe("Push notifications, on the Mac");
    expect(need()!.querySelector("[data-clock]")?.textContent).toBe("3m");
    // The row is the reply; hover holds Dismiss alone.
    expect([...need()!.querySelectorAll("[data-actions] button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Dismiss"]);
    // The answer is his to give in the master's chat: the chat opens and its composer takes the focus.
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(true);
    fireEvent.click(need()!);
    await settle(30);
    expect(document.querySelector("[data-board]")?.hasAttribute("data-folded")).toBe(false);
    expect(document.activeElement).toBe(screen.getByLabelText("Master's message"));
    expect(document.querySelector("[data-child-pane]")).toBeNull();
    fireEvent.click(within(need()!).getByRole("button", { name: "Dismiss" }));
    await flush();
    expect(link.calls.filter((c) => c.method === "batch.clearNeed").map((c) => c.params)).toEqual([{ masterId: "m", id: "n1" }]);
    act(() => link.push({ push: "batch", state: { ...batch, needs: [] } } as unknown as ServerPush));
    await flush();
    expect(need()).toBeNull();
    expect(screen.getByRole("button", { name: /Live Activity/ })).toBeTruthy();
  });

  it("in a layout that puts items away itself, Dismiss hands it the item by the master's id, and the row follows its word: gone at the press, back on a refusal", async () => {
    seed([meta({ id: "c-ask", title: "Live Activity", status: "waiting", createdAt: 1 })]);
    const item = { id: "n1", title: "Enter the code Apple sent", at: Date.now() - 60_000 };
    (batch as { needs?: unknown }).needs = [item];
    let gone: ReadonlySet<string> = new Set();
    const heard = new Set<() => void>();
    const say = (next: string[]) => act(() => ((gone = new Set(next)), heard.forEach((fn) => fn())));
    const clear = vi.fn();
    needLinePort.adds = {
      raised: { subscribe: (fn: () => void) => (heard.add(fn), () => void heard.delete(fn)), gone: () => gone, has: (set: ReadonlySet<string>, masterId: string, { id }: { id: string }) => set.has(`${masterId}:${id}`), clear },
    } as unknown as typeof needLinePort.adds;
    onTestFinished(() => void (needLinePort.adds = null));
    renderWithComposer();
    await flush();
    const need = () => document.querySelector<HTMLElement>("[data-need='n1']");
    fireEvent.click(within(need()!).getByRole("button", { name: "Dismiss" }));
    expect(clear).toHaveBeenCalledWith("m", item);
    expect(link.calls.filter((c) => c.method === "batch.clearNeed")).toEqual([]);
    say(["m:n1"]);
    expect(need()).toBeNull();
    say([]);
    expect(need()).not.toBeNull();
  });

  it("a needs-you item brings the board to a batch with no rows, and one past its expiry is hidden at once", async () => {
    settleSteps();
    seed([]);
    (batch as { needs?: unknown }).needs = [{ id: "n1", title: "Press publish", at: Date.now() - 60_000, expiresAt: Date.now() + 150 }];
    renderView();
    await flush();
    expect(document.querySelector("[data-board]")).toBeTruthy();
    // No detail: the row is its title's line alone.
    expect(document.querySelector("[data-need='n1'] [data-need-detail]")).toBeNull();
    await settle(300);
    expect(document.querySelector("[data-need='n1']")).toBeNull();
  });

  it("a usage limit is one Needs you row a model, its threads under Waiting with the limit as their cause, and Resume all resumes each stopped one on its host", async () => {
    const limited = { kind: "rate_limited", account: "Personal", summary: "Personal hit its 5-hour limit", cause: "" } as SessionMeta["failure"];
    seed([
      meta({ id: "c-a", title: "Inbox swipe", status: "stopped", failure: limited, createdAt: 1 }),
      meta({ id: "c-b", title: "Tabs", status: "stopped", failure: limited, createdAt: 2 }),
      meta({ id: "c-run", title: "Home", status: "running", createdAt: 3 }),
    ]);
    const until = new Date().setHours(23, 30, 0, 0);
    link.digests.set("c-a", { since: Date.now() - 18 * 60_000, wait: { kind: "limit", until } });
    renderView();
    await flush();
    await flush();
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["needs", "working", "waiting"]);
    const limit = document.querySelector<HTMLElement>("[data-kind='limit']")!;
    expect(limit.closest("[data-group]")).toBeNull();
    expect(limit.querySelector("[data-row-title]")?.textContent).toBe("Opus 5.5 limit");
    expect(limit.textContent).toContain(`2 threads wait until ${clockTime(until)}`);
    expect(limit.querySelector("[data-clock]")?.textContent).toBe("18m");
    for (const name of [/Inbox swipe/, /Tabs/]) {
      const row = screen.getByRole("button", { name });
      expect(row.getAttribute("data-group")).toBe("waiting");
      expect(row.querySelector("[data-row-status]")?.textContent).toBe("Opus 5.5 limit");
    }
    fireEvent.click(within(limit).getByRole("button", { name: "Resume all" }));
    await flush();
    expect(link.calls.filter((c) => c.method === "session.resume").map((c) => (c.params as { sessionId: string }).sessionId).sort()).toEqual(["c-a", "c-b"]);
    expect(toasts).toEqual([]);
  });

  it("a limit row with no stamp over a thread that failed offers no Resume, which session.resume cannot move (R1-S11)", async () => {
    const limited = { kind: "rate_limited", account: "Personal", summary: "Personal hit its 5-hour limit", cause: "" } as SessionMeta["failure"];
    seed([meta({ id: "c-a", title: "Inbox swipe", status: "error", failure: limited, createdAt: 1 }), meta({ id: "c-b", title: "Tabs", status: "stopped", failure: limited, createdAt: 2 })]);
    link.digests.set("c-a", { since: Date.now() - 18 * 60_000, wait: { kind: "limit" } });
    renderView();
    await flush();
    await flush();
    const limit = document.querySelector<HTMLElement>("[data-kind='limit']")!;
    expect(limit.textContent).toContain("2 threads wait");
    expect(limit.querySelector("[data-fix]")).toBeNull();
  });
  it("a limit its host stamped reads as the rail's limits strip does and presses through session.batch; the host saying the model is back changes the row though no thread moved", async () => {
    const until = Date.now() + 2 * 3_600_000;
    const stop = (room: boolean) =>
      ({ kind: "rate_limited", account: "Personal", summary: "Personal is out of Fable", cause: "", limit: { window: { model: "Fable" }, resetsAt: until, asOf: Date.now(), room, fallback: true }, resume: { made: 3, state: "spent" } }) as SessionMeta["failure"];
    const stopped = (id: string, title: string, room: boolean, createdAt: number) => meta({ id, title, model: "claude-fable-5-2", status: "error", canContinue: true, failure: stop(room), createdAt });
    seed([stopped("c-a", "Inbox swipe", false, 1), stopped("c-b", "Tabs", false, 2), meta({ id: "c-run", title: "Home", status: "running", createdAt: 3 })]);
    link.answers.set("session.batch", { attempted: ["c-a", "c-b"], succeeded: ["c-a", "c-b"], failed: [] });
    renderView();
    await flush();
    await flush();
    const limit = () => document.querySelector<HTMLElement>("[data-kind='limit']")!;
    const words = (el: Element | null | undefined) => el?.textContent?.replace(/\u00a0/g, " ");
    const batches = () => link.calls.filter((c) => c.method === "session.batch").map((c) => c.params);
    expect(document.querySelectorAll("[data-kind='limit']")).toHaveLength(1);
    expect(words(limit().querySelector("[data-row-title]"))).toBe(`Fable is out until ${resetClock(until, Date.now())}`);
    expect(limit().textContent).toContain("2 threads stopped");
    // Fable has no room: only the way on that moves them, and no session.resume, which a limit stop does not hear.
    expect([...limit().querySelectorAll("[data-fix], [data-fix-also]")].map((b) => b.textContent)).toEqual(["Resume as Opus"]);
    fireEvent.click(within(limit()).getByRole("button", { name: "Resume as Opus" }));
    await flush();
    expect(batches()).toMatchObject([{ action: "continueAsFallback", ids: ["c-a", "c-b"] }]);
    expect(link.calls.some((c) => c.method === "session.resume")).toBe(false);

    // The host's next stamp: Fable has room again. The layout is the same; the row is not.
    for (const m of [stopped("c-a", "Inbox swipe", true, 1), stopped("c-b", "Tabs", true, 2)]) {
      const { environmentId: _e, ...wire } = m;
      act(() => link.push({ push: "session", session: wire } as unknown as ServerPush));
    }
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(words(limit().querySelector("[data-row-title]"))).toBe("Fable is back");
    expect([...limit().querySelectorAll("[data-fix], [data-fix-also]")].map((b) => b.textContent)).toEqual(["Resume all"]);
    fireEvent.click(within(limit()).getByRole("button", { name: "Resume all" }));
    await flush();
    expect(batches()[1]).toMatchObject({ action: "continueLimit", ids: ["c-a", "c-b"] });
  });

  it("a limit its host resumes by itself asks nothing: the row heads Waiting in no amber with no press, and Needs you is not drawn for it", async () => {
    const until = Date.now() + 2 * 3_600_000;
    const owed = { kind: "rate_limited", account: "Personal", summary: "Personal is out of Fable", cause: "", limit: { window: { model: "Fable" }, resetsAt: until, asOf: Date.now(), room: false, fallback: false }, resume: { made: 1, state: "owed" } } as SessionMeta["failure"];
    const fable = { model: "claude-fable-5-2", status: "error", canContinue: true } as const;
    seed([meta({ id: "c-a", title: "Inbox swipe", ...fable, failure: owed, createdAt: 1 }), meta({ id: "c-b", title: "Tabs", ...fable, failure: owed, createdAt: 2 }), meta({ id: "c-run", title: "Home", status: "running", createdAt: 3 })]);
    renderView();
    await flush();
    await flush();
    expect(headers().map((h) => h.getAttribute("data-group-header"))).toEqual(["working", "waiting"]);
    const limit = document.querySelector<HTMLElement>("[data-kind='limit']")!;
    expect(limit.hasAttribute("data-quiet")).toBe(true);
    expect(limit.textContent).toContain("2 threads resume then");
    expect(limit.querySelector("button")).toBeNull();
    expect(limit.innerHTML).not.toContain("text-warning");
    // It sits between the Waiting heading and the threads it holds.
    const order = [...document.querySelectorAll("[data-group-header], [data-kind='limit'], [data-menu-id]")].map((el) => el.getAttribute("data-group-header") ?? el.getAttribute("data-menu-id") ?? el.getAttribute("data-kind"));
    expect(order.slice(order.indexOf("waiting"))).toEqual(["waiting", "limit", "c-a", "c-b"]);
  });

  it("each press of a stamped limit goes to its own threads on the host the batch lists them on, one the store does not hold included, and is held only while none of its own hosts answers", async () => {
    const until = Date.now() + 2 * 3_600_000;
    const stop = (room: boolean) =>
      ({ kind: "rate_limited", account: "Personal", summary: "Personal is out of Fable", cause: "", limit: { window: { model: "Fable" }, resetsAt: until, asOf: Date.now(), room, fallback: true }, resume: { made: 3, state: "spent" } }) as SessionMeta["failure"];
    const fable = { model: "claude-fable-5-2", status: "error", canContinue: true } as const;
    seed([meta({ id: "c-a", title: "Inbox swipe", ...fable, failure: stop(false), createdAt: 1 })]);
    // The box has room for Fable again and is linked: Resume is its thread's press.
    seedBox([boxMeta({ id: "b-a", title: "Box tabs", ...fable, failure: stop(true), createdAt: 2 })], true);
    // A child the batch's answer lists and the store does not hold.
    const { environmentId: _e, ...wire } = meta({ id: "c-far", title: "Rail foot", ...fable, failure: stop(false), createdAt: 3 });
    link.boardChildren = [wire];
    for (const l of [link, boxLink]) l.answers.set("session.batch", { attempted: [], succeeded: [], failed: [] });
    const limit = () => document.querySelector<HTMLElement>("[data-kind='limit']")!;
    const fix = () => limit().querySelector<HTMLButtonElement>("[data-fix]")!;
    const also = () => limit().querySelector<HTMLButtonElement>("[data-fix-also]")!;
    const batches = (l: typeof link) => l.calls.filter((c) => c.method === "session.batch").map((c) => c.params);
    const first = renderView();
    await flush();
    await flush();
    expect(document.querySelectorAll("[data-kind='limit']")).toHaveLength(1);
    expect(limit().textContent).toContain("3 threads stopped");
    expect([fix().textContent, also().textContent]).toEqual(["Resume 1", "Resume 2 as Opus"]);
    expect([fix().disabled, also().disabled]).toEqual([false, false]);
    fireEvent.click(also());
    await flush();
    expect(batches(link)).toMatchObject([{ action: "continueAsFallback", ids: ["c-a", "c-far"] }]);
    expect(batches(boxLink)).toEqual([]);
    fireEvent.click(fix());
    await flush();
    expect(batches(boxLink)).toMatchObject([{ action: "continueLimit", ids: ["b-a"] }]);
    expect(link.calls.concat(boxLink.calls).some((c) => c.method === "session.resume")).toBe(false);
    first.unmount();

    // The master's own host away: the press over its threads is held; the box's is not.
    access.held = "This Mac is not connected";
    onTestFinished(() => {
      access.held = null;
    });
    renderView();
    await flush();
    await flush();
    expect([fix().disabled, also().disabled]).toEqual([false, true]);
    expect([!!fix().closest("[data-held]"), !!also().closest("[data-held]")]).toEqual([false, true]);
  });

  it("a limit row by its model offers no Resume while the store does not hold one of its threads: the press would go where the store says, not where the batch lists it", async () => {
    const limited = { kind: "rate_limited", account: "Personal", summary: "Personal hit its 5-hour limit", cause: "" } as SessionMeta["failure"];
    seed([meta({ id: "c-a", title: "Inbox swipe", status: "error", failure: limited, createdAt: 1 })]);
    const { environmentId: _e, ...wire } = meta({ id: "c-far", title: "Rail foot", status: "error", failure: limited, createdAt: 2 });
    link.boardChildren = [wire];
    renderView();
    await flush();
    await flush();
    const limit = document.querySelector<HTMLElement>("[data-kind='limit']")!;
    expect(limit.textContent).toContain("2 threads wait");
    expect(limit.querySelector("[data-fix]")).toBeNull();
  });

  it("Resume on a limit row by its model asks the route again at the press: a thread the store moved since the row drew sends nothing and says so", async () => {
    const limited = { kind: "rate_limited", account: "Personal", summary: "Personal hit its 5-hour limit", cause: "" } as SessionMeta["failure"];
    seed([meta({ id: "c-a", title: "Inbox swipe", status: "stopped", failure: limited, createdAt: 1 })]);
    renderView();
    await flush();
    await flush();
    const press = within(document.querySelector<HTMLElement>("[data-kind='limit']")!).getByRole("button", { name: "Resume" });
    // The store now holds the thread on the box; the row on screen still lists it here.
    const held = sessionStore.metaOf("c-a")!;
    const metaOf = vi.spyOn(sessionStore, "metaOf").mockImplementation((id) => (id === "c-a" ? { ...held, environmentId: "box" } : null));
    onTestFinished(() => metaOf.mockRestore());
    fireEvent.click(press);
    await flush();
    metaOf.mockRestore();
    expect(link.calls.concat(boxLink.calls).some((c) => c.method === "session.resume")).toBe(false);
    expect(toasts.map((t) => t.description ?? t.message).join(" ")).toContain("A thread moved to another host; try again");
  });

  it("a limit over threads on two hosts offers Resume all only where every host's key may resume, and holds it while one of those hosts is away, the master's included", async () => {
    const limited = { kind: "rate_limited", account: "Personal", summary: "Personal hit its 5-hour limit", cause: "" } as SessionMeta["failure"];
    seed([meta({ id: "c-a", title: "Inbox swipe", status: "stopped", failure: limited, createdAt: 1 })]);
    seedBox([boxMeta({ id: "b-a", title: "Box tabs", status: "stopped", failure: limited, createdAt: 2 })], true);
    // linkMay reads the real registry module (lib/connection/registry.ts), not the mocked barrel.
    const { registry } = await import("../../lib/connection/registry");
    // Each host's key, as linkMay reads it: the window's own socket (every verb) unless a case says otherwise.
    const keys = new Map<string, unknown>();
    const statusOf = vi.spyOn(registry, "statusOf").mockImplementation(((id: string) => ({ transport: "open", lastHello: keys.get(id) ?? null })) as never);
    onTestFinished(() => statusOf.mockRestore());
    const limitRow = () => document.querySelector<HTMLElement>("[data-kind='limit']")!;
    const press = () => limitRow().querySelector<HTMLButtonElement>("[data-fix]");

    // The master's own key may not run session.batch: that does not touch a press that asks the threads' hosts.
    access.hello = { environmentId: "local", contract: 1, caps: ["read"], key: { id: "k" } };
    onTestFinished(() => {
      access.hello = null;
      access.held = null;
    });
    const first = renderView();
    await flush();
    expect(limitRow().textContent).toContain("2 threads wait");
    expect(press()?.textContent).toBe("Resume all");
    expect(press()!.disabled).toBe(false);
    expect(press()!.closest("[data-held]")).toBeNull();
    fireEvent.click(press()!);
    await flush();
    // Each thread on its own host.
    expect(link.calls.filter((c) => c.method === "session.resume").map((c) => c.params)).toEqual([{ sessionId: "c-a" }]);
    expect(boxLink.calls.filter((c) => c.method === "session.resume").map((c) => c.params)).toEqual([{ sessionId: "b-a" }]);
    first.unmount();

    // The master's host away, and one of the threads runs there: held as every press on that host is.
    access.held = "This Mac is not connected";
    const away = renderView();
    await flush();
    expect(press()!.disabled).toBe(true);
    expect(press()!.closest("[data-held]")).toBeTruthy();
    away.unmount();
    access.held = null;

    // A key that may not resume on the box: no press at all.
    keys.set("box", { environmentId: "box", contract: 3, caps: ["read"], key: { id: "k-box" } });
    const second = renderView();
    await flush();
    expect(limitRow()).toBeTruthy();
    expect(press()).toBeNull();
    second.unmount();

    // The box out of reach: the press stays, held with the host's name.
    keys.clear();
    hosts.statuses = new Map([
      ["local", { transport: "open", fresh: true }],
      ["box", { transport: "offline", fresh: false }],
    ]);
    // The real tooltip, not the cold stand-in that renders its trigger alone, so the held words show on hover.
    const { resetTooltips, tooltipChunk, warmTooltips } = await import("../../components/ui/tooltip");
    // Reset first: an earlier case's press with no release would hold the swap back.
    resetTooltips();
    await tooltipChunk.load();
    warmTooltips();
    onTestFinished(() => resetTooltips());
    renderView();
    await flush();
    expect(press()!.disabled).toBe(true);
    const held = press()!.closest<HTMLElement>("[data-held]")!;
    expect(held).toBeTruthy();
    // Its tooltip names the host that is away (the master's host is open here).
    fireEvent.pointerEnter(held, { pointerType: "mouse" });
    fireEvent.mouseEnter(held);
    fireEvent.mouseMove(held);
    await waitFor(() => expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe("The box is offline"), { timeout: 3_000 });
    // Held: a press sends nothing to either host.
    link.calls = [];
    boxLink.calls = [];
    fireEvent.click(press()!);
    await flush();
    expect([...link.calls, ...boxLink.calls].filter((c) => c.method === "session.resume")).toEqual([]);
  });

  it("under Needs you a stopped thread shows Resume at rest as its one fix, not among its hover actions; a question shows none", async () => {
    seed([meta({ id: "c-stop", title: "Halted", status: "stopped", createdAt: 1 }), meta({ id: "c-ask", title: "Asks", status: "waiting", createdAt: 2 })]);
    renderView();
    await flush();
    const stopped = screen.getByRole("button", { name: /Halted/ });
    expect(stopped.getAttribute("data-group")).toBe("needs");
    const fix = stopped.querySelector<HTMLElement>("[data-fix]")!;
    expect(fix.textContent).toBe("Resume");
    expect([...stopped.querySelectorAll("[data-actions] button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Message", "Thread actions"]);
    expect(screen.getByRole("button", { name: /Asks/ }).querySelector("[data-fix]")).toBeNull();
    fireEvent.click(fix);
    await flush();
    expect(link.calls.filter((c) => c.method === "session.resume").map((c) => c.params)).toEqual([{ sessionId: "c-stop" }]);
    expect(document.querySelector("[data-child-pane]")).toBeNull();
  });

  it("a landing is new by the host's mark, so every window agrees: it follows batch.board's seen and the board-seen push, never what a window stored", async () => {
    settleSteps();
    const looked = Date.now() - 60 * 60_000;
    // What an older build stored in this window says nothing now.
    localStorage.setItem("docket.board.looked.m", String(Date.now() + 60 * 60_000));
    seed([meta({ id: "l-new", title: "Just landed", status: "idle", createdAt: 30, updatedAt: looked + 60_000 })]);
    const fresh = () => document.querySelector("[data-menu-id='l-new']")?.hasAttribute("data-fresh");
    // A host that keeps no mark shows no landing as new.
    const none = renderView();
    await flush();
    expect(fresh()).toBe(false);
    none.unmount();
    // The host's mark, older than the landing: new, in this window and in a second one reading the same host.
    link.seen = { at: looked - 5 * 60_000, lookedAt: looked };
    const one = renderView();
    await flush();
    expect(fresh()).toBe(true);
    one.unmount();
    const two = renderView();
    await flush();
    expect(fresh()).toBe(true);
    // He looked on another screen after it landed: the push moves the mark and the landing reads seen.
    act(() => link.push({ push: "board-seen", masterId: "m", seen: { at: looked - 5 * 60_000, lookedAt: Date.now() } } as unknown as ServerPush));
    await flush();
    expect(fresh()).toBe(false);
    two.unmount();
  });

  it("a working row's own line is new by the later of the mark's two times: an update seen, or his last look", async () => {
    const looked = Date.now() - 10 * 60_000;
    seed([meta({ id: "c-old", title: "Old line", status: "running", threadType: "chat", createdAt: 1 }), meta({ id: "c-new", title: "New line", status: "running", threadType: "chat", createdAt: 2 })]);
    // Written after the newest update he saw, but before his last look: seen. Written after his last look: new.
    link.digests.set("c-old", { state: "Reading the brief", stateAt: looked - 60_000 });
    link.digests.set("c-new", { state: "Writing the rule", stateAt: looked + 60_000 });
    link.seen = { at: looked - 30 * 60_000, lookedAt: looked };
    renderView();
    await flush();
    expect(document.querySelector("[data-menu-id='c-old']")?.hasAttribute("data-new-line")).toBe(false);
    expect(document.querySelector("[data-menu-id='c-new']")?.hasAttribute("data-new-line")).toBe(true);
  });

  it("Waiting shows the rows with a cause of their own and the queue's next three, the rest behind its fold; Landed folds the seen landings past three; a press opens each", async () => {
    settleSteps();
    const looked = Date.now() - 60 * 60_000;
    link.seen = { at: looked - 60 * 60_000, lookedAt: looked };
    seed([
      meta({ id: "c-sib", title: "After home", status: "queued", after: "c-home", activity: "Queued · waiting for Home", createdAt: 1 }),
      ...Array.from({ length: 6 }, (_, i) => meta({ id: `q${i}`, title: `Queued ${i}`, status: "queued", createdAt: 10 + i })),
      ...Array.from({ length: 5 }, (_, i) => meta({ id: `l${i}`, title: `Seen ${i}`, status: "idle", createdAt: 20 + i, updatedAt: looked - (i + 1) * 60_000 })),
      meta({ id: "l-new", title: "Just landed", status: "idle", createdAt: 30, updatedAt: looked + 60_000 }),
    ]);
    renderView();
    await flush();
    const titlesIn = (group: string) => [...document.querySelectorAll(`[data-group='${group}'][data-menu-id] [data-row-title]`)].map((t) => t.textContent);
    expect(titlesIn("waiting")).toEqual(["After home", "Queued 0", "Queued 1", "Queued 2"]);
    const queue = document.querySelector<HTMLElement>("[data-fold='queue']")!;
    expect(queue.textContent).toBe("3 more in the queue");
    expect(queue.getAttribute("aria-expanded")).toBe("false");
    // Landed: the landing since his last look, bright; the five he has seen behind the fold.
    expect(titlesIn("landed")).toEqual(["Just landed"]);
    expect(document.querySelector("[data-menu-id='l-new']")?.hasAttribute("data-fresh")).toBe(true);
    const landed = document.querySelector<HTMLElement>("[data-fold='landed']")!;
    expect(landed.textContent).toBe("5 earlier");
    fireEvent.click(queue);
    await flush();
    expect(document.querySelector("[data-fold='queue']")?.getAttribute("aria-expanded")).toBe("true");
    expect(titlesIn("waiting")).toEqual(["After home", "Queued 0", "Queued 1", "Queued 2", "Queued 3", "Queued 4", "Queued 5"]);
    fireEvent.click(document.querySelector<HTMLElement>("[data-fold='landed']")!);
    await flush();
    expect(titlesIn("landed")).toEqual(["Just landed", "Seen 0", "Seen 1", "Seen 2", "Seen 3", "Seen 4"]);
    // The seen ones read muted by their titles.
    expect(document.querySelector("[data-menu-id='l0'] [data-row-title]")!.className).toContain("text-muted-foreground");
    expect(document.querySelector("[data-menu-id='l-new'] [data-row-title]")!.className).not.toContain("text-muted-foreground");
  });

  it("keeps the heading of the group at the list's top sticky, the first heading 28px", async () => {
    seed([meta({ id: "c-ask", title: "Asks", status: "waiting", createdAt: 1 }), meta({ id: "c-run", title: "Home", status: "running", createdAt: 2 })]);
    renderView();
    await flush();
    const first = header("needs");
    const classes = (el: Element) => el.className.split(/\s+/);
    // The first heading 28px; every other one 56px, the air over its word parting it from the section above.
    expect(classes(first)).toContain("h-7");
    expect(classes(header("working"))).toContain("h-14");
    expect(classes(header("working"))).not.toContain("h-8");
    expect(classes(first.closest("[data-index]")!)).toEqual(expect.arrayContaining(["sticky", "top-0"]));
    expect(classes(header("working").closest("[data-index]")!)).not.toContain("sticky");
    // Scrolled past Needs you (28 + 48px) into Working, Working's heading is the one held: 24px above the list's edge,
    // so its word's own 32px shows and its air passes under the edge.
    const scroller = document.querySelector<HTMLElement>("[data-board-scroller]")!;
    let top = 0;
    Object.defineProperty(scroller, "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
    top = 140;
    act(() => void fireEvent.scroll(scroller));
    await flush();
    const held = header("working").closest("[data-index]")!;
    expect(classes(held)).toEqual(expect.arrayContaining(["sticky", "-top-6"]));
    expect(classes(held)).not.toContain("top-0");
    expect((held as HTMLElement).style.transform).toBe("");
  });

  it("a sub-master's row wears the Master star and says its own status with no word before it", async () => {
    settleSteps();
    seed([meta({ id: "c-sub", title: "Watch app", status: "watching", threadType: "chat", isMaster: true })]);
    link.digests.set("c-sub", { state: "Four of nine landed" });
    renderView();
    await flush();
    const row = screen.getByRole("button", { name: /Watch app/ });
    expect(row.getAttribute("data-kind")).toBe("master");
    expect(row.getAttribute("data-group")).toBe("working");
    expect(row.querySelector("[role=img][aria-label='Master']")).toBeTruthy();
    expect(row.querySelector("[data-row-status]")?.textContent).toBe("Four of nine landed");
    expect(row.querySelector("[data-row-status] [data-slot=status-word]")).toBeNull();
  });

  it("a child the batch's list marks out of reach waits on the link under Waiting, never under Needs you", async () => {
    settleSteps();
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox([boxMeta({ id: "c-box", title: "Inbox", status: "running" })]);
    (batch as { children?: unknown }).children = [{ sessionId: "c-box", environmentId: "box", title: "Inbox", status: "running", linkDown: true }];
    onTestFinished(() => {
      delete (batch as { children?: unknown }).children;
    });
    renderView();
    await flush();
    const row = screen.getByRole("button", { name: /Inbox/ });
    expect(row.getAttribute("data-group")).toBe("waiting");
    expect(row.hasAttribute("data-dense")).toBe(true);
    expect(row.querySelector("[data-row-status]")?.textContent).toMatch(/the box/i);
  });

  describe("Summarize", () => {
    /** Three of the master's updates unseen (the head's and two more) and one he has seen, on a host that knows
     *  Summarize; `summary` null answers as an older host, with none. */
    function threeUnseen(summary: unknown = { through: 0 }) {
      const now = Date.now();
      const shown = status("Home is half done.", 60_000);
      link.status = shown;
      link.seen = { at: now - 30 * 60_000, lookedAt: now - 30 * 60_000 };
      const entries = [
        { kind: "status", at: shown.at, text: shown.line },
        { kind: "status", at: now - 5 * 60_000, text: "Search landed." },
        { kind: "status", at: now - 10 * 60_000, text: "Inbox landed." },
        { kind: "status", at: now - 2 * 60 * 60_000, text: "Started three threads." },
      ];
      link.timeline.set("head", { entries, before: null, ...(summary === null ? {} : { summary }) });
      return { shown, entries, now };
    }
    const press = () => document.querySelector<HTMLButtonElement>("[data-summarize]");
    const summarizeCalls = () => link.calls.filter((c) => c.method === "batch.summarize").map((c) => c.params);
    /** The host takes the order: the master has a minute to write the summary. */
    const asking = (until = 60_000) => {
      const at = Date.now();
      link.answers.set("batch.summarize", { through: 0, asking: { at, until: at + until } });
    };
    const open = async () => {
      renderView();
      await flush();
      await flush();
    };

    it("is offered on the rule while more than two updates are unseen, the head's counted", async () => {
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      threeUnseen();
      await open();
      expect(accountKinds()).toEqual(["update", "update", "rule", "earlier"]);
      expect(press()).toBeTruthy();
      expect(press()!.closest("[data-account='rule']")).toBeTruthy();
      expect(press()!.disabled).toBe(false);
      expect(press()!.textContent).toContain("Summarize");
    });

    /** A summary landed at the head and covers the two updates under it; older pages are still on the host and his
     *  seen mark is older than all of them. `through` 0 answers as though none had landed. */
    function landedOverOlder(through: "edge" | 0) {
      const now = Date.now();
      const shown = { ...status("Search and Inbox landed; Home is half done.", 60_000), summary: true as const };
      link.status = shown;
      link.seen = { at: now - 5 * 60 * 60_000, lookedAt: now - 5 * 60 * 60_000 };
      const edge = now - 30 * 60_000;
      const entries = [
        { kind: "status", at: shown.at, text: shown.line, seq: 90, ...(through === "edge" ? { summary: { through: edge, count: 2 } } : {}) },
        { kind: "status", at: now - 40 * 60_000, text: "Search landed." },
        { kind: "status", at: now - 50 * 60_000, text: "Inbox landed." },
      ];
      link.timeline.set("head", { entries, before: 500, summary: { through: through === "edge" ? edge : 0 } });
      link.timeline.set(500, { entries: [], before: 500 });
    }

    it("once a summary lands, older pages on the host behind its edge are no unseen loader: what it covers is seen", async () => {
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      landedOverOlder("edge");
      await open();
      expect(document.querySelector("[data-account='older'][data-unseen]")).toBeNull();
      expect(accountKinds()).not.toContain("older");
      expect(document.querySelector("[data-account='update'][data-unseen]")).toBeNull();
    });

    it("without one, the same pages short of his mark end the unseen side in Load older updates", async () => {
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      landedOverOlder(0);
      await open();
      expect(document.querySelector("[data-account='older'][data-unseen]")?.textContent).toBe("Load older updates");
    });

    it("a press sends one batch.summarize and reads busy while the master writes; a second press sends nothing", async () => {
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      threeUnseen();
      asking();
      await open();
      fireEvent.click(press()!);
      expect(summarizeCalls()).toEqual([{ masterId: "m" }]);
      await flush();
      expect(press()!.disabled).toBe(true);
      expect(press()!.getAttribute("aria-busy")).toBe("true");
      fireEvent.click(press()!);
      await flush();
      expect(summarizeCalls()).toHaveLength(1);
      expect(toasts).toEqual([]);
    });

    it("the summary landing archives the updates it covers behind the fold and takes the press away; its row says Summary", async () => {
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      const { shown, entries } = threeUnseen();
      asking();
      await open();
      fireEvent.click(press()!);
      await flush();
      expect(press()!.getAttribute("aria-busy")).toBe("true");
      // The master writes the summary as its next status; the host's next answer archives what it covers.
      const written = { line: "Search and Inbox landed; Home is half done.", at: Date.now(), movedAt: null, stale: false, summary: true };
      const summaryEntry = { kind: "status", at: written.at, text: written.line, seq: 90, summary: { through: shown.at, count: 3 } };
      link.timeline.set("head", { entries: [summaryEntry, ...entries], before: null, summary: { through: shown.at } });
      act(() => link.push({ push: "board-status", masterId: "m", status: written } as unknown as ServerPush));
      await settle(550);
      await flush();
      expect(timelineReads()).toHaveLength(2);
      // The summary heads the board, new to him by its own weight; every update it covers is behind the fold, and with
      // no update row unseen there is no rule.
      expect(head().querySelector("[data-status-words]")?.textContent).toBe(written.line);
      expect(head().querySelector("[data-status-age]")?.hasAttribute("data-summary")).toBe(true);
      expect(head().querySelector("[data-status-age]")?.textContent).toBe("Summarized just now");
      expect(accountKinds()).toEqual(["earlier"]);
      expect(press()).toBeNull();
      expect(document.querySelector("[data-account='update'][data-unseen]")).toBeNull();
      fireEvent.click(document.querySelector<HTMLElement>("[data-fold='earlier']")!);
      await flush();
      const list = document.querySelector<HTMLElement>("[data-board-column='all']")!;
      expect(list.textContent).toContain("Search landed.");
      expect(list.textContent).toContain("Inbox landed.");
      expect(toasts).toEqual([]);
      // The master moves on: the summary is a row now, and says what it is.
      const next = status("Home landed.", 0);
      link.timeline.set("head", { entries: [{ kind: "status", at: next.at, text: next.line }, summaryEntry, ...entries], before: null, summary: { through: shown.at } });
      act(() => link.push({ push: "board-status", masterId: "m", status: next } as unknown as ServerPush));
      await settle(550);
      await flush();
      const row = [...document.querySelectorAll<HTMLElement>("[data-account='update']")].find((u) => u.textContent?.includes(written.line))!;
      expect(row).toBeTruthy();
      expect(row.querySelector("[data-summary]")?.textContent?.trim()).toBe("Summary");
      expect(row.getAttribute("aria-label")).toMatch(/^Go to the summary of /);
      // Two unseen (the head's and the summary): no press.
      expect(press()).toBeNull();
    });

    it("a refusal says so and leaves the press to press again", async () => {
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      threeUnseen();
      link.fail.set("batch.summarize", "the master is paused");
      await open();
      fireEvent.click(press()!);
      await flush();
      await waitFor(() => expect(toasts).toEqual([{ message: "Couldn't summarize", description: "iOS batch 2: The master is paused" }]));
      expect(press()!.disabled).toBe(false);
      expect(press()!.hasAttribute("aria-busy")).toBe(false);
      fireEvent.click(press()!);
      await flush();
      expect(summarizeCalls()).toHaveLength(2);
    });

    it("a reply lost after the order left says no failure and holds the press; the timeline read when the link is back shows the summary, and the press goes as on success", async () => {
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      const { shown, entries } = threeUnseen();
      await open();
      // The host takes the order and the link drops before its answer: until it is back every read fails unsent.
      let down = false;
      const request = link.request.bind(link);
      const spy = vi.spyOn(link, "request").mockImplementation(((method: string, params?: unknown) => {
        if (method === "batch.summarize") {
          down = true;
          return request(method, params).then(() => Promise.reject(new ConnectionLostError("connection closed")));
        }
        return down ? Promise.reject(new ConnectionLostError("not connected")) : request(method, params);
      }) as typeof link.request);
      onTestFinished(() => spy.mockRestore());
      fireEvent.click(press()!);
      await flush();
      await flush();
      expect(toasts).toEqual([]);
      expect(press()!.getAttribute("aria-busy")).toBe("true");
      fireEvent.click(press()!);
      await flush();
      expect(summarizeCalls()).toHaveLength(1);
      // The master wrote the summary meanwhile; the link opens a new session, and the timeline is read again at once.
      const written = { line: "Search and Inbox landed; Home is half done.", at: Date.now(), movedAt: null, stale: false, summary: true };
      link.status = written;
      link.timeline.set("head", { entries: [{ kind: "status", at: written.at, text: written.line, seq: 90, summary: { through: shown.at, count: 3 } }, ...entries], before: null, summary: { through: shown.at } });
      const reads = timelineReads().length;
      down = false;
      act(() => link.reopen());
      await flush();
      await flush();
      expect(timelineReads().length).toBeGreaterThan(reads);
      expect(head().querySelector("[data-status-words]")?.textContent).toBe(written.line);
      expect(accountKinds()).toEqual(["earlier"]);
      expect(press()).toBeNull();
      expect(toasts).toEqual([]);
    });

    it("a wait that ends with no summary says nothing was archived, and the press is pressable again", async () => {
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      const { entries } = threeUnseen();
      asking(100);
      await open();
      fireEvent.click(press()!);
      await flush();
      expect(press()!.getAttribute("aria-busy")).toBe("true");
      // The host's wait is over and the master wrote nothing: the read after it (1.5 s past the end) says so.
      link.timeline.set("head", { entries, before: null, summary: { through: 0 } });
      await settle(1_800);
      await flush();
      await waitFor(() => expect(toasts).toEqual([{ message: "Couldn't summarize", description: "iOS batch 2: The master did not answer in time. Nothing was archived" }]));
      expect(accountKinds()).toEqual(["update", "update", "rule", "earlier"]);
      expect(press()!.disabled).toBe(false);
      expect(press()!.hasAttribute("aria-busy")).toBe(false);
    });

    it("an older host, whose timeline says nothing of Summarize, offers no press", async () => {
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      threeUnseen(null);
      await open();
      expect(accountKinds()).toEqual(["update", "update", "rule", "earlier"]);
      expect(press()).toBeNull();
    });

    it("a key that may only read is offered no press", async () => {
      access.hello = { environmentId: "local", contract: 1, caps: ["read"], key: { id: "k" } };
      onTestFinished(() => {
        access.hello = null;
      });
      seed([meta({ id: "c-run", title: "Home", status: "running" })]);
      threeUnseen();
      await open();
      expect(document.querySelector("[data-account='rule']")).toBeTruthy();
      expect(press()).toBeNull();
    });
  });
});

describe("a board push re-renders what it changed", () => {
  it("50 step-log pushes re-render the step's row alone: no thread row, boundary, head, chat footer, transcript or composer; one child's meta its row alone", async () => {
    const { devRenders } = await import("../../lib/devRenders");
    seed([meta({ id: "c-a", title: "Home screen", status: "running", createdAt: 1 }), meta({ id: "c-b", title: "Inbox", status: "running", createdAt: 2 })]);
    const drew = { transcript: 0, composer: 0 };
    const Transcript = () => (drew.transcript++, <div data-probe-transcript />);
    const ComposerProbe = () => (drew.composer++, <div data-probe-composer />);
    // The pane's render functions are stable across a board push, as SessionPane keeps them.
    const slots = { transcript: <Transcript />, strip: null, composer: <ComposerProbe /> };
    const renderSlots = () => slots;
    render(
      <SessionActionsContext.Provider value={actions}>
        <MasterView {...props} renderSlots={renderSlots} />
      </SessionActionsContext.Provider>,
    );
    await flush();
    expect(document.querySelector("[data-step='gate']")).toBeTruthy();
    // The console is behind the row's press: opened, a log line has somewhere to draw.
    fireEvent.click(document.querySelector<HTMLElement>("[data-step='gate']")!);
    await flush();
    const head = document.querySelector("[data-status-head]")!;
    const before = { step: devRenders.stepRow ?? 0, boundary: devRenders.rowBoundary ?? 0, footer: devRenders.chatFooter ?? 0, shell: shellRenders.n, ...drew };
    expect(before.boundary).toBeGreaterThan(0);
    expect(before.footer).toBeGreaterThan(0);
    rowReads.length = 0;
    // The gate's console: four pushes a second, each two lines more, as the host's batch-delta.
    const gate = RUNNING_STEPS.find((s) => s.status === "running")!;
    for (let i = 0; i < 50; i++) {
      act(() =>
        link.push({
          push: "batch-delta",
          state: { ...batch, steps: batch.steps.map((s) => (s.id === gate.id ? { ...s, log: { from: 2 + i * 2, lines: [`vitest: file ${i}a`, `vitest: file ${i}b`] } } : s)) },
        } as unknown as ServerPush),
      );
    }
    await flush();
    expect(document.querySelector("[data-console='gate']")!.textContent).toContain("vitest: file 49b");
    expect((devRenders.stepRow ?? 0) - before.step).toBeGreaterThanOrEqual(1);
    expect((devRenders.rowBoundary ?? 0) - before.boundary).toBe(0);
    // The board around the rows did not render: the shell (and the head in it) is the node it was.
    expect(shellRenders.n).toBe(before.shell);
    expect(document.querySelector("[data-status-head]")).toBe(head);
    expect((devRenders.chatFooter ?? 0) - before.footer).toBe(0);
    expect(drew).toEqual({ transcript: before.transcript, composer: before.composer });
    expect(rowReads.filter(Boolean)).toEqual([]);

    // One child's meta moves its row alone: the view and the other row stay.
    const { environmentId: _e, ...wire } = meta({ id: "c-a", title: "Home screen", status: "running", createdAt: 1, activity: "Running lint" });
    act(() => link.push({ push: "session", session: wire } as unknown as ServerPush));
    // The store tells meta listeners once per frame.
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.getByText("Running lint")).toBeTruthy();
    expect(new Set(rowReads.filter(Boolean))).toEqual(new Set(["c-a"]));
    expect((devRenders.rowBoundary ?? 0) - before.boundary).toBe(0);
    expect((devRenders.chatFooter ?? 0) - before.footer).toBe(0);
  });

  it("a change the board does draw still lands: a child that blocks the batch says so on its row", async () => {
    seed([meta({ id: "c-a", title: "Home screen", status: "idle", createdAt: 1 })]);
    renderView();
    await flush();
    act(() => link.push({ push: "batch-delta", state: { ...batch, blocked: { sessionId: "c-a", why: "no-turn" } } } as unknown as ServerPush));
    await flush();
    expect(screen.getByRole("button", { name: /Home screen/ }).textContent).toContain("Ended its turn without completing");
  });
});

describe("the orders and the selection (lane E3)", () => {
  /** His messages to the master, as the host got them. */
  const told = (): string[] => link.calls.filter((c) => c.method === "queue.add").map((c) => (c.params as { text: string }).text);
  const steered = (): boolean => link.calls.filter((c) => c.method === "queue.add").every((c) => (c.params as { sessionId: string; steer?: boolean }).sessionId === "m" && (c.params as { steer?: boolean }).steer === true);
  const rowOf = (name: RegExp): HTMLElement => screen.getByRole("button", { name });
  const selectedIds = (): (string | null)[] => [...document.querySelectorAll("[data-selected]")].map((r) => r.getAttribute("data-menu-id"));
  const bar = (): HTMLElement | null => document.querySelector<HTMLElement>("[data-selection-bar]");
  const menuOf = async (name: RegExp): Promise<HTMLElement> => {
    fireEvent.click(within(rowOf(name)).getByRole("button", { name: "Thread actions" }));
    return screen.findByRole("menu", { name: "Thread actions" });
  };
  const REVIEW = "Review round 2 of 2: Opus 9, Sol 7.5; fixing Sol's two notes";

  it("End review and land is in the menu of a row in a review round, and sends the master one message naming that thread", async () => {
    seed([meta({ id: "c-rev", title: "Inbox swipe", status: "running", createdAt: 1 }), meta({ id: "c-run", title: "Home", status: "running", createdAt: 2 })]);
    link.digests.set("c-rev", { state: REVIEW });
    renderView();
    await flush();
    // A row not in a round has no such press.
    expect(within(await menuOf(/Home/)).queryByText("End review and land")).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await flush();
    fireEvent.click(within(await menuOf(/Inbox swipe/)).getByText("End review and land"));
    await flush();
    expect(told()).toEqual(['Tell "Inbox swipe" (c-rev) to end its review now: run no more rounds, say what is left in its final message, then land.']);
    expect(steered()).toBe(true);
    // The press starts, stops and lands nothing itself: the master acts.
    expect(link.calls.some((c) => ["session.interrupt", "session.send", "session.create", "session.batch"].includes(c.method))).toBe(false);
  });

  it("the Working heading offers End reviews and land while two or more threads are in a round: its confirm names them, then one message names each", async () => {
    seed([
      meta({ id: "c-a", title: "Inbox swipe", status: "running", createdAt: 1 }),
      meta({ id: "c-b", title: "Tabs", status: "running", createdAt: 2 }),
      meta({ id: "c-run", title: "Home", status: "running", createdAt: 3 }),
    ]);
    renderView();
    await flush();
    // No thread in a round: the heading has no press.
    expect(document.querySelector("[data-end-reviews]")).toBeNull();
    await act(async () => {
      link.push({ push: "board", masterId: "m", sessionId: "c-a", digest: { state: REVIEW } } as ServerPush);
      await new Promise((r) => setTimeout(r, 300));
    });
    // One thread in a round: its press is in its own row's menu, where it says which thread; the heading has none.
    expect(document.querySelector("[data-end-reviews]")).toBeNull();
    await act(async () => {
      link.push({ push: "board", masterId: "m", sessionId: "c-b", digest: { state: "Review round 1 of 2: waiting on Sol" } } as ServerPush);
      await new Promise((r) => setTimeout(r, 300));
    });
    const press = within(header("working")).getByRole("button", { name: "End reviews and land" });
    // The heading is still named by its word alone.
    expect(screen.getByRole("heading", { name: "Working" })).toBe(header("working"));
    fireEvent.click(press);
    expect(told()).toEqual([]);
    const dialog = await confirmDialog();
    expect(within(dialog).getByText("End 2 reviews and land?")).toBeTruthy();
    expect(within(dialog).getByText("Inbox swipe and Tabs stop reviewing, say what is left, and land.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "End 2" }));
    await flush();
    expect(told()).toEqual([
      ["Tell these 2 threads to end their reviews now. Each runs no more rounds, says what is left in its final message, then lands.", '- "Inbox swipe" (c-a)', '- "Tabs" (c-b)'].join("\n"),
    ]);
  });

  it("Start another like this… takes his one line and asks the master for a thread of the same type by its rules", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", threadType: "planning", createdAt: 1 })]);
    renderView();
    await flush();
    fireEvent.click(within(await menuOf(/Home/)).getByText("Start another like this…"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Start another like Home")).toBeTruthy();
    const start = within(dialog).getByRole("button", { name: "Start" }) as HTMLButtonElement;
    // Nothing typed: nothing to start.
    expect(start.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Task" }), { target: { value: "Plan the watch app" } });
    fireEvent.click(start);
    await flush();
    expect(told()).toEqual([
      'Start one more thread like "Home" (c-run): the same type (planning) on the same host. Use the model your rules give its role, else the one it runs on (Claude Opus 5.5, high effort, 1M context). Its task: Plan the watch app',
    ]);
    expect(startThread).not.toHaveBeenCalled();
    expect(link.calls.some((c) => c.method === "session.create")).toBe(false);
  });

  it("a refused order stays in its dialog as the red line, with what he typed", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    link.fail.set("queue.add", "the master is moving to another host");
    renderView();
    await flush();
    fireEvent.click(within(await menuOf(/Home/)).getByText("Start another like this…"));
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByRole("textbox", { name: "Task" }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "One more" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await flush();
    expect(within(dialog).getByText("The master is moving to another host").className).toContain("text-destructive");
    // The dialog is still open, its verb live again for another try.
    expect((within(dialog).getByRole("button", { name: "Start" }) as HTMLButtonElement).disabled).toBe(false);
    expect(field.value).toBe("One more");
  });

  it("Plan each… and Build each… are in the + menu: a list is one thread a line, the verb says how many", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    renderView();
    await flush();
    const head = document.querySelector("[data-view-header]") as HTMLElement;
    fireEvent.click(within(head).getByRole("button", { name: "Add thread" }));
    expect(await screen.findByRole("menuitem", { name: "Build each…" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Plan each…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Plan each" })).toBeTruthy();
    // Nothing typed is what the master last listed: the verb is live.
    expect((within(dialog).getByRole("button", { name: "Plan each" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(within(dialog).getByRole("textbox", { name: "What to plan" }), { target: { value: "- Vault display\n- Backend\n- Loot tables" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Plan 3" }));
    await flush();
    expect(told()).toEqual([
      ["Start one planning thread for each of these 3. Name no model, so each runs on the one your rules give its role, and queue any that must wait for another.", "- Vault display", "- Backend", "- Loot tables"].join("\n"),
    ]);
    expect(link.calls.some((c) => c.method === "session.create")).toBe(false);
  });

  it("a key that may not send the master a message has no order anywhere", async () => {
    seed([meta({ id: "c-rev", title: "Inbox swipe", status: "running", createdAt: 1 })]);
    link.digests.set("c-rev", { state: REVIEW });
    access.hello = { environmentId: "local", contract: 1, caps: ["read"], key: { id: "k" } };
    onTestFinished(() => {
      access.hello = null;
    });
    renderView();
    await flush();
    expect(document.querySelector("[data-end-reviews]")).toBeNull();
    expect(within(document.querySelector("[data-view-header]") as HTMLElement).queryByRole("button", { name: "Add thread" })).toBeNull();
  });

  it("⌘-click adds a row to the selection and takes it out, Shift-click takes the run, and a plain click still opens the thread", async () => {
    seed([
      meta({ id: "c-a", title: "Alpha", status: "running", createdAt: 1 }),
      meta({ id: "c-b", title: "Bravo", status: "running", createdAt: 2 }),
      meta({ id: "c-c", title: "Charlie", status: "running", createdAt: 3 }),
      meta({ id: "c-d", title: "Delta", status: "running", createdAt: 4 }),
    ]);
    renderView();
    await flush();
    expect(bar()).toBeNull();
    fireEvent.click(rowOf(/Alpha/), { metaKey: true });
    expect(selectedIds()).toEqual(["c-a"]);
    // Nothing opened: the board is still the pane.
    expect(document.querySelector("[data-child-view]")).toBeNull();
    expect(bar()?.querySelector("[data-selected-count]")?.textContent).toBe("1 selected");
    fireEvent.click(rowOf(/Charlie/), { shiftKey: true });
    expect(selectedIds()).toEqual(["c-a", "c-b", "c-c"]);
    // A run of selected rows is one block: its corners are the run's.
    expect(selectedIds().map((id) => document.querySelector(`[data-menu-id='${id}']`)?.getAttribute("data-selected"))).toEqual(["first", "mid", "last"]);
    expect(bar()?.querySelector("[data-selected-count]")?.textContent).toBe("3 selected");
    fireEvent.click(rowOf(/Bravo/), { metaKey: true });
    expect(selectedIds()).toEqual(["c-a", "c-c"]);
    expect(document.querySelector("[data-menu-id='c-a']")?.getAttribute("data-selected")).toBe("only");
    // Clear, from the bar, with the keyboard on it: the bar leaves, and the focus goes back to the list.
    const clear = within(bar()!).getByRole("button", { name: "Clear" });
    clear.focus();
    fireEvent.click(clear);
    expect(selectedIds()).toEqual([]);
    expect(bar()).toBeNull();
    expect(document.activeElement?.getAttribute("data-menu-id")).toBe("c-a");
    // The same by Escape from a control of the bar.
    fireEvent.click(rowOf(/Charlie/), { metaKey: true });
    const pause = within(bar()!).getByRole("button", { name: "Pause" });
    pause.focus();
    fireEvent.keyDown(pause, { key: "Escape" });
    expect(bar()).toBeNull();
    expect(document.activeElement?.getAttribute("data-menu-id")).toBe("c-c");
    // What is selected is said from a region that was there before the first pick.
    expect(document.querySelector("[data-selection-said]")?.getAttribute("aria-live")).toBe("polite");
    expect(document.querySelector("[data-selection-said]")?.textContent).toBe("");
    fireEvent.click(rowOf(/Delta/));
    await flush();
    expect(document.querySelector("[data-child-view='c-d']")).toBeTruthy();
  });

  it("from the keyboard: the arrows walk the threads, Shift takes the run with them, ⌘A takes every row, Escape none", async () => {
    seed([
      meta({ id: "c-a", title: "Alpha", status: "running", createdAt: 1 }),
      meta({ id: "c-b", title: "Bravo", status: "running", createdAt: 2 }),
      meta({ id: "c-c", title: "Charlie", status: "idle", createdAt: 3 }),
    ]);
    renderView();
    await flush();
    const focused = () => document.activeElement?.getAttribute("data-menu-id");
    rowOf(/Alpha/).focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(focused()).toBe("c-b");
    expect(selectedIds()).toEqual([]);
    // Across a group's heading: the next thread is the Landed one.
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown", shiftKey: true });
    expect(focused()).toBe("c-c");
    expect(selectedIds()).toEqual(["c-b", "c-c"]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", shiftKey: true });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", shiftKey: true });
    // The run is measured from where it began: it turns round, it does not grow.
    expect(selectedIds()).toEqual(["c-a", "c-b"]);
    fireEvent.keyDown(document.activeElement!, { key: "a", metaKey: true });
    expect(selectedIds()).toEqual(["c-a", "c-b", "c-c"]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(selectedIds()).toEqual([]);
    // Shift+Space is the keyboard's ⌘-click: one row in or out, wherever the others are.
    rowOf(/Alpha/).focus();
    fireEvent.keyDown(document.activeElement!, { key: " ", shiftKey: true });
    rowOf(/Charlie/).focus();
    fireEvent.keyDown(document.activeElement!, { key: " ", shiftKey: true });
    expect(selectedIds()).toEqual(["c-a", "c-c"]);
    expect(document.querySelector("[data-selection-said]")?.textContent).toBe("2 selected");
    // While rows are selected the list keeps room under its last row for the bar, and a row brought into view stops above it.
    expect(document.querySelector("[data-board-scroller]")?.className.split(/\s+/)).toEqual(expect.arrayContaining(["pb-14", "scroll-pb-14"]));
    fireEvent.keyDown(document.activeElement!, { key: " ", shiftKey: true });
    expect(selectedIds()).toEqual(["c-a"]);
    expect(document.querySelector("[data-child-view]")).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    rowOf(/Alpha/).focus();
    // Enter still opens the thread.
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    await flush();
    expect(document.querySelector("[data-child-view='c-a']")).toBeTruthy();
  });

  it("the fleet switches act on the selection: each rests with nothing to act on, Resume runs at once on each thread's host, Pause asks first", async () => {
    const { ThreadBatchDialog } = await import("../../chrome/ThreadBatchDialog");
    const { resetThreadBatchForTests } = await import("../../lib/threadBatch");
    resetThreadBatchForTests();
    onTestFinished(() => resetThreadBatchForTests());
    seed([
      meta({ id: "c-run", title: "Alpha", status: "running", createdAt: 1 }),
      meta({ id: "c-paused", title: "Bravo", status: "paused", createdAt: 2 }),
      meta({ id: "c-other", title: "Charlie", status: "running", createdAt: 3 }),
    ]);
    seedBox([boxMeta({ id: "b-paused", title: "Box tabs", status: "paused", createdAt: 4 })], true);
    const done = { attempted: [], succeeded: [], failed: [] };
    link.answers.set("session.batch", done);
    boxLink.answers.set("session.batch", done);
    render(
      <SessionActionsContext.Provider value={actions}>
        <MasterView {...props} />
        <ThreadBatchDialog />
      </SessionActionsContext.Provider>,
    );
    await flush();
    for (const name of [/Alpha/, /Bravo/, /Box tabs/]) fireEvent.click(rowOf(name), { metaKey: true });
    const switches = () => Object.fromEntries([...bar()!.querySelectorAll<HTMLButtonElement>("[data-switch]")].map((b) => [b.getAttribute("data-switch"), b.disabled]));
    // One runs, two are paused. Archive done is no selection switch (I R14-S1).
    expect(switches()).toEqual({ pause: false, resume: false, stop: false });
    fireEvent.click(within(bar()!).getByRole("button", { name: "Resume" }));
    await flush();
    const batches = (l: typeof link) => l.calls.filter((c) => c.method === "session.batch").map((c) => c.params);
    // Only the selected threads, each on its own host; Charlie was never selected.
    expect(batches(link)).toEqual([{ action: "resume", ids: ["c-paused"] }]);
    expect(batches(boxLink)).toEqual([{ action: "resume", ids: ["b-paused"] }]);
    link.calls = [];
    fireEvent.click(within(bar()!).getByRole("button", { name: "Pause" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Pause 1 running thread?")).toBeTruthy();
    expect(within(dialog).getByText(PAUSE_ALL_BODY)).toBeTruthy();
    expect(batches(link)).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Pause 1" }));
    await flush();
    await waitFor(() => expect(batches(link)).toEqual([{ action: "pause", ids: ["c-run"] }]));
  });

  it("Archive done is no selection switch: two selected and a third eligible row offer none anywhere, and Batch actions keeps it (I R14-S1)", async () => {
    const { resetThreadBatchForTests } = await import("../../lib/threadBatch");
    resetThreadBatchForTests();
    onTestFinished(() => {
      resetThreadBatchForTests();
      delete (batch as { done?: unknown }).done;
    });
    // Three finished rows; he selects two and leaves Charlie on the board to revisit its live look. An Archive done
    // here would reach Charlie too (the batch archive takes the host's whole list), so the selection never offers it.
    seed([meta({ id: "c-a", title: "Alpha", status: "idle", updatedAt: Date.now(), createdAt: 1 }), meta({ id: "c-b", title: "Bravo", status: "idle", updatedAt: Date.now(), createdAt: 2 }), meta({ id: "c-c", title: "Charlie", status: "idle", updatedAt: Date.now(), createdAt: 3 })]);
    (batch as { done?: string[] }).done = ["c-a", "c-b", "c-c"];
    renderView();
    await flush();
    await flush();
    for (const name of [/Alpha/, /Bravo/]) fireEvent.click(rowOf(name), { metaKey: true });
    // The bar: Pause, Resume, Stop alone.
    expect([...bar()!.querySelectorAll("[data-switch]")].map((b) => b.getAttribute("data-switch"))).toEqual(["pause", "resume", "stop"]);
    // The right-click menu on a selected row the same.
    fireEvent.contextMenu(rowOf(/Bravo/));
    const menu = await screen.findByRole("menu", { name: "Thread actions" });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Pause…", "Resume", "Stop…"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await flush();
    // The whole-batch act keeps its one home: Batch actions, whose count is the host's list, Charlie included.
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive done…" }));
    expect(within(screen.getByRole("dialog")).getByText("Archive 3 done threads?")).toBeTruthy();
  });

  it("a batch archive never deletes anything: no cleanup checkbox and no cleanup on the wire, whatever the threads hold (I R15-S2)", async () => {
    const { resetThreadBatchForTests } = await import("../../lib/threadBatch");
    resetThreadBatchForTests();
    onTestFinished(() => {
      resetThreadBatchForTests();
      delete (batch as { done?: unknown }).done;
    });
    // The threads hold worktrees and a simulator with hand-seeded data. A second thread can settle between the
    // count he read and the host's handling, so no batch confirm may promise a removal: resources leave only from
    // a thread's Resources, by name.
    seed([meta({ id: "c-a", title: "Alpha", status: "idle", updatedAt: Date.now(), createdAt: 1 }), meta({ id: "c-b", title: "Bravo", status: "idle", updatedAt: Date.now(), createdAt: 2 })]);
    (batch as { done?: string[] }).done = ["c-a", "c-b"];
    renderView();
    await flush();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Batch actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive done…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive 2" }));
    await waitFor(() => expect(link.calls.filter((c) => c.method === "batch.archive").map((c) => c.params)).toEqual([{ masterId: "m", which: "done" }]));
  });

  it("a selection holds threads, not rows: a plan's row taken over by its build is no longer selected", async () => {
    seed([meta({ id: "c-plan", title: "Search screen", status: "idle", threadType: "planning", createdAt: 1 }), meta({ id: "c-other", title: "Inbox", status: "running", createdAt: 3 })]);
    renderView();
    await flush();
    fireEvent.click(rowOf(/Search screen/), { metaKey: true });
    fireEvent.click(rowOf(/Inbox/), { metaKey: true });
    expect(selectedIds().sort()).toEqual(["c-other", "c-plan"]);
    // The plan starts its build: the row keeps its place and its title, and now shows a thread he never picked.
    const { environmentId: _e, ...build } = meta({ id: "c-build", title: "Search: the results", status: "running", planThreadId: "c-plan", createdAt: 5 });
    await act(async () => {
      link.push({ push: "session", session: build } as unknown as ServerPush);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(rowOf(/Search screen/).getAttribute("data-menu-id")).toBe("c-build");
    expect(selectedIds()).toEqual(["c-other"]);
    expect(bar()?.querySelector("[data-selected-count]")?.textContent).toBe("1 selected");
  });

  it("selection asks each thread's own host, not the master's: a key that only reads the master's host still acts on a thread it may operate", async () => {
    seed([meta({ id: "c-paused", title: "Alpha", status: "paused", createdAt: 1 })]);
    link.answers.set("session.batch", { attempted: [], succeeded: [], failed: [] });
    access.hello = { environmentId: "local", contract: 1, caps: ["read"], key: { id: "k" } };
    onTestFinished(() => {
      access.hello = null;
    });
    // Each host's key, as linkMay reads it (the real registry module): the thread's host lets this window operate.
    const { registry } = await import("../../lib/connection/registry");
    const keys = new Map<string, unknown>();
    const statusOf = vi.spyOn(registry, "statusOf").mockImplementation(((id: string) => ({ transport: "open", lastHello: keys.get(id) ?? null })) as never);
    onTestFinished(() => statusOf.mockRestore());
    const first = renderView();
    await flush();
    fireEvent.click(rowOf(/Alpha/), { metaKey: true });
    const resume = () => within(bar()!).getByRole("button", { name: "Resume" }) as HTMLButtonElement;
    expect(resume().disabled).toBe(false);
    fireEvent.click(resume());
    await flush();
    expect(link.calls.filter((c) => c.method === "session.batch").map((c) => c.params)).toEqual([{ action: "resume", ids: ["c-paused"] }]);
    first.unmount();
    // A key that may not operate the thread's host: the row can be picked, and every switch rests.
    keys.set("local", { environmentId: "local", contract: 3, caps: ["read"], key: { id: "k-local" } });
    link.calls = [];
    renderView();
    await flush();
    fireEvent.click(rowOf(/Alpha/), { metaKey: true });
    expect([...bar()!.querySelectorAll<HTMLButtonElement>("[data-switch]")].every((b) => b.disabled)).toBe(true);
  });

  it("an order names a thread on another host by that host's own id, as the master's tools take it", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    seedBox([boxMeta({ id: "b-rev", title: "Box tabs", status: "running", createdAt: 2 })], true);
    boxLink.digests.set("b-rev", { state: REVIEW });
    // The box answers as its own id, which is not this window's slot for it.
    const hostIdOf = vi.spyOn(sessionStore, "hostIdOf").mockImplementation((slot: string) => (slot === "box" ? "env_box9" : slot));
    onTestFinished(() => hostIdOf.mockRestore());
    renderView();
    await flush();
    await flush();
    fireEvent.click(within(await menuOf(/Box tabs/)).getByText("End review and land"));
    await flush();
    expect(told()).toEqual(['Tell "Box tabs" (env_box9:b-rev) to end its review now: run no more rounds, say what is left in its final message, then land.']);
  });

  it("a child the batch's list places on this machine by the machine's own id is still at home: its order names it bare", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    // The master's host names a child before the store holds it, and its list of children says where each lives by
    // the host's own id, which is not this window's slot ("local") for the same machine.
    const { environmentId: _e, ...wire } = meta({ id: "c-new", title: "Just started", status: "running", createdAt: 2 });
    link.boardChildren = [wire];
    link.digests.set("c-new", { state: REVIEW });
    (batch as { children?: unknown }).children = [{ sessionId: "c-new", environmentId: "env_mac1", title: "Just started", status: "running" }];
    onTestFinished(() => {
      delete (batch as { children?: unknown }).children;
    });
    const hostIdOf = vi.spyOn(sessionStore, "hostIdOf").mockImplementation((slot: string) => (slot === "local" ? "env_mac1" : slot));
    onTestFinished(() => hostIdOf.mockRestore());
    renderView();
    await flush();
    await flush();
    expect(sessionStore.metaOf("c-new")).toBeNull();
    // The row sits on the host the list names; its right-click is its menu.
    expect(rowOf(/Just started/).getAttribute("data-host")).toBe("env_mac1");
    fireEvent.contextMenu(rowOf(/Just started/));
    fireEvent.click(within(await screen.findByRole("menu", { name: "Thread actions" })).getByText("End review and land"));
    await flush();
    expect(told()).toEqual(['Tell "Just started" (c-new) to end its review now: run no more rounds, say what is left in its final message, then land.']);
  });

  it("a thread a limit holds has that limit's press for itself in its own menu, sent to the host the row would send it to", async () => {
    const until = Date.now() + 2 * 3_600_000;
    const fable = { kind: "rate_limited", account: "Personal", summary: "Personal is out of Fable", cause: "", limit: { window: { model: "Fable" }, resetsAt: until, asOf: Date.now(), room: false, fallback: true }, resume: { made: 3, state: "spent" } } as SessionMeta["failure"];
    seed([
      meta({ id: "c-a", title: "Inbox swipe", status: "error", canContinue: true, model: "claude-fable-5-2", failure: fable, createdAt: 1 }),
      meta({ id: "c-b", title: "Tabs", status: "error", canContinue: true, model: "claude-fable-5-2", failure: fable, createdAt: 2 }),
      meta({ id: "c-run", title: "Home", status: "running", createdAt: 3 }),
    ]);
    link.answers.set("session.batch", { attempted: [], succeeded: [], failed: [] });
    renderView();
    await flush();
    await flush();
    // The limit's own row offers it over both; the one thread's menu over that thread alone.
    expect(document.querySelector("[data-kind='limit']")?.textContent).toContain("Resume as Opus");
    fireEvent.contextMenu(rowOf(/Tabs/));
    fireEvent.click(within(await screen.findByRole("menu", { name: "Thread actions" })).getByText("Resume as Opus"));
    await flush();
    expect(link.calls.filter((c) => c.method === "session.batch").map((c) => c.params)).toEqual([{ action: "continueAsFallback", ids: ["c-b"] }]);
    // A thread no limit holds has no such row.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await flush();
    expect(within(await menuOf(/Home/)).queryByText("Resume as Opus")).toBeNull();
  });

  it("a row that leaves the board leaves the selection", async () => {
    seed([meta({ id: "c-a", title: "Alpha", status: "running", createdAt: 1 }), meta({ id: "c-b", title: "Bravo", status: "running", createdAt: 2 })]);
    renderView();
    await flush();
    for (const name of [/Alpha/, /Bravo/]) fireEvent.click(rowOf(name), { metaKey: true });
    expect(bar()?.querySelector("[data-selected-count]")?.textContent).toBe("2 selected");
    await act(async () => {
      link.push({ push: "session-removed", sessionIds: ["c-b"] } as ServerPush);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(selectedIds()).toEqual(["c-a"]);
    expect(bar()?.querySelector("[data-selected-count]")?.textContent).toBe("1 selected");
  });
});

// How far through its run a Working row is, and the batch in the head, is the host's number (etaPercent.ts
// `percentOf` over `eta.progress`), never the share of tasks ticked: the tally under the bar says that.
describe("the host's percent", () => {
  const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-menu-id='${id}']`)!;
  const done = (id: string) => rowOf(id).querySelector<HTMLElement>("[data-done='']");
  const tasks = (finished: number, total: number) => Array.from({ length: total }, (_, i) => ({ content: `Task ${i + 1}`, status: i < finished ? "completed" : i === finished ? "in_progress" : "pending" }));

  it("says the host's percent over the tally's own words: 41% done with 2 of 6 tasks", async () => {
    settleSteps();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.digests.set("c-run", { todos: tasks(2, 6), eta: withPercent(41) });
    renderView();
    await flush();
    await flush();
    expect(done("c-run")?.querySelector("[data-percent]")?.textContent).toBe("41% done");
    expect(done("c-run")?.querySelector<HTMLElement>("[data-bar] [data-slot=progress-indicator]")?.style.transform).toBe("translateX(-59%)");
    expect(done("c-run")?.querySelector("[data-task-press] [data-bar-tally]")?.textContent).toBe("2 of 6 tasks");
    expect(done("c-run")?.querySelector("[data-task-press]")?.getAttribute("aria-label")).toBe("Tasks: 2 of 6 done");
  });

  it("a row with tasks and a time but no percent from its host draws no figure and no bar; its tally is still the press that opens the list", async () => {
    settleSteps();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const { progress: _p, ...noPercent } = withPercent(41);
    link.digests.set("c-run", { todos: tasks(2, 6), eta: noPercent });
    renderView();
    await flush();
    await flush();
    // Its finish is drawn: the board has its time, only not its percent.
    expect(rowOf("c-run").querySelector("[data-clock]")?.hasAttribute("data-due")).toBe(true);
    const cell = done("c-run")!;
    expect(cell.querySelector("[data-percent]")).toBeNull();
    expect(cell.querySelector("[data-bar]")).toBeNull();
    expect(rowOf("c-run").querySelector("[data-percent], [data-bar]")).toBeNull();
    // The tally alone, on the line's 20px (no bar above it to reach over).
    expect([...cell.children].map((c) => c.hasAttribute("data-task-press"))).toEqual([true]);
    const press = () => cell.querySelector<HTMLElement>("[data-task-press]")!;
    expect(press().querySelector("[data-bar-tally]")?.textContent).toBe("2 of 6 tasks");
    expect(press().className.split(/\s+/)).toEqual(expect.arrayContaining(["h-5", "leading-5"]));
    fireEvent.click(press());
    await flush();
    expect(press().getAttribute("aria-expanded")).toBe("true");
    expect(within(rowOf("c-run").querySelector<HTMLElement>("[data-task-fold]")!).getAllByRole("listitem")).toHaveLength(6);
    expect(document.querySelector("[data-child-pane]")).toBeNull();
  });

  it("the head says the batch's percent before its finish while it has both, and none with no percent or no live finish", async () => {
    settleSteps();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    link.status = { line: "Home is half done.", at: Date.now() - 60_000, movedAt: null, stale: false };
    const t = Date.now();
    const finish = { at: t + 100 * 60_000, low: t, high: t + 200 * 60_000, asOf: t, basis: { from: "history", samples: 40 } };
    // 58% of the batch's expected work behind it, its clocks standing still for the case.
    link.eta = { finish, progress: { worked: 58 * 180_000, total: 18_000_000, rate: 0 }, coming: [] };
    const view = renderView();
    await flush();
    const head = () => document.querySelector<HTMLElement>("[data-status-head]")!;
    // The percent is a cell of its own, the quiet "Done" over the figure, before the finish's cell.
    const percent = head().querySelector("[data-head-cells] [data-head-percent]")!;
    expect(percent.textContent).toBe("58%");
    const doneCell = percent.closest("[data-head-done]")!;
    expect(doneCell.firstElementChild?.textContent).toBe("Done");
    expect(doneCell.lastElementChild).toBe(percent);
    expect(percent.compareDocumentPosition(head().querySelector("[data-head-cells] [data-finish]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // No percent from the host: the finish alone.
    view.unmount();
    link.eta = { finish, coming: [] };
    const again = renderView();
    await flush();
    expect(head().querySelector("[data-finish]")).toBeTruthy();
    expect(head().querySelector("[data-head-percent]")).toBeNull();
    // A percent with no finish, or one whose moment has passed: no percent either.
    again.unmount();
    link.eta = { progress: { worked: 58 * 180_000, total: 18_000_000, rate: 0 }, coming: [] };
    const third = renderView();
    await flush();
    expect(head().querySelector("[data-head-percent]")).toBeNull();
    third.unmount();
    link.eta = { finish: { ...finish, at: t - 24 * 60 * 60_000, low: t - 25 * 60 * 60_000, high: t - 23 * 60 * 60_000 }, progress: { worked: 58 * 180_000, total: 18_000_000, rate: 0 }, coming: [] };
    renderView();
    await flush();
    expect(head().querySelector("[data-finish]")).toBeNull();
    expect(head().querySelector("[data-head-percent]")).toBeNull();
    expect(head().querySelector("[data-head-cells]")).toBeNull();
  });

  it("a paused row with tasks keeps its plain tally under the host's figure and its bar, the bar muted", async () => {
    settleSteps();
    seed([meta({ id: "c-held", title: "Held", status: "paused", createdAt: 1 })]);
    link.digests.set("c-held", { todos: tasks(2, 6), eta: withPercent(41) });
    renderView();
    await flush();
    await flush();
    expect(rowOf("c-held").getAttribute("data-group")).toBe("working");
    const cell = done("c-held")!;
    expect([...cell.children].map((c) => (c.hasAttribute("data-percent") ? "percent" : c.querySelector("[data-bar]") ? "bar" : c.hasAttribute("data-tally") ? "tally" : "?"))).toEqual(["percent", "bar", "tally"]);
    expect(cell.querySelector("[data-percent]")?.textContent).toBe("41% done");
    expect(cell.querySelector("[data-bar]")?.getAttribute("data-fill")).toBe("muted");
    expect(cell.querySelector("[data-tally]")?.textContent).toBe("2 of 6 tasks");
    // No fold on a paused row: the tally is words, not a press.
    expect(rowOf("c-held").querySelector("[data-task-press]")).toBeNull();
  });

  it("a row whose time's moment has passed with no new one draws no percent and no bar beside its blank finish; its tally press stays", async () => {
    settleSteps();
    seed([meta({ id: "c-run", title: "Home", status: "running" })]);
    const t = Date.now();
    link.digests.set("c-run", { todos: tasks(2, 6), eta: { ...withPercent(41), at: t - 24 * 60 * 60_000, low: t - 25 * 60 * 60_000, high: t - 23 * 60 * 60_000, asOf: t - 26 * 60 * 60_000 } });
    renderView();
    await flush();
    await flush();
    expect(rowOf("c-run").querySelector("[data-clock]")?.textContent).not.toMatch(/Done by/);
    expect(rowOf("c-run").querySelector("[data-percent], [data-bar]")).toBeNull();
    expect(done("c-run")?.querySelector("[data-task-press] [data-bar-tally]")?.textContent).toBe("2 of 6 tasks");
  });

  it("a row on a host out of reach says no percent and draws no bar, its tally kept", async () => {
    seed([meta({ id: "c-home", title: "Home", status: "running" })]);
    seedBox([boxMeta({ id: "c-box", title: "Inbox", status: "running" })], true);
    boxLink.digests.set("c-box", { todos: tasks(2, 6), eta: withPercent(41) });
    const { rerender } = renderView();
    await flush();
    await flush();
    expect(done("c-box")?.querySelector("[data-percent]")?.textContent).toBe("41% done");
    // The box drops: what it said of its percent is from when it was last heard, so the row says none.
    hosts.statuses = new Map([
      ["local", { transport: "open", fresh: true }],
      ["box", { transport: "offline", fresh: false }],
    ]);
    rerender(
      <SessionActionsContext.Provider value={actions}>
        <MasterView {...props} />
      </SessionActionsContext.Provider>,
    );
    await flush();
    expect(rowOf("c-box").getAttribute("data-host-offline")).toBe("true");
    expect(rowOf("c-box").querySelector("[data-percent], [data-bar]")).toBeNull();
    expect(done("c-box")?.querySelector("[data-task-press] [data-bar-tally]")?.textContent).toBe("2 of 6 tasks");
  });
});

// The board is one column at every width (Landon: "always above each other"). What the two-column groups proved that
// still holds is proven here on the one list: Back lands on the row that opened a child, the arrows and Shift walk
// from Needs you into Working, and a pane that grows past the old two-column width keeps its list and its keyboard.
describe("one column at every width", () => {
  /** The board reads as wide as asked (jsdom lays nothing out): the shell, and the board's element (the head's parent). */
  let px = 1440;
  function wide(width = 1440) {
    px = width;
    shell.width = width;
    const spy = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.querySelector(":scope > [data-status-head]") ? px : 0;
    });
    onTestFinished(() => spy.mockRestore());
  }
  const rowIn = (id: string) => document.querySelector<HTMLElement>(`[data-board-column='all'] [data-menu-id='${id}']`);
  const focused = () => document.activeElement?.getAttribute("data-menu-id");
  const selectedIds = (): (string | null)[] => [...document.querySelectorAll("[data-selected]")].map((r) => r.getAttribute("data-menu-id"));
  const back = async () => {
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    await act(() => new Promise((r) => setTimeout(r, 100)));
  };
  /** Two asks under Needs you, two working threads under Working. */
  const seedBoth = () =>
    seed([
      meta({ id: "c-ask", title: "Live Activity", status: "waiting", createdAt: 1 }),
      meta({ id: "c-ask2", title: "Pricing survey", status: "waiting", createdAt: 2 }),
      meta({ id: "c-run", title: "Home", status: "running", createdAt: 3 }),
      meta({ id: "c-two", title: "Inbox", status: "running", createdAt: 4 }),
    ]);

  it("Back from a thread opened from Needs you, or from Working, puts the keyboard back on its row in the one list", async () => {
    wide();
    seedBoth();
    renderView();
    await flush();
    for (const id of ["c-ask2", "c-two"]) {
      fireEvent.click(rowIn(id)!);
      await flush();
      expect(document.querySelector(`[data-child-pane='${id}']`)).toBeTruthy();
      await back();
      expect(document.activeElement).toBe(rowIn(id));
    }
  });

  it("the arrows walk from Needs you's last thread to Working's first and back, and Shift takes a run across the two", async () => {
    wide();
    seedBoth();
    renderView();
    await flush();
    rowIn("c-ask2")!.focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await flush();
    expect(focused()).toBe("c-run");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    await flush();
    expect(focused()).toBe("c-ask2");
    expect(selectedIds()).toEqual([]);
    rowIn("c-ask")!.focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown", shiftKey: true });
    await flush();
    expect(focused()).toBe("c-run");
    expect(selectedIds().sort()).toEqual(["c-ask", "c-ask2", "c-run"]);
  });

  it("a pane that grows past the old two-column width keeps its one list and the keyboard on its row", async () => {
    wide(800);
    // Every ResizeObserver the board holds, told by hand: the suite's stand-in never calls back.
    const observers: { tell: ResizeObserverCallback; els: Element[] }[] = [];
    const Real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      private readonly me: { tell: ResizeObserverCallback; els: Element[] };
      constructor(tell: ResizeObserverCallback) {
        this.me = { tell, els: [] };
        observers.push(this.me);
      }
      observe(el: Element) {
        this.me.els.push(el);
      }
      unobserve() {}
      disconnect() {
        this.me.els = [];
      }
    } as unknown as typeof ResizeObserver;
    onTestFinished(() => {
      globalThis.ResizeObserver = Real;
    });
    seedBoth();
    renderView();
    await flush();
    const list = document.querySelector("[data-board-column='all'] [data-board-scroller]");
    const row = rowIn("c-two")!;
    row.focus();
    px = 1440;
    shell.width = 1440;
    await act(() => observers.forEach((o) => o.els.length && o.tell([], o as unknown as ResizeObserver)));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect([...document.querySelectorAll("[data-board-column]")].map((c) => c.getAttribute("data-board-column"))).toEqual(["all"]);
    expect(document.querySelector("[data-board-column='all'] [data-board-scroller]")).toBe(list);
    expect(document.activeElement).toBe(row);
  });

  it("guesses each item's height before it is measured: headings 56px (the first 28), a Working row 60 (with a tally alone too), 72 with the host's percent over its tally, 20 a task more and 6 with its list open, a Waiting row and a coming one 48, a Landed row 32", async () => {
    settleSteps();
    const t = Date.now();
    link.eta = { coming: [{ kind: "planned", id: "p1", title: "Release notes", after: ["Search"], eta: { at: t + 3_600_000, low: t, high: t + 2 * 3_600_000, asOf: t, basis: { from: "estimates", samples: 0 } } }] };
    seed([
      meta({ id: "c-ask", title: "Live Activity", status: "waiting", createdAt: 1 }),
      meta({ id: "c-run", title: "Home", status: "running", createdAt: 2 }),
      meta({ id: "c-bar", title: "Inbox", status: "running", createdAt: 3 }),
      meta({ id: "c-pct", title: "Tabs", status: "running", createdAt: 4 }),
      meta({ id: "c-q", title: "Search", status: "queued", after: "c-run", createdAt: 5 }),
      meta({ id: "c-done", title: "Design foundations", status: "idle", createdAt: 6, updatedAt: LANDED_AT }),
    ]);
    const todos = [
      { content: "Read the brief", status: "completed" },
      { content: "Write the view", status: "in_progress" },
      { content: "Tests", status: "pending" },
    ];
    // Inbox has a task list and no percent from its host: its Done cell is the tally alone. Tabs has the host's percent.
    link.digests.set("c-bar", { todos });
    link.digests.set("c-pct", { todos, eta: withPercent(45) });
    /** Each item's name and the height the list gave it: the next item's offset less its own (jsdom measures nothing,
     *  and the suite's ResizeObserver never answers, so each is the list's first guess). */
    const heights = (): [string, number][] => {
      const pane = document.querySelector<HTMLElement>("[data-board-pane]")!;
      const items = [...pane.querySelectorAll<HTMLElement>(":scope > [data-item-key]")]
        .map((el) => ({ el, start: Number(/translateY\((-?[\d.]+)px\)/.exec(el.style.transform)?.[1] ?? 0) }))
        .sort((a, b) => a.start - b.start);
      const total = parseFloat(pane.style.height);
      const nameOf = (el: HTMLElement) =>
        el.querySelector("[data-group-header]") ? `heading ${el.querySelector("[data-group-header]")!.getAttribute("data-group-header")}` : el.querySelector("[data-coming]") ? "coming" : (el.querySelector("[data-menu-id]")?.getAttribute("data-menu-id") ?? "?");
      return items.map(({ el, start }, i) => [nameOf(el), (items[i + 1]?.start ?? total) - start]);
    };
    const view = renderView();
    await flush();
    await flush();
    expect(document.querySelector("[data-menu-id='c-bar'] [data-percent]")).toBeNull();
    expect(document.querySelector("[data-menu-id='c-pct'] [data-done=''] [data-percent]")?.textContent).toBe("45% done");
    expect(heights()).toEqual([
      ["heading needs", 28],
      ["c-ask", 48],
      ["heading working", 56],
      ["c-run", 60],
      ["c-bar", 60],
      ["c-pct", 72],
      ["heading waiting", 56],
      ["c-q", 48],
      ["coming", 48],
      ["heading landed", 56],
      ["c-done", 32],
    ]);
    // Their lists open, each row's guess grows by its three tasks and the list's air; a board opened afresh reads it.
    for (const id of ["c-bar", "c-pct"]) {
      fireEvent.click(document.querySelector<HTMLElement>(`[data-menu-id='${id}'] [data-done=''] [data-task-press]`)!);
      await flush();
    }
    view.unmount();
    renderView();
    await flush();
    await flush();
    for (const id of ["c-bar", "c-pct"]) expect(document.querySelector(`[data-menu-id='${id}'] [data-task-fold]`)).toBeTruthy();
    const of = (id: string) => heights().find(([name]) => name === id)?.[1];
    expect(of("c-bar")).toBe(60 + 3 * 20 + 6);
    expect(of("c-pct")).toBe(72 + 3 * 20 + 6);
  });
});

describe("Working sorted by finish", () => {
  const SORT_KEY = "docket.boardSort";
  beforeEach(() => localStorage.removeItem(SORT_KEY));
  afterEach(() => localStorage.removeItem(SORT_KEY));
  /** Working's items in document order, by their keys: the heading, its steps, its rows. */
  const working = (): (string | null)[] => [...document.querySelectorAll("[data-group='working'][data-item-key]")].map((e) => e.getAttribute("data-item-key"));
  const press = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>("[data-group-header='working'] button[data-group-times][data-sort]");
  const sortBy = async (): Promise<void> => {
    await act(async () => {
      fireEvent.click(press()!);
    });
  };
  const selectedIds = (): (string | null)[] => [...document.querySelectorAll("[data-selected]")].map((r) => r.getAttribute("data-menu-id"));
  const t = Date.now();
  const eta = (minutes: number) => ({ eta: { at: t + minutes * 60_000, low: t, high: t + 2 * minutes * 60_000, asOf: t, basis: { from: "history", samples: 40 } } });
  /** Four working threads, the board's order a b c d: c is due soonest, then a, then d; b has no finish. */
  function seedTimed(): void {
    seed([
      meta({ id: "c-a", title: "Alpha", status: "running", createdAt: 1 }),
      meta({ id: "c-b", title: "Bravo", status: "running", createdAt: 2 }),
      meta({ id: "c-c", title: "Charlie", status: "running", createdAt: 3 }),
      meta({ id: "c-d", title: "Delta", status: "running", createdAt: 4 }),
    ]);
    link.digests.set("c-a", eta(40));
    link.digests.set("c-c", eta(20));
    link.digests.set("c-d", eta(90));
  }
  const BOARD = ["h:working", "s:gate", "r:c-a", "r:c-b", "r:c-c", "r:c-d"];
  const SOONEST = ["h:working", "s:gate", "r:c-c", "r:c-a", "r:c-d", "r:c-b"];
  const LATEST = ["h:working", "s:gate", "r:c-d", "r:c-a", "r:c-c", "r:c-b"];

  it("Done by over Working orders its rows soonest first, then latest first, then as the board has them, at once; rows with no finish last, the running step first", async () => {
    seedTimed();
    renderView();
    await flush();
    expect(working()).toEqual(BOARD);
    expect(press()?.getAttribute("data-sort")).toBe("board");
    expect(press()?.textContent).toBe("Done by");
    expect(press()?.getAttribute("aria-label")).toBe("Done by: in the board's order");
    await sortBy();
    expect(working()).toEqual(SOONEST);
    expect(press()?.getAttribute("data-sort")).toBe("soonest");
    expect(press()?.getAttribute("aria-label")).toBe("Done by: soonest first");
    await sortBy();
    expect(working()).toEqual(LATEST);
    expect(press()?.getAttribute("aria-label")).toBe("Done by: latest first");
    await sortBy();
    expect(working()).toEqual(BOARD);
    expect(press()?.getAttribute("data-sort")).toBe("board");
    expect(localStorage.getItem(SORT_KEY)).toBeNull();
  });

  it("Done over Working orders its rows by percent done, most first, then least first, then as the board has them; rows with no percent last both ways; one sort at a time", async () => {
    const far = (minutes: number, percent: number) => ({ eta: { ...eta(minutes).eta, progress: { worked: percent * 36_000, total: 3_600_000, rate: 0 } } });
    seed([
      meta({ id: "c-a", title: "Alpha", status: "running", createdAt: 1 }),
      meta({ id: "c-b", title: "Bravo", status: "running", createdAt: 2 }),
      meta({ id: "c-c", title: "Charlie", status: "running", createdAt: 3 }),
      meta({ id: "c-d", title: "Delta", status: "running", createdAt: 4 }),
    ]);
    // a 41%, c 78%, d 12%; b has a finish and no percent (no task list): it sorts by finish and is last by percent.
    link.digests.set("c-a", far(40, 41));
    link.digests.set("c-b", eta(10));
    link.digests.set("c-c", far(20, 78));
    link.digests.set("c-d", far(90, 12));
    renderView();
    await flush();
    const done = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>("[data-group-header='working'] button[data-group-done]");
    const byDone = async (): Promise<void> => {
      await act(async () => {
        fireEvent.click(done()!);
      });
    };
    expect(working()).toEqual(BOARD);
    expect(done()?.textContent).toBe("Done");
    expect(done()?.getAttribute("aria-label")).toBe("Done: in the board's order");
    await byDone();
    expect(working()).toEqual(["h:working", "s:gate", "r:c-c", "r:c-a", "r:c-d", "r:c-b"]);
    expect(done()?.getAttribute("aria-label")).toBe("Done: most done first");
    expect(JSON.parse(localStorage.getItem(SORT_KEY)!)).toEqual({ m: "most" });
    await byDone();
    expect(working()).toEqual(["h:working", "s:gate", "r:c-d", "r:c-a", "r:c-c", "r:c-b"]);
    expect(done()?.getAttribute("aria-label")).toBe("Done: least done first");
    // A press on Done by takes the sort: soonest first, b's finish now its place.
    await act(async () => {
      fireEvent.click(document.querySelector<HTMLButtonElement>("[data-group-header='working'] button[data-group-times]")!);
    });
    expect(working()).toEqual(["h:working", "s:gate", "r:c-b", "r:c-c", "r:c-a", "r:c-d"]);
    expect(done()?.getAttribute("aria-label")).toBe("Done: sorted by finish instead");
    // And back: Done from a sort by finish starts at most done; twice more is the board's order, and nothing kept.
    await byDone();
    expect(done()?.getAttribute("data-sort")).toBe("most");
    await byDone();
    await byDone();
    expect(working()).toEqual(BOARD);
    expect(localStorage.getItem(SORT_KEY)).toBeNull();
    cleanup();
    // Kept like the other: a board opened with it draws that order from the first paint.
    localStorage.setItem(SORT_KEY, JSON.stringify({ m: "least" }));
    resetBoardViews();
    renderView();
    await flush();
    expect(done()?.getAttribute("data-sort")).toBe("least");
    expect(working()).toEqual(["h:working", "s:gate", "r:c-d", "r:c-a", "r:c-c", "r:c-b"]);
  });

  // Sol: the figures tick on the half-minute clock; an order read only on a push lagged behind them.
  it("a sort by percent follows the figures on the board's clock: a row that passes another between pushes moves at the tick, once settled", async () => {
    vi.useFakeTimers({ now: t, toFake: ["Date"] });
    try {
      const far = (percent: number, rate: number) => ({ eta: { ...eta(120).eta, progress: { worked: percent * 36_000, total: 3_600_000, rate } } });
      seed([meta({ id: "c-a", title: "Alpha", status: "running", createdAt: 1 }), meta({ id: "c-b", title: "Bravo", status: "running", createdAt: 2 })]);
      // Alpha at 50% and working; Bravo at 55% and standing still.
      link.digests.set("c-a", far(50, 1));
      link.digests.set("c-b", far(55, 0));
      localStorage.setItem(SORT_KEY, JSON.stringify({ m: "most" }));
      resetBoardViews();
      renderView();
      await flush();
      const rows = (): (string | null)[] => working().filter((k) => k?.startsWith("r:"));
      const figure = (id: string): string | null | undefined => document.querySelector(`[data-menu-id='${id}'] [data-done=''] [data-percent]`)?.textContent;
      expect(rows()).toEqual(["r:c-b", "r:c-a"]);
      // Ten minutes on, no push: Alpha's figure has passed Bravo's, and the order follows it.
      await act(async () => {
        vi.setSystemTime(t + 10 * 60_000);
        clockForTest.slowTick();
      });
      expect(figure("c-a")).toBe("66% done");
      expect(figure("c-b")).toBe("55% done");
      await act(() => new Promise((r) => setTimeout(r, ORDER_SETTLE_MS + 100)));
      expect(rows()).toEqual(["r:c-a", "r:c-b"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the choice for this master across an unmount and after the views are reset, and leaves another master's alone", async () => {
    localStorage.setItem(SORT_KEY, JSON.stringify({ other: "latest" }));
    seedTimed();
    renderView();
    await flush();
    // Another master's choice is not this one's.
    expect(working()).toEqual(BOARD);
    await sortBy();
    expect(working()).toEqual(SOONEST);
    expect(JSON.parse(localStorage.getItem(SORT_KEY)!)).toEqual({ other: "latest", m: "soonest" });
    cleanup();
    renderView();
    await flush();
    // Kept, and drawn in that order from the first paint: no settle to wait out.
    expect(press()?.getAttribute("data-sort")).toBe("soonest");
    expect(working()).toEqual(SOONEST);
    cleanup();
    // A relaunch: the views held in memory are gone, the kept choice is read again.
    resetBoardViews();
    renderView();
    await flush();
    expect(press()?.getAttribute("data-sort")).toBe("soonest");
    expect(working()).toEqual(SOONEST);
    await sortBy();
    await sortBy();
    expect(working()).toEqual(BOARD);
    expect(JSON.parse(localStorage.getItem(SORT_KEY)!)).toEqual({ other: "latest" });
  });

  // The rows' times arrive after the mount: inside the opening window the order they give is taken as it arrives.
  it("a board opened with a kept sort draws its rows in that order from the first paint", async () => {
    localStorage.setItem(SORT_KEY, JSON.stringify({ m: "soonest" }));
    seedTimed();
    renderView();
    await flush();
    expect(press()?.getAttribute("data-sort")).toBe("soonest");
    expect(working()).toEqual(SOONEST);
  });

  it("a selection holds the same threads through a re-order", async () => {
    seedTimed();
    renderView();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Alpha/ }), { metaKey: true });
    fireEvent.click(screen.getByRole("button", { name: /Delta/ }), { metaKey: true });
    expect(selectedIds()).toEqual(["c-a", "c-d"]);
    await sortBy();
    expect(working()).toEqual(SOONEST);
    expect(new Set(selectedIds())).toEqual(new Set(["c-a", "c-d"]));
    await sortBy();
    expect(working()).toEqual(LATEST);
    // Latest first, Delta then Alpha stand together: one block of two.
    expect(selectedIds()).toEqual(["c-d", "c-a"]);
    expect(selectedIds().map((id) => document.querySelector(`[data-menu-id='${id}']`)?.getAttribute("data-selected"))).toEqual(["first", "last"]);
  });

  it("a moved finish re-orders the rows only once it has settled, not in the same tick", async () => {
    seedTimed();
    renderView();
    await flush();
    await sortBy();
    expect(working()).toEqual(SOONEST);
    // Past the window his press opened: a moved time waits the settle from here on.
    await act(() => new Promise((r) => setTimeout(r, ORDER_OPEN_MS + 50)));
    // Delta's finish moves ahead of Charlie's.
    act(() => link.push({ push: "board", masterId: "m", sessionId: "c-d", digest: eta(10) } as unknown as ServerPush));
    await flush();
    expect(working()).toEqual(SOONEST);
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(working()).toEqual(SOONEST);
    await act(() => new Promise((r) => setTimeout(r, ORDER_SETTLE_MS + 100)));
    expect(working()).toEqual(["h:working", "s:gate", "r:c-d", "r:c-c", "r:c-a", "r:c-b"]);
  });

  it("offers no sort on Waiting's Done by, nor on Working's while none of its rows has a finish", async () => {
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 }), meta({ id: "c-queued", title: "Search", status: "queued", createdAt: 2 })]);
    link.eta = { coming: [{ kind: "planned", id: "p1", title: "Release notes", after: ["Search"], eta: eta(70).eta }] };
    renderView();
    await flush();
    // Waiting's word stands, as a word.
    const waiting = document.querySelector("[data-group-header='waiting'] [data-group-times]");
    expect(waiting?.textContent).toBe("Done by");
    expect(waiting?.tagName).not.toBe("BUTTON");
    expect(waiting?.hasAttribute("data-sort")).toBe(false);
    // Working has no finish: no word, no press.
    expect(document.querySelector("[data-group-header='working'] [data-group-times]")).toBeNull();
    expect(document.querySelector("[data-sort]")).toBeNull();
    // Its thread is given a finish: Working's word is the press.
    act(() => link.push({ push: "board", masterId: "m", sessionId: "c-run", digest: eta(30) } as unknown as ServerPush));
    await flush();
    expect(press()?.getAttribute("data-sort")).toBe("board");
    // Working's two words are its two presses, Done by percent and Done by by finish, and under 28rem its one press
    // (hidden from 28rem); Waiting's is still a word.
    expect([...document.querySelectorAll("[data-sort]")].map((el) => el.textContent)).toEqual(["Done", "Done by", "Done by"]);
    expect(document.querySelectorAll("[data-group-header='working'] [data-group-sort]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-group-header='waiting'] [data-sort]")).toHaveLength(0);
  });

  /** The run plan's own bones: the waiting region whose drawing is the plan card's sample, and no other region's. */
  const planBones = () => [...document.querySelectorAll('[data-region][aria-busy="true"]')].filter((region) => region.querySelector("[data-run-plan]"));
  /** A master whose planned rows are titles alone (`plan_threads` with no brief: no run plan), its plan's read left out. */
  const titlesOnly = async () => {
    resetPlanCache();
    seed([meta({ id: "c-run", title: "Home", status: "running", createdAt: 1 })]);
    link.eta = { coming: [{ kind: "planned", id: "p1", title: "Release notes" }] };
    link.held.set("runPlan.get", new Promise(() => undefined));
    render(
      <SessionActionsContext.Provider value={actions}>
        <MasterView {...props} renderChat={(opts) => <div data-testid="chat">{opts?.topSlot}chat</div>} />
      </SessionActionsContext.Provider>,
    );
    await flush();
  };

  it("draws no run plan bones for planned rows that are titles alone, on the open or on a return from a child thread, and draws them once the host raises its plan need", async () => {
    await titlesOnly();
    expect(planBones()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Home/ }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Back/i }));
    await flush();
    expect(planBones()).toHaveLength(0);
    act(() => {
      link.push({ push: "batch", state: { ...batch, needs: [{ id: "plan", title: "Proposed a plan", at: 1 }] } } as unknown as ServerPush);
    });
    await flush();
    expect(planBones()).toHaveLength(1);
    resetPlanCache();
  });

  it("draws the run plan's bones on a run-plan push for this master alone, with nothing else to redraw the page", async () => {
    await titlesOnly();
    act(() => {
      link.push({ push: "run-plan", masterId: "other", rev: 1, seq: 1, state: "proposed", toApprove: 1 } as unknown as ServerPush);
    });
    await flush();
    expect(planBones()).toHaveLength(0);
    act(() => {
      link.push({ push: "run-plan", masterId: "m", rev: 1, seq: 1, state: "proposed", toApprove: 1 } as unknown as ServerPush);
    });
    await flush();
    expect(planBones()).toHaveLength(1);
    resetPlanCache();
  });
});

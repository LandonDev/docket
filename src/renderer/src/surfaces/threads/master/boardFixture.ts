import type { BatchState, BoardDigest, FeedSeen, FeedSummary, MasterStatus, NeedsYou, TimelineEntry } from "@server/shared/contract-batch";
import type { BatchEta, Eta, ThreadEta } from "@server/shared/contract-eta";
import type { SessionMeta } from "../../../lib/tcserver/types";
import type { RowAgents } from "./agentSummary";
import { rowAgents } from "./agentSummary";
import { accountItems } from "./accountModel";
import { boardGroupOf, boardItems, expiryOf, limitRows, sortBy, stepRowsOf, waitOf, type BoardItem, type ListThread, expiryParts, rowTimed, workingOrder, type WorkingSort } from "./boardModel";
import { rowPercent } from "./rowBody";
import { modelMarkName } from "../ModelMark";

/**
 * Batches as plain objects, for the board's static previews
 * (board.preview.tsx) and the dom tests that keep them honest. No store,
 * no link; every row goes through the board's own rules (`fixtureItems`),
 * so a picture is the board's grouping and folds, never a drawing of them.
 *
 * `FIXTURE_ROWS` is a batch of seven (a question and a stopped thread under
 * Needs you, a watching and a paused one under Working, one of them on
 * another host, one a limit holds, one queued, one landed) with a shell
 * step running. `SMALL_BOARD` and `LARGE_BOARD` are the batches look C was
 * chosen on: nine threads and a running gate, and 150 rows with 60 landed.
 */

export const BOARD_FIXTURE_CLOCK = new Date(2026, 9, 27, 12, 8).getTime();
const at = BOARD_FIXTURE_CLOCK;

const base = (over: Partial<SessionMeta>): SessionMeta =>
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
    agentType: null,
    cwd: "/repo",
    archived: false,
    pinned: false,
    permission: "edits",
    context1m: true,
    masterId: "m",
    activity: null,
    failure: null,
    createdAt: 1,
    updatedAt: at,
    ...over,
  }) as SessionMeta;

export type FixtureRow = { meta: SessionMeta; digest: BoardDigest; agents: RowAgents | null; landed: boolean; tasksOpen?: boolean; blocked?: string };

const todos = (inHand: number, total: number, names: string[]) =>
  names.slice(0, total).map((content, i) => ({ content, status: i < inHand ? "completed" : i === inHand ? "in_progress" : "pending" }) as const);

const agent = (id: string, status: SessionMeta["status"], over: Partial<SessionMeta>) =>
  base({ id, parentId: "home", masterId: null as unknown as string, status, threadType: null as unknown as SessionMeta["threadType"], agentType: "implementer", ...over });

export const FIXTURE_ROWS: FixtureRow[] = [
  {
    meta: base({ id: "home", title: "Home screen", status: "running", activity: "Running ios:test", createdAt: 1 }),
    digest: { todos: todos(2, 7, ["Read the brief", "Lay out the list", "Wire the rows to the store", "Empty state", "Swipe actions", "Tests", "Docs"]) },
    agents: rowAgents([
      agent("a1", "waiting", { title: "Run the tests", activity: "Bash", createdAt: 2 }),
      agent("a2", "running", { title: "Rail rows", activity: "Editing Rail.tsx", createdAt: 3 }),
      agent("a3", "idle", { title: "Read the store", createdAt: 1 }),
    ]),
    landed: false,
  },
  {
    meta: base({ id: "pricing", title: "Pricing survey", status: "waiting", threadType: "research", activity: "WebFetch", provider: "codex", model: "gpt-6.1-sol", context1m: false, createdAt: 2 }),
    digest: {},
    agents: null,
    landed: false,
  },
  {
    meta: base({ id: "inbox", title: "Inbox swipe", status: "error", failure: { kind: "rate_limited", account: "Personal", summary: "Personal hit its 5-hour limit", cause: "" }, createdAt: 5 }),
    digest: {},
    agents: null,
    landed: false,
  },
  {
    meta: base({ id: "sleeper", title: "Release notes", status: "watching", threadType: "chat", environmentId: "box", activity: "Waiting on sleep 45 seconds", statusDetail: "sleep 45 seconds", createdAt: 6 }),
    digest: {},
    agents: null,
    landed: false,
  },
  { meta: base({ id: "tabs", title: "Tabs or spaces", status: "paused", threadType: "chat", reasoning: "medium", context1m: false, activity: "Running bun test", createdAt: 3 }), digest: {}, agents: null, landed: false },
  {
    meta: base({ id: "search", title: "Search plan", status: "queued", threadType: "planning", activity: "Queued  waiting for Home screen", statusDetail: "Waiting for Home screen", createdAt: 4 }),
    digest: {},
    agents: null,
    landed: false,
  },
  {
    meta: base({ id: "foundations", title: "Design foundations", status: "idle", createdAt: 0 }),
    digest: { todos: todos(4, 4, ["Tokens", "Type scale", "Icons", "Docs"]) },
    agents: null,
    landed: true,
  },
];

const SEVEN = ["Read the brief", "Rail rows", "Section headings", "Write the project header rows", "Tests", "Docs", "Look at it at 420 and 640px"];

/** The task bar's cases (board.preview.tsx `TaskBarPreview`): an
 *  implementation row with no tasks yet (no bar), 3/7 working folded and
 *  3/7 working with its list opened, 5/7 paused (its word and the tally,
 *  no bar), a finished row with every task ticked (one line) and one
 *  stopped at 5/7 (under Needs you, 5/7 at the line's end). */
export const TASK_BAR_ROWS: FixtureRow[] = [
  { meta: base({ id: "fresh", title: "Settings sheet", status: "running", activity: "Reading the brief", createdAt: 1 }), digest: {}, agents: null, landed: false },
  {
    meta: base({ id: "list", title: "Workspaces list with the project headers", status: "running", activity: "Editing Rail.tsx", createdAt: 2 }),
    digest: { todos: todos(3, 7, SEVEN) },
    agents: null,
    landed: false,
  },
  {
    meta: base({ id: "headers", title: "Project headers", status: "running", threadType: "orchestration", provider: "codex", model: "gpt-6.1-sol", context1m: false, activity: "Spawning", createdAt: 3 }),
    digest: { todos: todos(3, 7, SEVEN) },
    agents: null,
    landed: false,
    tasksOpen: true,
  },
  { meta: base({ id: "type", title: "Type scale", status: "paused", activity: "Running bun test", createdAt: 4 }), digest: { todos: todos(5, 7, SEVEN) }, agents: null, landed: false },
  { meta: base({ id: "tokens", title: "Design tokens", status: "idle", createdAt: 0 }), digest: { todos: todos(7, 7, SEVEN) }, agents: null, landed: true },
  { meta: base({ id: "icons", title: "Icon set", status: "stopped", createdAt: 0 }), digest: { todos: todos(5, 7, SEVEN) }, agents: null, landed: false },
];

/** Three implementation rows whose task lists differ in width
 *  (board.preview.tsx `TaskBarWidthPreview`): every bar is the same 35% of
 *  the pane, the tally follows each bar, and each open list keeps the column. */
export const TASK_BAR_WIDTH_ROWS: FixtureRow[] = [
  { meta: base({ id: "short", title: "Icons", status: "running", activity: "Editing icons.ts", createdAt: 1 }), digest: { todos: todos(1, 3, ["Read", "Draw", "Docs"]) }, agents: null, landed: false, tasksOpen: true },
  {
    meta: base({ id: "mid", title: "Rail rows", status: "running", activity: "Editing Rail.tsx", createdAt: 2 }),
    digest: { todos: todos(4, 12, ["Read the brief", "Rail rows", "Section headings", "Host glyph", "Hover actions", "Tests", "Docs", "Fixtures", "Light theme", "Dark theme", "Bundle check", "Land"]) },
    agents: null,
    landed: false,
    tasksOpen: true,
  },
  {
    meta: base({ id: "long", title: "Project headers", status: "running", activity: "Running bun test", createdAt: 3 }),
    digest: { todos: todos(2, 5, ["Read the brief", "Write the project header rows with their host glyphs", "Tests", "Docs", "Land"]) },
    agents: null,
    landed: false,
    tasksOpen: true,
  },
];

/** A fixture row as the list lays it out, with the row it draws. */
export type FixtureThread = ListThread & { row: FixtureRow };

/** One board as a fixture: its rows, the batch's state, the head's status and when he last looked. */
export type FixtureBoard = {
  rows: readonly FixtureRow[];
  batch: BatchState;
  status: MasterStatus | null;
  timeline: readonly TimelineEntry[];
  lookedAt: number;
  /** What he has seen of the master's account; absent, nothing reads unseen. */
  seen?: FeedSeen;
  /** The fixture's own "now", where it is not LOOK_CLOCK. */
  clock?: number;
  /** When the batch is done and what has not started; absent, the board is one whose host keeps no times. */
  eta?: BatchEta;
  /** The head's live line, the host's words for what the master does now (liveLine.ts); absent, none is drawn. */
  live?: string | null;
};

/** How he left the Updates section. */
export type FixtureView = { lines?: boolean; earlier?: boolean; more?: boolean; messages?: boolean; /** What Summarize has archived, and whether a summary is being written. */ summary?: FeedSummary; /** Stretches of seen updates folded, as One Docket's work log does (`foldStretches`); true: every one open. */ stretches?: boolean };

const threadOf = (row: FixtureRow): FixtureThread => {
  const wait = waitOf(row.meta, row.digest.wait);
  // A subagent that waits on him puts the row under Needs you, as the board's layout does (R1-O6).
  const asks = !!row.agents && (row.agents.lines.some((l) => l.state === "waiting") || row.agents.moreWaiting > 0);
  const group = boardGroupOf(row.meta, { wait: wait?.kind ?? null, blocked: !!row.blocked, asks, between: row.digest.eta?.job?.between });
  return { key: row.meta.id, id: row.meta.id, group, wait: wait?.kind ?? null, at: group === "landed" ? (row.digest.since ?? row.meta.updatedAt) : (row.digest.since ?? 0), ...(row.digest.eta ? { timed: true } : {}), row };
};

/** The fixture's list, through the board's own rules: its groups, its folds, a limit as one row, a step as a row. */
export function fixtureItems(
  board: Pick<FixtureBoard, "rows" | "batch" | "lookedAt"> & Partial<Pick<FixtureBoard, "status" | "timeline" | "seen" | "clock" | "eta">>,
  open: { queue: boolean; landed: boolean } = { queue: false, landed: false },
  view: FixtureView = {},
  sort: WorkingSort = "board",
  /** The master's host out of reach: its times are from when it was last heard, and none is drawn (MasterView's `untimed`). */
  untimed = false,
): BoardItem<FixtureThread>[] {
  const threads = board.rows.map(threadOf);
  const limits = limitRows(
    threads
      .filter((t) => t.wait === "limit")
      .map((t) => ({ id: t.id, title: t.row.meta.title, model: modelMarkName(t.row.meta.provider, t.row.meta.model), environmentId: t.row.meta.environmentId, ...(t.at ? { since: t.at } : {}), ...(t.row.digest.wait?.until ? { until: t.row.digest.wait.until } : {}) })),
  );
  const accountOf = (stretches: ReadonlySet<string>) => accountItems({
    entries: board.timeline ?? [],
    headAt: board.status?.at ?? null,
    seen: board.seen ?? null,
    now: board.clock ?? LOOK_CLOCK,
    lines: !!view.lines,
    earlier: !!view.earlier,
    more: !!view.more,
    messages: view.messages !== false,
    summary: view.summary ?? { through: 0 },
    hasOlder: false,
    busy: false,
    stretches,
    ...(view.stretches !== undefined ? { foldStretches: true } : {}),
  });
  const shut = accountOf(new Set());
  const account = view.stretches ? accountOf(new Set(shut.flatMap((i) => (i.kind === "stretch" ? [i.key] : [])))) : shut;
  // One mark for the board, as MasterView reads it: a fixture with no seen mark keeps its own last look.
  const looked = board.seen ? Math.max(board.seen.at, board.seen.lookedAt) : board.lookedAt;
  const etas = new Map(board.rows.map((row) => [row.meta.id, row.digest.eta]));
  const expired = expiryOf(threads, (id) => etas.get(id), board.eta?.coming, board.clock ?? LOOK_CLOCK);
  // Working by finish or by percent done, as MasterView orders it: each row's finish in view or its percent, the
  // board's own order among the rest.
  const passed = expiryParts(expired).gone;
  const byPercent = sortBy(sort) === "percent";
  const order = workingOrder(threads, sort, (row) => {
    const eta = row.row.digest.eta;
    if (!eta || !rowTimed(row, { untimed, gone: passed })) return null;
    return byPercent ? rowPercent(eta, board.clock ?? LOOK_CLOCK) : eta.at;
  });
  return boardItems({ threads, needs: board.batch.needs ?? [], limits, steps: stepRowsOf(board.batch.steps), open, lookedAt: looked, account, eta: board.eta, untimed, expired, sort, order });
}

const t = at - 5 * 60_000;

export const FIXTURE_BATCH: BatchState = {
  masterId: "m",
  rules: {
    land: "as-they-finish",
    then: "notify",
    summary: "Land, smoke test, gate",
    steps: [
      { id: "land", name: "Land", kind: "land" },
      { id: "smoke", name: "Smoke test", kind: "shell", run: "bun run smoke" },
      { id: "gate", name: "Gate", kind: "gate" },
    ],
  },
  steps: [
    { id: "land", status: "passed", detail: "", at: 1, startedAt: t - 90_000, endedAt: t } as BatchState["steps"][number],
    {
      id: "smoke",
      status: "running",
      detail: "",
      at: 2,
      startedAt: t,
      log: [
        "$ bun run smoke",
        "booting a scratch instance",
        "instance up on :9231",
        "✓ opens the board",
        "✓ a row opens its thread",
        "✓ Back returns to the board",
        "✓ the console follows its last line",
        "checking the queued row",
      ],
    } as BatchState["steps"][number],
    { id: "gate", status: "pending", detail: "", at: null, log: [] } as unknown as BatchState["steps"][number],
  ],
  landed: ["foundations"],
  pending: ["home", "pricing", "inbox", "sleeper", "tabs", "search"],
  held: [],
  blocked: null,
  finishedAt: null,
} as BatchState;


/** The seven-row batch as a board: a status two minutes old, nothing new to him. */
export const FIXTURE_BOARD: FixtureBoard = {
  rows: FIXTURE_ROWS,
  batch: FIXTURE_BATCH,
  status: { line: "Design foundations is done and the smoke test is running. Pricing survey waits on your approval.", at: at - 2 * 60_000, movedAt: at - 5 * 60_000, stale: false },
  timeline: [],
  lookedAt: at,
};

// ── the batches look C was chosen on ────────────────────────────────────

export const LOOK_CLOCK = new Date(2026, 11, 6, 21, 42).getTime();
const now = LOOK_CLOCK;
const MIN = 60_000;
/** A clock time on the fixture's day, or `daysAgo` before it. */
const on = (hour: number, minute: number, daysAgo = 0): number => new Date(2026, 11, 6 - daysAgo, hour, minute).getTime();

type Model = Pick<SessionMeta, "provider" | "model" | "reasoning" | "context1m">;
const OPUS: Model = { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: true };
const FABLE: Model = { provider: "claude", model: "claude-fable-5-2", reasoning: "high", context1m: true };
const SOL: Model = { provider: "codex", model: "gpt-6.2-sol", reasoning: "high", context1m: false };
const MODELS = [OPUS, OPUS, FABLE, OPUS, SOL];

const thread = (id: string, title: string, meta: Partial<SessionMeta>, digest: BoardDigest = {}, more: Partial<FixtureRow> = {}): FixtureRow => ({
  meta: base({ id, title, updatedAt: now, ...meta }),
  digest,
  agents: null,
  landed: false,
  ...more,
});
const ago = (minutes: number): number => now - minutes * MIN;
const TEN = on(22, 0);
/** Stopped on Fable's limit, which resets at 10:00 PM. */
const capped = (id: string, title: string, minutes: number): FixtureRow =>
  thread(id, title, { ...FABLE, status: "error", failure: { kind: "rate_limited", account: "Personal", summary: "Personal hit its 5-hour limit", cause: "" } }, { since: ago(minutes), wait: { kind: "limit", until: TEN } });
const landedRow = (id: string, title: string, when: number, model: Model = OPUS): FixtureRow => thread(id, title, { ...model, status: "idle", updatedAt: when }, { since: when }, { landed: true });
const queuedFor = (id: string, title: string, model: Model, minutes: number, wait: NonNullable<BoardDigest["wait"]>): FixtureRow =>
  thread(id, title, { ...model, status: wait.kind === "gate-queue" ? "running" : "queued" }, { since: ago(minutes), wait });

const HOME_TASKS = ["Read the brief", "Lay out the list", "Wire the rows to the store", "Empty state", "Swipe actions", "Tests", "Docs"];
const looksRow = thread("looks", "Watch face looks", { ...FABLE, status: "waiting", threadType: "planning" }, { since: ago(6), question: "Which of the three watch face looks?" });
const homeRow: FixtureRow = {
  ...thread("home", "Home screen", { ...OPUS, status: "running" }, { since: ago(41), state: "In review: the second pass found two things to fix", todos: todos(4, 7, HOME_TASKS) }),
  agents: rowAgents([
    agent("a1", "running", { title: "Rail rows", activity: "Editing Rail.swift", createdAt: 3 }),
    agent("a2", "running", { title: "Second review", activity: "Reading the diff", provider: "codex", model: "gpt-6.2-sol", createdAt: 4 }),
    agent("a3", "idle", { title: "Read the store", createdAt: 1 }),
  ]),
};
/** A master of its own batch: its line is its own status. */
const watchRow = thread("watch", "Watch app", { ...FABLE, status: "watching", threadType: "chat", isMaster: true }, { since: ago(4), state: "Four of nine parts are done. Complications is being reviewed." });

const GATE_LOG = [
  "$ bun run gate",
  "✓ typecheck 48s",
  "✓ guards 12s",
  "vitest src/main/server/batch.test.ts (14 tests) 120ms",
  "vitest src/renderer/src/lib/session.test.ts (31 tests) 84ms",
  "vitest ios/TempCodeClient (212 tests)",
];
const STEPS = [
  { id: "land", name: "Land", kind: "land" },
  { id: "gate", name: "Gate", kind: "gate" },
  { id: "shots", name: "Screenshot pass", kind: "shell", run: "bun run shots" },
  { id: "release", name: "Release", kind: "release" },
] as const;
const batchOf = (rows: readonly FixtureRow[], steps: BatchState["steps"], needs: NeedsYou[]): BatchState =>
  ({
    masterId: "m",
    rules: { land: "as-they-finish", then: "notify", steps: STEPS.map((s) => ({ ...s })) },
    steps,
    landed: rows.filter((r) => r.landed).map((r) => r.meta.id),
    pending: rows.filter((r) => !r.landed).map((r) => r.meta.id),
    held: [],
    blocked: null,
    finishedAt: null,
    needs,
  }) as BatchState;
const gateRunning = { id: "gate", name: "Gate", kind: "gate", status: "running", detail: "", at: ago(5), startedAt: ago(5), progress: { done: 12, total: 31, label: "vitest" }, log: GATE_LOG } as BatchState["steps"][number];
const landStep = { id: "land", name: "Land", kind: "land", status: "passed", detail: "", at: ago(11), log: [] } as BatchState["steps"][number];
const CODE: NeedsYou = { id: "n1", title: "Enter the code Apple sent to your phone", detail: "Push notifications, on the Mac", at: ago(3) };

const SMALL_ROWS: FixtureRow[] = [
  looksRow,
  homeRow,
  watchRow,
  queuedFor("live", "Live Activity strip", OPUS, 12, { kind: "gate-queue", ahead: 2 }),
  queuedFor("pricing", "Pricing survey", SOL, 9, { kind: "sibling", title: "Home screen" }),
  capped("inbox", "Inbox swipe", 18),
  landedRow("tokens", "Design tokens", on(21, 31)),
  landedRow("foundations", "Design foundations", on(18, 5), FABLE),
];
SMALL_ROWS[4] = { ...SMALL_ROWS[4], meta: { ...SMALL_ROWS[4].meta, threadType: "research", environmentId: "box" } };

const SMALL_STATUS: MasterStatus = { line: "The new styles are in and the tests are running. I need your pick of the watch face looks.", at: ago(2), movedAt: ago(11), stale: false };
/** Written at 8:55 PM; the batch has moved since. */
const STALE_STATUS: MasterStatus = { line: "Two parts are done. Home screen is being reviewed. The tests start when Type scale is done.", at: on(20, 55), movedAt: on(21, 31), stale: true };

const EVENTS: TimelineEntry[] = [
  { kind: "landed", at: on(21, 31), title: "Design tokens", sessionId: "tokens" },
  { kind: "message", at: on(21, 26), text: "Skip the watch complications for now" },
  { kind: "limited", at: on(21, 24), title: "Inbox swipe", text: "Personal hit its 5-hour limit", sessionId: "inbox" },
  { kind: "landed", at: on(21, 12), title: "Settings sheet" },
  { kind: "step", at: on(21, 2), stepId: "gate", title: "Gate", stepStatus: "failed", text: "typecheck: src/rail.ts" },
  { kind: "landed", at: on(20, 58), title: "Type scale" },
  { kind: "message", at: on(20, 44), text: "Use Opus for the review rounds" },
  { kind: "away", at: on(18, 30), on: true },
  { kind: "step", at: on(18, 12), stepId: "gate", title: "Gate", stepStatus: "passed", text: "passed in 4m 12s" },
  { kind: "landed", at: on(18, 5), title: "Design foundations", sessionId: "foundations" },
  { kind: "message", at: on(23, 20, 1), text: "Plan it tonight, build tomorrow" },
];
const EARLIER: TimelineEntry[] = [
  { kind: "status", at: on(20, 40), text: "Eight threads are started, two at a time. The first tests passed and nothing needs you." },
  { kind: "status", at: on(17, 10), text: "Started the batch from the plan: eight threads, and the watch app as a master of its own." },
  { kind: "status", at: on(23, 48, 1), text: "Stopping for the night. The plan is written; I start the threads when you say go." },
  { kind: "status", at: on(22, 35, 1), text: "Reading the last batch's notes and the phone's open bugs before I plan." },
];
const SMALL_TIMELINE: TimelineEntry[] = [
  { kind: "status", at: SMALL_STATUS.at, text: SMALL_STATUS.line },
  { kind: "status", at: on(21, 10), text: "Two parts are done. Home screen is being reviewed. The tests failed on a type error; Settings sheet carries the fix." },
  ...EVENTS,
  ...EARLIER,
];

/** Nine threads and a running gate; one landing since he last looked at 8:55 PM. */
export const SMALL_BOARD: FixtureBoard = { rows: SMALL_ROWS, batch: batchOf(SMALL_ROWS, [landStep, gateRunning], [CODE]), status: SMALL_STATUS, timeline: SMALL_TIMELINE, lookedAt: on(20, 55) };
/** The same batch under a status 47 minutes old that the batch has moved past. */
export const STALE_BOARD: FixtureBoard = { ...SMALL_BOARD, status: STALE_STATUS, timeline: [{ kind: "status", at: STALE_STATUS.at, text: STALE_STATUS.line }, ...EVENTS, ...EARLIER] };

const AREAS = ["Home", "Inbox", "Search", "Settings", "Composer", "Board", "Files", "Notifications", "Widgets", "Share sheet", "Watch", "iPad", "Onboarding", "Accounts", "Live Activity"];
const ASPECTS = ["empty state", "loading bones", "pull to refresh", "swipe actions", "keyboard", "VoiceOver names", "Dynamic Type", "dark theme", "haptics", "deep links"];
/** 150 titles, each once: "Inbox empty state", "Share sheet deep links". */
const TITLES = ASPECTS.flatMap((aspect) => AREAS.map((area) => `${area} ${aspect}`));

/** A working row's task in hand and its minutes in it. */
const WORKING: [string, number][] = [
  ["Lay out the list", 9],
  ["Tests", 27],
  ["Review round 1", 14],
  ["Read the brief", 2],
  ["Wire the field", 33],
  ["Build", 6],
  ["Review round 2", 52],
  ["Wire the haptics", 19],
  ["Land", 4],
  ["Snapshot tests", 72],
  ["Read the code", 11],
];

/** 150 rows: 5 need him, 13 work, 70 wait (60 of them for a free slot) and 60 landed (6 since he last looked). */
const LARGE_ROWS: FixtureRow[] = (() => {
  let next = 0;
  const title = (): string => TITLES[next++];
  const id = (): string => `t${String(next)}`;
  const model = (): Model => MODELS[next % MODELS.length];
  const rows: FixtureRow[] = [
    looksRow,
    thread(id(), title(), { ...model(), status: "waiting" }, { since: ago(22), question: "Both iPad sizes, or the small one only?" }),
    thread(id(), title(), { ...model(), status: "idle" }, { since: ago(35) }, { blocked: "ended its turn without completing" }),
    homeRow,
    watchRow,
  ];
  for (const [task, minutes] of WORKING) {
    const names = task === "Read the brief" ? [task, "Plan the change", "Tests", "Docs"] : ["Read the brief", task, "Tests", "Docs"].filter((name, i, all) => all.indexOf(name) === i);
    rows.push(thread(id(), title(), { ...model(), status: "running" }, { since: ago(minutes), todos: todos(names.indexOf(task), names.length, names) }));
  }
  rows.push(queuedFor(id(), title(), model(), 3, { kind: "gate-queue", ahead: 0 }));
  rows.push(queuedFor(id(), title(), model(), 7, { kind: "gate-queue", ahead: 1 }));
  rows.push(queuedFor(id(), title(), model(), 12, { kind: "gate-queue", ahead: 2 }));
  for (const minutes of [18, 18, 17]) rows.push(capped(id(), title(), minutes));
  rows.push(queuedFor(id(), title(), model(), 64, { kind: "sibling", title: "Design tokens" }));
  rows.push(queuedFor(id(), title(), model(), 41, { kind: "sibling", title: "Home screen" }));
  rows.push(queuedFor(id(), title(), model(), 9, { kind: "sibling", title: "Watch app" }));
  rows.push(queuedFor(id(), title(), model(), 16, { kind: "sibling", title: "Settings sheet" }));
  for (let i = 0; i < 60; i++) rows.push(queuedFor(id(), title(), model(), 95 + i, { kind: "slot" }));
  // Six since he last looked at 8:55 PM, then back through the day and the one before.
  const fresh = [on(21, 31), on(21, 27), on(21, 19), on(21, 12), on(21, 4), on(20, 58)];
  rows.push(landedRow("tokens", "Design tokens", fresh[0]));
  for (const when of fresh.slice(1)) rows.push(landedRow(id(), title(), when, model()));
  for (let i = 0; i < 54; i++) rows.push(landedRow(id(), title(), i < 30 ? on(20, 50) - i * 14 * MIN : on(23, 40, 1) - (i - 30) * 11 * MIN, model()));
  return rows;
})();

const shotsFailed = { id: "shots", name: "Screenshot pass", kind: "shell", status: "failed", detail: "2 screens differ from the baseline", at: ago(8), startedAt: ago(10), endedAt: ago(8), log: ["$ bun run shots", "home.png differs by 312 px", "inbox.png differs by 48 px"] } as BatchState["steps"][number];

/** 150 rows, the gate on its second pass and a failed step. */
export const LARGE_BOARD: FixtureBoard = {
  rows: LARGE_ROWS,
  batch: batchOf(LARGE_ROWS, [landStep, gateRunning, shotsFailed], [CODE]),
  status: { line: "60 of 150 are done and the tests are on their second run. At this pace the queue empties near 2:00 AM.", at: ago(2), movedAt: ago(11), stale: false },
  timeline: SMALL_TIMELINE,
  lookedAt: on(20, 55),
};

// ── a night away ─────────────────────────────────────────────────────────

/** 7:12 AM, the morning after: he turned Away on at 10:40 PM and last looked at 10:41 PM. */
export const NIGHT_CLOCK = new Date(2026, 11, 7, 7, 12).getTime();
const night = (hour: number, minute: number, yesterday = false): number => new Date(2026, 11, yesterday ? 6 : 7, hour, minute).getTime();
const NIGHT_SEEN: FeedSeen = { at: night(22, 41, true), lookedAt: night(22, 41, true) };
const nightRow = (id: string, title: string, meta: Partial<SessionMeta>, digest: BoardDigest = {}, more: Partial<FixtureRow> = {}): FixtureRow => thread(id, title, { updatedAt: NIGHT_CLOCK, ...meta }, digest, more);
const NIGHT_TASKS = ["Read the brief", "Find the cause", "Write the rule", "Tests", "Review", "Merge"];

/** A time as the host says it: the range 8 in 10 land inside, and what it rests on. */
const due = (at: number, over: Partial<ThreadEta> = {}): ThreadEta => ({ at, low: at - 10 * MIN, high: at + 35 * MIN, asOf: NIGHT_CLOCK, basis: { from: "history", samples: 240 }, ...over });
/** The host's percent as its parts: `percent` of an hour's work behind it at the night's clock, its clock running. */
const far = (percent: number, rate = 1): Pick<ThreadEta, "progress"> => ({ progress: { worked: percent * 36_000, total: 3_600_000, rate } });
/** The steps a thread has left, each with when it should end: the tasks not done, in the list's order. */
const stepsLeft = (names: readonly string[], ends: readonly number[]): NonNullable<ThreadEta["steps"]> => names.map((name, i) => ({ name, status: i === 0 ? ("in_progress" as const) : ("pending" as const), at: ends[i] }));

const NIGHT_ROWS: FixtureRow[] = [
  nightRow("drafts", "Drafts offline", { ...OPUS, status: "waiting" }, { since: night(6, 7), question: "Keep a draft when the account signs out, or drop it?" }),
  nightRow("merge", "Two-device edits", { ...FABLE, status: "running" }, {
    since: night(5, 20),
    state: "Found why the second edit wins; writing the rule that keeps both.",
    stateAt: night(6, 58),
    todos: todos(2, 6, NIGHT_TASKS),
    eta: due(night(8, 20), { ...far(41), basis: { from: "estimates", samples: 31, ratio: 1.3 }, step: { name: "Write the rule", at: night(7, 35) }, steps: stepsLeft(NIGHT_TASKS.slice(2), [night(7, 35), night(7, 50), night(8, 10), night(8, 20)]) }),
  }),
  nightRow("search", "Search offline", { ...OPUS, status: "running" }, { since: night(4, 12), state: "The index is stored on the phone; wiring the search box to it.", stateAt: night(7, 1), todos: todos(3, 5, ["Read the brief", "Store the index", "Build the index", "Wire the search box", "Tests"]), eta: due(night(7, 40), far(63)) }),
  // What it runs has printed nothing for eleven minutes: its own status stays, and the row ends in the one amber fact.
  // It is also past the time it last promised: a row has one fact, and the amber one comes first. Its clock is
  // muted, since a thread that may be stuck may well be later.
  nightRow(
    "files",
    "Attachments offline",
    { ...OPUS, status: "running", busyWith: { line: "Running the upload test on a slow link", since: night(6, 40), item: "t1", quietSince: night(7, 1), lastOutputAt: night(7, 1) } },
    { since: night(3, 50), state: "Large files stall on cellular; trying smaller pieces.", stateAt: night(7, 5), todos: todos(4, 7, ["Read the brief", "Cache small files", "Open from the cache", "Photos", "Large files", "Tests", "Review"]), eta: due(night(8, 5), { ...far(52), slip: 25 * MIN }) },
  ),
  nightRow("bar", "Sync status bar", { ...SOL, status: "running" }, { since: night(4, 2), state: "In review: fixing two things the reviewer found.", stateAt: night(6, 44), todos: todos(4, 6, ["Read the brief", "Draw the bar", "Wire it to sync", "Tests", "Review", "Merge"]), eta: due(night(7, 30), far(78)) }),
  // It has posted no status of its own: the row says what it runs, so he can tell it is alive.
  nightRow("signin", "Sign-in offline", { ...SOL, status: "running", busyWith: { line: "Running the sign-in tests on a phone", since: night(6, 55), item: "t1", lastOutputAt: NIGHT_CLOCK - 20_000, count: { done: 14, total: 40 } } }, { since: night(6, 30), eta: due(night(7, 55)) }),
  // Its line is older than his last look: it reads muted, as every line he has seen does.
  nightRow("ipad", "iPad layout", { ...OPUS, status: "running" }, { since: night(22, 10, true), state: "Two columns work in landscape; portrait is next.", stateAt: night(22, 35, true), todos: todos(1, 4, ["Read the brief", "Landscape", "Portrait", "Tests"]), eta: due(night(9, 5), far(22)) }),
  nightRow("banner", "Offline banner", { ...OPUS, status: "running" }, { since: night(7, 2), wait: { kind: "gate-queue", ahead: 1 }, eta: due(night(7, 25), { basis: { from: "history", samples: 240, waits: [{ kind: "gate-queue", ms: 9 * MIN, ahead: 1 }] } }) }),
  nightRow("conflict", "Conflict screen", { ...OPUS, status: "queued" }, { since: night(5, 20), wait: { kind: "sibling", title: "Two-device edits" }, eta: due(night(9, 0), { startAt: night(8, 20), basis: { from: "history", samples: 240, waits: [{ kind: "sibling", ms: 68 * MIN }] } }) }),
  nightRow("retry", "Retry failed sends", { ...OPUS, status: "idle", updatedAt: night(6, 10) }, { since: night(6, 10) }, { landed: true }),
  nightRow("outbox", "Outbox", { ...FABLE, status: "idle", updatedAt: night(3, 44) }, { since: night(3, 44) }, { landed: true }),
  nightRow("reading", "Offline reading", { ...OPUS, status: "idle", updatedAt: night(0, 18) }, { since: night(0, 18) }, { landed: true }),
  nightRow("storage", "Storage layer", { ...OPUS, status: "idle", updatedAt: night(23, 40, true) }, { since: night(23, 40, true) }, { landed: true }),
];

const NIGHT_STATUS: MasterStatus = { line: "Offline reading and the outbox work on the phone. Left: two-device edits, then tests and release.", at: night(6, 52), movedAt: night(6, 44), stale: false };
const says = (time: number, id: string, title: string, text: string): TimelineEntry => ({ kind: "thread-status", at: time, sessionId: id, title, text });
const NIGHT_TIMELINE: TimelineEntry[] = [
  says(night(7, 5), "files", "Attachments offline", "Large files stall on cellular; trying smaller pieces."),
  says(night(7, 1), "search", "Search offline", "The index is stored on the phone; wiring the search box to it."),
  says(night(6, 58), "merge", "Two-device edits", "Found why the second edit wins; writing the rule that keeps both."),
  { kind: "status", at: NIGHT_STATUS.at, text: NIGHT_STATUS.line },
  { kind: "eta", at: night(6, 50), sessionId: "files", title: "Attachments offline", eta: night(8, 5), was: night(7, 40), why: "step-late", text: '"Large files" is taking longer than expected' },
  says(night(6, 44), "bar", "Sync status bar", "In review: fixing two things the reviewer found."),
  { kind: "landed", at: night(6, 10), sessionId: "retry", title: "Retry failed sends" },
  { kind: "eta", at: night(5, 21), eta: night(9, 45), was: night(8, 30), why: "thread-started", text: '"Two-device edits" started', cause: { kind: "threads-added", count: 1, titles: ["Two-device edits"] } },
  { kind: "status", at: night(5, 15), text: "Sync broke when one note was edited on two devices. A new thread is fixing it." },
  says(night(4, 58), "search", "Search offline", "Results come back in under a second for 5,000 notes."),
  says(night(4, 41), "files", "Attachments offline", "Photos open with no connection; files over 50 MB are next."),
  { kind: "decision", at: night(4, 30), sessionId: "bar", title: "Sync status bar", text: "Put the bar under the title, where the phone's own status sits." },
  { kind: "landed", at: night(3, 44), sessionId: "outbox", title: "Outbox" },
  { kind: "status", at: night(3, 40), text: "The outbox is done: a message written offline sends itself when the phone is back online." },
  says(night(2, 31), "outbox", "Outbox", "Working again after the usage limit."),
  { kind: "status", at: night(1, 55), text: "Three threads stopped on the Fable usage limit and start again by themselves at 2:30 AM." },
  { kind: "limited", at: night(1, 52), sessionId: "outbox", title: "Outbox", text: "Personal hit its 5-hour limit" },
  { kind: "status", at: night(0, 20), text: "Offline reading is done: threads, notes and files open with no connection." },
  { kind: "landed", at: night(0, 18), sessionId: "reading", title: "Offline reading" },
  { kind: "step", at: night(0, 5), stepId: "gate", title: "Gate", stepStatus: "passed", text: "passed in 4m 12s" },
  { kind: "landed", at: night(23, 40, true), sessionId: "storage", title: "Storage layer" },
  { kind: "status", at: night(23, 5, true), text: "Started the six threads from the plan. Storage comes first; the others wait for it." },
  { kind: "away", at: night(22, 40, true), on: true },
  { kind: "message", at: night(22, 38, true), text: "Go. Use Opus for the reviews.", seq: 41 },
  { kind: "status", at: night(22, 30, true), text: "The plan is written: six threads, storage first. Say go and I start them." },
  says(night(22, 35, true), "ipad", "iPad layout", "Two columns work in landscape; portrait is next."),
  { kind: "message", at: night(21, 52, true), text: "Plan offline mode for the phone app. I want reading, sending and search to work with no connection.", seq: 3 },
];
const NIGHT_NEED: NeedsYou = { id: "n1", title: "Enter the code Apple sent to your phone", detail: "To sign the test build, on the Mac", at: NIGHT_CLOCK - 22 * MIN };

const measured = (at: number, samples: number): Eta => ({ at, low: at - 8 * MIN, high: at + 20 * MIN, asOf: NIGHT_CLOCK, basis: { from: samples ? "measured" : "estimates", samples } });
/** The batch's own times: done about 9:45 AM, after a thread the master will start and the three steps that end it. */
const NIGHT_ETA: BatchEta = {
  finish: { at: night(9, 45), low: night(9, 25), high: night(10, 40), asOf: NIGHT_CLOCK, basis: { from: "history", samples: 312 } },
  // The batch's own percent: 58% of its expected work behind it, five clocks running.
  progress: { worked: 58 * 180_000, total: 18_000_000, rate: 5 },
  coming: [
    { kind: "planned", id: "p1", title: "Release notes", threadType: "chat", after: ["Conflict screen"], startAt: night(9, 0), eta: measured(night(9, 15), 0) },
    { kind: "step", id: "gate", title: "Gate", stepKind: "gate", startAt: night(9, 15), eta: measured(night(9, 27), 40) },
    { kind: "step", id: "release", title: "Release", stepKind: "release", startAt: night(9, 27), eta: measured(night(9, 32), 22) },
    { kind: "step", id: "testflight", title: "Send to TestFlight", stepKind: "shell", startAt: night(9, 32), eta: measured(night(9, 45), 6) },
  ],
};

/** The night's rows with two of a working thread's subagents timed by their host, and one its host has no time for
 *  yet: each timed line says its percent and finish on the row's own columns (MasterRow.tsx `AgentLines`), the
 *  third what it does, as before. (One that asks him would put the row under Needs you, where no time is drawn.) */
export const AGENT_TIMES_ROWS: FixtureRow[] = NIGHT_ROWS.map((row) =>
  row.meta.id !== "search"
    ? row
    : {
        ...row,
        agents: rowAgents([
          agent("s1", "running", { parentId: "search", title: "Read the index code", activity: "Reading SearchIndex.swift", updatedAt: NIGHT_CLOCK, createdAt: 2 }),
          agent("s2", "running", { parentId: "search", title: "Review the search box", activity: "Running the tests", updatedAt: NIGHT_CLOCK, createdAt: 3 }),
          agent("s3", "running", { parentId: "search", title: "Try it on a phone", activity: "Starting the simulator", updatedAt: NIGHT_CLOCK, createdAt: 4 }),
        ]),
        digest: {
          ...row.digest,
          agents: {
            s1: { at: night(7, 19), asOf: NIGHT_CLOCK, progress: { worked: 16 * MIN, total: 23 * MIN, rate: 1 } },
            s2: { at: night(7, 36), asOf: NIGHT_CLOCK, progress: { worked: 3 * MIN, total: 27 * MIN, rate: 1 } },
          },
        },
      },
);

/** Back after eight hours: five updates of the master's he has not seen (the head's among them), the threads' lines
 *  between them, two things that need him, and rows whose lines are newer than his last look. */
export const NIGHT_BOARD: FixtureBoard = {
  rows: NIGHT_ROWS,
  batch: batchOf(NIGHT_ROWS, [landStep], [NIGHT_NEED]),
  status: NIGHT_STATUS,
  timeline: NIGHT_TIMELINE,
  lookedAt: night(22, 41, true),
  seen: NIGHT_SEEN,
  clock: NIGHT_CLOCK,
  eta: NIGHT_ETA,
};
/** The same morning a moment after he pressed Summarize: the master's newest update is the summary it wrote (the
 *  head's, not yet seen), every update before it is archived behind "Seen updates", and the host has marked those
 *  seen. `NIGHT_SUMMED` is the host's word on it. */
const SUMMED_AT = NIGHT_CLOCK - 20_000;
export const NIGHT_SUMMED: FeedSummary = { through: NIGHT_STATUS.at };
/** He pressed Summarize eight seconds ago and the master is writing: nothing is archived yet. */
export const NIGHT_SUMMING: FeedSummary = { through: 0, asking: { at: NIGHT_CLOCK - 8_000, until: NIGHT_CLOCK + 172_000 } };
export const NIGHT_SUMMED_BOARD: FixtureBoard = {
  ...NIGHT_BOARD,
  status: { line: "Reading, the outbox and search work offline; two-device edits is in review; tests and release are left.", at: SUMMED_AT, movedAt: night(6, 44), stale: false, summary: true },
  timeline: [{ kind: "status", at: SUMMED_AT, text: "Reading, the outbox and search work offline; two-device edits is in review; tests and release are left.", summary: { through: NIGHT_STATUS.at, count: 7 } }, ...NIGHT_TIMELINE],
  seen: { at: NIGHT_STATUS.at, lookedAt: NIGHT_CLOCK - 60_000 },
};
/** A status and when, on a Working row, in every case: posted a moment ago, minutes ago, yesterday and seen (muted);
 *  a stuck row with a bar and one with none (the amber fact apart, at line two's end); and the row whose line is what
 *  its thread runs, which has no time before it and keeps its count. */
const AGE_AT: Record<string, number> = { merge: NIGHT_CLOCK - 20_000, search: NIGHT_CLOCK - 4 * MIN };
const AGE_ROWS: FixtureRow[] = [
  ...NIGHT_ROWS.map((row) => (AGE_AT[row.meta.id] ? { ...row, digest: { ...row.digest, stateAt: AGE_AT[row.meta.id] } } : row)),
  nightRow("queues", "How mail apps queue sends", { ...SOL, status: "running", threadType: "research", busyWith: { line: "Fetching the fourth app's docs", since: night(6, 40), item: "t1", quietSince: night(6, 58), lastOutputAt: night(6, 58) } }, { since: night(6, 5), state: "Three apps read; all keep the queue on disk and send oldest first.", stateAt: night(6, 34), eta: due(night(7, 45)) }),
];
export const AGE_BOARD: FixtureBoard = { ...NIGHT_BOARD, rows: AGE_ROWS, batch: batchOf(AGE_ROWS, [landStep], [NIGHT_NEED]) };
/** The same board on a host that keeps no times: every clock is how long, no word over the column, nothing coming. */
export const NIGHT_UNTIMED_BOARD: FixtureBoard = { ...NIGHT_BOARD, rows: NIGHT_ROWS.map((row) => ({ ...row, digest: { ...row.digest, eta: undefined } })), eta: undefined };
/** The same morning when the host cannot say when the batch is done: a thread it cannot time holds a planned one, so
 *  neither it, what waits for it nor the steps have a time, and the head says no finish. A thread waiting to start
 *  has no start in sight either, and it waits for another thread: the head counts it ("iPad layout and 1 more"). */
export const NIGHT_NO_FINISH_BOARD: FixtureBoard = {
  ...NIGHT_BOARD,
  rows: NIGHT_ROWS.map((row) => (row.meta.id === "ipad" || row.meta.id === "conflict" ? { ...row, digest: { ...row.digest, eta: undefined } } : row)),
  eta: { heldBy: { title: "iPad layout", more: 1, why: "no-time" }, coming: NIGHT_ETA.coming.map(({ eta: _eta, startAt: _startAt, ...c }) => c) },
};
/** The same morning with the finish past the time it first promised, as a host says it: one thread has slipped
 *  (iPad layout, from 9:05 AM to 10:00 AM), the steps that wait for every thread start after it, and the head's finish is
 *  the last of them, 45 minutes later than 9:45 AM. The row says how late it is; the head says how late the batch is. */
export const NIGHT_LATE_BOARD: FixtureBoard = {
  ...NIGHT_BOARD,
  rows: NIGHT_ROWS.map((row) => (row.meta.id === "ipad" ? { ...row, digest: { ...row.digest, eta: due(night(10, 0), { slip: 55 * MIN }) } } : row)),
  eta: {
    finish: { ...NIGHT_ETA.finish!, at: night(10, 30), low: night(10, 5), high: night(11, 40), slip: 45 * MIN },
    coming: [
      NIGHT_ETA.coming[0],
      { ...NIGHT_ETA.coming[1], startAt: night(10, 0), eta: measured(night(10, 12), 40) },
      { ...NIGHT_ETA.coming[2], startAt: night(10, 12), eta: measured(night(10, 17), 22) },
      { ...NIGHT_ETA.coming[3], startAt: night(10, 17), eta: measured(night(10, 30), 6) },
    ],
  },
};
/** The same morning for a batch that runs its tests after each landing: the run the last thread to merge still owes
 *  is a row under Waiting, after that thread and ahead of the end steps, and the finish counts it (9:53, not 9:45). */
export const NIGHT_OWED_BOARD: FixtureBoard = {
  ...NIGHT_BOARD,
  eta: {
    finish: { ...NIGHT_ETA.finish!, at: night(9, 53), low: night(9, 33), high: night(10, 48) },
    coming: [
      NIGHT_ETA.coming[0],
      { kind: "step", id: "landing:phone", title: "Phone tests", stepKind: "shell", landing: { after: "Release notes" }, startAt: night(9, 15), eta: measured(night(9, 23), 31) },
      { ...NIGHT_ETA.coming[1], startAt: night(9, 23), eta: measured(night(9, 35), 40) },
      { ...NIGHT_ETA.coming[2], startAt: night(9, 35), eta: measured(night(9, 40), 22) },
      { ...NIGHT_ETA.coming[3], startAt: night(9, 40), eta: measured(night(9, 53), 6) },
    ],
  },
};
/** A finish on another day: the head and the last row say the same instant in the same words, day first. */
export const NIGHT_LONG_BOARD: FixtureBoard = {
  ...NIGHT_BOARD,
  rows: NIGHT_ROWS.map((row) => (row.meta.id === "ipad" ? { ...row, digest: { ...row.digest, eta: due(night(7, 12) + 26 * 60 * MIN) } } : row)),
  eta: {
    finish: { ...NIGHT_ETA.finish!, at: night(7, 12) + 52 * 60 * MIN, low: night(7, 12) + 40 * 60 * MIN, high: night(7, 12) + 90 * 60 * MIN },
    coming: [{ kind: "planned", id: "p2", title: "The phone half", threadType: "implementation", after: ["Two-device edits", "Search offline", "Attachments offline", "iPad layout"], startAt: night(7, 12) + 26 * 60 * MIN, eta: measured(night(7, 12) + 31 * 60 * MIN, 0) }, ...NIGHT_ETA.coming.slice(1).map((c, i) => ({ ...c, eta: measured(night(7, 12) + (51 + i / 2) * 60 * MIN, 12) }))],
  },
};
/** The same morning once he has looked: nothing unseen, the history behind Earlier updates. */
export const NIGHT_SEEN_BOARD: FixtureBoard = { ...NIGHT_BOARD, seen: { at: NIGHT_CLOCK, lookedAt: NIGHT_CLOCK }, lookedAt: NIGHT_CLOCK };
/** The same morning from a master that posts at nearly every reply: ten updates four minutes apart before the head's,
 *  all seen, one stretch with the head's, so they fold whole under it; the host says what the master does now. */
const STRETCH_WORDS = [
  "Two-device edits is writing its tests; reading its plan to check the merge rule.",
  "Search offline landed; starting the gate on the merged tree.",
  "Waiting on the search review before landing it.",
  "The reviewer found two small things in search; sent them back.",
  "Reading the files thread's report: large files stall on cellular.",
  "Asked the files thread to try smaller pieces before the cap.",
  "Sync status bar is in review; nothing needs you.",
  "Checked the cap: four threads run, two wait for the outbox.",
  "Outbox is done; the two threads waiting on it can start.",
  "Reading the outbox thread's report before landing it.",
];
export const STRETCH_BOARD: FixtureBoard = {
  ...NIGHT_SEEN_BOARD,
  timeline: [...NIGHT_TIMELINE, ...STRETCH_WORDS.map((text, i): TimelineEntry => ({ kind: "status", at: NIGHT_STATUS.at - (i + 1) * 4 * MIN, text }))].sort((a, b) => b.at - a.at),
  live: "Waiting on Two-device edits",
};
/** A weekend away: nine updates unseen, so the older ones fold. */
export const WEEKEND_BOARD: FixtureBoard = {
  ...NIGHT_BOARD,
  timeline: [...NIGHT_TIMELINE, ...[1, 2, 3, 4].map((n): TimelineEntry => ({ kind: "status", at: night(23, 5 + n, true), text: `Thread ${String(n)} of the storage work is started and reading the plan.` }))],
};

/** The updates the weekend board lists at first, the newest five under the head's. */
const WEEKEND_LISTED = WEEKEND_BOARD.timeline.filter((e) => e.kind === "status" && e.at !== NIGHT_STATUS.at).sort((a, b) => b.at - a.at).slice(0, 5).map((e) => e.at);
/** The same weekend after one look at 5:30 AM that read the five updates listed then and went no further: they are
 *  under the rule now, the four it folded are still unseen, and the head's update came since. */
export const WEEKEND_READ_BOARD: FixtureBoard = { ...WEEKEND_BOARD, seen: { at: NIGHT_SEEN.at, lookedAt: night(5, 30), also: [...WEEKEND_LISTED].sort((a, b) => a - b) } };

/** The planner took a follow-up while both builds still work. */
const plannerRows: FixtureRow[] = [
  { meta: base({ id: "plan", title: "Plan offline search", threadType: "planning", status: "running", activity: "Checking the storage budget", createdAt: 1 }), digest: { eta: due(night(7, 52), far(33)), todos: todos(1, 3, ["Read the follow-up", "Check index size", "Update the plan"]) }, agents: null, landed: false },
  { meta: base({ id: "index", title: "Build the local index", planThreadId: "plan", status: "running", activity: "Testing incremental updates", createdAt: 2 }), digest: { eta: due(night(7, 27), far(75)), todos: todos(3, 4, ["Read the schema", "Write the index", "Add updates", "Test updates"]) }, agents: null, landed: false },
  { meta: base({ id: "results", title: "Show offline results", planThreadId: "plan", status: "running", activity: "Adding the empty state", createdAt: 3 }), digest: { eta: due(night(7, 42), far(50)) }, agents: null, landed: false },
];
export const PLANNER_BOARD: FixtureBoard = { rows: plannerRows, batch: batchOf(plannerRows, [], []), status: null, timeline: [], clock: NIGHT_CLOCK, lookedAt: NIGHT_CLOCK };

// ── a job's stages ───────────────────────────────────────────────────────

const STAGE_TASKS = ["Read the brief", "Build it", "Tests", "Review", "Merge"];
/** The same morning with each row at another stage of its job: building, in review by its own reviewers, in review
 *  by its master between turns (at rest, yet under Working with its live time), fixing what a review found, landing,
 *  one whose forecast is weak (a range of 40 minutes in the instant's place), one as weak whose range is three hours
 *  wide (the host clears `weak` past 90 minutes, so one time), and one from an older host, which sends no job. */
const STAGE_ROWS: FixtureRow[] = [
  nightRow("merge", "Two-device edits", { ...FABLE, status: "running" }, { since: night(5, 20), state: "Writing the rule that keeps both edits.", stateAt: night(6, 58), todos: todos(1, 5, STAGE_TASKS), eta: due(night(8, 20), { ...far(41), job: { now: "build" } }) }),
  nightRow("search", "Search offline", { ...OPUS, status: "running" }, { since: night(4, 12), state: "Two reviewers are reading the index code.", stateAt: night(7, 1), todos: todos(3, 5, STAGE_TASKS), eta: due(night(7, 40), { ...far(72), job: { now: "review", by: "own", round: 1 } }) }),
  nightRow("bar", "Sync status bar", { ...SOL, status: "idle" }, { since: night(4, 2), state: "Sent to the master for review.", stateAt: night(6, 44), todos: todos(3, 5, STAGE_TASKS), eta: due(night(7, 50), { ...far(80), job: { now: "review", by: "master", round: 2, rounds: 3, between: true } }) }),
  nightRow("files", "Attachments offline", { ...OPUS, status: "running" }, { since: night(3, 50), state: "Fixing the two things the review found.", stateAt: night(7, 5), todos: todos(3, 5, STAGE_TASKS), eta: due(night(8, 5), { ...far(66), job: { now: "fixes", by: "master", round: 2, rounds: 3 } }) }),
  nightRow("banner", "Offline banner", { ...OPUS, status: "running" }, { since: night(7, 2), state: "The review passed; merging once the tests are green.", stateAt: night(7, 8), todos: todos(4, 5, STAGE_TASKS), eta: due(night(7, 25), { ...far(93), job: { now: "landing", by: "merge" } }) }),
  nightRow("ipad", "iPad layout", { ...OPUS, status: "running" }, { since: night(6, 50), state: "Reading how the phone lays out its columns.", stateAt: night(7, 4), todos: todos(0, 5, STAGE_TASKS), eta: due(night(9, 5), { ...far(8), low: night(8, 45), high: night(9, 25), basis: { from: "estimates", samples: 3 }, job: { now: "build", weak: true } }) }),
  nightRow("maps", "Offline maps", { ...FABLE, status: "running" }, { since: night(6, 55), state: "Reading how the tiles are cached.", stateAt: night(7, 6), todos: todos(0, 5, STAGE_TASKS), eta: due(night(8, 50), { ...far(10), low: night(7, 45), high: night(10, 45), basis: { from: "estimates", samples: 3 }, job: { now: "build" } }) }),
  nightRow("signin", "Sign-in offline", { ...SOL, status: "running" }, { since: night(6, 30), state: "Wiring the saved session to the sign-in screen.", stateAt: night(7, 2), todos: todos(2, 5, STAGE_TASKS), eta: due(night(7, 55), far(47)) }),
  nightRow("storage", "Storage layer", { ...OPUS, status: "idle", updatedAt: night(23, 40, true) }, { since: night(23, 40, true) }, { landed: true }),
];
export const STAGE_BOARD: FixtureBoard = { ...NIGHT_BOARD, rows: STAGE_ROWS, batch: batchOf(STAGE_ROWS, [landStep], []), eta: { finish: NIGHT_ETA.finish, progress: NIGHT_ETA.progress, coming: NIGHT_ETA.coming.slice(1) } };
/** The night's rows as an older host sends them, with no job on any time: the rows the stage work must leave as they were. */
export const OLDER_HOST_BOARD: FixtureBoard = NIGHT_BOARD;

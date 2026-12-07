import type { BatchState, BoardDigest, MasterStatus, NeedsYou, TimelineEntry } from "@server/shared/contract-batch";
import type { SessionMeta } from "../../../lib/tcserver/types";
import type { RowAgents } from "./agentSummary";
import { rowAgents } from "./agentSummary";
import { boardGroupOf, boardItems, limitRows, stepRowsOf, waitOf, type BoardItem, type ListThread } from "./boardModel";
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
export type FixtureBoard = { rows: readonly FixtureRow[]; batch: BatchState; status: MasterStatus | null; timeline: readonly TimelineEntry[]; lookedAt: number };

const threadOf = (row: FixtureRow): FixtureThread => {
  const wait = waitOf(row.meta, row.digest.wait);
  const group = boardGroupOf(row.meta, { wait: wait?.kind ?? null, blocked: !!row.blocked });
  return { key: row.meta.id, id: row.meta.id, group, wait: wait?.kind ?? null, at: group === "landed" ? (row.digest.since ?? row.meta.updatedAt) : (row.digest.since ?? 0), row };
};

/** The fixture's list, through the board's own rules: its groups, its folds, a limit as one row, a step as a row. */
export function fixtureItems(board: Pick<FixtureBoard, "rows" | "batch" | "lookedAt">, open: { queue: boolean; landed: boolean } = { queue: false, landed: false }): BoardItem<FixtureThread>[] {
  const threads = board.rows.map(threadOf);
  const limits = limitRows(
    threads
      .filter((t) => t.wait === "limit")
      .map((t) => ({ id: t.id, title: t.row.meta.title, model: modelMarkName(t.row.meta.provider, t.row.meta.model), environmentId: t.row.meta.environmentId, ...(t.at ? { since: t.at } : {}), ...(t.row.digest.wait?.until ? { until: t.row.digest.wait.until } : {}) })),
  );
  return boardItems({ threads, needs: board.batch.needs ?? [], limits, steps: stepRowsOf(board.batch.steps), open, lookedAt: board.lookedAt });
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
  status: { line: "Design foundations landed and the smoke test runs. Pricing survey waits on your approval.", at: at - 2 * 60_000, movedAt: at - 5 * 60_000, stale: false },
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
  ...thread("home", "Home screen", { ...OPUS, status: "running" }, { since: ago(41), state: "Review round 2, Opus 8 and Sol 7", todos: todos(4, 7, HOME_TASKS) }),
  agents: rowAgents([
    agent("a1", "running", { title: "Rail rows", activity: "Editing Rail.swift", createdAt: 3 }),
    agent("a2", "running", { title: "Review round 2", activity: "Reading the diff", provider: "codex", model: "gpt-6.2-sol", createdAt: 4 }),
    agent("a3", "idle", { title: "Read the store", createdAt: 1 }),
  ]),
};
/** A master of its own batch: its line is its own status. */
const watchRow = thread("watch", "Watch app", { ...FABLE, status: "watching", threadType: "chat", isMaster: true }, { since: ago(4), state: "Four of nine landed. Complications is in review round 2." });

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

const SMALL_STATUS: MasterStatus = { line: "Design tokens landed and the gate runs on the merged tree. I need your pick of the watch face looks.", at: ago(2), movedAt: ago(11), stale: false };
/** Written at 8:55 PM; the batch has moved since. */
const STALE_STATUS: MasterStatus = { line: "Two landed. Home screen is in review round 2, Opus at 8 and Sol at 7. The gate starts when Type scale lands.", at: on(20, 55), movedAt: on(21, 31), stale: true };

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
  { kind: "status", at: on(20, 40), text: "Eight threads are started, two at a time. The first gate passed and nothing needs you." },
  { kind: "status", at: on(17, 10), text: "Started the batch from the plan: eight threads, and the watch app as a master of its own." },
  { kind: "status", at: on(23, 48, 1), text: "Stopping for the night. The plan is written; I start the threads when you say go." },
  { kind: "status", at: on(22, 35, 1), text: "Reading the last batch's notes and the phone's open bugs before I plan." },
];
const SMALL_TIMELINE: TimelineEntry[] = [
  { kind: "status", at: SMALL_STATUS.at, text: SMALL_STATUS.line },
  { kind: "status", at: on(21, 10), text: "Two landed. Home screen is in review round 2. The gate failed on typecheck; Settings sheet carries the fix." },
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
  status: { line: "60 of 150 have landed and the gate is on its second pass. At this pace the queue empties near 2:00 AM.", at: ago(2), movedAt: ago(11), stale: false },
  timeline: SMALL_TIMELINE,
  lookedAt: on(20, 55),
};

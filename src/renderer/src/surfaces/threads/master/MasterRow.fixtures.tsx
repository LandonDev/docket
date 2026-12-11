// Fixtures for `bun run ui:preview src/renderer/src/surfaces/threads/master/MasterRow.tsx#MasterRowView`.
// A row's subagent lines draw working as a dot: the row's own mark is the one
// that moves. Each row's model mark ends with its effort (low, high, xhigh), and
// a Cursor row, which has none, draws the model alone.
import type { SessionMeta } from "../../../lib/tcserver/types";
import type { RowAgents } from "./agentSummary";
import { rowDue } from "./rowBody";

const now = Date.now();
const noop = () => {};
const menu = { rowsFor: () => [], onPick: noop, onOpenChange: noop };

const meta = (over: Partial<SessionMeta>): SessionMeta =>
  ({
    id: "c1",
    environmentId: "local",
    parentId: null,
    projectId: "p",
    workspaceId: null,
    threadType: "implementation",
    provider: "claude",
    model: "claude-opus-5-5",
    reasoning: "high",
    title: "Home screen",
    cwd: "/wt/p",
    status: "running",
    archived: false,
    pinned: false,
    busySince: now - 4 * 60_000,
    createdAt: now - 10 * 60_000,
    updatedAt: now,
    ...over,
  }) as SessionMeta;

const agents = (lines: RowAgents["lines"]): RowAgents => ({ lines, more: 0, moreWaiting: 0, done: lines.length ? 1 : 0 });
const line = (id: string, title: string, state: RowAgents["lines"][number]["state"], detail: string) => ({
  id,
  environmentId: "local",
  title,
  state,
  detail,
  agentType: "implementer" as SessionMeta["agentType"],
  threadType: "chat" as SessionMeta["threadType"],
});

const props = (m: SessionMeta, a: RowAgents) => ({
  meta: m,
  digest: { since: now - 4 * 60_000 },
  agents: a,
  landed: false,
  host: null,
  hostGlyph: () => null,
  onOpen: noop,
  menu,
  group: m.status === "waiting" ? ("needs" as const) : ("working" as const),
  clock: "4m",
});

export default [
  {
    // The row spins; its working subagent's line is a dot beside the word.
    name: "working, a working subagent",
    props: props(
      meta({ statusDetail: "Editing Rail.tsx" }),
      agents([line("a1", "Rail rows", "working", "Editing Rail.tsx"), line("a2", "Copy review", "waiting", "Approve Bash")]),
    ),
  },
  {
    // Its subagents at work, each with its host's time: the percent and its bar on the Done column's edge under the
    // row's own, the finish on the Done by edge. The one that asks him has no time: its ask keeps the columns.
    name: "working, its subagents timed",
    props: {
      ...props(
        meta({ id: "c9", title: "Board times", statusDetail: "Waiting on its subagents" }),
        agents([
          line("a1", "Read the estimator", "working", "Reading host.ts"),
          line("a2", "Review the board rows", "working", "Running the tests"),
          line("a3", "Copy review", "waiting", "Approve Bash"),
        ]),
      ),
      digest: {
        since: now - 4 * 60_000,
        todos: [
          { content: "Read the code", status: "completed" as const },
          { content: "Build the rows", status: "in_progress" as const },
          { content: "Land", status: "pending" as const },
        ],
        eta: { at: now + 42 * 60_000, low: now + 30 * 60_000, high: now + 80 * 60_000, asOf: now, basis: { from: "history" as const, samples: 40 }, progress: { worked: 28 * 60_000, total: 70 * 60_000, rate: 1 } },
        agents: {
          a1: { at: now + 6 * 60_000, asOf: now, progress: { worked: 14 * 60_000, total: 20 * 60_000, rate: 1 } },
          a2: { at: now + 31 * 60_000, asOf: now, progress: { worked: 4 * 60_000, total: 35 * 60_000, rate: 1 } },
        },
      },
      now,
      clock: rowDue({ eta: { at: now + 42 * 60_000 } as never }, now),
      due: true,
    },
  },
  {
    // The row watches its subagent: a ring and Watching, nothing turns.
    name: "watching, a working subagent",
    props: props(meta({ status: "watching", statusDetail: "Rail rows", busySince: null }), agents([line("a1", "Rail rows", "working", "Editing Rail.tsx")])),
  },
  {
    name: "working on GPT-6.1 Sol at extra high",
    props: props(meta({ id: "c2", title: "Settings sheet", provider: "codex", model: "gpt-6.1-sol", reasoning: "xhigh", statusDetail: "Running the tests" }), agents([])),
  },
  {
    name: "working at low effort",
    props: props(meta({ id: "c3", title: "Copy pass", model: "claude-opus-5-5", reasoning: "low", statusDetail: "Reading Composer.tsx" }), agents([])),
  },
  {
    name: "a Cursor row: no effort",
    props: props(meta({ id: "c4", title: "Lint fixes", provider: "cursor", model: "composer-2.5", reasoning: undefined, statusDetail: "Editing eslint.config.js" }), agents([])),
  },
  {
    // Under Needs you the heading says the word, so the detail stands alone
    // under the title, in amber, and starts on its edge.
    name: "waiting on an approval",
    props: props(meta({ id: "c5", title: "Delete the old cache", status: "waiting", activity: "rm -rf build", busySince: null }), agents([])),
  },
  {
    // A prototype showing seven looks: the line asks for the pick and names only the three the strip leaves out (R1-S16).
    name: "a prototype asks for a pick",
    props: {
      ...props(meta({ id: "c6", title: "Menu looks", threadType: "prototype", status: "idle", busySince: null }), agents([])),
      group: "needs" as const,
      digest: { since: now - 4 * 60_000, looks: { count: 7, round: 1, showing: true, thumbs: ["a", "b", "c", "d"].map((id) => ({ id, title: id })) } },
    },
  },
  {
    // A Work build that finished owes no branch: Finished, never Not landed (R1-S14).
    name: "a Work build finished",
    props: { ...props(meta({ id: "c7", title: "Fall league schedule", status: "idle", scope: "work", busySince: null }), agents([])), group: "landed" as const, clock: "9:31 PM" },
  },
  {
    // Its subagent asks him: under Needs you, the row's own line plain and the agent's line the ask in amber (R1-O6).
    name: "a running row whose subagent asks",
    props: { ...props(meta({ id: "c8", statusDetail: "Wiring the rows to the store" }), agents([line("a1", "Run the tests", "waiting", "Approve Bash")])), group: "needs" as const },
  },
];

import { CATALOG, type ProviderInfo } from "@shared/catalog";
import type { BlindPage, BlindResult, JudgeTask, RevealedSeat, RunAnswer, RunHold } from "@shared/contract-modelTests";
import { RUN_DEFAULTS, taskFrom, type Judgment, type JudgmentInput, type RunEstimate, type RunSettings, type Seat, type TestRun, type TestTask, type TestTaskInput } from "@shared/modelTests";

/**
 * A made-up host for the Models page: twelve tests of a seed shop, a garden
 * club and a museum, one finished run and one at work. Previews and dom
 * tests answer every `tests.*` call from it (`answerWith`); nothing here is
 * anyone's real work.
 */

export type Moment = "empty" | "twelve" | "tie" | "failed" | "ready" | "revealed" | "running" | "away" | "onetest" | "refused";

/** The made-up computers that ran the attempts: named only after Reveal. */
export const FIXTURE_COMPUTERS = ["Loft box", "Shed Mac"] as const;

/**
 * What the made-up computer serves (`catalog.get`): the built-in Claude Code and Codex rows, and two harnesses no
 * fence holds, Muse Code and Antigravity, as a computer that has them installed would list them.
 */
export const FIXTURE_CATALOG: Record<string, ProviderInfo> = {
  claude: CATALOG.claude,
  codex: CATALOG.codex,
  muse: { ...CATALOG.muse, models: [{ id: "muse-wonder-full-1.0", label: "Muse Wonder Full 1.0", reasoning: ["low", "medium", "high"], defaultReasoning: "high" }] },
  antigravity: { ...CATALOG.antigravity, defaultModel: "gemini-4-neon", models: [{ id: "gemini-4-neon", label: "Gemini 4 Neon", reasoning: ["low", "medium", "high", "xhigh"], defaultReasoning: "high" }] },
};

/** His rules' models (`rules.get`): six on, Sol turned off, the rest never decided. */
export const FIXTURE_ALLOWED: Record<string, { approved: boolean | "orchestrators" }> = {
  "claude:claude-fable-5-2": { approved: true },
  "claude:claude-opus-5-5": { approved: true },
  "codex:gpt-6.3-astra": { approved: true },
  "codex:gpt-6.2-sol": { approved: false },
  "claude:muse-wonder-1.0": { approved: true },
  "muse:muse-wonder-full-1.0": { approved: true },
  "antigravity:gemini-4-neon": { approved: true },
};

/** What a revealed attempt's thread did, as the host keeps it: a line per tool call. */
const DID = [
  "Read: src/pages/Pricing.tsx",
  "Read: src/components/Plan.tsx",
  "Bash: bun run typecheck",
  "WebFetch: https://seedshop.example/plans.json",
  "Edit: src/pages/Pricing.tsx",
  "Bash: bun x vitest run src/pages/Pricing.test.tsx",
  "Bash: git diff --stat",
].join("\n");

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 19, 18, 0);
const SEATS: Seat[] = [
  { provider: "claude", model: "claude-fable-5-2", reasoning: "high" },
  { provider: "claude", model: "claude-opus-5-5", reasoning: "high" },
  { provider: "codex", model: "gpt-6.3-astra", reasoning: "high" },
  { provider: "claude", model: "muse-wonder-1.0", reasoning: "high" },
];

const TESTS: [string, string, string][] = [
  ["pricing", "Pricing page for the seed shop", "web screen"],
  ["auction", "Auction house menu", "minecraft feature"],
  ["refund", "Reply to a refund request", "written answer"],
  ["checkout", "Review the checkout change", "review"],
  ["maps", "Compare three map libraries", "research"],
  ["tickets", "Plan the ticketing move", "plan"],
  ["orders", "Empty state for the order list", "web screen"],
  ["crop", "Crop growth boost item", "minecraft feature"],
  ["watering", "Explain the watering schedule", "written answer"],
  ["island", "Review the island reset code", "review"],
  ["spring", "Find why spring orders dropped", "research"],
  ["audio", "Plan the gallery audio guide", "plan"],
];
const WORKSPACES = ["code:shop", "code:smp", "code:shop", "code:shop", "code:museum", "code:museum", "code:shop", "code:smp", "job:garden", "code:smp", "code:shop", "code:museum"];

export const fixtureTasks = (): TestTask[] =>
  TESTS.map(([id, title, kind], i) => ({
    id,
    title,
    workspace: WORKSPACES[i]!,
    kind,
    threadType: kind === "web screen" || kind === "minecraft feature" ? "implementation" : kind === "plan" ? "planning" : kind === "research" ? "research" : "chat",
    brief: `${title}. Keep to the house kit, say what you changed and why, and stop when it is done.`,
    start: { kind: "nothing" },
    result: { reply: true, diff: false },
    addons: [],
    houseRules: true,
    network: false,
    // One test made from a stranger's words: the run sheet seats only what a fence holds when it is ticked.
    fenced: id === "refund",
    setupKeys: [],
    createdAt: NOW - (i + 1) * DAY,
    updatedAt: NOW - i * 3_600_000,
  }));

const REPLIES = [
  "The pricing page now leads with the three plans side by side. Grower is chosen by default, since most people pick it, and each plan says what it gives in one line.\n\nI kept the shop's own buttons and spacing, and left the header alone.",
  "I rebuilt the page around one question: which plan fits a garden this size? Each plan names the packets it holds a year, its price, and one button.\n\nThe old banner over the plans is gone; it said what the plans say.",
  "Done. Pricing page updated with plan cards, a comparison table, a FAQ section and testimonials for social proof.",
  "Added the pricing page.",
];
const DIFF = [
  "diff --git a/src/pages/Pricing.tsx b/src/pages/Pricing.tsx",
  "--- a/src/pages/Pricing.tsx",
  "+++ b/src/pages/Pricing.tsx",
  "@@ -1,6 +1,9 @@",
  " export function Pricing() {",
  "-\treturn <Banner title=\"Plans\" />;",
  "+\treturn (",
  "+\t\t<Plans>",
  "+\t\t\t{PLANS.map((plan) => <Plan key={plan.name} {...plan} />)}",
  "+\t\t</Plans>",
  "+\t);",
  " }",
].join("\n");

function results(letters: string[], failed?: string): BlindResult[] {
  return letters.map((letter, i) => ({
    letter,
    reply: letter === failed ? null : REPLIES[i % REPLIES.length]!,
    diff: letter === failed || i % 2 ? null : DIFF,
    file: null,
    check: null,
    diffStat: letter === failed || i % 2 ? null : { files: 1, additions: 5, deletions: 1 },
    unfinished: letter === failed,
    cut: false,
    pages: [],
    files: [],
    moreFiles: 0,
    filesLost: false,
  }));
}

const page = (title: string, from: BlindPage["from"] = "shown", at = title): BlindPage => ({ title, url: `tempcode-asset://file/fixture/${encodeURIComponent(at)}.html`, from, kit: false });
/** The auction menu's results: pages shown, a page left as a file, files of every kind, a run from before files were kept. */
const MADE: Record<string, Partial<BlindResult>> = {
  A: {
    diff: null,
    pages: [page("Auction house", "draft", "a-draft"), page("Auction house"), page("menu/listing.html", "file")],
    files: [
      { file: 0, name: "menu/icons.svg", size: 1_840, kind: "image", kept: true, url: "tempcode-asset://file/fixture/icons.svg" },
      { file: 1, name: "notes.md", size: 912, kind: "markdown", kept: true },
      { file: 2, name: "src/AuctionMenu.java", size: 6_310, kind: "text", kept: true },
      { file: 3, name: "plan.pdf", size: 48_200, kind: "other", kept: true },
      { file: 4, name: "auction.jar", size: 2_400_000, kind: "other", kept: true },
      { file: 5, name: "walkthrough.mov", size: 61_000_000, kind: "other", kept: false },
    ],
    moreFiles: 3,
  },
  B: { diff: null, pages: [page("Auction menu")], filesLost: true },
  C: { diff: null, files: [{ file: 0, name: "auction.md", size: 640, kind: "markdown", kept: true }] },
};
const FILE_WORDS: Record<number, string> = {
  0: "# Auction menu\n\nA short answer in a file.",
  1: "# Auction house\n\nThe menu has three rows:\n\n- what is for sale\n- his own listings\n- the bin",
  2: "public final class AuctionMenu {\n    private final int rows = 6;\n}",
};

/** His marks so far, by test: a few whole, a few part done, one tie. */
const MARKS: Record<string, Partial<JudgmentInput>> = {
  pricing: { ranks: { A: 2, C: 1 }, reason: "C gets the spacing and the one clear button right. A is close but explains too much." },
  auction: { ranks: { A: 1, B: 1, D: 3 }, reason: "A and B both work; B's menu is busier but the same." },
  checkout: { ranks: {}, unusable: [] },
};

export function fixtureHost(moment: Moment, his: Partial<RunSettings> = {}) {
  const tasks = moment === "empty" ? [] : fixtureTasks();
  let settings: RunSettings = { ...RUN_DEFAULTS, ...his };
  const live = moment === "running" || moment === "away" || moment === "onetest";
  const letters = (id: string) => (id === "refund" ? ["A", "B", "C"] : ["A", "B", "C", "D"]);
  const judgments = new Map<string, Judgment>();
  const revealed = new Set<string>();
  const done: TestRun = {
    id: "run1",
    title: moment === "onetest" ? "Pricing page for the seed shop" : "Twelve tests, four models",
    taskIds: moment === "onetest" ? ["pricing"] : tasks.map((t) => t.id),
    lineup: SEATS,
    settings,
    state: live ? "running" : "done",
    skipped: [],
    roomAtStart: {},
    createdAt: NOW - 2 * DAY,
    endedAt: live ? null : NOW - DAY,
  };
  const marks: Record<string, Partial<JudgmentInput>> = moment === "tie" ? { ...MARKS, pricing: { ranks: { A: 1, C: 1, B: 3 }, reason: "A and C are as good as each other." } } : MARKS;
  for (const [taskId, mark] of Object.entries(marks)) {
    judgments.set(taskId, { ranks: {}, picks: [], unusable: [], reason: "", notes: {}, ...mark, runId: "run1", taskId, rev: 1, at: NOW, blind: true, complete: false });
  }
  if (moment === "revealed" || moment === "ready") {
    judgments.set("pricing", { ranks: { A: 2, B: 3, C: 1, D: 4 }, picks: [], unusable: [], reason: "C gets the spacing and the one clear button right. A is close but explains too much.", notes: {}, runId: "run1", taskId: "pricing", rev: 2, at: NOW, blind: true, complete: true });
    if (moment === "revealed") revealed.add("pricing");
  }
  const failedLetter = (id: string) => (id === "checkout" || (moment === "failed" && id === "pricing") ? "B" : undefined);
  const running = moment === "running" || moment === "away";
  // The fourth ran on no computer the host can name: its row says none.
  const seat = (taskId: string, letter: string, i: number): RevealedSeat => ({
    ...SEATS[i]!,
    attemptId: `${taskId}-${letter}`,
    computer: [FIXTURE_COMPUTERS[0], FIXTURE_COMPUTERS[0], FIXTURE_COMPUTERS[1], null][i]!,
    fenced: taskId === "refund",
    workedMs: [22, 41, 9, 64][i]! * 60_000,
    wallMs: 0,
    tokens: { input: [3_100_000, 5_800_000, 900_000, 7_400_000][i]!, output: 120_000 },
  });

  const judgeTask = (taskId: string): JudgeTask => {
    const task = tasks.find((t) => t.id === taskId)!;
    const ls = letters(taskId);
    return {
      runId: "run1",
      taskId,
      title: task.title,
      kind: task.kind,
      brief: task.brief,
      results: results(ls, failedLetter(taskId)).map((r) => (taskId === "auction" ? { ...r, ...MADE[r.letter] } : r)),
      judgment: judgments.get(taskId) ?? null,
      revisions: judgments.has(taskId) ? 1 : 0,
      revealed: revealed.has(taskId) ? Object.fromEntries(ls.map((l, i) => [l, seat(taskId, l, i)])) : null,
    };
  };

  return async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    switch (method) {
      case "tests.tasks.list":
        return { tasks };
      case "tests.run.list":
        return {
          runs: moment === "empty" ? [] : [{ ...done, progress: moment === "onetest" ? ONE_TEST.progress : progress(running) }],
        };
      case "tests.judge.list":
        return {
          runId: "run1",
          tasks: tasks.filter((t) => done.taskIds.includes(t.id)).map((t, i) => ({
            taskId: t.id,
            title: t.title,
            kind: t.kind,
            letters: moment === "onetest" || (running && i >= 4) ? null : letters(t.id),
            judged: judgments.get(t.id)?.complete ? "done" : judgments.has(t.id) ? "part" : "none",
            revealed: revealed.has(t.id),
          })),
          judged: revealed.size,
          total: tasks.length,
        };
      case "tests.judge.get":
        return judgeTask(String(params.taskId));
      case "tests.judge.file":
        return params.from === undefined ? { text: FILE_WORDS[Number(params.file)] ?? "", cut: false } : { dataBase64: btoa("made up"), size: 7 };
      case "tests.judge.set": {
        if (moment === "refused") throw new Error("refused: the box is out of reach");
        const taskId = String(params.taskId);
        const j = params.judgment as JudgmentInput;
        judgments.set(taskId, { ...j, runId: "run1", taskId, rev: (judgments.get(taskId)?.rev ?? 0) + 1, at: Date.now(), blind: !revealed.has(taskId), complete: letters(taskId).every((l) => j.ranks[l] || j.unusable.includes(l)) });
        return { ok: true };
      }
      case "tests.reveal":
        revealed.add(String(params.taskId));
        return { ok: true };
      case "tests.run.get":
        return moment === "onetest" ? { run: done, ...ONE_TEST, hold: null } : runAnswer(done, tasks, running, moment === "away" ? { why: "computer" } : null);
      case "tests.settings.get":
        return { settings };
      case "tests.settings.set":
        settings = { ...settings, ...(params.settings as Partial<RunSettings>) };
        return { settings };
      case "tests.tasks.set": {
        const input = params.task as TestTaskInput;
        const was = tasks.find((t) => t.id === input.id);
        const task = taskFrom(input, NOW, `made${tasks.length}`, was, { fenced: settings.fenced });
        if (was) tasks.splice(tasks.indexOf(was), 1, task);
        else tasks.push(task);
        return { task };
      }
      case "tests.run.start":
        return runAnswer(done, tasks, true, null);
      case "tests.attempt.get": {
        // The host answers an attempt only once its test is revealed.
        const [taskId, letter] = String(params.attemptId).split("-");
        if (!revealed.has(taskId!)) throw new Error("refused: reveal the test first");
        return { did: letter === "D" ? null : DID };
      }
      case "catalog.get":
        return FIXTURE_CATALOG;
      case "rules.get":
        return { rules: { models: FIXTURE_ALLOWED }, overridden: false, home: null };
      case "tests.tasks.remove":
        tasks.splice(tasks.findIndex((t) => t.id === params.id), 1);
        return { tasks };
      case "tests.run.estimate":
        return estimateOf(params.taskIds as string[], params.lineup as Seat[]);
      default:
        throw new Error(`No fixture for ${method}`);
    }
  };
}

/** What a run of these tests on these models would take: one model low on room, one with no history. */
function estimateOf(taskIds: string[], lineup: Seat[]): RunEstimate {
  const seats = lineup.map((seat) => {
    const i = SEATS.findIndex((s) => s.model === seat.model);
    const known = seat.model !== "muse-spark-1.3";
    const left = [0.12, 0.62, 0.8, 0.45][i] ?? null;
    return {
      seat,
      attempts: taskIds.length,
      minutes: known ? taskIds.length * ([22, 41, 9, 30][i] ?? 20) : null,
      noHistory: known ? 0 : taskIds.length,
      tokens: null,
      room: { left, limited: false, opensAt: null },
      mayTake: left === null ? null : left / 2,
    };
  });
  const attempts = seats.reduce((n, s) => n + s.attempts, 0);
  return { attempts, seats, minutes: null, noHistory: seats.reduce((n, s) => n + s.noHistory, 0), diskBytes: null };
}

/** A run of one test at work: one attempt finished, one did not, two still at it. The host's counts by task carry the failure. */
const ONE_TEST: Pick<RunAnswer, "tasks" | "progress"> = {
  tasks: [{ taskId: "pricing", title: "Pricing page for the seed shop", total: 4, done: 1, failed: 1, live: 2, waiting: 0 }],
  progress: {
    total: 4,
    done: 1,
    failed: 1,
    live: 2,
    waiting: 0,
    minutesLeft: 20,
    blind: true,
    seats: SEATS.map((seat, i) => ({ seat, total: 1, done: i < 2 ? 1 : 0, failed: 0, live: i < 2 ? 0 : 1, waiting: 0, workedMs: null, tokens: null, roomUsed: null, roomAtThisRate: null })),
  },
};

function progress(running: boolean): RunAnswer["progress"] {
  return {
    total: 48,
    done: running ? 17 : 48,
    failed: running ? 1 : 2,
    live: running ? 3 : 0,
    waiting: running ? 27 : 0,
    minutesLeft: running ? 95 : null,
    blind: true,
    seats: SEATS.map((seat, i) => ({ seat, total: 12, done: running ? [6, 4, 5, 2][i]! : 12, failed: 0, live: running ? (i < 3 ? 1 : 0) : 0, waiting: running ? [5, 7, 6, 10][i]! : 0, workedMs: null, tokens: null, roomUsed: null, roomAtThisRate: null })),
  };
}

function runAnswer(run: TestRun, tasks: TestTask[], running: boolean, hold: RunHold | null): RunAnswer {
  return {
    run,
    tasks: tasks.map((t, i) => {
      const done = !running || i < 4 ? 4 : 0;
      const failed = running && i === 4 ? 1 : 0;
      const live = running ? (i === 4 ? 3 : i === 5 ? 2 : 0) : 0;
      return { taskId: t.id, title: t.title, total: 4, done, failed, live, waiting: 4 - done - failed - live };
    }),
    progress: progress(running),
    hold,
  };
}

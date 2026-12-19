import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { EstimateAnswer, JudgeListAnswer, JudgeTask, RunAnswer, RunsAnswer, TasksAnswer } from "@shared/contract-modelTests";
import type { JudgmentInput, Seat, TestTask, TestTaskInput } from "@shared/modelTests";
import { registry } from "../../../lib/connection";
import { refusalWords } from "../../../lib/settingsHome";

/**
 * Model tests as his windows read them (docs/agents/model-tests.md). Every
 * call goes to this window's host, which relays it to the settings home (the
 * box) over the link. Tasks and runs are read whole; a run's judging is read
 * by its own blind calls, which name no model before Reveal.
 */

export type JudgeRow = JudgeListAnswer["tasks"][number] & { runId: string };

export type Snapshot = {
  tasks: TestTask[] | null;
  runs: RunsAnswer["runs"] | null;
  /** Each run's tasks as the judge sees them: letters, how far judged, revealed. */
  judging: Map<string, JudgeRow[]>;
  error: string | null;
};

const EMPTY: Snapshot = { tasks: null, runs: null, judging: new Map(), error: null };
let snapshot: Snapshot = EMPTY;
const listeners = new Set<() => void>();
let generation = 0;
let watchers = 0;
let detach: (() => void) | null = null;

function publish(next: Partial<Snapshot>): void {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

const link = () => registry.primary();
type Asker = (method: string, params: Record<string, unknown>) => Promise<unknown>;
/** Who answers: this window's host, or a made-up one (`answerWith`) for a test or a preview. */
let asker: Asker | null = null;
export function ask<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  if (asker) return asker(method, params) as Promise<T>;
  return link().request<T>(method, params, { timeoutMs: 60_000 });
}

/** For a test or a preview: every call goes to `answer`, nothing to a host. Null goes back to the host. */
export function answerWith(answer: Asker | null): void {
  asker = answer;
  resetModelTests();
}

/** Reads tasks, runs and each run's judging list again. A newer read drops an older one's answer. */
export async function reload(): Promise<void> {
  const mine = ++generation;
  try {
    const [{ tasks }, { runs }] = await Promise.all([ask<TasksAnswer>("tests.tasks.list"), ask<RunsAnswer>("tests.run.list")]);
    const lists = await Promise.all(runs.map((run) => ask<JudgeListAnswer>("tests.judge.list", { runId: run.id })));
    if (mine !== generation) return;
    const judging = new Map(lists.map((list) => [list.runId, list.tasks.map((task) => ({ ...task, runId: list.runId }))]));
    publish({ tasks, runs, judging, error: null });
  } catch (err) {
    if (mine !== generation) return;
    publish({ error: refusalWords(err) || "The tests could not be read." });
  }
}

/** One run moved: read it again (its judging list too) without reading every run. */
async function reloadRun(runId: string): Promise<void> {
  const mine = generation;
  try {
    const [{ runs }, list] = await Promise.all([ask<RunsAnswer>("tests.run.list"), ask<JudgeListAnswer>("tests.judge.list", { runId })]);
    if (mine !== generation) return;
    const judging = new Map(snapshot.judging);
    judging.set(runId, list.tasks.map((task) => ({ ...task, runId })));
    publish({ runs, judging });
  } catch {
    void reload();
  }
}

function watch(): () => void {
  if (watchers++ === 0 && asker) {
    detach = null;
    void reload();
  } else if (watchers === 1) {
    const l = link();
    const offPush = l.onPush((push) => {
      if (push.push === "tests.run") void reloadRun(push.runId);
    });
    const offOpen = l.onOpen(() => void reload());
    detach = () => {
      offPush();
      offOpen();
    };
    void reload();
  }
  return () => {
    if (--watchers > 0) return;
    detach?.();
    detach = null;
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The page's whole read, live while a view holds it. */
export function useModelTests(): Snapshot {
  useEffect(watch, []);
  return useSyncExternalStore(subscribe, () => snapshot);
}

// ── writes: each is his own press ──────────────────────────────────────

export async function saveTask(task: TestTaskInput): Promise<TestTask> {
  const answer = await ask<{ task: TestTask }>("tests.tasks.set", { task });
  void reload();
  return answer.task;
}

export async function removeTask(id: string): Promise<void> {
  await ask("tests.tasks.remove", { id });
  void reload();
}

export async function startRun(taskIds: string[], lineup: Seat[], atOnce?: number): Promise<string> {
  const answer = await ask<RunAnswer>("tests.run.start", { taskIds, lineup, ...(atOnce ? { settings: { atOnce } } : {}) });
  void reload();
  return answer.run.id;
}

export async function stopRun(runId: string): Promise<void> {
  await ask("tests.run.stop", { runId });
  void reloadRun(runId);
}

export const estimate = (taskIds: string[], lineup: Seat[]): Promise<EstimateAnswer> => ask<EstimateAnswer>("tests.run.estimate", { taskIds, lineup });

// ── one task's judging: blind until Reveal ─────────────────────────────

const judged = new Map<string, JudgeTask>();
const judgedListeners = new Set<() => void>();
const asking = new Set<string>();
let judgedVersion = 0;
const judgeKey = (runId: string, taskId: string) => `${runId}/${taskId}`;

function judgedChanged(): void {
  judgedVersion++;
  for (const listener of judgedListeners) listener();
}

export async function readJudge(runId: string, taskId: string, again = false): Promise<void> {
  const key = judgeKey(runId, taskId);
  if (asking.has(key) || (!again && judged.has(key))) return;
  asking.add(key);
  try {
    judged.set(key, await ask<JudgeTask>("tests.judge.get", { runId, taskId }));
    judgedChanged();
  } finally {
    asking.delete(key);
  }
}

/** The judge's reads by task, each asked once and kept while the page stands. */
export function useJudged(rows: readonly JudgeRow[]): (row: Pick<JudgeRow, "runId" | "taskId">) => JudgeTask | undefined {
  const version = useSyncExternalStore(
    (listener) => {
      judgedListeners.add(listener);
      return () => void judgedListeners.delete(listener);
    },
    () => judgedVersion,
  );
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    let live = true;
    // Two at a time, in the table's order: the row in front first.
    const queue = rows.filter((row) => !judged.has(judgeKey(row.runId, row.taskId)));
    const next = async (): Promise<void> => {
      const row = queue.shift();
      if (!row || !live) return;
      await readJudge(row.runId, row.taskId).catch(() => live && setFailed((n) => n + 1));
      return next();
    };
    void next();
    void next();
    return () => {
      live = false;
    };
  }, [rows, failed > 3 ? 3 : failed]);
  return useMemo(() => {
    void version;
    return (row) => judged.get(judgeKey(row.runId, row.taskId));
  }, [version]);
}

/** Saves a judgement as it stands, part done or whole; the host keeps each as a revision. */
export async function saveJudgment(runId: string, taskId: string, judgment: JudgmentInput): Promise<void> {
  const key = judgeKey(runId, taskId);
  const was = judged.get(key);
  // The table shows the press at once; the host's answer is read after.
  if (was) {
    judged.set(key, { ...was, judgment: { ...(was.judgment ?? { runId, taskId, rev: 0, at: Date.now(), blind: !was.revealed, complete: false }), ...judgment } });
    judgedChanged();
  }
  await ask("tests.judge.set", { runId, taskId, judgment });
  await readJudge(runId, taskId, true);
  void reloadRun(runId);
}

export async function reveal(runId: string, taskId: string): Promise<void> {
  await ask("tests.reveal", { runId, taskId });
  await readJudge(runId, taskId, true);
  void reloadRun(runId);
}

/** For a test: forget every read. */
export function resetModelTests(): void {
  generation++;
  snapshot = EMPTY;
  judged.clear();
  asking.clear();
  judgedChanged();
}

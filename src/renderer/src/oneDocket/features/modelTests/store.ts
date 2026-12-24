import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { AttemptAnswer, EstimateAnswer, JudgeFileAnswer, JudgeListAnswer, JudgeTask, RunAnswer, RunsAnswer, SettingsAnswer, TasksAnswer } from "@shared/contract-modelTests";
import type { JudgmentInput, RunSettings, Seat, TestTask, TestTaskInput } from "@shared/modelTests";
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

/** Whether a made-up host answers (a test, a preview): it is then the only computer there is. */
export const madeUp = (): boolean => asker !== null;

/** A run's judging rows as read, each kept as the object it was while it did not change, so a push redraws only what moved. */
function rowsOf(runId: string, list: JudgeListAnswer["tasks"]): JudgeRow[] {
  const was = new Map((snapshot.judging.get(runId) ?? []).map((row) => [row.taskId, row]));
  return list.map((task) => {
    const row = { ...task, runId };
    const old = was.get(task.taskId);
    return old && JSON.stringify(old) === JSON.stringify(row) ? old : row;
  });
}

/** Reads tasks, runs and each run's judging list again. A newer read drops an older one's answer. */
export async function reload(): Promise<void> {
  const mine = ++generation;
  // His settings too: another window or computer may have changed them, and a failed read is asked again.
  readSettings(true);
  try {
    const [{ tasks }, { runs }] = await Promise.all([ask<TasksAnswer>("tests.tasks.list"), ask<RunsAnswer>("tests.run.list")]);
    const lists = await Promise.all(runs.map((run) => ask<JudgeListAnswer>("tests.judge.list", { runId: run.id })));
    if (mine !== generation) return;
    const judging = new Map(lists.map((list) => [list.runId, rowsOf(list.runId, list.tasks)]));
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
    judging.set(runId, rowsOf(runId, list.tasks));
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
    const offOpen = l.onOpen(() => {
      void reload();
      // A page's address is good while the host that gave it runs: after a cut link each test is read again.
      for (const [key, h] of held) if (h.shown?.results.some((r) => r.pages?.length || r.files?.length)) void readJudge(...(key.split("/") as [string, string]), true);
    });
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
  const { run, progress } = await ask<RunAnswer>("tests.run.start", { taskIds, lineup, ...(atOnce ? { settings: { atOnce } } : {}) });
  // In the list from its own answer, so the page shows the run as the dialog goes, not once every run is read again.
  publish({ runs: [{ ...run, progress }, ...(snapshot.runs ?? []).filter((r) => r.id !== run.id)] });
  void reload();
  return run.id;
}

export async function stopRun(runId: string): Promise<void> {
  await ask("tests.run.stop", { runId });
  void reloadRun(runId);
}

export const estimate = (taskIds: string[], lineup: Seat[]): Promise<EstimateAnswer> => ask<EstimateAnswer>("tests.run.estimate", { taskIds, lineup });

/** What a revealed attempt's thread did, a line per tool call; null when the host kept none. Refused before Reveal. */
export const attemptRecord = (attemptId: string): Promise<string | null> => ask<AttemptAnswer>("tests.attempt.get", { attemptId }).then((answer) => answer.did);

// ── what a letter's attempt made ───────────────────────────────────────

export type FileOf = { runId: string; taskId: string; letter: string; file: number };

/** A file's words, scrubbed on the host. */
export async function fileWords(of: FileOf): Promise<{ text: string; cut: boolean }> {
  const answer = await ask<JudgeFileAnswer>("tests.judge.file", { ...of });
  if (!("text" in answer)) throw new Error("It has no words to read.");
  return answer;
}

/** A file's bytes, piece by piece, to `take`. */
export async function fileBytes(of: FileOf, take: (bytes: Uint8Array) => Promise<void>): Promise<void> {
  for (let from = 0, size = Infinity; from < size; ) {
    const answer = await ask<JudgeFileAnswer>("tests.judge.file", { ...of, from });
    if (!("dataBase64" in answer)) throw new Error("It could not be read.");
    const bytes = Uint8Array.from(atob(answer.dataBase64), (c) => c.charCodeAt(0));
    size = answer.size;
    if (!bytes.length && from < size) throw new Error("It could not be read.");
    from += bytes.length;
    await take(bytes);
  }
}

// ── his settings for tests: read once while the page stands ────────────

let settings: RunSettings | null = null;
let settingsAsked = false;
const settingsListeners = new Set<() => void>();

function setSettings(next: RunSettings | null): void {
  settings = next;
  for (const listener of settingsListeners) listener();
}

const subscribeSettings = (listener: () => void) => {
  settingsListeners.add(listener);
  return () => void settingsListeners.delete(listener);
};

let settingsFailed = false;

let settingsReading = false;

/**
 * Read his run settings, one read at a time. `again`: read them even when they were read before (New test and the
 * gear ask so, since another window or computer may have changed his default); the last value stays on screen
 * meanwhile. A read that fails says so (`settingsFailed`) until one answers.
 */
function readSettings(again = false): void {
  if (settingsReading || (settingsAsked && !again)) return;
  settingsAsked = true;
  settingsReading = true;
  if (settingsFailed) {
    settingsFailed = false;
    for (const listener of settingsListeners) listener();
  }
  ask<SettingsAnswer>("tests.settings.get").then(
    (answer) => {
      settingsReading = false;
      setSettings(answer.settings);
    },
    () => {
      settingsReading = false;
      settingsAsked = false;
      settingsFailed = true;
      for (const listener of settingsListeners) listener();
    },
  );
}

/** His settings as the host has them now: asked when New test or the gear opens. */
export const refreshRunSettings = (): void => readSettings(true);

/**
 * His run settings (`tests.settings.get`): `settings` null until they are read; `failed` when the read did not
 * answer (the box out of reach), with `retry`. The tests' own reload asks again too, so a link that comes back does.
 */
export function useRunSettingsRead(): { settings: RunSettings | null; failed: boolean; retry: () => void } {
  useEffect(() => readSettings(), []);
  const now = useSyncExternalStore(subscribeSettings, () => settings);
  const failed = useSyncExternalStore(subscribeSettings, () => settingsFailed);
  return { settings: now, failed: failed && now === null, retry: refreshRunSettings };
}

/** Saves part of his settings; what he sees is what the host kept, and a refusal rejects with the host's words. */
export async function saveSettings(patch: Partial<RunSettings>): Promise<void> {
  const answer = await ask<SettingsAnswer>("tests.settings.set", { settings: patch });
  setSettings(answer.settings);
}

// ── one task's judging: blind until Reveal ─────────────────────────────

/** Why a test's last save or Reveal did not hold, and the press that tries it again. */
export type JudgeProblem = { /** "Not saved", "Not revealed". */ words: string; /** The host's reason, when it gave one. */ why: string; retry: () => void };

/**
 * One test as the judge holds it. `shown` is what the table draws: the last read with every press since laid over
 * it. Writes go to the host one at a time, in the order he pressed (`chain`); a read that began before a write
 * (`stamp` moved) is dropped, and the test is read again once its last write has ended.
 */
type Held = {
  /** The host's last whole answer: what a failed save goes back to. */
  read: JudgeTask | null;
  shown: JudgeTask | null;
  /** Counts local writes: a read keeps its answer only if this did not move while it was out. */
  stamp: number;
  /** Writes not yet ended. */
  writing: number;
  chain: Promise<void>;
  /** The newest write failed, and nothing after it has held. */
  failed: { words: string; why: string; again: () => void } | null;
  problem: JudgeProblem | null;
  reading: boolean;
  /** A read was dropped or skipped: read once more when the lane is quiet. */
  dirty: boolean;
  /** The first read failed, in the host's words (or ""), and nothing has been read since. */
  unread: string | null;
};

const held = new Map<string, Held>();
const judgedListeners = new Set<() => void>();
let judgedVersion = 0;
const judgeKey = (runId: string, taskId: string) => `${runId}/${taskId}`;

function heldOf(key: string): Held {
  let h = held.get(key);
  if (!h) {
    h = { read: null, shown: null, stamp: 0, writing: 0, chain: Promise.resolve(), failed: null, problem: null, reading: false, dirty: false, unread: null };
    held.set(key, h);
  }
  return h;
}

function judgedChanged(): void {
  judgedVersion++;
  for (const listener of judgedListeners) listener();
}

/** Reads a test's results and his judgement. One read at a time; an answer older than a press is never shown. */
export async function readJudge(runId: string, taskId: string, again = false): Promise<void> {
  const h = heldOf(judgeKey(runId, taskId));
  if (!again && h.shown) return;
  if (h.reading || h.writing) {
    // The read in flight may predate what asked for this one, and a write's own end reads again.
    if (again) h.dirty = true;
    return;
  }
  h.reading = true;
  h.dirty = false;
  const stamp = h.stamp;
  try {
    const answer = await ask<JudgeTask>("tests.judge.get", { runId, taskId });
    if (h.stamp === stamp && !h.writing) {
      h.read = h.shown = answer;
      h.unread = null;
      judgedChanged();
    } else h.dirty = true;
  } catch (err) {
    // A test he has on screen keeps what it shows; one never read says why, with Retry.
    if (!h.shown) {
      h.unread = refusalWords(err);
      judgedChanged();
    }
    return;
  } finally {
    h.reading = false;
  }
  if (h.dirty && !h.writing) await readJudge(runId, taskId, true);
}

/** Puts one write in the test's lane. When the lane empties: a failure goes back to the last read and says so; else the test is read again. */
function write(runId: string, taskId: string, send: () => Promise<unknown>, failedWords: string, again: () => void, moves = false): Promise<void> {
  const h = heldOf(judgeKey(runId, taskId));
  h.stamp++;
  h.writing++;
  if (h.problem) {
    h.problem = null;
    judgedChanged();
  }
  const done = h.chain.then(send).then(
    () => {
      h.failed = null;
    },
    (err) => {
      h.failed = { words: failedWords, why: refusalWords(err), again };
    },
  );
  // The lane waits for writes alone: the read after the last one never holds up his next press.
  h.chain = done.then(() => {
    if (--h.writing > 0) return;
    if (h.failed) {
      const { words, why, again: retry } = h.failed;
      h.failed = null;
      h.shown = h.read;
      h.problem = { words, why, retry };
      judgedChanged();
    }
    // After a failure too: an earlier press of the same burst may have held.
    void readJudge(runId, taskId, true).catch(() => undefined);
    // A Reveal moves the test to Judged at once; a save changes no list he sees, and the host's push follows either way.
    if (moves) void reloadRun(runId);
  });
  return h.chain;
}

/**
 * Changes his judgement of a test from what the table shows now, and saves it whole: part done or complete, the
 * host keeps each as a revision. The table shows the press at once; two presses before the first is saved both hold.
 */
export function changeJudgment(runId: string, taskId: string, change: (now: JudgmentInput) => JudgmentInput): Promise<void> {
  const h = heldOf(judgeKey(runId, taskId));
  const was = h.shown;
  if (!was) return Promise.resolve();
  const j = was.judgment;
  const judgment = change({ ranks: { ...(j?.ranks ?? {}) }, picks: [...(j?.picks ?? [])], unusable: [...(j?.unusable ?? [])], reason: j?.reason ?? "", notes: { ...(j?.notes ?? {}) } });
  h.shown = { ...was, judgment: { ...(j ?? { runId, taskId, rev: 0, at: Date.now(), blind: !was.revealed, complete: false }), ...judgment } };
  judgedChanged();
  return write(
    runId,
    taskId,
    () => ask("tests.judge.set", { runId, taskId, judgment }),
    "Not saved",
    () => void changeJudgment(runId, taskId, () => judgment),
  );
}

/** Reveals who made what on a test, after the writes before it. */
export function reveal(runId: string, taskId: string): Promise<void> {
  return write(runId, taskId, () => ask("tests.reveal", { runId, taskId }), "Not revealed", () => void reveal(runId, taskId), true);
}

/** A test as the judge holds it now: the last read with every press since. */
export const judgeOf = (runId: string, taskId: string): JudgeTask | undefined => held.get(judgeKey(runId, taskId))?.shown ?? undefined;

const subscribeJudged = (listener: () => void) => {
  judgedListeners.add(listener);
  return () => void judgedListeners.delete(listener);
};

/** The judge's reads by task, each asked once and kept while the page stands. */
export function useJudged(rows: readonly JudgeRow[]): (row: Pick<JudgeRow, "runId" | "taskId">) => JudgeTask | undefined {
  const version = useSyncExternalStore(subscribeJudged, () => judgedVersion);
  // Asked again only when the set of tests changes, not on every push that rebuilds the rows.
  const keys = rows.map((row) => judgeKey(row.runId, row.taskId)).join(",");
  useEffect(() => {
    let live = true;
    // Two at a time, in the table's order: the row in front first. A test whose read failed waits for his Retry.
    const queue = rows.filter((row) => {
      const h = held.get(judgeKey(row.runId, row.taskId));
      return !h?.shown && h?.unread == null;
    });
    const next = async (): Promise<void> => {
      const row = queue.shift();
      if (!row || !live) return;
      await readJudge(row.runId, row.taskId);
      return next();
    };
    void next();
    void next();
    return () => {
      live = false;
    };
  }, [keys]);
  return useMemo(() => {
    void version;
    return (row) => judgeOf(row.runId, row.taskId);
  }, [version]);
}

/** Why a test's results could not be read ("" when the host gave no reason); null while they are read or on their way. */
export function useUnread(row: Pick<JudgeRow, "runId" | "taskId"> | undefined): string | null {
  // Read in the snapshot: a compiled build keeps the answer of a plain call for as long as its row is the same.
  return useSyncExternalStore(subscribeJudged, () => (row ? (held.get(judgeKey(row.runId, row.taskId))?.unread ?? null) : null));
}

/** His Retry on a test whose results could not be read. */
export function readAgain(runId: string, taskId: string): void {
  const h = heldOf(judgeKey(runId, taskId));
  h.unread = null;
  judgedChanged();
  void readJudge(runId, taskId, true);
}

/** Why the test's last save or Reveal did not hold; null while all he pressed is kept. */
export function useJudgeProblem(row: Pick<JudgeRow, "runId" | "taskId"> | undefined): JudgeProblem | null {
  return useSyncExternalStore(subscribeJudged, () => (row ? (held.get(judgeKey(row.runId, row.taskId))?.problem ?? null) : null));
}

/** For a test: forget every read. */
export function resetModelTests(): void {
  generation++;
  snapshot = EMPTY;
  held.clear();
  settingsAsked = false;
  settingsFailed = false;
  settingsReading = false;
  setSettings(null);
  judgedChanged();
}

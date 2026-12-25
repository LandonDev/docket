import type { BoardDigest, BoardWait } from "@server/shared/contract-batch";
import { STATUS_WORD, threadStateOf, type ThreadState } from "../../../components/ui/status";
import type { TodoItem } from "../../../lib/tcserver/todos";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { leadStripped } from "../../../lib/threads/agents";
import { settledWithAgents } from "../../../lib/threadStripModel";
import { openJob } from "../../../lib/threadGroups";
import { detailText, sentenceStart } from "@shared/statusWords";
import type { DigestLooks } from "@shared/looks";
import { lineFact, olderWatchLine, type LineFact } from "@shared/runWords";
import { watchPhrase } from "@shared/watch";
import { clockTime } from "../../../lib/duration";
import { dueClock, etaLive, finishClock, lateFact, stageWords } from "@shared/etaWords";
import { percentOf } from "@shared/etaPercent";
import { minutesIn, stripEstimate } from "@shared/estimate";
import { ageWords, causeWords, clockOf, landedWhen, STAMP_AGO_MS, type BoardGroupId } from "./boardModel";

/**
 * What a board row says under its title (docs/LAYOUT.md "Master"): the
 * thread's state in the vocabulary (components/ui/status.tsx) and what
 * that state is about, from its meta and its digest (the host's
 * `batch.board`, boardDigest.ts). The section heading says the state's
 * word, so the row says only the detail. Pure, so the dom tests read the
 * same rules the row draws.
 */

export type RowStatus = { state: ThreadState; detail: string };

const NO_TASKS: TodoItem[] = [];

/** The current task list from the digest, or none before the first. */
export function taskList(digest: Pick<BoardDigest, "todos">): TodoItem[] {
  return digest.todos ?? NO_TASKS;
}

/** The notes' State line, else the last words; empty when it has said nothing yet. */
export function summaryLine(digest: Pick<BoardDigest, "state" | "last">): string {
  return digest.state || digest.last || "";
}

/** The task in hand: the one in progress, without the minutes its name ends with (its time says them); null when none is. */
export function taskInHand(todos: readonly TodoItem[]): string | null {
  const task = todos.find((t) => t.status === "in_progress");
  return (task && stripEstimate(task.content).trim()) || null;
}

/** "3/7" once the thread has a task list; null before. */
export function taskTally(tasks: readonly TodoItem[]): string | null {
  if (tasks.length === 0) return null;
  return `${tasks.filter((t) => t.status === "completed").length}/${tasks.length}`;
}

/** The thread types whose rows carry the task bar: the ones that work
 *  through a task list toward a branch. */
export const BAR_TYPES: ReadonlySet<string> = new Set(["implementation", "orchestration"]);

/** An implementation or orchestration row's tasks, done of total, once it
 *  has a task list, whatever its state; null for every other row. The row
 *  draws the bar only while it works plainly (MasterRow). */
export function taskProgress(meta: Pick<SessionMeta, "threadType">, digest: Pick<BoardDigest, "todos">): { done: number; total: number } | null {
  const tasks = taskList(digest);
  if (tasks.length === 0 || !BAR_TYPES.has(meta.threadType ?? "")) return null;
  return { done: tasks.filter((t) => t.status === "completed").length, total: tasks.length };
}

/**
 * The status a row is judged by. A turn that failed leaves its thread idle with the failure still to continue
 * (`treeCanContinue`): the bar, the side column and the tab read that as failed (threadStripModel.ts), and so does the
 * board, never as a thread that finished.
 */
export function judgedStatus(meta: Pick<SessionMeta, "status"> & Partial<Pick<SessionMeta, "treeCanContinue" | "treeHasPaused">>): SessionMeta["status"] {
  return (meta.status === "idle" || meta.status === "done") && meta.treeCanContinue && !meta.treeHasPaused ? "error" : meta.status;
}

/** A row's state and its detail. An idle thread on the board has had a
 *  turn, so it is done; one whose subagents still work is watching them
 *  (the strip's rule, threadStatus). The detail: while working the thread's
 *  own status (the first line under its notes' State, which a review's
 *  round and score ride too), else what it runs (`busyWith.line`), the
 *  task in hand or the activity; the question or the approval while
 *  waiting, the failure; for a thread busy without talking (the `watching`
 *  state) its own status again, else the whole line of what it runs or
 *  waits on ("Running the whole suite", "Waiting on 3 of 7 threads": the
 *  host's `busyWith.line`, or from an older host the subject behind
 *  "Waiting on"), never the state's name; what a queued thread waits for
 *  (without the lead the word already says), what a paused thread was doing, then for
 *  the child that blocks the batch's end the reason (`blocked`, batchWords'
 *  words), when it landed, else a research or orchestration thread's
 *  summary once done. A detail is written as the host says it (a sentence
 *  with its capital, a name or a count as it is) and ends without a full
 *  stop (docs/DESIGN.md "Status vocabulary"). */
export function rowStatus(
  meta: Pick<SessionMeta, "status" | "activity" | "statusDetail" | "failure" | "updatedAt" | "threadType" | "background"> & Partial<Pick<SessionMeta, "busyWith" | "treeCanContinue" | "treeHasPaused">>,
  digest: Pick<BoardDigest, "todos" | "state" | "last" | "question" | "failure"> & Partial<Pick<BoardDigest, "eta">>,
  landed: boolean,
  blocked: string | null = null,
): RowStatus {
  const status = judgedStatus(meta);
  const own = threadStateOf(status, { settled: status === "idle" });
  // At rest between the turns of a job still open (in review, waiting to land), it is not done: its own status
  // says where it stands, and its stage stands under its finish (`rowStage`).
  if (own !== "failed" && openJob(meta, digest.eta?.job?.between)) return { state: "watching", detail: detailText(digest.state) ?? "" };
  const state = settledWithAgents(own, meta.background) ? "watching" : own;
  const activity = meta.activity?.trim() ?? "";
  const said = (detail: string | null | undefined): RowStatus => ({ state, detail: detailText(detail) ?? "" });
  // The batch's words for the child it waits on ("ended its turn without
  // completing", batchWords.ts) read as a sentence of their own here.
  const why = sentenceStart(detailText(blocked));
  switch (state) {
    case "working":
      // With no status of its own, what it runs now comes before the task it is on: the line and its fact (a count, a
      // sign of life) say the thread is alive, and the task is the bar's to show.
      return said(digest.state?.trim() || meta.busyWith?.line.trim() || (meta.threadType === "implementation" && taskInHand(taskList(digest))) || detailText(meta.statusDetail) || activity);
    case "waiting":
      return said(digest.question?.trim() || (activity ? `Approve ${activity}` : ""));
    case "failed":
      return said(digest.failure?.trim() || meta.failure?.summary.trim() || why);
    case "watching":
      // Where the work stands is the thread's to say; with no status of its own, what it runs says it is alive.
      return said(digest.state?.trim() || meta.busyWith?.line.trim() || olderWatchLine(detailText(meta.statusDetail) || watchPhrase(meta.background) || leadStripped(activity, state)));
    case "queued":
      return said(leadStripped(activity, state, meta.statusDetail));
    case "paused":
      // What it was doing: an implementation's task in hand, else the
      // activity (the host's bare "Paused" would repeat the word).
      return said((meta.threadType === "implementation" && taskInHand(taskList(digest))) || (/^paused\b/i.test(activity) ? "" : activity));
    case "stopped":
      return said(why);
    case "done":
      if (why) return said(why);
      if (landed) return said(`Landed ${clockTime(meta.updatedAt)}`);
      return said(meta.threadType === "research" || meta.threadType === "orchestration" ? summaryLine(digest) : "");
    default:
      return said(why);
  }
}

/** The New pass dialog's one line under the title: the board row's own
 *  status, else the thread's last words. */
export function passLine(
  meta: Pick<SessionMeta, "status" | "activity" | "statusDetail" | "failure" | "updatedAt" | "threadType" | "background">,
  digest: BoardDigest,
  landed: boolean,
): RowStatus {
  const status = rowStatus(meta, digest, landed);
  return status.detail ? status : { state: status.state, detail: digest.last ?? "" };
}

/** A settled thread whose branch the batch has not landed. */
export const NOT_LANDED = "Not landed";
/** A finished Work build's word under Landed: it owes no branch. */
export const FINISHED = "Finished";

/** A prototype's ask on its board row, over the strip of its newest round: "Pick a look" while every look is a
 *  picture under it, "Pick a look, 3 more in the thread" when the strip leaves some out. Never the count he sees. */
export function pickWords(looks: Pick<DigestLooks, "count" | "thumbs">): string {
  const more = looks.count - looks.thumbs.length;
  return more > 0 ? `Pick a look, ${more} more in the thread` : "Pick a look";
}

/** What a board row's line says, as the row draws it: the glyph's state,
 *  the state's word where the group's heading does not say it, the detail,
 *  and whether the detail takes the state's tone (amber or red). */
/** `where`: the host the row says after its line and its fact ("on Mac mini"), or "" (`named` in `boardLine`). */
export type BoardLine = { state: ThreadState; word: string | false; detail: string; toned: boolean; where: string };

/** A row's words with its host after them: "Running the sign-in tests, on Mac mini". */
export function withHost(text: string, where: string): string {
  return text && where ? `${text}, ${where}` : text;
}

/**
 * A row's line by the group it sits in (boardModel.ts `boardGroupOf`).
 * Needs you: the question or the approval in amber, a failure in red under
 * its word, a stopped thread under its word, and the thread that blocks the
 * batch's end as a thing he must act on, in amber; a prototype showing
 * looks says so in the same amber ("Showing you 4 looks", the pictures
 * under the line), since the pick is his. Working: the thread's
 * own status line, else what it runs, with no word before it; under
 * Paused where it is paused.
 * Waiting: the cause alone (`causeWords`), no glyph, since the heading says
 * it waits. Landed: nothing, the clock says when; a research thread says
 * its summary, a thread whose branch the batch never landed "Not landed",
 * a prototype the look he picked, and a master its own status. A master's line is its own
 * status wherever it is not asking him something.
 *
 * `named`: the thread's host, given only when another linked host is of its kind (hostPlatform.ts `namedHost`). The
 * row says it in the line it already has, never a line of its own: a slot wait ends "on Mac mini", a wait for the link
 * already names its host, and any other plain line takes it after its words (`where`, joined by `withHost` after the
 * row's fact). An amber or red line (a question, an approval, a failure, a pick) keeps its words alone, and a row with
 * no line gets none.
 */
export function boardLine(
  meta: Parameters<typeof rowStatus>[0] & Pick<SessionMeta, "isMaster"> & Partial<Pick<SessionMeta, "scope">>,
  digest: Parameters<typeof rowStatus>[1] & Pick<BoardDigest, "looks">,
  at: { group: BoardGroupId; landed: boolean; blocked: string | null; wait: BoardWait | null; model: string; hostName?: string; /** the row's host cannot take work: its one state as a sentence */ hostSaid?: string; named?: string; /** it works in a folder that is no repo, and opened none: it lands no branch */ noBranch?: boolean },
): BoardLine {
  const named = at.named?.trim() ?? "";
  const line = lineOf(meta, digest, at, named);
  // A slot wait says its host in its own words; a wait for the link names it already.
  const said = at.group === "waiting" && (at.wait?.kind === "slot" || at.wait?.kind === "host-link");
  return named && line.detail && !line.toned && !said ? { ...line, where: `on ${named}` } : line;
}

function lineOf(
  meta: Parameters<typeof boardLine>[0],
  digest: Parameters<typeof boardLine>[1],
  at: Parameters<typeof boardLine>[2],
  named: string,
): BoardLine {
  const status = rowStatus(meta, digest, at.landed, at.blocked);
  const own = meta.isMaster ? (detailText(summaryLine(digest)) ?? "") : "";
  if (at.group === "waiting") {
    // A slot is the host's: "Waiting for a free slot on Mac mini".
    const wait = at.wait?.kind === "slot" && named ? { ...at.wait, host: named } : at.wait;
    const cause = wait ? causeWords(wait, at.model, status.state === "queued" ? status.detail : "", at.hostName, at.hostSaid) : status.detail;
    return { state: "queued", word: false, detail: cause, toned: false, where: "" };
  }
  if (at.group === "landed") {
    // "Landed 9:31 PM" is the clock's to say; what is left is a summary, or nothing. The heading over the group says
    // only Finished: a thread that works toward a branch and settled without the batch landing it says so on its row.
    const picked = digest.looks?.picked ? `Picked ${digest.looks.picked}` : "";
    // A Work build is never landed (batch.ts `canLand`): it says it finished, never that a landing is missing (R1-S14).
    const unlanded = BAR_TYPES.has(meta.threadType ?? "") ? (meta.scope === "work" || at.noBranch ? FINISHED : NOT_LANDED) : "";
    const detail = own || picked || (at.landed ? "" : status.detail || unlanded);
    return { state: "done", word: false, detail, toned: false, where: "" };
  }
  if (at.group === "needs") {
    const { state } = status;
    if (state === "waiting") return { state, word: false, detail: status.detail, toned: true, where: "" };
    if (state === "failed") return { state, word: STATUS_WORD.failed, detail: status.detail, toned: true, where: "" };
    if (state === "stopped" || state === "paused") return { state, word: STATUS_WORD[state], detail: status.detail, toned: false, where: "" };
    // A prototype showing looks: the pick is his. The pictures under the line say how many; the line asks (R1-S16).
    if (digest.looks?.showing) return { state: "waiting", word: false, detail: pickWords(digest.looks), toned: true, where: "" };
    // At its work while a subagent of it asks him (R1-O6): its own line stays plain, and the agent's line under it
    // carries the amber, so the ask is said once and where it is.
    if (state === "working" || state === "watching") return { state, word: false, detail: own || status.detail, toned: false, where: "" };
    // Settled, yet the batch cannot end for it: his to move, so it reads as Needs you does.
    return { state: "waiting", word: false, detail: status.detail, toned: true, where: "" };
  }
  // A thread busy without talking is at its plain work: its line is whole ("Running …", "Waiting on …", or its own
  // status) and needs no word before it.
  const plain = status.state === "working" || status.state === "watching";
  return { state: status.state, word: plain ? false : STATUS_WORD[status.state], detail: own || status.detail, toned: false, where: "" };
}

/** Whether a Working row's line is the thread's own status (the digest's `state`), by where its words came from and
 *  never by their text: a master's line is its status wherever it has posted one, any other thread's while it is at
 *  its plain work (its line has no word; `rowStatus` reads `state` first there). What reads new, and what has an age. */
export function ownStatusLine(meta: Partial<Pick<SessionMeta, "isMaster">>, digest: Pick<BoardDigest, "state">, line: Pick<BoardLine, "word">, group: BoardGroupId): boolean {
  return group === "working" && !!detailText(digest.state) && (!!meta.isMaster || line.word === false);
}

const weekdays = new Map<string, Intl.DateTimeFormat>();

/** When a row's status was posted, as its time column says it: how long ago under an hour, in the head's words for
 *  an age ("just now", "4 min ago"), then its clock time today ("3:40 AM"), "Yesterday", the weekday inside a week
 *  ("Sat") and the day alone before that ("Dec 1"). The Updates list's rule (accountModel.ts `stampWords`) with the
 *  day said in the column, since a row has no day's heading over it; every form fits the column. `locale` for a test. */
export function statusWhen(at: number, now: number, locale?: string): string {
  if (now - at < STAMP_AGO_MS) return ageWords(now - at);
  const day = (t: number): number => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return clockTime(at, locale);
  if (days === 1) return "Yesterday";
  if (days >= 7) return landedWhen(at, now, locale);
  const key = locale ?? "";
  let fmt = weekdays.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, { weekday: "short" });
    weekdays.set(key, fmt);
  }
  return fmt.format(at);
}

/** A row's fact. `run`: it is the command's own count or sign of life, said with the line of what the thread runs
 *  ("Running the sign-in tests, 14 of 40"); the amber fact and a slip stand apart from the row's line. */
export type RowFact = LineFact & { run?: boolean };

/**
 * The one fact a Working row adds to its line about what its thread runs (`lineFact`, the thread's own words for
 * it): whether it is alive. Gone quiet past what is normal ("no output for 11m", `warn`: the row's one amber thing,
 * since the thread may be stuck) is said whichever line the row shows. The quieter facts ("428 of 1471", "last
 * output 4m ago") belong to the line of what it runs, so they are said only when that is the row's line (`busy`): a
 * thread that posted a status of its own has said where it stands.
 *
 * Between the two comes the finish that has slipped ("20 min late", muted, from the time its clock shows: `eta`,
 * passed only where the row's clock is its finish): a row has one fact, the amber one first, then how late it is,
 * then the command's count or sign of life.
 */
export function rowFact(meta: Partial<Pick<SessionMeta, "busyWith">>, now: number, busy: boolean, eta?: BoardDigest["eta"] | null): RowFact | null {
  const fact = lineFact(meta.busyWith, now);
  if (fact?.warn) return fact;
  const late = eta && etaLive(eta, now) ? lateFact(eta) : "";
  if (late) return { text: late, warn: false };
  return fact && busy ? { ...fact, run: true } : null;
}

/**
 * What a row says of its thread beyond its line, each in its own place (docs/LAYOUT.md "Master", "The rows"):
 * `late`, how far its finish has slipped ("28 min late"), under the finish on the Done by edge; `quiet`, the amber
 * one ("no output for 11m": the thread may be stuck), under that; `run`, the command's own count or sign of life
 * ("14 of 40"), which belongs to the line of what the thread runs and is said with it (`busy`: that line is the
 * row's). A row may be both late and quiet: each is said.
 */
export function rowFacts(meta: Partial<Pick<SessionMeta, "busyWith">>, now: number, busy: boolean, eta?: BoardDigest["eta"] | null): { late: string; quiet: string; run: string } {
  const fact = lineFact(meta.busyWith, now);
  return { late: eta && etaLive(eta, now) ? lateFact(eta) : "", quiet: fact?.warn ? fact.text : "", run: fact && !fact.warn && busy ? fact.text : "" };
}

/** The bar's fill by how far along (Landon, 2026-12-08: "colored red orange yellow green based on amount done"): four
 *  bands and no gradient, so a row reads at a glance and two rows a few percent apart look alike. Under 25 red, 25 to
 *  49 orange, 50 to 74 yellow, 75 and up green. The fill alone: the figure and the tally keep their ink. */
export type DoneBand = "done-low" | "done-some" | "done-most" | "done-near";
export const doneBand = (percent: number): DoneBand => (percent < 25 ? "done-low" : percent < 50 ? "done-some" : percent < 75 ? "done-most" : "done-near");

/**
 * How far along a Working row is, as a whole percent, and what its bar fills to: the host's own number, from the
 * estimator's worked clock (`eta.progress`, said by `percentOf`, etaPercent.ts), counted on to `now` so it moves
 * between pushes on the board's half-minute clock. Never the share of tasks ticked: the tally under the bar says
 * that, and the two differ (a list four of five done whose last task is the review may read 55%). Null where the
 * host sends none (a thread at work with no task list, a thread with no time, an older host) and where the row
 * draws no time (`eta` is passed only where its clock is its finish): the row then says no percent and draws no bar.
 */
export function rowPercent(eta: BoardDigest["eta"] | null | undefined, now: number): number | null {
  if (!eta?.progress) return null;
  const at = now > 0 ? now : eta.asOf;
  // A time whose moment has passed with no new one is not drawn (`rowDue`): no percent stands beside a blank finish.
  return etaLive(eta, at) ? percentOf(eta.progress, eta.asOf, at) : null;
}

/**
 * A subagent's time for its line under its thread's row (the digest's `agents`): its percent on the row's clock,
 * as `rowPercent` says a row's, and its finish in the row's own words (`rowDue`). Null with no time, and for one
 * whose moment has passed with no new one: then the line says what it does, as it did.
 */
export function agentTime(eta: NonNullable<BoardDigest["agents"]>[string] | undefined, now: number, zone?: string): { percent: number | null; due: string; finishing?: boolean } | null {
  if (!eta) return null;
  const at = now > 0 ? now : eta.asOf;
  if (!etaLive(eta, at)) return null;
  return { ...(eta.finishing ? { finishing: true } : {}), percent: eta.progress ? percentOf(eta.progress, eta.asOf, at) : null, due: dueClock(eta.at, at, zone) };
}

/** "15 of 16 tasks": the tally in words, under the bar and as the fold's handle. */
export const tallyWords = (done: number, total: number): string => `${String(done)} of ${String(total)} ${total === 1 ? "task" : "tasks"}`;

/** A bar row's shape, one rule for the row and for the list's first guess at
 *  its height. `bar`: a Working row at its plain work (its line has no word)
 *  with a task list; null on every other row. `status`: whether the line
 *  under the bar is drawn: always while the list is folded, so the row keeps
 *  one height with or without words; with the list open only when it has
 *  something the list's running row does not already say. */
export function barShape(
  meta: Parameters<typeof taskProgress>[0] & Partial<Pick<SessionMeta, "isMaster">>,
  digest: Parameters<typeof taskProgress>[1] & Pick<BoardDigest, "state">,
  line: Pick<BoardLine, "word" | "detail">,
  group: BoardGroupId,
  open: boolean,
): { bar: { done: number; total: number } | null; said: boolean; status: boolean } {
  const bar = group === "working" && line.word === false ? taskProgress(meta, digest) : null;
  // The open list says the task in hand; it never says the thread's own status, though the two may share their words.
  const said = bar !== null && open && !ownStatusLine({ isMaster: meta.isMaster }, digest, line, group) && line.detail === taskInHand(taskList(digest));
  return { bar, said, status: bar !== null && (!open || (!said && line.detail !== "")) };
}

/** A Working or Waiting row's finish as its clock says it, in this device's zone: "8:20 AM", another day
 *  "Tue 12:20 AM", the head's own words for the same instant (etaWords.ts `dueClock`). "" with no time from the
 *  host, and for one whose moment has passed with no new one (`etaLive`): under a heading that says "Done by" a
 *  row says its finish or nothing. While the job's forecast is weak it says the range in the instant's place
 *  ("2:10 to 2:50 PM", `finishClock`). */
export function rowDue(digest: Pick<BoardDigest, "eta">, now: number, zone?: string): string {
  return etaLive(digest.eta, now) ? finishClock(digest.eta!, digest.eta!.job?.weak, now, zone) : "";
}

/** Where a row's job stands, under its finish on the Done by edge: "In review", "Fixing", "Landing". "" while it
 *  builds, with no live time, and from a host that sends no job. */
export function rowStage(digest: Pick<BoardDigest, "eta">, now: number): string {
  return etaLive(digest.eta, now) ? stageWords(digest.eta!.job?.now) : "";
}

/**
 * When each task not done is expected to end, by the task's place in the
 * list, as its row's end says it: the host's steps are the tasks not done,
 * in the list's order. The times are one list's: where any task not done is
 * not its step (another name, other minutes of its own, another state, or
 * a count that differs: the list moved since the host looked), no task is
 * given a time, since each step's end rests on the ones before it. A list
 * longer than the host lists (`more`) is timed as far as its steps go.
 */
export function taskDues(todos: readonly TodoItem[], eta: BoardDigest["eta"], now: number, zone?: string): (string | undefined)[] {
  const none = todos.map(() => undefined);
  const steps = eta?.steps ?? [];
  const open = todos.filter((t) => t.status !== "completed");
  // A time that has outlived its moment says nothing of its steps either.
  if (!etaLive(eta, now) || !steps.length || open.length !== steps.length + (eta?.more ?? 0)) return none;
  const same = steps.every((step, i) => step.name === stripEstimate(open[i].content).trim() && (step.minutes ?? null) === minutesIn(open[i].content) && step.status === open[i].status);
  if (!same) return none;
  let next = 0;
  return todos.map((t) => {
    if (t.status === "completed") return undefined;
    const step = steps[next++];
    // A step's own time that has passed with no new one says nothing, whatever the thread's finish.
    return step?.at !== undefined && etaLive({ at: step.at }, now) ? dueClock(step.at, now, zone) : undefined;
  });
}

/** A row's clock: its time in its state ("41m"); for a Landed row when it
 *  settled ("9:31 PM" today, "Dec 4" before). "" before the host says. */
export function rowClock(
  meta: Pick<SessionMeta, "updatedAt" | "busySince">,
  digest: Pick<BoardDigest, "since">,
  group: BoardGroupId,
  now: number,
): string {
  if (group === "landed") {
    const at = digest.since ?? meta.updatedAt;
    return at ? landedWhen(at, now) : "";
  }
  return clockOf(digest.since ?? (group === "working" ? meta.busySince : null), now);
}

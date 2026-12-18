import { needEnds } from "@shared/needEnds";
import type { BoardWait, MasterStatus, NeedsYou } from "@server/shared/contract-batch";
import { statusStale } from "@server/shared/contract-batch";
import type { BatchEta, Coming, Eta } from "@server/shared/contract-eta";
import { waitWords } from "@shared/batchWords";
import { ETA_GRACE_MS, etaLive } from "@shared/etaWords";
import type { LimitLine, LimitPress } from "@shared/limitStrip";
import { durationOf } from "@shared/work/duration";
import { clockTime, minuteAge } from "../../../lib/duration";
import { groupOf, type GroupedMeta } from "../../../lib/threadGroups";
import type { SessionMeta } from "../../../lib/tcserver/types";
import type { AccountItem } from "./accountModel";
import { stepWord, type LiveStep } from "./steps";

/**
 * The master board's rules (docs/LAYOUT.md "Master"): its four groups, the
 * kinds of row a group holds, the two folds, and the head's age. A thread
 * sits by what it needs from him: Needs you only for what only he can do, a
 * row that only waits under Waiting with its cause, and a limit as one
 * Needs you row with the threads it holds under Waiting. The batch's own
 * steps are rows too: a running one under Working, a failed one under Needs
 * you. Pure, so the board, its previews and its tests read the same rules.
 */

export type BoardGroupId = "needs" | "working" | "waiting" | "landed";

export const BOARD_GROUPS: readonly { id: BoardGroupId; label: string }[] = [
  { id: "needs", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "waiting", label: "Waiting" },
  { id: "landed", label: "Finished" },
];

export const BOARD_GROUP_LABEL = Object.fromEntries(BOARD_GROUPS.map((g) => [g.id, g.label])) as Record<BoardGroupId, string>;

/** The failures that stop a thread on a usage limit (the host's own list, boardDigest.ts). */
const LIMIT_KINDS: ReadonlySet<string> = new Set(["rate_limited", "quota"]);

/** What a row's group reads beyond its status. */
export type RowFacts = {
  /** Why it only waits, when it does. */
  wait: BoardWait["kind"] | null;
  /** The batch names it as what blocks its end, for a reason he can act on. */
  blocked: boolean;
  resolved?: boolean;
  /** A prototype showing looks he has not picked from (the digest's `looks.showing`): the pick is his alone. */
  showing?: boolean;
  /** A live subagent of it waits on him (a question, an approval): the thread runs, yet he is needed (R1-O6). */
  asks?: boolean;
  /** Its turn ended and its job is still open, in review or waiting to land (its time's `job.between`). */
  between?: boolean;
};

/**
 * Why a thread only waits: the host's word (the digest's `wait`), else what
 * the meta alone says before a digest is in: stopped on a usage limit, or
 * queued for a sibling or a slot. A child whose host the batch cannot reach
 * waits on the link.
 */
export function waitOf(
  meta: Pick<SessionMeta, "status" | "failure" | "after">,
  wait: BoardWait | undefined,
  linkDown = false,
): BoardWait | null {
  if (linkDown) return { kind: "host-link" };
  const settled = meta.status === "error" || meta.status === "stopped" || meta.status === "idle" || meta.status === "paused";
  if (wait && (wait.kind !== "limit" || settled)) return wait;
  if (meta.failure && LIMIT_KINDS.has(meta.failure.kind) && settled) return { kind: "limit" };
  if (meta.status === "queued") return meta.after ? { kind: "sibling", sessionId: meta.after } : { kind: "slot" };
  return null;
}

/**
 * Which group a thread sits in. A question or an approval is his alone. A
 * thread stopped on a limit only waits: the limit's own row asks him. A
 * failed or stopped thread, and the one the batch says blocks its end, need
 * a press nobody else will make; so does a prototype showing looks, whose
 * pick is his (docs/agents/prototype-threads.md). Then whatever only waits
 * (the gate queue, a sibling, a slot, a host out of reach), then what
 * works, then the rest.
 */
export function boardGroupOf(meta: GroupedMeta, facts: RowFacts): BoardGroupId {
  const { status } = meta;
  if (!needEnds.question(status, facts.asks) || facts.showing) return "needs";
  if (facts.resolved && (status === "error" || status === "stopped")) return "landed";
  if (facts.wait === "limit") return "waiting";
  if (status === "error" || status === "stopped" || facts.blocked) return "needs";
  if (facts.wait || status === "queued") return "waiting";
  return groupOf(meta, facts.between) === "running" ? "working" : "landed";
}

/** A row that waits in the queue for nothing but its turn: the fold's tail. */
export function inQueue(wait: BoardWait["kind"] | null): boolean {
  return wait === "slot";
}

/**
 * A waiting row's cause, one line: the host's words for the gate queue, a
 * sibling, a slot or the link; for a limit the model's name alone ("Fable
 * 5.2 limit"), since the limit's own row says until when. `fallback` is the
 * thread's own detail ("Waiting for Home"), used where the wait names no
 * title of its own. A wait on the link to a host this window also finds unable to take work says that host's one state
 * (`hostSaid`: "Mac mini is asleep", "Reconnecting to the box…"); else the batch's own words for its link.
 */
export function causeWords(wait: BoardWait, model: string, fallback = "", hostName = "", hostSaid = ""): string {
  if (wait.kind === "limit") return model ? `${model} limit` : "Usage limit";
  if (wait.kind === "sibling" && !wait.title?.trim() && fallback) return fallback;
  if (wait.kind === "host-link" && hostSaid) return hostSaid;
  if (wait.kind === "host-link") return waitWords({ ...wait, host: wait.host ?? hostName }, clockTime);
  return waitWords(wait, clockTime);
}

// ── the rows that are not threads ───────────────────────────────────────

/** One thread a limit holds. `ruled`: its host stamped the limit on its failure, or it has moved on since the board's
 *  word of it, so the limits strip's rule alone says whether it is in a row. */
export type LimitHeld = { id: string; title: string; model: string; environmentId: string; since?: number; until?: number; ruled?: boolean; status?: SessionMeta["status"]; treeHasPaused?: boolean };

/** What the limit row's Resume moves: a stopped thread (a fresh harness on its transcript). A tree he paused is his
 *  tree Resume's, never a limit press's, and an errored thread stays where it is however often it is asked (R1-S11). */
const resumeTarget = (t: LimitHeld): boolean => t.status === "stopped" && !t.treeHasPaused;
/** A thread of a tree he paused: counted on the row, moved by no press. */
const pausedTree = (t: LimitHeld): boolean => t.status === "paused" || !!t.treeHasPaused;

/** A thread a press moves, on the host the board lists it on. */
export type LimitTarget = { id: string; environmentId: string };

/** A model's limit as one Needs you row: the threads it holds, since the first stopped, and until when if the host knows. */
export type LimitRow = {
  key: string;
  model: string;
  ids: string[];
  /** The hosts its threads run on: Resume asks each. */
  hosts: string[];
  /** Each thread on the host the batch lists it on. */
  threads: LimitTarget[];
  title: string;
  detail: string;
  since: number | null;
  until: number | null;
  /** The threads each of the limits strip's presses would move (`limitLinesOf`); absent on a row whose threads' hosts stamped no limit. */
  targets?: Record<LimitPress, LimitTarget[]>;
  /** Its host resumes every thread by itself and no press is offered: it asks nothing of him, so it heads Waiting in no amber. */
  quiet?: true;
  /** A row with no stamp (`targets` absent) whose threads are each a stopped thread `session.resume` moves or one of a
   *  tree he paused, with at least one of the first: only such a row offers Resume, over `resumeIds` alone. */
  resumable?: true;
  /** The threads that row's Resume sends: its stopped threads, never one whose tree is paused. */
  resumeIds?: string[];
};

/** The limit rows: one a model, in the order the first thread of each stopped. */
export function limitRows(held: readonly LimitHeld[]): LimitRow[] {
  const by = new Map<string, LimitHeld[]>();
  for (const h of held) (by.get(h.model) ?? by.set(h.model, []).get(h.model)!).push(h);
  return [...by].map(([model, threads]) => {
    const untils = threads.map((t) => t.until).filter((n): n is number => typeof n === "number");
    const sinces = threads.map((t) => t.since).filter((n): n is number => typeof n === "number");
    const until = untils.length ? Math.min(...untils) : null;
    const who = threads.length === 1 ? `${threads[0].title || "A thread"} waits` : `${String(threads.length)} threads wait`;
    return {
      key: `limit:${model}`,
      model,
      ids: threads.map((t) => t.id),
      hosts: [...new Set(threads.map((t) => t.environmentId))],
      threads: threads.map((t) => ({ id: t.id, environmentId: t.environmentId })),
      title: model ? `${model} limit` : "Usage limit",
      detail: until ? `${who} until ${clockTime(until)}` : who,
      since: sinces.length ? Math.min(...sinces) : null,
      until,
      ...(threads.every((t) => resumeTarget(t) || pausedTree(t)) && threads.some(resumeTarget)
        ? { resumable: true as const, resumeIds: threads.filter(resumeTarget).map((t) => t.id) }
        : {}),
    };
  });
}

/** What the board holds of a thread a limit stops: its row's host and status where they differ from the store's, and its stand-in when the store has none. */
export type HeldRow = { environmentId: string; fallback: SessionMeta | null; override: { environmentId: string; status: SessionMeta["status"] } | null };

/**
 * How the limit rows read one held thread. `judged` is the meta the limits strip's rule judges: the store's, else
 * the stand-in from the batch's answer, and none when the batch lists the thread on another host or as no longer
 * stopped, since the stamp the store holds is then not its state. `ruled` is whether that rule alone decides: its
 * host stamped the limit, or it has moved on since the board's word of it. A stand-in with no failure is a child
 * known by its digest alone, which still waits, so it keeps the row by its model.
 */
export function limitStopOf(row: HeldRow, own: SessionMeta | null): { meta: SessionMeta | null; judged: SessionMeta | null; ruled: boolean } {
  const moved = !!own && !!row.override && (row.override.environmentId !== own.environmentId || row.override.status !== "error");
  const meta = own ?? row.fallback;
  if (moved) return { meta, judged: null, ruled: row.override?.status !== "error" };
  return { meta, judged: meta, ruled: own ? !own.failure || !!own.failure.limit : !!meta?.failure?.limit };
}

/**
 * The limit rows as the rail's limits strip says them (src/shared/limitStrip.ts): one row per limit that is out,
 * "Fable is out until 3:10 PM" over "3 threads stopped", with the threads each press would move, so the board and
 * the rail say one thing and press one way. `lines` are `limitLinesOf` over the batch's limit-held threads. A held
 * thread no line covers keeps the row by its model only when its host stamped no limit on the failure (an older
 * host); one the strip's rule let go (`ruled`: a press has just continued it, it runs again) is in no row.
 */
export function limitRowsOf(lines: readonly LimitLine[], held: readonly LimitHeld[]): LimitRow[] {
  const byId = new Map(held.map((h) => [h.id, h]));
  const covered = new Set<string>();
  const at = (ids: readonly string[]): LimitTarget[] => ids.flatMap((id) => (byId.has(id) ? [{ id, environmentId: byId.get(id)!.environmentId }] : []));
  const rows = lines.map((line): LimitRow => {
    const threads = line.ids.flatMap((id) => byId.get(id) ?? []);
    for (const id of line.ids) covered.add(id);
    const sinces = threads.map((t) => t.since).filter((n): n is number => typeof n === "number");
    return {
      key: `limit:${line.key}`,
      model: line.name,
      ids: line.ids,
      hosts: [...new Set(threads.map((t) => t.environmentId))],
      threads: at(line.ids),
      title: line.title,
      detail: line.detail,
      since: sinces.length ? Math.min(...sinces) : null,
      until: line.resetsAt,
      targets: { resume: at(line.presses.resume), fallback: at(line.presses.fallback) },
      // Only a limit the host will not clear by itself asks him (`needsHim`): one it resumes at the reset is quiet,
      // however many ways on it offers (Resume as Opus stays on the muted row, his to take or leave: R1-S10).
      ...(line.needsHim ? {} : { quiet: true as const }),
    };
  });
  return [...rows, ...limitRows(held.filter((h) => !covered.has(h.id) && !h.ruled))];
}

/** `next` with each row that says what it said before as the object it was, and `before` itself when none changed:
 *  a stamp or a tick that changes nothing drawn lays nothing out again. */
export function keptLimitRows(before: LimitRow[], next: LimitRow[]): LimitRow[] {
  const had = new Map(before.map((r) => [r.key, r]));
  const rows = next.map((r) => {
    const was = had.get(r.key);
    return was && JSON.stringify(was) === JSON.stringify(r) ? was : r;
  });
  return rows.length === before.length && rows.every((r, i) => r === before[i]) ? before : rows;
}

/** A step of the batch that is a row now: the running ones, and the failed ones. */
export function stepRowsOf(steps: readonly Pick<LiveStep, "id" | "status" | "kind">[]): { working: string[]; needs: string[]; settled: string[] } {
  const working: string[] = [];
  const needs: string[] = [];
  // The steps that are over (passed, skipped): no row, and no longer coming, whatever an older look still lists.
  const settled: string[] = [];
  for (const step of steps) {
    if (step.status !== "pending" && step.status !== "running" && step.status !== "failed") settled.push(step.id);
    // The land step at work is the landings themselves: its rows are the threads. Failed, it is his to see.
    if (step.kind === "land" && step.status !== "failed") continue;
    if (step.status === "running") working.push(step.id);
    else if (step.status === "failed") needs.push(step.id);
  }
  return { working, needs, settled };
}

/** The items he has not let expire: a client hides one the moment it is past. */
export function openNeeds(needs: readonly NeedsYou[] | undefined, now: number): NeedsYou[] {
  return (needs ?? []).filter((n) => n.expiresAt === undefined || n.expiresAt > now);
}

// ── the folds ───────────────────────────────────────────────────────────

/** How many rows of the queue show before the fold, and how many seen landings. */
export const QUEUE_SHOWN = 3;
export const LANDED_SHOWN = 3;

/**
 * Waiting: the rows with a cause of their own first (the gate queue, a
 * sibling, a limit, a host), then the queue in order: its next three shown
 * and the rest folded behind "57 more in the queue". A fold of one row is
 * no fold.
 */
export function waitingFold<T extends { wait: BoardWait["kind"] | null }>(rows: readonly T[], next = QUEUE_SHOWN): { shown: T[]; rest: T[] } {
  const named = rows.filter((row) => !inQueue(row.wait));
  const queue = rows.filter((row) => inQueue(row.wait));
  return queue.length > next + 1 ? { shown: [...named, ...queue.slice(0, next)], rest: queue.slice(next) } : { shown: [...named, ...queue], rest: [] };
}

/**
 * Finished, newest first: what settled since he last looked, then the rest.
 * The rest folds behind "64 earlier" once it is more than three rows; under
 * that it shows.
 */
export function landedFold<T extends { at: number }>(rows: readonly T[], lookedAt: number, keep = LANDED_SHOWN): { shown: T[]; earlier: T[]; fresh: ReadonlySet<T> } {
  const sorted = [...rows].sort((a, b) => b.at - a.at);
  const fresh = new Set(sorted.filter((row) => row.at > lookedAt));
  const seen = sorted.filter((row) => !fresh.has(row));
  return seen.length > keep ? { shown: sorted.filter((row) => fresh.has(row)), earlier: seen, fresh } : { shown: sorted, earlier: [], fresh };
}

export const queueFoldWords = (n: number): string => `${String(n)} more in the queue`;
export const landedFoldWords = (n: number): string => `${String(n)} earlier`;

// ── the list ────────────────────────────────────────────────────────────

/** One thread as the list lays it out: where it sits, why it waits, and when it settled. `timed`: its host says when it will be done. */
export type ListThread = { key: string; id: string; group: BoardGroupId; wait: BoardWait["kind"] | null; at: number; timed?: boolean; environmentId?: string };

/** How the Working group is ordered: the board's own order; by each row's expected finish, soonest or latest first;
 *  or by how far through its work each row is, most or least done first (Landon, 2026-12-08: "an option to sort
 *  threads by percent done as well"). One choice: a sort by the one is no sort by the other. */
export type WorkingSort = "board" | "soonest" | "latest" | "most" | "least";
/** What a sort goes by, which is the heading's word that is its press: "Done by" (the finish) or "Done" (the percent). */
export type SortBy = "finish" | "percent";
const SORTS: Record<SortBy, readonly WorkingSort[]> = { finish: ["board", "soonest", "latest"], percent: ["board", "most", "least"] };
export const sortBy = (sort: WorkingSort): SortBy | null => (sort === "board" ? null : SORTS.finish.includes(sort) ? "finish" : "percent");
/** A press on a heading's word: its first way (soonest first; most done first), its other way, then the board's own
 *  order again. A press on the other word starts that word's sort at its first way. */
export const nextSort = (sort: WorkingSort, by: SortBy = "finish"): WorkingSort => {
  const ways = SORTS[by];
  return ways[(Math.max(ways.indexOf(sort), 0) + 1) % ways.length]!;
};
export const isWorkingSort = (value: unknown): value is WorkingSort => [...SORTS.finish, ...SORTS.percent].includes(value as WorkingSort);
/** What each order is called: the control's name, and what its next press gives. */
/** Under 28rem the rows have no Done column and the heading one press, on the Done by edge: it goes through every order
 *  in turn (the board's, by finish both ways, by percent done both ways), so none is out of reach in a narrow pane. */
const NARROW_SORTS: readonly WorkingSort[] = ["board", "soonest", "latest", "most", "least"];
export const nextNarrowSort = (sort: WorkingSort): WorkingSort => NARROW_SORTS[(NARROW_SORTS.indexOf(sort) + 1) % NARROW_SORTS.length]!;
/** The narrow press's word while a sort by percent is on: the order itself, never "Done" over the finish column. */
export const NARROW_PERCENT_WORD: Partial<Record<WorkingSort, string>> = { most: "Most done", least: "Least done" };

export const SORT_NAME: Record<WorkingSort, string> = { board: "In the board's order", soonest: "Soonest first", latest: "Latest first", most: "Most done first", least: "Least done first" };

/** Whether a row shows a finish, as the heading's word and the sort judge it: its host gave one, the master's host
 *  and its own are in reach, and its moment has not passed with no new one (`expiryParts`). */
export function rowTimed(row: ListThread, at: { untimed?: boolean; gone?: ReadonlySet<string>; away?: (environmentId: string) => boolean }): boolean {
  return !at.untimed && !!row.timed && !at.gone?.has(`t:${row.id}`) && !(row.environmentId !== undefined && at.away?.(row.environmentId));
}

/**
 * The Working threads' keys in the order a sort draws them; null for the board's own order. `valueOf` says what the
 * sort goes by for a row, as the row shows it (`sortBy`): its finish in view, or its percent done; null with none (no
 * time from its host, a host out of reach, a time whose moment passed; no percent from its host). A row with a value
 * goes by it (soonest or least first, or latest or most); two with the same keep the board's order; a row with none
 * comes after every one that has, in the board's order, whichever way the sort runs. Nothing else moves a row: a
 * thread that may be stuck (its amber fact) keeps the place its value gives it.
 */
export function workingOrder<T extends ListThread>(rows: readonly T[], sort: WorkingSort, valueOf: (row: T) => number | null): string[] | null {
  if (sort === "board") return null;
  const working = rows.filter((row) => row.group === "working").map((row, place) => ({ key: row.key, place, value: valueOf(row) }));
  const way = sort === "soonest" || sort === "least" ? 1 : -1;
  return working
    .sort((a, b) => {
      if (a.value === null || b.value === null) return a.value === b.value ? a.place - b.place : a.value === null ? 1 : -1;
      return a.value === b.value ? a.place - b.place : (a.value - b.value) * way;
    })
    .map((row) => row.key);
}

/** Rows in a held order (`workingOrder`, as the view holds it): the ones it names, in its order; any it does not
 *  name yet (a thread that just began to work) after them, in the board's own. */
export function inOrder<T extends ListThread>(rows: readonly T[], order: readonly string[] | null | undefined): readonly T[] {
  if (!order) return rows;
  const place = new Map(order.map((key, i) => [key, i]));
  const known = rows.filter((row) => place.has(row.key)).sort((a, b) => place.get(a.key)! - place.get(b.key)!);
  return [...known, ...rows.filter((row) => !place.has(row.key))];
}

/** What the times in a group's clock column are, said once over it. */
export const DONE_BY = "Done by";

/**
 * A thing that has not started, as a Waiting row (the host's
 * `BatchEta.coming`): a thread the master said it will start, or one of the
 * batch's own steps, with why it waits and when it is expected done.
 */
export type ComingRow = { id: string; kind: Coming["kind"]; title: string; cause: string; eta: Eta | null };

/** "After the tests", "After Send to TestFlight": a step's one-word name reads as a thing, a longer one as his own name for it. */
const afterStep = (name: string): string => (/\s/.test(name) ? `After ${name}` : `After the ${name.toLowerCase()}`);

/** Why a planned thread has not started: what it waits for, by the master's own names. */
function plannedCause(after: readonly string[] | undefined): string {
  const names = (after ?? []).filter(Boolean);
  if (names.length === 0) return "Not started";
  if (names.length === 1) return `After ${names[0]}`;
  return names.length === 2 ? `After ${names[0]} and ${names[1]}` : `After ${names[0]} and ${String(names.length - 1)} more`;
}

/**
 * The rows for what has not started, in the order the host expects them. A
 * step that runs or has failed is a row of its own already (`skip`): it is
 * left out, and the step after it still says it comes after it. A check a
 * landing still owes (`landing`) says the thread whose merge it follows; one
 * left of a run in hand comes after the check before it.
 */
export function comingRows(coming: readonly Coming[] | undefined, skip: ReadonlySet<string> = new Set()): ComingRow[] {
  const rows: ComingRow[] = [];
  let before: string | null = null;
  for (const c of coming ?? []) {
    if (c.kind === "planned") {
      rows.push({ id: c.id, kind: c.kind, title: c.title, cause: plannedCause(c.after), eta: c.eta ?? null });
      continue;
    }
    const title = stepWord(c.title);
    const cause = c.landing?.after ? `After ${c.landing.after} merges` : before ? afterStep(before) : c.landing ? "After the last merge" : "When every thread is done";
    if (!skip.has(c.id)) rows.push({ id: c.id, kind: c.kind, title, cause, eta: c.eta ?? null });
    before = title;
  }
  return rows;
}

/**
 * Which times on the board have passed with no new one (`etaLive`), as one
 * word that stays the same until one more does: `<when the next one will>|`
 * then the keys, a thread's `t:<id>`, a thing not started or a step's
 * `c:<id>`. The list is laid out again when the word changes, never each
 * tick, and the same check that blanks a row's clock decides whether its
 * group's heading still says "Done by".
 */
export function expiryOf(threads: readonly Pick<ListThread, "id" | "timed">[], etaOf: (id: string) => Pick<Eta, "at"> | null | undefined, coming: readonly Coming[] | undefined, now: number): string {
  const gone: string[] = [];
  let next = Infinity;
  const look = (key: string, eta: Pick<Eta, "at"> | null | undefined): void => {
    if (!eta) return;
    if (etaLive(eta, now)) next = Math.min(next, eta.at + ETA_GRACE_MS);
    else gone.push(key);
  };
  for (const row of threads) if (row.timed) look(`t:${row.id}`, etaOf(row.id));
  for (const c of coming ?? []) look(`c:${c.id}`, c.eta);
  return `${Number.isFinite(next) ? String(next) : ""}|${gone.sort().join("\u0001")}`;
}

/** The two halves of `expiryOf`'s word: when the next time will have passed (null: none stands), and the keys of those that have. */
export function expiryParts(word: string | undefined): { next: number | null; gone: ReadonlySet<string> } {
  if (!word) return { next: null, gone: new Set() };
  const cut = word.indexOf("|");
  return { next: cut > 0 ? Number(word.slice(0, cut)) : null, gone: new Set(word.slice(cut + 1).split("\u0001").filter(Boolean)) };
}

export type BoardItem<T extends ListThread = ListThread> =
  /** `times`: what the clock column under it holds ("Done by"), when its rows show finish times. */
  /** `sort`: Working's order, said by its heading's "Done by", which is its press; only where the word stands. */
  | { kind: "header"; key: string; group: BoardGroupId; label: string; times?: string; sort?: WorkingSort }
  /** `times`: the row's clock is its finish (or nothing, with no time), as its group's heading says. */
  | { kind: "thread"; key: string; row: T; dense: boolean; fresh: boolean; times?: boolean }
  | { kind: "need"; key: string; id: string }
  /** `times`: it stands under a heading that says "Done by": its clock is no finish, so it says none. */
  | { kind: "limit"; key: string; limit: LimitRow; times?: boolean }
  | { kind: "step"; key: string; stepId: string; group: "needs" | "working"; times?: boolean }
  /** What has not started, under Waiting. */
  | { kind: "coming"; key: string; coming: ComingRow }
  | { kind: "fold"; key: string; fold: "queue" | "landed"; label: string; open: boolean }
  /** One row of the Updates section, the master's account (accountModel.ts). */
  | { kind: "account"; key: string; item: AccountItem };

/**
 * The board's list, top to bottom. Needs you: what the master raised, the
 * threads that wait on him, each limit that asks him, each failed step.
 * Updates: the master's account (`account`, accountModel.ts), under Needs
 * you and over the work, since it is what is for him.
 * Working: the running steps first (they keep their place while threads
 * come and go), then the threads. Waiting: first each limit its host clears
 * by itself (`quiet`), the cause its threads wait on, then the threads.
 * Waiting and Finished fold (`waitingFold`, `landedFold`);
 * an opened fold lists its rows after its line. Live rows take two lines;
 * a Waiting or Landed row is one dense line. A group with nothing in it is
 * not drawn. After Waiting's threads comes what has not started (`eta`'s
 * `coming`): the threads the master will start and the batch's steps, in
 * the order they will run. Where a row of Working or Waiting has a finish
 * time, the group's heading says "Done by" over the clock column and every
 * row under it shows its finish or nothing: an elapsed time under that word
 * would lie. A time whose moment has passed with no new one is none
 * (`expired`, `expiryOf`): a group whose times have all gone says no word.
 */
export function boardItems<T extends ListThread>(input: {
  threads: readonly T[];
  needs: readonly Pick<NeedsYou, "id">[];
  limits: readonly LimitRow[];
  steps: { working: readonly string[]; needs: readonly string[]; /** over: passed or skipped */ settled?: readonly string[] };
  open: { queue: boolean; landed: boolean };
  /** When he last looked at this board: a landing after it is new to him. */
  lookedAt: number;
  /** The Updates section's rows; none before the master said anything. */
  account?: readonly AccountItem[];
  /** When the batch is done and what has not started, as the host says it; none from a host with no times. */
  eta?: Pick<BatchEta, "coming"> | null;
  /** The master's host is out of reach: every time it gave is from when it was last heard, so none is drawn. */
  untimed?: boolean;
  /** Whether a row's own host is out of reach: its row then says no finish (MasterRow), and is none for the heading. */
  away?: (environmentId: string) => boolean;
  /** The times that have passed with no new one (`expiryOf`'s word): none of them is a finish in view. */
  expired?: string;
  /** How he ordered Working, for its heading; and the order itself as the view holds it (`workingOrder`, `inOrder`). */
  sort?: WorkingSort;
  order?: readonly string[] | null;
}): BoardItem<T>[] {
  const of = (group: BoardGroupId) => input.threads.filter((row) => row.group === group);
  const items: BoardItem<T>[] = [];
  const head = (group: BoardGroupId, times = false, sort?: WorkingSort) => items.push({ kind: "header", key: `h:${group}`, group, label: BOARD_GROUP_LABEL[group], ...(times ? { times: DONE_BY } : {}), ...(times && sort ? { sort } : {}) });
  const thread = (row: T, dense: boolean, fresh = false, times = false) => items.push({ kind: "thread", key: `r:${row.key}`, row, dense, fresh, ...(times ? { times } : {}) });
  // A running step's own finish, by its id.
  const { gone } = expiryParts(input.expired);
  const timed = (row: T): boolean => rowTimed(row, { untimed: input.untimed, gone, away: input.away });
  const stepTimed = new Set(input.untimed ? [] : (input.eta?.coming ?? []).flatMap((c) => (c.kind === "step" && c.eta && !gone.has(`c:${c.id}`) ? [c.id] : [])));
  const listed = comingRows(input.eta?.coming, new Set([...input.steps.working, ...input.steps.needs, ...(input.steps.settled ?? [])]));
  const coming = listed.map((c) => (input.untimed || gone.has(`c:${c.id}`) ? { ...c, eta: null } : c));

  const needs = of("needs");
  const asking = input.limits.filter((l) => !l.quiet);
  const quiet = input.limits.filter((l) => l.quiet);
  if (input.needs.length || needs.length || asking.length || input.steps.needs.length) {
    head("needs");
    for (const need of input.needs) items.push({ kind: "need", key: `n:${need.id}`, id: need.id });
    for (const row of needs) thread(row, false);
    for (const limit of asking) items.push({ kind: "limit", key: limit.key, limit });
    for (const stepId of input.steps.needs) items.push({ kind: "step", key: `s:${stepId}`, stepId, group: "needs" });
  }

  for (const item of input.account ?? []) items.push({ kind: "account", key: item.key, item });

  // The running steps keep their place at the group's top whatever the order of its threads.
  const working = inOrder(of("working"), input.order);
  if (working.length || input.steps.working.length) {
    const times = working.some(timed) || input.steps.working.some((id) => stepTimed.has(id));
    head("working", times, input.sort ?? "board");
    for (const stepId of input.steps.working) items.push({ kind: "step", key: `s:${stepId}`, stepId, group: "working", ...(times ? { times } : {}) });
    for (const row of working) thread(row, false, false, times);
  }

  const waiting = of("waiting");
  if (waiting.length || quiet.length || coming.length) {
    const fold = waitingFold(waiting);
    // The word needs a finish in view under it: a row behind the queue's closed fold is not one.
    const times = fold.shown.some(timed) || (input.open.queue && fold.rest.some(timed)) || coming.some((c) => c.eta);
    head("waiting", times);
    for (const limit of quiet) items.push({ kind: "limit", key: limit.key, limit, ...(times ? { times } : {}) });
    for (const row of fold.shown) thread(row, true, false, times);
    if (fold.rest.length) {
      items.push({ kind: "fold", key: "f:queue", fold: "queue", label: queueFoldWords(fold.rest.length), open: input.open.queue });
      if (input.open.queue) for (const row of fold.rest) thread(row, true, false, times);
    }
    for (const c of coming) items.push({ kind: "coming", key: `c:${c.id}`, coming: c });
  }

  const landed = of("landed");
  if (landed.length) {
    head("landed");
    const fold = landedFold(landed, input.lookedAt);
    for (const row of fold.shown) thread(row, true, fold.fresh.has(row));
    if (fold.earlier.length) {
      items.push({ kind: "fold", key: "f:landed", fold: "landed", label: landedFoldWords(fold.earlier.length), open: input.open.landed });
      if (input.open.landed) for (const row of fold.earlier) thread(row, true);
    }
  }
  return items;
}

/** Whether an item heads a group: a group's heading, or the Updates section's. */
export function isHeading(item: { kind: string; item?: { kind: string } } | undefined): boolean {
  return item?.kind === "header" || (item?.kind === "account" && item.item?.kind === "head");
}

/** The heading at or above `index`: the group whose heading stays at the list's top. */
export function stickyHeader(items: readonly { kind: string; item?: { kind: string } }[], index: number): number {
  for (let i = Math.min(index, items.length - 1); i >= 0; i--) if (isHeading(items[i])) return i;
  return 0;
}

// ── the head ────────────────────────────────────────────────────────────

/** "just now", "2 min ago", "1 hr 10 min ago": the status's age. */
export function ageWords(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  return minutes < 1 ? "just now" : `${durationOf(minutes)} ago`;
}

/** Past this age a status's time is its clock time, not how long ago. */
export const STAMP_AGO_MS = 60 * 60_000;

/** The head's stale rule, ticked on this side from the host's two times (contract-batch.ts `statusStale`). */
export function isStale(status: Pick<MasterStatus, "at" | "movedAt">, now: number): boolean {
  return statusStale(status.at, status.movedAt, now);
}

/** A row's time in its state, "14m", "2h 5m"; "" before the host knows since when. */
export function clockOf(since: number | undefined | null, now: number): string {
  return typeof since === "number" && since > 0 ? minuteAge(now - since) : "";
}

const monthDay = new Map<string, Intl.DateTimeFormat>();

/** When a row landed, in the clock's column: "9:31 PM" today, the day alone before ("Dec 4"). `locale` for a test. */
export function landedWhen(at: number, now: number, locale?: string): string {
  const day = (t: number): number => new Date(t).setHours(0, 0, 0, 0);
  if (day(at) === day(now)) return clockTime(at, locale);
  const key = locale ?? "";
  let fmt = monthDay.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
    monthDay.set(key, fmt);
  }
  return fmt.format(at);
}

/** What the folded board says needs him, above the composer: the rows' titles, in the board's order. */
/**
 * Something on the board waits on him: what the master raised, a thread that asks, a limit that asks him, a failed
 * step. The host's finish counts none of his time, so a finish drawn beside one says so (`NEEDS_FIRST`), never
 * as a plain promise. A limit its host clears by itself asks him nothing.
 */
export function needsHim(items: readonly BoardItem[]): boolean {
  return items.some(
    (item) =>
      item.kind === "need" ||
      (item.kind === "limit" && !item.limit.quiet) ||
      (item.kind === "step" && item.group === "needs") ||
      (item.kind === "thread" && item.row.group === "needs"),
  );
}

/** Under a finish while something waits on him: the time holds only once he has acted. The board's head and the Masters page say it the same. */
export const NEEDS_FIRST = "needs you first";

export function needsLine(titles: readonly string[]): string {
  return titles.filter(Boolean).join(", ");
}

/** What Run again on a failed step sends the master: his message, as if typed. The master runs the batch, so the
 *  word goes to it (the board's row and the Masters page's line say the same). */
export const runAgainWords = (step: string): string => `Run the batch's ${step} step again.`;


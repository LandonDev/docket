import type { BoardWait, MasterStatus, NeedsYou } from "@server/shared/contract-batch";
import { statusStale } from "@server/shared/contract-batch";
import { waitWords } from "@shared/batchWords";
import { durationOf } from "@shared/work/duration";
import { clockTime, minuteAge } from "../../../lib/duration";
import { groupOf, type GroupedMeta } from "../../../lib/threadGroups";
import type { SessionMeta } from "../../../lib/tcserver/types";
import type { LiveStep } from "./steps";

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
  { id: "landed", label: "Landed" },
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
  if (wait) return wait;
  const working = meta.status === "running" || meta.status === "starting";
  if (meta.failure && LIMIT_KINDS.has(meta.failure.kind) && !working) return { kind: "limit" };
  if (meta.status === "queued") return meta.after ? { kind: "sibling", sessionId: meta.after } : { kind: "slot" };
  return null;
}

/**
 * Which group a thread sits in. A question or an approval is his alone. A
 * thread stopped on a limit only waits: the limit's own row asks him. A
 * failed or stopped thread, and the one the batch says blocks its end, need
 * a press nobody else will make. Then whatever only waits (the gate queue,
 * a sibling, a slot, a host out of reach), then what works, then the rest.
 */
export function boardGroupOf(meta: GroupedMeta, facts: RowFacts): BoardGroupId {
  const { status } = meta;
  if (status === "waiting") return "needs";
  if (facts.wait === "limit") return "waiting";
  if (status === "error" || status === "stopped" || facts.blocked) return "needs";
  if (facts.wait || status === "queued") return "waiting";
  return groupOf(meta) === "running" ? "working" : "landed";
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
 * title of its own.
 */
export function causeWords(wait: BoardWait, model: string, fallback = "", hostName = ""): string {
  if (wait.kind === "limit") return model ? `${model} limit` : "Usage limit";
  if (wait.kind === "sibling" && !wait.title?.trim() && fallback) return fallback;
  if (wait.kind === "host-link") return waitWords({ ...wait, host: wait.host ?? hostName }, clockTime);
  return waitWords(wait, clockTime);
}

// ── the rows that are not threads ───────────────────────────────────────

/** One thread a limit holds. */
export type LimitHeld = { id: string; title: string; model: string; environmentId: string; since?: number; until?: number };

/** A model's limit as one Needs you row: the threads it holds, since the first stopped, and until when if the host knows. */
export type LimitRow = { key: string; model: string; ids: string[]; /** The hosts its threads run on: Resume asks each. */ hosts: string[]; title: string; detail: string; since: number | null; until: number | null };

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
      title: model ? `${model} limit` : "Usage limit",
      detail: until ? `${who} until ${clockTime(until)}` : who,
      since: sinces.length ? Math.min(...sinces) : null,
      until,
    };
  });
}

/** A step of the batch that is a row now: the running ones, and the failed ones. */
export function stepRowsOf(steps: readonly Pick<LiveStep, "id" | "status" | "kind">[]): { working: string[]; needs: string[] } {
  const working: string[] = [];
  const needs: string[] = [];
  for (const step of steps) {
    // The land step at work is the landings themselves: its rows are the threads. Failed, it is his to see.
    if (step.kind === "land" && step.status !== "failed") continue;
    if (step.status === "running") working.push(step.id);
    else if (step.status === "failed") needs.push(step.id);
  }
  return { working, needs };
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
 * Landed, newest first: what landed since he last looked, then the rest.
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

/** One thread as the list lays it out: where it sits, why it waits, and when it settled. */
export type ListThread = { key: string; id: string; group: BoardGroupId; wait: BoardWait["kind"] | null; at: number };

export type BoardItem<T extends ListThread = ListThread> =
  | { kind: "header"; key: string; group: BoardGroupId; label: string }
  | { kind: "thread"; key: string; row: T; dense: boolean; fresh: boolean }
  | { kind: "need"; key: string; id: string }
  | { kind: "limit"; key: string; limit: LimitRow }
  | { kind: "step"; key: string; stepId: string; group: "needs" | "working" }
  | { kind: "fold"; key: string; fold: "queue" | "landed"; label: string; open: boolean };

/**
 * The board's list, top to bottom. Needs you: what the master raised, the
 * threads that wait on him, each limit, each failed step. Working: the
 * running steps first (they keep their place while threads come and go),
 * then the threads. Waiting and Landed fold (`waitingFold`, `landedFold`);
 * an opened fold lists its rows after its line. Live rows take two lines;
 * a Waiting or Landed row is one dense line. A group with nothing in it is
 * not drawn.
 */
export function boardItems<T extends ListThread>(input: {
  threads: readonly T[];
  needs: readonly Pick<NeedsYou, "id">[];
  limits: readonly LimitRow[];
  steps: { working: readonly string[]; needs: readonly string[] };
  open: { queue: boolean; landed: boolean };
  /** When he last looked at this board: a landing after it is new to him. */
  lookedAt: number;
}): BoardItem<T>[] {
  const of = (group: BoardGroupId) => input.threads.filter((row) => row.group === group);
  const items: BoardItem<T>[] = [];
  const head = (group: BoardGroupId) => items.push({ kind: "header", key: `h:${group}`, group, label: BOARD_GROUP_LABEL[group] });
  const thread = (row: T, dense: boolean, fresh = false) => items.push({ kind: "thread", key: `r:${row.key}`, row, dense, fresh });

  const needs = of("needs");
  if (input.needs.length || needs.length || input.limits.length || input.steps.needs.length) {
    head("needs");
    for (const need of input.needs) items.push({ kind: "need", key: `n:${need.id}`, id: need.id });
    for (const row of needs) thread(row, false);
    for (const limit of input.limits) items.push({ kind: "limit", key: limit.key, limit });
    for (const stepId of input.steps.needs) items.push({ kind: "step", key: `s:${stepId}`, stepId, group: "needs" });
  }

  const working = of("working");
  if (working.length || input.steps.working.length) {
    head("working");
    for (const stepId of input.steps.working) items.push({ kind: "step", key: `s:${stepId}`, stepId, group: "working" });
    for (const row of working) thread(row, false);
  }

  const waiting = of("waiting");
  if (waiting.length) {
    head("waiting");
    const fold = waitingFold(waiting);
    for (const row of fold.shown) thread(row, true);
    if (fold.rest.length) {
      items.push({ kind: "fold", key: "f:queue", fold: "queue", label: queueFoldWords(fold.rest.length), open: input.open.queue });
      if (input.open.queue) for (const row of fold.rest) thread(row, true);
    }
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

/** The header item at or above `index`: the group whose heading stays at the list's top. */
export function stickyHeader(items: readonly { kind: string }[], index: number): number {
  for (let i = Math.min(index, items.length - 1); i >= 0; i--) if (items[i].kind === "header") return i;
  return 0;
}

// ── the head ────────────────────────────────────────────────────────────

/** "just now", "2 min ago", "1 hr 10 min ago": the status's age. */
export function ageWords(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  return minutes < 1 ? "just now" : `${durationOf(minutes)} ago`;
}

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
export function needsLine(titles: readonly string[]): string {
  return titles.filter(Boolean).join(", ");
}

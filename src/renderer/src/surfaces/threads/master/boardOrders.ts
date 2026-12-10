import { limitPressLabel, type LimitPress } from "@server/shared/limitStrip";
import { hostWords, takesWork, type HostState } from "@server/shared/hostState";
import { mayStartAgain } from "@server/shared/startAgain";
import { CopyPlus, GitMerge, Play, RotateCcw, Server } from "../../../chrome/icons";
import type { MenuRow } from "../../../chrome/menuRows";
import type { SessionMeta } from "../../../lib/tcserver/types";
import type { BoardGroupId } from "./boardModel";

/**
 * The orders he types most, one press each (docs/LAYOUT.md "Master", "The
 * orders"). A press sends the master one message in his name, as if typed
 * (MasterView's `order`, a steer like Ask): the master is the one that
 * acts, with its own tools and by its own rules, and its chat says what it
 * did. No press here starts, stops or lands a thread itself.
 *
 * Pure: which rows offer which order, and each order's words. A thread is
 * named by its title and by the id the master's tools take (`batchThreadId`).
 */

/** A thread as an order names it: its title, and its id on the master's host. */
export type OrderThread = { id: string; title: string };

const named = (t: OrderThread): string => `"${t.title.trim() || "Untitled"}" (${t.id})`;

// ── end review and land ─────────────────────────────────────────────────

/** A thread in a review: /council and /sol-loop post "In review: …" as its status while a review runs
 *  (docs/master-threads.md "A review in the status"); a thread started before 2026-12-07 says "Review round 2 of 2: …".
 *  A review that ended says something else. */
export function inReview(state: string | null | undefined): boolean {
  return /^\s*(?:in review|review round)\b/i.test(state ?? "");
}

/** "End review and land" for one thread or several: no more rounds, what is left said as the standing review rule
 *  has a thread say it (its final message), then the landing. */
export function endReviewWords(threads: readonly OrderThread[]): string {
  if (threads.length === 1) return `Tell ${named(threads[0])} to end its review now: run no more rounds, say what is left in its final message, then land.`;
  return [`Tell these ${String(threads.length)} threads to end their reviews now. Each runs no more rounds, says what is left in its final message, then lands.`, ...threads.map((t) => `- ${named(t)}`)].join("\n");
}

/** How many threads the confirm names before it counts the rest: the sentence stays a sentence with thirty in a round. */
export const REVIEWS_NAMED = 3;

/** The confirm before several reviews end: its body names the threads that will land ("Home screen, Inbox swipe and
 *  Search plan stop reviewing, say what is left, and land."), the first three and a count past four. */
export function endReviewsBody(threads: readonly OrderThread[]): string {
  const titles = threads.map((t) => t.title.trim() || "Untitled");
  const named = titles.length > REVIEWS_NAMED + 1 ? [...titles.slice(0, REVIEWS_NAMED), `${String(titles.length - REVIEWS_NAMED)} more`] : titles;
  const list = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}` : (named[0] ?? "");
  return `${list} stop reviewing, say what is left, and land.`;
}

// ── start another like this ─────────────────────────────────────────────

/** The thread a new one is modelled on: its type as `app_start_thread` takes it, and its model in words. */
export type LikeThread = OrderThread & { type: string; model: string };

/** "Start another like this": the same type on the same host, the rules' model for that role, his one line as its task. */
export function anotherWords(like: LikeThread, task: string): string {
  return [
    `Start one more thread like ${named(like)}: the same type (${like.type}) on the same host.`,
    `Use the model your rules give its role, else the one it runs on (${like.model}).`,
    `Its task: ${task.trim()}`,
  ].join(" ");
}

// ── plan each, build each ───────────────────────────────────────────────

export type EachKind = "plan" | "build";

export const EACH_TITLE: Record<EachKind, string> = { plan: "Plan each", build: "Build each" };
/** The dialog's field: what the threads are for. */
export const EACH_FIELD: Record<EachKind, string> = { plan: "What to plan", build: "What to build" };
const EACH_VERB: Record<EachKind, string> = { plan: "Plan", build: "Build" };
const EACH_TYPE: Record<EachKind, string> = { plan: "planning", build: "implementation" };

/** A pasted list's own mark at a line's start: a bullet, "3." or "3)", a task box. An issue key ("COS-12") is kept. */
const LIST_MARK = /^(?:[-*•–]\s+|\d+[.)]\s+)(?:\[[ xX]\]\s+)?/;

/** What he typed, one item a line: blank lines dropped, a list's marks taken off. */
export function eachItems(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim().replace(LIST_MARK, "").trim())
    .filter(Boolean);
}

/** The dialog's verb: "Plan 4" over a list, "Plan each" over one line or none (the count is unknown there). */
export function eachLabel(kind: EachKind, text: string): string {
  const n = eachItems(text).length;
  return n > 1 ? `${EACH_VERB[kind]} ${String(n)}` : EACH_TITLE[kind];
}

/**
 * "Plan each" and "Build each": one thread a thing, by the rules. Several
 * lines are the things themselves; one line names them ("the cards that
 * need dev work"); nothing typed means what the master last listed.
 */
export function eachWords(kind: EachKind, text: string): string {
  const items = eachItems(text);
  const rule = "Name no model, so each runs on the one your rules give its role, and queue any that must wait for another.";
  const one = `Start one ${EACH_TYPE[kind]} thread for each`;
  if (items.length === 0) return `${one} item you last listed. ${rule}`;
  if (items.length === 1) return `${one} of these: ${items[0]}\n${rule}`;
  return [`${one} of these ${String(items.length)}. ${rule}`, ...items.map((item) => `- ${item}`)].join("\n");
}

// ── start again on another computer ─────────────────────────────────────

/** A computer the submenu offers: its id as the master's host names it, its name, and while it cannot take work the
 *  sentence that says why (hostWords' `sentence`), which holds its row. */
export type AgainHost = { id: string; name: string; held: string | null };

export const ORDER_START_AGAIN = "order:start-again";
const AGAIN_ANY = `${ORDER_START_AGAIN}:any`;

/**
 * "Start again on": for a thread on another computer offline ten minutes or more (shared/startAgain.ts), the
 * restart_elsewhere press. Any computer first (placement picks by need, his order and what is open), then his other
 * computers in his order, one that cannot take work shown disabled with its sentence, as Move to… shows it.
 */
export function startAgainRow(hosts: readonly AgainHost[], held: string | null = null): MenuRow {
  return {
    kind: "sub",
    id: ORDER_START_AGAIN,
    label: "Start again on",
    icon: RotateCcw,
    ...(held ? { disabled: true, reason: held } : {}),
    items: [
      { kind: "item", id: AGAIN_ANY, label: "Any computer", icon: Server },
      ...(hosts.length ? [{ kind: "sep" } as const] : []),
      ...hosts.map((h): MenuRow => ({ kind: "item", id: `${ORDER_START_AGAIN}:${h.id}`, label: h.name, icon: Server, ...(h.held ? { disabled: true, reason: h.held } : {}) })),
    ],
  };
}

/** Whether a row's computer has been offline long enough to start its thread again (the box saw it drop, and when). */
export function offersAgain(state: Pick<HostState, "link"> | null, now: number): boolean {
  const link = state?.link;
  return link?.is === "offline" && !link.why && link.since !== null && mayStartAgain({ link: "down", since: link.since }, now);
}

/** The submenu's computers: every one the window holds but the one that dropped, by the id the master's host names it. */
export function againHosts(states: readonly { hostId: string; state: HostState }[], dropped: string): AgainHost[] {
  return states
    .filter((h) => h.hostId !== dropped)
    .map(({ hostId, state }) => ({ id: hostId, name: state.name, held: takesWork(state.link) ? null : hostWords(state).sentence }));
}

/** Where a pick in that submenu starts the thread: "any", a computer's id, or null for another pick. */
export function startAgainPick(pick: string): string | null {
  return pick.startsWith(`${ORDER_START_AGAIN}:`) ? pick.slice(ORDER_START_AGAIN.length + 1) : null;
}

/** His order: the thread started again from the box's copy of its work, where he picked. */
export function startAgainWords(thread: OrderThread, to: { id: string; name: string } | null): string {
  const where = to ? `on ${to.name} (environmentId "${to.id}")` : 'on whichever computer fits (environmentId "any")';
  return `Start ${named(thread)} again ${where} with restart_elsewhere: its computer has been offline ten minutes or more.`;
}

// ── which rows offer which ──────────────────────────────────────────────

export type RowOrders = { endReview: boolean; another: boolean };

/**
 * The orders a thread's row offers. End review and land: a thread whose
 * status says it is in review, wherever it sits (one that ended its
 * turn mid-review has not landed). Start another like this: a row that
 * works or has landed, and no sub-master (its type in words is not "a
 * master", so the order could not say what to start).
 */
export function rowOrders(meta: Pick<SessionMeta, "isMaster">, group: BoardGroupId, state: string | null | undefined): RowOrders {
  return { endReview: inReview(state), another: !meta.isMaster && (group === "working" || group === "landed") };
}

export const ORDER_END_REVIEW = "order:end-review";
export const ORDER_ANOTHER = "order:another";

/** The orders as rows of a thread's menu on the board, after Open and New pass…. */
export function orderMenuRows(orders: RowOrders, held: string | null = null): MenuRow[] {
  const off = held ? ({ disabled: true, reason: held } as const) : {};
  return [
    ...(orders.another ? [{ kind: "item", id: ORDER_ANOTHER, label: "Start another like this…", icon: CopyPlus, ...off } as const] : []),
    ...(orders.endReview ? [{ kind: "item", id: ORDER_END_REVIEW, label: "End review and land", icon: GitMerge, ...off } as const] : []),
  ];
}

const LIMIT_PICK: Record<LimitPress, string> = { resume: "limit:resume", fallback: "limit:fallback" };

/** A limit's press for one thread it holds, in that thread's menu: Resume once its model has room again, Resume as
 *  Opus for a Fable thread while Opus 5.5 has some (the limit row's presses, for this thread alone). These go to the
 *  thread's own host, not the master: the host moves the thread (lib/limitPress.ts). */
export function limitMenuRow(press: LimitPress, held: string | null = null): MenuRow {
  return { kind: "item", id: LIMIT_PICK[press], label: limitPressLabel(press, 1), icon: Play, ...(held ? { disabled: true, reason: held } : {}) };
}

/** The limit press a menu pick names, or null. */
export function limitPressOf(pick: string): LimitPress | null {
  return pick === LIMIT_PICK.resume ? "resume" : pick === LIMIT_PICK.fallback ? "fallback" : null;
}

/** A thread's menu with the board's orders in its first block: after Open, New pass… and Start now, before the first separator. */
export function withOrders(rows: readonly MenuRow[], orders: readonly MenuRow[]): MenuRow[] {
  if (orders.length === 0) return [...rows];
  const at = rows.findIndex((row) => row.kind === "sep");
  return at < 0 ? [...rows, ...orders] : [...rows.slice(0, at), ...orders, ...rows.slice(at)];
}

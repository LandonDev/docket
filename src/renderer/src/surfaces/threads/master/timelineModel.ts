import type { BatchTimeline, TimelineEntry } from "@server/shared/contract-batch";
import { logOnly } from "@shared/contract-log";

/**
 * The master's timeline as the board holds it (docs/LAYOUT.md "Master"):
 * `batch.timeline`'s pages kept as one list, newest first. What the list
 * draws from it, the master's account with its seen and unseen sides, is
 * accountModel.ts. Pure, so the store and its tests read the same rules.
 */

// ── the pages ───────────────────────────────────────────────────────────

export type TimelinePages = {
  /** Every entry held, newest first. */
  entries: TimelineEntry[];
  /** What asks for the next older page; null at the start of the timeline, undefined before the first answer. */
  before: number | null | undefined;
};

export const NO_PAGES: TimelinePages = { entries: [], before: undefined };

/** One entry's identity across pages: a head page read again repeats what is held. */
export function entryKey(e: TimelineEntry): string {
  // His message is its row in the master's chat: two sent in one millisecond are two.
  if (e.kind === "message" && e.seq !== undefined) return `message:${String(e.seq)}`;
  // A card the work log holds is one line from its asking to its answer (`batch.log`): its key is the card's.
  const card = (e as { requestId?: string }).requestId;
  if ((e.kind as string) === "asked" && card) return `asked:${card}`;
  return [e.kind, e.at, e.sessionId ?? e.stepId ?? "", e.stepStatus ?? "", e.on === undefined ? "" : e.on ? "on" : "off"].join(":");
}

const newestFirst = (a: TimelineEntry, b: TimelineEntry): number => b.at - a.at;

/** When a work log's card was answered; undefined for an open card and every other line. */
const closedOf = (e: TimelineEntry): number | undefined => (e as { closed?: number }).closed;

/**
 * The newest page laid over what is held (the first read, and each read
 * again as the batch moves): new entries join at the top and the cursor
 * for older pages stays. A page that shares nothing with a list already
 * held came after a gap (more happened than one page holds), so it replaces
 * the list and its own cursor pages back from there.
 */
export function withHead(held: TimelinePages, page: BatchTimeline): TimelinePages {
  if (held.before === undefined || held.entries.length === 0) return { entries: [...page.entries].sort(newestFirst), before: page.before };
  const keys = new Set(held.entries.map(entryKey));
  const fresh = page.entries.filter((e) => !keys.has(entryKey(e)));
  if (fresh.length === page.entries.length && page.entries.length > 0 && page.before !== null) return { entries: [...page.entries].sort(newestFirst), before: page.before };
  // A card he answered since it was read says so now: the newer answer of the same line stands.
  const answered = new Map(page.entries.filter((e) => closedOf(e) !== undefined).map((e) => [entryKey(e), e]));
  const entries = answered.size ? held.entries.map((e) => (closedOf(e) === undefined ? (answered.get(entryKey(e)) ?? e) : e)) : held.entries;
  if (fresh.length === 0) return entries === held.entries || entries.every((e, i) => e === held.entries[i]) ? held : { entries, before: held.before };
  return { entries: [...fresh, ...entries].sort(newestFirst), before: held.before };
}

/** An older page joined at the end; its cursor is the next one. */
export function withOlder(held: TimelinePages, page: BatchTimeline): TimelinePages {
  const keys = new Set(held.entries.map(entryKey));
  const fresh = page.entries.filter((e) => !keys.has(entryKey(e)));
  return { entries: [...held.entries, ...fresh].sort(newestFirst), before: page.before };
}

const startOfDay = (ts: number): number => new Date(ts).setHours(0, 0, 0, 0);

/** "Today", "Yesterday", then "Fri, Dec 4". */
export function dayLabel(ts: number, now: number, locale?: string): string {
  const ago = Math.round((startOfDay(now) - startOfDay(ts)) / 86_400_000);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric" }).format(ts);
}

/** How many of the account's own lines (the master's updates, his messages) the first read tries to fill, and how many pages it may ask for to get there. */
export const TIMELINE_FILL = 20;
export const TIMELINE_FILL_PAGES = 4;
/** How many pages a read may ask for to reach the mark of what he has seen: a long absence's unseen updates are all read. */
export const TIMELINE_REACH_PAGES = 12;

/** The lines a page count is judged by: the master's updates and his messages, which the account draws whatever the
 *  threads' lines do; his messages count only while he lists them (`messages`), so a page of them alone, hidden, is
 *  read past. */
export function accountLines(entries: readonly TimelineEntry[], messages = true): number {
  // The work log's own lines (what the master said to him, a card, a page, a need, a run plan) are drawn whatever.
  return entries.filter((e) => (e.kind === "status" || (messages && e.kind === "message")) && !!e.text?.trim()).length + entries.filter((e) => logOnly(e.kind)).length;
}

/** Whether a read should go on to the next older page: too few lines drawn yet, more to ask for, and pages left to spend. */
export function wantsMore(pages: TimelinePages, lines: number, asked: number, fill = TIMELINE_FILL, max = TIMELINE_FILL_PAGES): boolean {
  return pages.before !== null && pages.before !== undefined && lines < fill && asked < max;
}

/** Whether a read should go on to reach `mark`, the time of the newest update he has seen: every entry newer than it
 *  is wanted, so the unseen side is whole. True while older pages remain, the oldest entry held is still newer than
 *  the mark, and pages are left to spend. */
export function wantsReach(pages: TimelinePages, mark: number | null, asked: number, max = TIMELINE_REACH_PAGES): boolean {
  if (mark === null || pages.before === null || pages.before === undefined || asked >= max) return false;
  const oldest = pages.entries.at(-1)?.at;
  return oldest === undefined || oldest > mark;
}

/** Whether the pages held go back to `mark`: every entry newer than it is here, none still on the host. False before
 *  the first answer. */
export function reaches(pages: TimelinePages, mark: number): boolean {
  if (pages.before === undefined) return false;
  if (pages.before === null) return true;
  const oldest = pages.entries.at(-1)?.at;
  return oldest !== undefined && oldest <= mark;
}

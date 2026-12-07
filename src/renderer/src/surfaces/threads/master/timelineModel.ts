import type { BatchTimeline, TimelineEntry } from "@server/shared/contract-batch";
import { detailText, sentenceStart } from "@shared/statusWords";
import type { ThreadState } from "../../../components/ui/status";
import { failureWords, gatePartPlace } from "./steps";

/**
 * The master's timeline as the board reads it (docs/LAYOUT.md "Master"):
 * `batch.timeline`'s pages held as one list, newest first, and the lines
 * drawn from it under day headings. A status is the master's own sentence;
 * a fact is one line: Landed, a step that passed or failed, Failed, Limit,
 * You. A thread starting and a step beginning are left out, since the rows
 * say what runs now and a batch of three hundred would bury the rest. The
 * newest time he turned Away on is one mark, "You left", with what happened
 * since above it. Pure, so the view and its tests read the same rules.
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
  return [e.kind, e.at, e.sessionId ?? e.stepId ?? "", e.stepStatus ?? "", e.on === undefined ? "" : e.on ? "on" : "off"].join(":");
}

const newestFirst = (a: TimelineEntry, b: TimelineEntry): number => b.at - a.at;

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
  if (fresh.length === 0) return held;
  return { entries: [...fresh, ...held.entries].sort(newestFirst), before: held.before };
}

/** An older page joined at the end; its cursor is the next one. */
export function withOlder(held: TimelinePages, page: BatchTimeline): TimelinePages {
  const keys = new Set(held.entries.map(entryKey));
  const fresh = page.entries.filter((e) => !keys.has(entryKey(e)));
  return { entries: [...held.entries, ...fresh].sort(newestFirst), before: page.before };
}

// ── the lines ───────────────────────────────────────────────────────────

export type TimelineLine =
  | { kind: "status"; key: string; at: number; text: string }
  | { kind: "fact"; key: string; at: number; state: ThreadState; word: string; detail: string; sessionId?: string }
  | { kind: "you"; key: string; at: number; text: string }
  /** The newest time he turned Away on: what is above it happened since. */
  | { kind: "left"; key: string; at: number };

/** How long after he is back the "You left" mark stays: the night he caught up on. */
export const LEFT_KEPT_MS = 12 * 60 * 60_000;

/** One comma run of a fact's title and its text ("Inbox swipe, Usage cap"). */
const run = (title: string | undefined, text: string | undefined): string => [title?.trim(), detailText(text)].filter(Boolean).join(", ");

function factOf(e: TimelineEntry): Omit<Extract<TimelineLine, { kind: "fact" }>, "key" | "at" | "kind"> | null {
  switch (e.kind) {
    case "landed":
      return { state: "done", word: "Landed", detail: e.title?.trim() ?? "", sessionId: e.sessionId };
    case "errored":
      return { state: "failed", word: "Failed", detail: run(e.title, e.text), sessionId: e.sessionId };
    case "limited":
      // A limit is a wait he can end, so it takes Needs you's amber; only a failure is red.
      return { state: "waiting", word: "Limit", detail: run(e.title, e.text), sessionId: e.sessionId };
    case "step": {
      const name = e.title?.trim() || "Step";
      // A gate's failing part in words; the path and the test's name are the log's.
      if (e.stepStatus === "failed") return { state: "failed", word: `${name} failed`, detail: gatePartPlace(e.text ?? "") ?? sentenceStart(detailText(failureWords(e.text ?? ""))) ?? "" };
      // The host writes "passed in 4m 12s"; the word already says passed.
      if (e.stepStatus === "passed") return { state: "done", word: `${name} passed`, detail: detailText((e.text ?? "").replace(/^passed\b\s*/i, "")) ?? "" };
      return null;
    }
    default:
      return null;
  }
}

/** Where the "You left" mark goes: the newest Away-on, unless he came back more than LEFT_KEPT_MS ago. */
export function leftAt(entries: readonly TimelineEntry[], now: number): number | null {
  const flips = entries.filter((e) => e.kind === "away").sort(newestFirst);
  const on = flips.find((e) => e.on === true);
  if (!on) return null;
  const back = flips.find((e) => e.on === false && e.at > on.at);
  return back && now - back.at > LEFT_KEPT_MS ? null : on.at;
}

/**
 * The lines, newest first. `shownAt` is the status the board's head shows
 * now: it is said there, never again as the timeline's first line. The
 * mark is drawn only with something above it.
 */
export function timelineLines(entries: readonly TimelineEntry[], opts: { shownAt?: number | null; now: number }): TimelineLine[] {
  const left = leftAt(entries, opts.now);
  const lines: TimelineLine[] = [];
  let marked = false;
  for (const e of [...entries].sort(newestFirst)) {
    if (left !== null && !marked && e.at <= left) {
      marked = true;
      if (lines.length > 0) lines.push({ kind: "left", key: `left:${String(left)}`, at: left });
    }
    const key = entryKey(e);
    if (e.kind === "status") {
      const text = e.text?.trim();
      if (text && e.at !== opts.shownAt) lines.push({ kind: "status", key, at: e.at, text });
    } else if (e.kind === "message") {
      const text = e.text?.trim();
      if (text) lines.push({ kind: "you", key, at: e.at, text });
    } else {
      const fact = factOf(e);
      if (fact) lines.push({ kind: "fact", key, at: e.at, ...fact });
    }
  }
  return lines;
}

const startOfDay = (ts: number): number => new Date(ts).setHours(0, 0, 0, 0);

/** "Today", "Yesterday", then "Fri, Dec 4". */
export function dayLabel(ts: number, now: number, locale?: string): string {
  const ago = Math.round((startOfDay(now) - startOfDay(ts)) / 86_400_000);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric" }).format(ts);
}

/** The lines under their day headings, newest day first. */
export function timelineDays(lines: readonly TimelineLine[], now: number, locale?: string): { label: string; lines: TimelineLine[] }[] {
  const days: { label: string; lines: TimelineLine[] }[] = [];
  for (const line of lines) {
    const label = dayLabel(line.at, now, locale);
    const day = days.at(-1);
    if (day?.label === label) day.lines.push(line);
    else days.push({ label, lines: [line] });
  }
  return days;
}

/** How many lines the first read tries to fill, and how many pages it may ask for to get there. */
export const TIMELINE_FILL = 20;
export const TIMELINE_FILL_PAGES = 4;

/** Whether a read should go on to the next older page: too few lines drawn yet, more to ask for, and pages left to spend. */
export function wantsMore(pages: TimelinePages, lines: number, asked: number, fill = TIMELINE_FILL, max = TIMELINE_FILL_PAGES): boolean {
  return pages.before !== null && pages.before !== undefined && lines < fill && asked < max;
}

import { archivedBy, updateUnseen, type FeedSeen, type FeedSummary, type TimelineEntry } from "@server/shared/contract-batch";
import { logOnly, type LogEntry } from "@shared/contract-log";
import { detailText, sentenceStart } from "@shared/statusWords";
import { etaMoveWords } from "@shared/etaWords";
import { clockTime } from "../../../lib/duration";
import { ageWords, STAMP_AGO_MS } from "./boardModel";
import { failureWords, gatePartPlace, stepWord } from "./steps";
import { dayLabel, entryKey } from "./timelineModel";

/**
 * The master's account as the board lists it (docs/LAYOUT.md "Master",
 * "Updates"): `batch.timeline`'s entries turned into the rows of the
 * Updates section. The master's own updates are the account; what he has
 * not seen of them stands above one rule, the newest few, the rest behind a
 * fold; of what he has seen the newest few stay in view at rest and the
 * rest is behind "Earlier updates". Seen is said of each update by itself
 * (`updateUnseen`): one he read is under the rule whatever older one he
 * has not reached still stands above it. What the threads said and what happened
 * to them lies in its place in time between the updates, drawn only when he
 * asks for the thread lines. The head's own update is said there, never
 * again here. Pure, so the list, the previews and their tests read the same
 * rules.
 */

/** How many unseen updates the account lists before it folds the older ones into one line. */
export const UNSEEN_SHOWN = 5;
/** How many updates he has seen stay in view when nothing is unseen, and how many rows they and what lies between them may take. */
export const SEEN_SHOWN = 3;
export const SEEN_ROWS = 8;
/** Summarize is offered while more than this many of the master's updates are unseen (Landon: "more than 2"). */
export const SUMMARIZE_OVER = 2;

/** What a thread line is about, for its glyph: a thread that is done, one that failed, a limit; null for words alone. */
export type SaidMark = "done" | "failed" | "limit" | null;

export type AccountItem =
  /** The section's heading, with the press that shows the thread lines and, in its menu, whether his own messages are listed. */
  | { kind: "head"; key: string; lines: boolean; messages: boolean }
  /** He hid the section (One Docket's Work log, lib/threads/workLog.ts): one line in the heading's place, the press that
   *  shows it again. Nothing of the log is read behind it. */
  | { kind: "hidden"; key: string }
  /** One update of the master's; `unseen` reads in medium weight. `seq`: its row, which the chat scrolls to.
   *  `summary`: the master wrote it at his press on Summarize, to stand for the updates before it. */
  | { kind: "update"; key: string; at: number; text: string; unseen: boolean; seq?: number; summary?: true }
  /** A thread's own words (`who` then `text`), or one thing that happened, as a sentence in `text` with no `who`.
   *  `seq`: the row on that thread's log (a post, a decision), where its transcript opens. */
  | { kind: "said"; key: string; at: number; who: string; text: string; mark: SaidMark; sessionId?: string; seq?: number }
  /** His message to the master; `seq` is its row, which the chat scrolls to. */
  | { kind: "you"; key: string; at: number; text: string; seq?: number }
  /** A line only the work log holds (`batch.log`, One Docket's master page): what the master said to him (`said`), a
   *  card that waited on him (`asked`, `open` until he answered), a page it made, a need raised or cleared (`on`), a run
   *  plan (`started` once begun). `more`: the words were cut and the rest is at `seq` in its transcript. */
  | { kind: "log"; key: string; at: number; line: LogLine; text: string; seq?: number; more?: true; open?: boolean; on?: boolean; pageId?: string; started?: boolean; /** what it said is newer than his last look: an update's unseen ink */ unseen?: boolean }
  | { kind: "day"; key: string; label: string }
  /** The unseen updates past the newest few. */
  | { kind: "more"; key: string; count: number; open: boolean }
  /** A stretch of his seen updates posted close together: the newest stands, the rest fold to their count,
   *  "4 before this", and he opens them (`stretchesOf`). */
  | { kind: "stretch"; key: string; count: number; open: boolean }
  /** Where what he has seen begins. `newest` is the newest update the board holds: what Mark seen marks seen.
   *  `lookedAt`: when he last looked, said only when that was before everything above the rule (0 otherwise: a
   *  line with no words); `never`: he has not looked at this board yet. `day` names the day he last looked when it
   *  was not today ("yesterday", "Fri, Dec 4"), as the headings under it do. `summarize`: more than
   *  `SUMMARIZE_OVER` updates are unseen, so the rule offers Summarize; `summarizing`: he pressed it and the master
   *  has yet to write the summary. */
  | { kind: "rule"; key: string; lookedAt: number; never: boolean; newest: number; day: string; summarize?: boolean; summarizing?: boolean }
  /** What he has seen, behind one line: past the newest few at rest ("Earlier updates"), and all of it under the rule
   *  (`seen`, "Seen updates": an update he read can be newer than one above the rule that he has not reached). */
  | { kind: "earlier"; key: string; open: boolean; seen: boolean }
  /** Older pages remain: the press that reads on. `unseen`: the pages held stop short of what he has seen, so some of what is new to him is still on the host. */
  | { kind: "older"; key: string; busy: boolean; unseen: boolean; /** The last read of older pages failed. */ failed?: boolean; /** The press at the foot of a log laid out at rest though its pages stop short of his mark (`gapAtRest`): it says "Load older updates", and claims nothing unseen. */ load?: true }
  /** The first read is out. */
  | { kind: "loading"; key: string }
  /** No read answered. */
  | { kind: "failed"; key: string }
  /** A read of the newest page failed after one answered: one red line with Retry under the heading, the rows kept. */
  | { kind: "stale"; key: string };

type Timed = Extract<AccountItem, { kind: "update" | "said" | "you" | "log" }>;

/** The kinds of line only the work log holds. */
export type LogLine = "said" | "asked" | "page" | "need" | "plan";

/** A line of the work log's own as an account row; null for one with nothing to say. */
export function logOf(e: LogEntry): Omit<Extract<AccountItem, { kind: "log" }>, "kind" | "key"> | null {
  const at = { at: e.at, ...(e.seq !== undefined ? { seq: e.seq } : {}) };
  switch (e.kind) {
    case "said":
      return e.text?.trim() ? { ...at, line: "said", text: e.text.trim(), ...(e.more ? { more: true as const } : {}) } : null;
    case "asked":
      return { ...at, line: "asked", text: e.text?.trim() || "A question", open: e.closed === undefined };
    case "page":
      return e.pageId ? { ...at, line: "page", text: e.title?.trim() || "A page", pageId: e.pageId } : null;
    case "need":
      return e.text?.trim() ? { ...at, line: "need", text: e.text.trim(), on: !!e.on } : null;
    case "plan":
      return { ...at, line: "plan", text: e.title?.trim() || "", started: e.planState === "started" };
    default:
      return null;
  }
}

/** One comma run of a title and what is said of it ("Inbox swipe, Usage cap"). */
const after = (title: string, text: string | undefined, join = ": "): string => {
  const detail = detailText(text);
  return detail ? `${title}${join}${detail}` : title;
};

/**
 * One entry as a line under the updates: a thread's own status in its
 * words, a decision it took, or what happened to it, said as a plain
 * sentence that names the thread ("Outbox is done and merged", "Tests
 * failed in typecheck"). Null for what the account leaves out: a thread starting,
 * a step beginning, Away. A moved time (`eta`) is said on this device's
 * clock, with why it moved ("Now about 4:10 PM: a check failed before merge"); the batch's own, which names no thread, as a
 * sentence. A kind this file does not know reads by its title and its text.
 */
export function saidOf(e: TimelineEntry, now: number = Date.now()): Omit<Extract<AccountItem, { kind: "said" }>, "kind" | "key" | "at"> | null {
  const title = e.title?.trim() || "A thread";
  const text = e.text?.trim() ?? "";
  switch (e.kind) {
    case "status":
    case "message":
    case "started":
    case "away":
      return null;
    // The work log's own lines are the master's, rows of their own (`logOf`), never a thread's line.
    case "said" as never:
    case "asked" as never:
    case "page" as never:
    case "need" as never:
    case "plan" as never:
      return null;
    case "thread-status":
      return text ? { who: title, text, mark: null, sessionId: e.sessionId } : null;
    case "decision":
      return text ? { who: title, text: `Decided: ${text}`, mark: null, sessionId: e.sessionId } : null;
    case "landed":
      return { who: "", text: `${title} is done and merged`, mark: "done", sessionId: e.sessionId };
    case "errored":
      return { who: "", text: after(`${title} failed`, e.text), mark: "failed", sessionId: e.sessionId };
    case "limited":
      return { who: "", text: `${title} stopped on a usage limit`, mark: "limit", sessionId: e.sessionId };
    case "step": {
      const name = stepWord(e.title?.trim() || "A step");
      // A gate's failing part in words; the path and the test's name are the log's.
      if (e.stepStatus === "failed") {
        const place = gatePartPlace(e.text ?? "");
        // "Tests failed in typecheck"; the tests failing in the tests is said once.
        const where = place && !(name === "Tests" && place === "In the tests") ? ` ${place.charAt(0).toLowerCase()}${place.slice(1)}` : "";
        return { who: "", text: place ? `${name} failed${where}` : after(`${name} failed`, sentenceStart(detailText(failureWords(e.text ?? ""))) ?? undefined), mark: "failed" };
      }
      // The host writes "passed in 4m 12s"; the sentence already says passed.
      if (e.stepStatus === "passed") return { who: "", text: after(`${name} passed`, (e.text ?? "").replace(/^passed\b\s*/i, ""), " "), mark: "done" };
      return null;
    }
    case "eta": {
      if (e.eta === undefined) return null;
      // Said as it stood when it moved: a line a day old never reads "tomorrow" for a time that has passed.
      const words = etaMoveWords({ eta: e.eta, was: e.was, why: e.why, text: e.text?.trim() || undefined, cause: e.cause }, Math.min(now, e.at));
      return e.sessionId ? { who: title, text: words, mark: null, sessionId: e.sessionId } : { who: "", text: words.replace(/^Now /, "The batch is now due "), mark: null };
    }
    default:
      return text ? { who: e.title?.trim() ?? "", text, mark: null, sessionId: e.sessionId } : null;
  }
}

/** The entries as timed lines, newest first; `lines` adds what the threads said and what happened to them. */
function timedOf(entries: readonly TimelineEntry[], head: { at: number; line?: string } | null, seen: FeedSeen | null, lines: boolean, now: number, messages = true): Timed[] {
  const out: Timed[] = [];
  // The store holds its pages newest first: a list already in order is read as it stands.
  const ordered = entries.every((e, i) => i === 0 || entries[i - 1].at >= e.at) ? entries : [...entries].sort((a, b) => b.at - a.at);
  for (const e of ordered) {
    const key = entryKey(e);
    if (e.kind === "status") {
      const text = e.text?.trim();
      // The head's own update is said there. A post is named by its time; where the head's words are known, another
      // post of that same time (an old pair from before the host kept them apart) is still listed.
      const inHead = !!head && e.at === head.at && (head.line === undefined || head.line === text);
      if (text && !inHead) out.push({ kind: "update", key, at: e.at, text, unseen: !!seen && updateUnseen(seen, e.at), ...(e.seq !== undefined ? { seq: e.seq } : {}), ...(e.summary ? { summary: true as const } : {}) });
    } else if (e.kind === "message") {
      // Hidden, his messages are no rows at all: the folds, the day headings and the rule are laid out without them.
      const text = messages ? e.text?.trim() : "";
      if (text) out.push({ kind: "you", key, at: e.at, text, ...(e.seq !== undefined ? { seq: e.seq } : {}) });
    } else if (logOnly(e.kind)) {
      // What the master said to him and did for him is its account, shown with its updates whatever the thread lines do.
      const line = logOf(e as LogEntry);
      if (line) out.push({ kind: "log", key, ...line });
    } else if (lines) {
      const said = saidOf(e, now);
      // A thread's own row (its post, its decision) is where its transcript opens; what happened to it has none.
      if (said) out.push({ kind: "said", key, at: e.at, ...said, ...((e.kind === "thread-status" || e.kind === "decision") && e.seq !== undefined && said.sessionId ? { seq: e.seq } : {}) });
    }
  }
  return out;
}

/** The newest update's time among the entries and the head's own; 0 with none. */
export function newestUpdate(entries: readonly TimelineEntry[], headAt: number | null): number {
  let newest = headAt ?? 0;
  for (const e of entries) if (e.kind === "status" && e.text?.trim() && e.at > newest) newest = e.at;
  return newest;
}

/** How many of the master's updates he has not seen, the head's among them: what marks the folded board's strip. */
export function unseenCount(entries: readonly TimelineEntry[], headAt: number | null, seen: Pick<FeedSeen, "at" | "also"> | null): number {
  if (!seen) return 0;
  const head = headAt !== null && updateUnseen(seen, headAt) ? 1 : 0;
  return head + entries.filter((e) => e.kind === "status" && !!e.text?.trim() && e.at !== headAt && updateUnseen(seen, e.at)).length;
}

/** The times of the master's updates the board holds, the head's among them: what a look can have seen. */
export function updateTimes(entries: readonly TimelineEntry[], headAt: number | null): number[] {
  const times = new Set<number>(headAt !== null ? [headAt] : []);
  for (const e of entries) if (e.kind === "status" && e.text?.trim()) times.add(e.at);
  return [...times];
}

/** Whether the entries hold anything the thread lines would show. */
const hasLines = (entries: readonly TimelineEntry[]): boolean => entries.some((e) => saidOf(e) !== null);

const startOfDay = (ts: number): number => new Date(ts).setHours(0, 0, 0, 0);

export type AccountInput = {
  entries: readonly TimelineEntry[];
  /** The time of the update the head shows; null with none. */
  headAt: number | null;
  /** The head's words, when the caller has them. */
  headLine?: string;
  seen: FeedSeen | null;
  now: number;
  /** He asked for the thread lines. */
  lines: boolean;
  /** "Earlier updates" is open. */
  earlier: boolean;
  /** "N more" is open. */
  more: boolean;
  /** The stretches of updates he opened, by their fold's key. Absent: all closed. */
  stretches?: ReadonlySet<string>;
  /** His own messages are listed ("You …"); false while he has hidden them. Absent: listed. */
  messages?: boolean;
  /** What Summarize has archived, and whether a summary is being written (the host's word, `batch.timeline`). */
  summary?: FeedSummary | null;
  /** Older pages remain on the host. */
  hasOlder: boolean;
  /** The pages held go back to what he has seen: everything new to him is here. False with older pages still to read. */
  reached?: boolean;
  /** An older page is being read. */
  busy: boolean;
  /** The last press for older pages failed: its row says so, and the press reads on from where it stopped. */
  olderFailed?: boolean;
  /** The first read is still out; `failed`: none answered. */
  loading?: boolean;
  failed?: boolean;
  /** A read of the newest page failed after one answered, on a live link: the rows held may be behind. */
  stale?: boolean;
  /** The account is the page's first thing (One Docket's work log, with no transcript beside it): when the pages held
   *  stop short of what he has seen and hold no update new to him, they are laid out as at rest, the newest few in
   *  view, with the press for older pages at the foot. Absent (Classic): that case is the rule over one fold. */
  gapAtRest?: boolean;
  /** Fold each stretch of seen updates under its newest (One Docket's work log, where a master posts at nearly every
   *  reply). Absent (Classic): every update stands as before. */
  foldStretches?: boolean;
  locale?: string;
};

/**
 * The Updates section, top to bottom. `seen` is the mark the split is drawn
 * from (held still for his visit, feedSeen.ts); null on a host that keeps
 * none, when nothing reads unseen. Above the rule: the updates he has not
 * seen, the newest `UNSEEN_SHOWN` with what was said since his last look
 * between them, the older behind "N more", and a press for older pages
 * while the ones held stop short of the mark. The rule is drawn only under an update row he
 * has not seen or that press: the head says its own update is new, so with that alone unseen
 * there is no rule. With no rule, the newest
 * `SEEN_SHOWN` updates he has seen stay in view; the rest is one line,
 * "Earlier updates", and when he opened it the history under its day
 * headings, with the press for older pages. Thread lines newer than every
 * update he has seen show at the top with no rule, once he asks for them.
 * The heading stands while there is anything its press can show; with
 * nothing at all there is no section.
 *
 * What a summary covers (`summary.through`: every line at or before it) is
 * archived: it is never above the rule nor among the few kept in view, and
 * is read only in the history behind "Seen updates" or "Earlier updates",
 * where the older summaries stand among the updates they once covered. It
 * counts as seen from the moment the summary lands, whatever mark this
 * visit still draws its split from.
 */
export function accountItems(input: AccountInput): AccountItem[] {
  const items = accountRows(input);
  if (!input.stale) return items;
  // A refresh that failed says so once, under the heading, over the rows it kept. A good read that had nothing to
  // list drew no section: the heading comes back to carry the line, since what he is not shown may now be missing.
  const [head, ...rest] = items[0]?.kind === "head" ? items : [headOf(input), ...items];
  return [head!, { kind: "stale", key: "a:stale" }, ...rest];
}

/** The section as he hid it: its one line. */
export const HIDDEN_ACCOUNT: AccountItem[] = [{ kind: "hidden", key: "a:hidden" }];

const headOf = (input: AccountInput): AccountItem => ({ kind: "head", key: "a:head", lines: input.lines, messages: input.messages !== false });

function accountRows(input: AccountInput): AccountItem[] {
  // His messages and the thread lines are above the rule when they came after his last look.
  const looked = input.seen ? Math.max(input.seen.at, input.seen.lookedAt) : Infinity;
  const messages = input.messages !== false;
  const head = headOf(input);
  if (input.failed) return [head, { kind: "failed", key: "a:failed" }];
  if (input.loading) return input.headAt === null ? [] : [head, { kind: "loading", key: "a:loading" }];

  const archived = (t: Timed): boolean => archivedBy(input.summary, t.at);
  // What a summary covers is seen from the moment it lands, whatever mark this visit still draws its split from.
  // What the master said to him reads as its updates do: new to him while it is newer than his last look and not archived.
  const timed = timedOf(input.entries, input.headAt === null ? null : { at: input.headAt, line: input.headLine }, input.seen, input.lines, input.now, messages).map((t) =>
    t.kind === "update" && t.unseen && archived(t) ? { ...t, unseen: false } : t.kind === "log" && t.line === "said" && !!input.seen && t.at > looked && !archived(t) ? { ...t, unseen: true } : t,
  );
  const headUnseen = input.headAt !== null && !!input.seen && updateUnseen(input.seen, input.headAt);
  const unseen = timed.filter((t) => t.kind === "update" && t.unseen).length;
  const above = (t: Timed): boolean => !archived(t) && (t.kind === "update" ? t.unseen : t.at > looked);
  const fresh = timed.filter(above);
  const old = timed.filter((t) => !above(t));
  // With his messages hidden and nothing else to list, the heading stands alone: it holds the way to show them again,
  // and says nothing of what is hidden.
  const hidden = !messages && input.entries.some((e) => e.kind === "message" && !!e.text?.trim());
  if (timed.length === 0 && !input.hasOlder && !hasLines(input.entries)) return hidden ? [head] : [];

  const items: AccountItem[] = [head];
  let day = "Today";
  const push = (t: Timed) => {
    const label = dayLabel(t.at, input.now, input.locale);
    if (label !== day) {
      day = label;
      items.push({ kind: "day", key: `a:day:${label}:${t.key}`, label });
    }
    items.push(t);
  };

  // Above the rule: the newest few unseen updates and what lies between them; the rest behind one line.
  let updates = 0;
  const cut = fresh.findIndex((t) => t.kind === "update" && ++updates > UNSEEN_SHOWN);
  for (const t of cut < 0 ? fresh : fresh.slice(0, cut)) push(t);
  const rest = cut < 0 ? [] : fresh.slice(cut);
  if (rest.length > 0) {
    items.push({ kind: "more", key: "a:more", count: rest.filter((t) => t.kind === "update").length, open: input.more });
    if (input.more) for (const t of rest) push(t);
  }
  // The pages held stop short of what he has seen: there may be more that is new to him on the host, whether or not
  // any of what is held is, and it is one press away.
  const gap = !!input.seen && input.hasOlder && input.reached === false;
  // Nothing held is new to him and the gap is the only reason to split: on a page that asks for it, no split at all.
  const atRest = gap && unseen === 0 && !!input.gapAtRest;
  if (gap && !atRest && (rest.length === 0 || input.more)) items.push({ kind: "older", key: "a:older:unseen", busy: input.busy, unseen: true, ...(input.olderFailed ? { failed: true } : {}) });
  // The rule parts what he has not seen from what he has, so it stands only under something: an update row he has not
  // seen, or the gap. The head says its own update is new: with that alone unseen, what he has seen lays out as at rest.
  const split = unseen > 0 || (gap && !atRest);
  if (split) {
    // "You last looked" is said of a look before everything above the rule. After a look that did not reach an
    // update (it was folded, or under the screen's foot), the rule is a line with no words.
    const oldest = Math.min(...timed.filter((t) => t.kind === "update" && t.unseen).map((t) => t.at));
    const summarizing = !!input.summary?.asking;
    const said = input.seen?.lookedAt ?? 0;
    // With more still on the host the oldest unseen one is not known: no time is claimed.
    const lookedAt = !gap && said < oldest ? said : 0;
    const ago = lookedAt > 0 ? Math.round((startOfDay(input.now) - startOfDay(lookedAt)) / 86_400_000) : 0;
    items.push({
      kind: "rule",
      key: "a:rule",
      lookedAt,
      never: said === 0,
      newest: newestUpdate(input.entries, input.headAt),
      // "at 10:41 PM" today, "yesterday at 10:41 PM", "Fri, Dec 4 at 10:41 PM": the day as the headings under it say it.
      day: ago === 0 ? "" : ago === 1 ? "yesterday" : dayLabel(lookedAt, input.now, input.locale),
      // The press stays, busy, while the master writes, though a look meanwhile left fewer unseen.
      ...(unseen + (headUnseen ? 1 : 0) > SUMMARIZE_OVER || summarizing ? { summarize: true } : {}),
      ...(summarizing ? { summarizing: true } : {}),
    });
  }

  // What he has seen: with nothing new above it the newest few stay in view; the rest is behind one line. A stretch of
  // updates posted close together is one row of them: its newest, with the rest folded under it.
  const stretch = input.foldStretches ? stretchesOf(old, archived) : new Map<string, Fold>();
  const pushSeen = (t: Timed) => {
    const s = stretch.get(t.key);
    if (s) {
      const open = !!input.stretches?.has(s.key);
      if (s.first) items.push({ kind: "stretch", key: s.key, count: s.count, open });
      if (!open) return;
    }
    push(t);
  };
  let seenUpdates = 0;
  let seenRows = 0;
  const keep = split ? 0 : old.findIndex((t) => !stretch.has(t.key) && (archived(t) || seenRows++ >= SEEN_ROWS || (t.kind === "update" && ++seenUpdates > SEEN_SHOWN)));
  const shown = keep < 0 ? old : old.slice(0, keep);
  const behind = keep < 0 ? [] : old.slice(keep);
  for (const t of shown) pushSeen(t);
  if (behind.length > 0 || (input.hasOlder && !gap)) {
    items.push({ kind: "earlier", key: "a:earlier", open: input.earlier, seen: split });
    if (input.earlier) {
      for (const t of behind) pushSeen(t);
      if (input.hasOlder && !gap) items.push({ kind: "older", key: "a:older", busy: input.busy, unseen: false, ...(input.olderFailed ? { failed: true } : {}) });
    }
  }
  // The pages stop short of his mark: what is older, and may be new to him, is one press away at the log's foot.
  if (atRest) items.push({ kind: "older", key: "a:older", busy: input.busy, unseen: false, load: true, ...(input.olderFailed ? { failed: true } : {}) });
  return items;
}

/** How close two updates are to be one stretch: a master posts at nearly every reply, minutes apart while it works. */
export const STRETCH_GAP_MS = 30 * 60_000;
/** The fewest updates a fold hides: one row folded to "1 before this" saves nothing. */
const STRETCH_FOLDS = 2;

/**
 * The stretches among what he has seen (newest first): runs of the master's own words, its updates and what it said
 * between them, with nothing else between them, each within `STRETCH_GAP_MS` of the one after it, none archived. The
 * newest of a run stands and the rest fold, so the log at rest always shows what the master said last. A run folds
 * only when it hides `STRETCH_FOLDS` or more. Each folded row maps to its fold, keyed by the run's oldest row so the
 * key holds as new rows join it; the run's first folded row carries the count. What he has not seen never folds: it
 * is what the rule and "N more" are for.
 */
type Fold = { key: string; count: number; first: boolean };
function stretchesOf(old: readonly Timed[], archived: (t: Timed) => boolean): Map<string, Fold> {
  const out = new Map<string, Fold>();
  // The master's own words: its updates and what it said between them. His messages, its questions, pages, needs and
  // plans break a run: each is something he answers or opens.
  const foldable = (t: Timed): boolean => (t.kind === "update" || (t.kind === "log" && t.line === "said")) && !t.unseen && !archived(t);
  let i = 0;
  while (i < old.length) {
    if (!foldable(old[i]!)) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < old.length && foldable(old[end]!) && old[end - 1]!.at - old[end]!.at <= STRETCH_GAP_MS) end++;
    const folded = old.slice(i + 1, end);
    if (folded.length >= STRETCH_FOLDS) {
      const key = `a:stretch:${folded[folded.length - 1]!.key}`;
      folded.forEach((t, n) => out.set(t.key, { key, count: folded.length, first: n === 0 }));
    }
    i = end;
  }
  return out;
}

/** "4 before this": the updates of a stretch folded under its newest, in words that are not the log's own Earlier updates. */
export const stretchWords = (count: number): string => `${String(count)} before this`;

/**
 * What a press that turns the thread lines on should open with them: when
 * no line would show outside a fold, the fold that holds the newest one
 * ("N more" above the rule, else "Earlier updates"), so the press always
 * shows something. Null when a line shows as things stand, or there is none.
 */
export function linesWant(input: AccountInput): { more: true } | { earlier: true } | null {
  if (!hasLines(input.entries)) return null;
  const said = (items: readonly AccountItem[]): boolean => items.some((item) => item.kind === "said");
  if (said(accountItems({ ...input, lines: true }))) return null;
  if (!input.more && said(accountItems({ ...input, lines: true, more: true }))) return { more: true };
  if (!input.earlier && said(accountItems({ ...input, lines: true, earlier: true }))) return { earlier: true };
  return null;
}

/** A row's time in the Updates section: how long ago while it is under an hour old, in the head's words for an age
 *  ("just now", "4 min ago"), then its clock time ("3:40 AM"; its day is the heading over it). */
export function stampWords(at: number, now: number): string {
  return now - at < STAMP_AGO_MS ? ageWords(now - at) : clockTime(at);
}

/** "3 more": the unseen updates the account folds. */
export const moreWords = (count: number): string => `${String(count)} more`;

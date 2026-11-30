import { useEffect, useSyncExternalStore } from "react";
import type { WatchSeatAnswer } from "@shared/contract-work-working";
import { dayTime } from "../../lib/duration";
import { registry } from "../../lib/connection";
import { sessionStore } from "../../lib/tcserver/store";
import type { StatusLine } from "../canvas/kind";
import { linkIsDown } from "../shell/hostLinkDown";
import { retryLink } from "../shell/linkRetry";
import { workErrorWords } from "../../lib/workErrorWords";

/**
 * A subagent's file that lives on another computer (docs/agents/work-subagent-file.md "Elsewhere"): its tab is a copy the
 * pane's host made, dated. The seat's answer says so (`WatchSeatAnswer.copy`: whose file, and when the copy was made);
 * the view asks once a thing it shows and keeps the answer for the window, by the item, so every view of one copy agrees. While the holder answers, the item says it is
 * a copy in its quiet line ("A copy", as of when); while its link is down, one StatusLine names the computer ("The box is
 * not answering", the copy's time, Retry), the one place the view names it. Retry asks again on his press; nothing
 * reads the file again by itself.
 */

export type SeatCopy = NonNullable<WatchSeatAnswer["copy"]>;

/** Each thing a seat answered, by `env child ref`: its item, as `env item`. */
const known = new Map<string, string>();
/** The copy facts of each item, by `env item`, shared by every view of it, so siblings on one copy agree on its date; null for a file of this computer. */
const copies = new Map<string, SeatCopy | null>();
/**
 * How many times each item's copy was read again, by `env item`: a successful Retry here, or a later copy another
 * window's Retry made (found when the item's rev moved). The pane's key carries it, so the item's body mounts again on
 * the new bytes; not `item.rev`, which a move or a reopen raises too.
 */
const reread = new Map<string, number>();
/** The item rev each thing's copy facts were last confirmed at, by `env child ref`: set only by an answer. */
const checkedAt = new Map<string, number>();
/** The rev a check of each thing failed at: not asked again until its link opens again. */
const failedAt = new Map<string, number>();
/** Moves when a check settles or a link opens again: a hook asks again for a rev that came meanwhile, or one that failed. */
let settled = 0;
let reconnects: (() => void) | null = null;
function settle(): void {
  settled++;
  emit();
}
function hearReconnects(): void {
  reconnects ??= registry.onLink((link, event) => {
    if (event === "removed") return;
    link.onOpen(() => {
      for (const key of failedAt.keys()) if (key.startsWith(`${link.environmentId}\n`)) failedAt.delete(key);
      settle();
    });
  });
}
/** Which subagent's thing each item's copy was seated for, by `env item`: a Retry from any view of the item asks through it. */
const seatedFor = new Map<string, { child: string; ref: string }>();
const asking = new Set<string>();
const listeners = new Set<() => void>();
const keyOf = (env: string, child: string, ref: string): string => `${env}\n${child}\n${ref}`;
const copyOf = (key: string): SeatCopy | null => {
  const item = known.get(key);
  return item === undefined ? null : (copies.get(item) ?? null);
};
const emit = (): void => {
  for (const listener of listeners) listener();
};

/** What a seat answered of a thing: its copy, or null for a file of this computer. `fresh`: the answer to his Retry. */
export function noteSeat(env: string, child: string, ref: string, answer: WatchSeatAnswer, fresh = false): void {
  const item = `${env}\n${answer.item.id}`;
  const was = copies.get(item);
  known.set(keyOf(env, child, ref), item);
  copies.set(item, answer.copy ?? null);
  seatedFor.set(item, { child, ref });
  if (answer.copy && (fresh || (was && answer.copy.at > was.at))) reread.set(item, (reread.get(item) ?? 0) + 1);
  emit();
}

/** Asks the seat for a thing, and notes what it says; a refusal (a key that may only read) notes nothing. `fresh`: his Retry, which reads a copy's file again from its computer. */
export function askSeat(env: string, child: string, ref: string, fresh = false): Promise<WatchSeatAnswer> {
  const key = keyOf(env, child, ref);
  asking.add(key);
  return registry
    .linkOf(env)
    .request<WatchSeatAnswer>("work.watch.seat", { sessionId: child, ref, ...(fresh ? { fresh } : {}) })
    .then((answer) => {
      noteSeat(env, child, ref, answer, fresh);
      return answer;
    })
    .finally(() => asking.delete(key));
}

/** The copy a thing a seat answered is, or null: its item's, the same for every view of it. */
export const seatCopyOf = (env: string, child: string, ref: string): SeatCopy | null => copyOf(keyOf(env, child, ref));

const subscribe = (listener: () => void): (() => void) => (listeners.add(listener), () => listeners.delete(listener));

/**
 * The copy a shown thing is, asked once for the window when its tab came from the pane (the record named its item), and
 * again (never fresh) when a copy's item rev moves: another window's Retry wrote new bytes and a new date. A rev that
 * comes while a check is out is asked once that one settles; a check that failed is asked again when the link opens.
 */
export function useSeatCopy(env: string, child: string | null, ref: string | null, rev = 0): SeatCopy | null {
  const key = child && ref ? keyOf(env, child, ref) : "";
  const copy = useSyncExternalStore(subscribe, () => (key ? copyOf(key) : null));
  const tick = useSyncExternalStore(subscribe, () => settled);
  useEffect(() => {
    if (!child || !ref || asking.has(key)) return;
    if (known.has(key) && (checkedAt.get(key) === rev || !copyOf(key))) return;
    if (failedAt.get(key) === rev) return;
    hearReconnects();
    void askSeat(env, child, ref)
      .then(
        () => {
          checkedAt.set(key, rev);
          failedAt.delete(key);
        },
        () => void failedAt.set(key, rev),
      )
      .finally(settle);
  }, [env, child, ref, key, rev, tick]);
  return copy;
}

/** How many times an item's copy was read again, by the item the pane shows: a key for its pane in every view of it (the thread's and each subagent's). 0 for a file of this computer. */
export function useReread(env: string, item: string | null): number {
  return useSyncExternalStore(subscribe, () => (item ? (reread.get(`${env}\n${item}`) ?? 0) : 0));
}

/** The holder's environment in this window, its name, and whether its link is down now; null where it is not one of this window's computers. */
export function useHolder(copy: SeatCopy | null): Holder | null {
  // Only a copy has a holder to follow: an item of this computer reads no link.
  return useSyncExternalStore(
    (listener) => (copy ? registry.subscribe(listener) : () => undefined),
    () => holderOf(copy),
  );
}
export interface Holder {
  env: string;
  name: string;
  away: boolean;
}
/** One object per holder state, so a snapshot read twice is the same answer. */
const holders = new Map<string, Holder>();
function holderOf(copy: SeatCopy | null): Holder | null {
  if (!copy) return null;
  const env = sessionStore.attachedEnvironmentFor(copy.host);
  if (!env) return null;
  const name = registry.environment(env)?.name ?? "The other computer";
  const away = linkIsDown(registry.statusOf(env));
  const key = `${env}\n${name}\n${away}`;
  const was = holders.get(key);
  if (was) return was;
  const made = { env, name, away };
  holders.set(key, made);
  return made;
}

const head = (name: string): string => (/^(the|this) /.test(name) ? `${name[0]!.toUpperCase()}${name.slice(1)}` : name);

/** What a Retry that could not read the file again said, kept for the line until the next Retry. */
const refused = new Map<string, string>();

/**
 * The item's line for a copy, one phrase for its time in each ("as of 2:04 PM"). Quiet while its holder answers ("A
 * copy", as of when, Retry). Amber, naming the holder, while its link is down: the copy still works and the computer
 * away is no fault of his ("The box is not answering", a copy as of when, Retry). Red when his Retry could not read the
 * file again, with its reason after the copy's time. A kind's own quiet line (Read only) keeps its words and takes the
 * copy's time after them, so the one line says both (`withCopyLine`).
 */
export function elsewhereLine(copy: SeatCopy, holder: { name: string; away: boolean } | null, retry: () => Promise<void>, now = Date.now(), failed?: string): StatusLine {
  const at = `as of ${dayTime(copy.at, now)}`;
  const action = { label: "Retry", run: retry };
  // His press's answer first, even while the holder stays away.
  if (failed) return { tone: "failed", word: "Couldn't read it again", detail: `A copy ${at}. ${failed}`, action };
  if (holder?.away) return { tone: "needs", word: `${head(holder.name)} is not answering`, detail: `A copy ${at}`, action, wrap: true };
  return { tone: "quiet", word: "A copy", detail: at, action };
}

/** The one line over a copy: the holder away, or a failed Retry, over the kind's own; else the kind's quiet line with the copy's time in it, or the copy's line alone. */
export function withCopyLine(kind: StatusLine | null, line: StatusLine): StatusLine {
  if (line.tone !== "quiet" || !kind) return line;
  if (kind.tone !== "quiet") return kind;
  return { ...kind, detail: [kind.detail, `A copy ${line.detail}`].filter(Boolean).join(". "), action: kind.action ?? line.action };
}

/** Retry: the holder's link asked to open again where it is down, then the file read again from it into the copy. A refusal is kept for the line. */
export async function retryCopy(env: string, child: string, ref: string, holder: { env: string; away: boolean } | null): Promise<void> {
  if (holder?.away) await retryLink(holder.env).catch(() => undefined);
  try {
    await askSeat(env, child, ref, true);
    refused.delete(refusedKey(env, child, ref));
  } catch (error) {
    refused.set(refusedKey(env, child, ref), workErrorWords(error) || "The file could not be read.");
  }
  // A settle, not a bare emit: a rev that came while the fresh read was out is checked now.
  settle();
}

/** The copy an item is, by the item the pane shows: the same in the thread's view and each subagent's (Back keeps its line, and no Share or History). Null for a file of this computer. */
export function useItemCopy(env: string, item: string | null): SeatCopy | null {
  return useSyncExternalStore(subscribe, () => (item ? (copies.get(`${env}\n${item}`) ?? null) : null));
}
/** What the last Retry of an item could not do, in any view of it. */
export function useItemRefused(env: string, item: string | null): string | undefined {
  return useSyncExternalStore(subscribe, () => (item ? refused.get(`${env}\n${item}`) : undefined));
}
/** Retry from any view of an item: asked through the subagent's thing the copy was seated for. */
export function retryItemCopy(env: string, item: string, holder: { env: string; away: boolean } | null): Promise<void> {
  const at = seatedFor.get(`${env}\n${item}`);
  return at ? retryCopy(env, at.child, at.ref, holder) : Promise.resolve();
}

/** A refusal is the item's, as its copy is, so every view of it says it. */
const refusedKey = (env: string, child: string, ref: string): string => {
  const key = keyOf(env, child, ref);
  return known.get(key) ?? key;
};

/** Test seam: forget what the seats said. */
export function resetElsewhere(): void {
  known.clear();
  copies.clear();
  seatedFor.clear();
  reread.clear();
  checkedAt.clear();
  failedAt.clear();
  asking.clear();
  refused.clear();
  holders.clear();
}

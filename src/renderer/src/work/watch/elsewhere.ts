import { useEffect, useSyncExternalStore } from "react";
import type { WatchSeatAnswer } from "@shared/contract-work-working";
import { dayTime } from "../../lib/duration";
import { registry } from "../../lib/connection";
import { sessionStore } from "../../lib/tcserver/store";
import type { StatusLine } from "../canvas/kind";
import { linkIsDown } from "../shell/hostLinkDown";
import { retryLink } from "../shell/linkRetry";

/**
 * A subagent's file that lives on another computer (docs/agents/work-subagent-file.md "Elsewhere"): its tab is a copy the
 * pane's host made, dated. The seat's answer says so (`WatchSeatAnswer.copy`: whose file, and when the copy was made);
 * the view asks once a thing it shows and keeps the answer for the window. While the holder answers, the item says it is
 * a copy in its quiet line ("A copy", as of when); while its link is down, one StatusLine names the computer ("The box is
 * not answering", the copy's time, Retry), the one place the view names it. Retry asks again on his press; nothing
 * reads the file again by itself.
 */

export type SeatCopy = NonNullable<WatchSeatAnswer["copy"]>;

const known = new Map<string, SeatCopy | null>();
const asking = new Set<string>();
const listeners = new Set<() => void>();
const keyOf = (env: string, child: string, ref: string): string => `${env}\n${child}\n${ref}`;
const emit = (): void => {
  for (const listener of listeners) listener();
};

/** What a seat answered of a thing: its copy, or null for a file of this computer. */
export function noteSeat(env: string, child: string, ref: string, answer: WatchSeatAnswer): void {
  known.set(keyOf(env, child, ref), answer.copy ?? null);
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
      noteSeat(env, child, ref, answer);
      return answer;
    })
    .finally(() => asking.delete(key));
}

/** The copy a shown thing is, asked once for the window when its tab came from the pane (the record named its item). */
export function useSeatCopy(env: string, child: string | null, ref: string | null): SeatCopy | null {
  const key = child && ref ? keyOf(env, child, ref) : "";
  const copy = useSyncExternalStore(
    (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    () => (key ? (known.get(key) ?? null) : null),
  );
  useEffect(() => {
    if (!child || !ref || known.has(key) || asking.has(key)) return;
    void askSeat(env, child, ref).catch(() => undefined);
  }, [env, child, ref, key]);
  return copy;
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

/**
 * The item's line for a copy: quiet while its holder answers ("A copy", as of when, Retry); failed, naming the holder,
 * while its link is down ("The box is not answering", the copy's time, Retry). `retry` asks again.
 */
export function elsewhereLine(copy: SeatCopy, holder: { name: string; away: boolean } | null, retry: () => Promise<void>, now = Date.now()): StatusLine {
  const at = dayTime(copy.at, now);
  const action = { label: "Retry", run: retry };
  if (holder?.away) return { tone: "failed", word: `${head(holder.name)} is not answering`, detail: `Copy from ${at}`, action, wrap: true };
  return { tone: "quiet", word: "A copy", detail: `as of ${at}`, action };
}

/** Retry: the holder's link asked to open again where it is down, then the file read again from it into the copy. */
export async function retryCopy(env: string, child: string, ref: string, holder: { env: string; away: boolean } | null): Promise<void> {
  if (holder?.away) await retryLink(holder.env).catch(() => undefined);
  await askSeat(env, child, ref, true).catch(() => undefined);
}

/** Test seam: forget what the seats said. */
export function resetElsewhere(): void {
  known.clear();
  asking.clear();
  holders.clear();
}

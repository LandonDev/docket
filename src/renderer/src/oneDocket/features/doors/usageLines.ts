import { pickedProviderOf, type AccountProvider, type AccountsSnapshot } from "@server/shared/accounts";
import { threadWorking } from "@server/shared/mastersRules";
import { accountMeter, isLow, untilShort, type AccountMeter } from "@server/shared/usageMeter";
import { clockTime } from "../../../lib/duration";

/*
 * The foot's usage lines: one per account a thread is spending from right
 * now, on any computer. The numbers are `accountMeter`'s, the same room the
 * provider's pooled bar averages; nothing here estimates.
 */

/** A thread's fields this reads; `environmentId` is the host it runs on. */
export interface RunningThread {
  status: string;
  provider: string;
  model?: string | null;
  account?: string | null;
  environmentId?: string;
}

const SEP = "\n";

/**
 * Who is spending now, as sorted `host, provider, account` keys: a thread whose
 * own turn is starting, on or watching (`threadWorking`; a subagent counts by
 * its own status, a queued thread spends nothing), with an account known. A
 * list of strings, so a meta push that changes none of it re-renders nothing.
 */
export function runningKeys(threads: readonly RunningThread[]): string[] {
  const keys = new Set<string>();
  for (const thread of threads) {
    if (!thread.account || !threadWorking(thread.status)) continue;
    const provider = pickedProviderOf(thread.provider, thread.model);
    if (provider) keys.add([thread.environmentId ?? "", provider, thread.account].join(SEP));
  }
  return [...keys].sort();
}

export interface RunningLine extends AccountMeter {
  provider: AccountProvider;
  account: string;
}

/** Limited first, then the least room; an account with no share yet last. */
const tightness = (line: RunningLine): number => (line.limited ? -1 : (line.share ?? 2));

/**
 * One line per account at work, tightest first. An account is read from the
 * newest snapshot among the hosts whose threads spend from it, else the
 * newest of any host that knows it; one with nothing to draw has no line.
 */
export function runningLines(keys: readonly string[], snapshots: ReadonlyMap<string, { snapshot: AccountsSnapshot }>, now: number): RunningLine[] {
  const hosts = new Map<string, { provider: AccountProvider; account: string; hosts: string[] }>();
  for (const key of keys) {
    const [host, provider, account] = key.split(SEP) as [string, AccountProvider, string];
    const id = provider + SEP + account;
    const entry = hosts.get(id) ?? { provider, account, hosts: [] };
    entry.hosts.push(host);
    hosts.set(id, entry);
  }
  const lines: RunningLine[] = [];
  for (const { provider, account, hosts: own } of hosts.values()) {
    const newest = (ids: Iterable<string>): AccountMeter | null => {
      let best: { at: number; meter: AccountMeter } | null = null;
      for (const id of ids) {
        const snapshot = snapshots.get(id)?.snapshot;
        const meter = snapshot ? accountMeter(provider, snapshot.providers[provider], account, now) : null;
        if (meter && (!best || snapshot!.updatedAt > best.at)) best = { at: snapshot!.updatedAt, meter };
      }
      return best?.meter ?? null;
    };
    const meter = newest(own) ?? newest(snapshots.keys());
    if (meter) lines.push({ provider, account, ...meter });
  }
  return lines.sort((a, b) => tightness(a) - tightness(b) || a.account.localeCompare(b.account));
}

/** The most lines the foot draws. */
export const MAX_LINES = 3;

/** The lines drawn and how many are folded: all of up to three, else the two tightest and the rest as a count. */
export function foldLines(lines: readonly RunningLine[]): { shown: readonly RunningLine[]; more: number } {
  return lines.length <= MAX_LINES ? { shown: lines, more: 0 } : { shown: lines.slice(0, MAX_LINES - 1), more: lines.length - (MAX_LINES - 1) };
}

const DAY = 24 * 60 * 60_000;

/** When room comes back: the clock time within a day ("resets 3:10 PM"), else how far off ("resets in 3d"). */
export function resetWords(at: number, now: number): string {
  return at - now < DAY ? `resets ${clockTime(at)}` : `resets in ${untilShort(at, now)}`;
}

/**
 * What a line says after its bar: the share left, or when room comes back once
 * that is what decides whether work stops (limited, or under the low mark).
 * `warn` is that case, said in the warning tone as the bar is.
 */
export function lineWords(line: AccountMeter, now: number): { words: string; warn: boolean } {
  const until = line.limited ? (line.limited.until ?? line.resetsAt) : line.resetsAt;
  const ahead = until !== null && until > now ? until : null;
  if (line.limited) return { words: ahead ? resetWords(ahead, now) : "Limited", warn: true };
  if (isLow(line.share)) return { words: ahead ? resetWords(ahead, now) : `${Math.round(line.share! * 100)}% left`, warn: true };
  return { words: line.share === null ? "" : `${Math.round(line.share * 100)}% left`, warn: false };
}

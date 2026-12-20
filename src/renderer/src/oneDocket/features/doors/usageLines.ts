import { isRoutedProvider, pickedProviderOf, type AccountProvider, type AccountsSnapshot, type ProviderAccounts } from "@server/shared/accounts";
import { CATALOG, type ProviderId } from "@server/shared/catalog";
import { codexBucketKey, codexModelName } from "@server/shared/codexBuckets";
import { threadWorking } from "@server/shared/mastersRules";
import { closedFor, isLow, modelMeter, PROVIDER_NAME, untilShort, type ModelMeter } from "@server/shared/usageMeter";
import { clockTime } from "../../../lib/duration";

/*
 * The usage lines: one per model a thread is running right now, on any
 * computer. A line's numbers are `modelMeter`'s, read from the windows the
 * accounts report; nothing here estimates. The foot draws them today, and
 * any other strip may: `runningKeys` and `runningLines` are the one selector.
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
 * Who is spending now, as sorted `host, account provider, harness, model,
 * account` keys: a thread whose own turn is starting, on or watching
 * (`threadWorking`; a subagent counts by its own status, a queued thread
 * spends nothing), with an account known. A list of strings, so a meta push
 * that changes none of it re-renders nothing.
 */
export function runningKeys(threads: readonly RunningThread[]): string[] {
  const keys = new Set<string>();
  for (const thread of threads) {
    if (!thread.account || !threadWorking(thread.status)) continue;
    const provider = pickedProviderOf(thread.provider, thread.model);
    if (provider) keys.add([thread.environmentId ?? "", provider, thread.provider, thread.model ?? "", thread.account].join(SEP));
  }
  return [...keys].sort();
}

/** A model as the line names it, beside its provider's mark: the catalog's label ("Fable 5.2", "GPT-6.3 Astra"), else the id read as a name. */
export function modelName(provider: AccountProvider, harness: string, model: string): string {
  if (!model) return PROVIDER_NAME[provider];
  const listed = CATALOG[harness as ProviderId]?.models.find(m => m.id === model)?.label;
  return listed ?? (provider === "codex" ? codexModelName(codexBucketKey(model)) : model);
}

/** One account a model's threads spend from now, with what the model has left on it. */
export interface LineAccount extends ModelMeter {
  account: string;
}

/** One model at work: what it has left where it is tightest, and every account behind it, tightest first. */
export interface RunningLine extends ModelMeter {
  provider: AccountProvider;
  /** The short name drawn. */
  model: string;
  accounts: LineAccount[];
}

/** Limited first, then the least room. */
const tightness = (meter: ModelMeter): number => (meter.limited ? -1 : meter.share);

/** No room for the model on the account: routing's verdict where the host judged the model, else the bars. */
function noRoom(accounts: ProviderAccounts, name: string, model: string, meter: ModelMeter): boolean {
  return closedFor(accounts, name, model) === null ? meter.limited || meter.share <= 0 : meter.limited;
}

/**
 * Where a model's turns spend while its thread names `account`. A thread's
 * account is the one its last request went out on, and that may have been a
 * side call on another model: a Fable thread can name an account whose Fable
 * cap is spent and that routing no longer sends Fable to. For a provider the
 * gateway routes (`isRoutedProvider`), where the named account has no room for
 * the model or nothing to read, routing sends it to an open account; the line
 * reads the one with the most room for it (ties by name), close to routing's
 * pick (whose score weighs more than room). The named account stands when no
 * account is open, and then it truly is limited. A provider whose threads keep
 * their account (Muse, Antigravity) reads the named one alone.
 */
export function spendsAt(provider: AccountProvider, accounts: ProviderAccounts | undefined, account: string, model: string, now: number): LineAccount | null {
  const own = modelMeter(provider, accounts, account, model, now);
  if (!accounts || !isRoutedProvider(provider) || (own && !noRoom(accounts, account, model, own))) return own && { account, ...own };
  let best: LineAccount | null = null;
  for (const { name } of accounts.profiles) {
    const meter = name === account ? null : modelMeter(provider, accounts, name, model, now);
    if (!meter || noRoom(accounts, name, model, meter)) continue;
    if (!best || meter.share > best.share || (meter.share === best.share && name.localeCompare(best.account) < 0)) best = { account: name, ...meter };
  }
  return best ?? (own && { account, ...own });
}

/**
 * One line per model at work, tightest first. Each account its threads spend
 * from (`spendsAt`) is read from the newest snapshot among the hosts running
 * it, else the newest of any host that knows it; the line shows the tightest
 * of them, the one that stops work first. A model with nothing to draw has no
 * line.
 */
export function runningLines(keys: readonly string[], snapshots: ReadonlyMap<string, { snapshot: AccountsSnapshot }>, now: number): RunningLine[] {
  const spends = new Map<string, { provider: AccountProvider; name: string; model: string; account: string; hosts: string[] }>();
  for (const key of keys) {
    const [host, provider, harness, model, account] = key.split(SEP) as [string, AccountProvider, string, string, string];
    const id = [provider, model, account].join(SEP);
    const entry = spends.get(id) ?? { provider, name: modelName(provider, harness, model), model, account, hosts: [] };
    entry.hosts.push(host);
    spends.set(id, entry);
  }
  const lines = new Map<string, RunningLine>();
  for (const { provider, name, model, account, hosts } of spends.values()) {
    const newest = (ids: Iterable<string>): LineAccount | null => {
      let best: { at: number; row: LineAccount } | null = null;
      for (const id of ids) {
        const snapshot = snapshots.get(id)?.snapshot;
        const row = snapshot ? spendsAt(provider, snapshot.providers[provider], account, model, now) : null;
        if (row && (!best || snapshot!.updatedAt > best.at)) best = { at: snapshot!.updatedAt, row };
      }
      return best?.row ?? null;
    };
    const row = newest(hosts) ?? newest(snapshots.keys());
    if (!row) continue;
    const id = provider + SEP + name;
    const line = lines.get(id) ?? { provider, model: name, accounts: [], ...row };
    // Two ids of one name (a variant), or two named accounts routed to one: the tighter reading stands.
    const at = line.accounts.findIndex(other => other.account === row.account);
    if (at < 0) line.accounts.push(row);
    else if (tightness(row) < tightness(line.accounts[at]!)) line.accounts[at] = row;
    lines.set(id, line);
  }
  return [...lines.values()]
    .map(line => {
      const accounts = line.accounts.sort((a, b) => tightness(a) - tightness(b) || a.account.localeCompare(b.account));
      const { share, resetsAt, limited } = accounts[0]!;
      return { ...line, accounts, share, resetsAt, limited };
    })
    .sort((a, b) => tightness(a) - tightness(b) || a.model.localeCompare(b.model));
}

/** The most lines the foot draws. */
export const MAX_LINES = 3;

/** The lines drawn and the ones folded behind the count: all of up to three, else the two tightest drawn. The Usage view lists the folded ones first. */
export function foldLines(lines: readonly RunningLine[]): { shown: readonly RunningLine[]; folded: readonly RunningLine[] } {
  const cut = lines.length <= MAX_LINES ? lines.length : MAX_LINES - 1;
  return { shown: lines.slice(0, cut), folded: lines.slice(cut) };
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
export function lineWords(line: ModelMeter, now: number): { words: string; warn: boolean } {
  const ahead = line.resetsAt !== null && line.resetsAt > now ? line.resetsAt : null;
  if (line.limited) return { words: ahead ? resetWords(ahead, now) : "Limited", warn: true };
  if (isLow(line.share)) return { words: ahead ? resetWords(ahead, now) : `${Math.round(line.share * 100)}% left`, warn: true };
  return { words: `${Math.round(line.share * 100)}% left`, warn: false };
}

/** A line read aloud and in its tip, the one place an account is named: "Fable 5.2, 32% left, account a; account b, 80% left". */
export function lineSaid(line: RunningLine, now: number): string {
  const [first, ...rest] = line.accounts;
  const others = rest.map(row => `account ${row.account}, ${lineWords(row, now).words}`);
  return [`${PROVIDER_NAME[line.provider]} ${line.model}, ${lineWords(line, now).words}, account ${first!.account}`, ...others].join("; ");
}

/**
 * A short word for each shown line whose provider's mark another shown line shares, where a line draws no name (the
 * status line between 761 and 1280px): the first all-letter word of its name that its siblings' names lack ("Fable",
 * "Opus"; "Astra", "Sol"), else its whole name. A line whose mark is its own gets none: the mark says it.
 */
export function shortNames(lines: readonly Pick<RunningLine, "provider" | "model">[]): (string | null)[] {
  return lines.map((line) => {
    const siblings = lines.filter((other) => other !== line && other.provider === line.provider);
    if (!siblings.length) return null;
    const theirs = new Set(siblings.flatMap((other) => other.model.split(" ")));
    return line.model.split(" ").find((word) => /^[A-Za-z]+$/.test(word) && !theirs.has(word)) ?? line.model;
  });
}

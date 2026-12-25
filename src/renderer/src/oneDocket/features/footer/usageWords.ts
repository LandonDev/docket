import { ACCOUNT_PROVIDERS, type AccountsSnapshot } from "@server/shared/accounts";
import { PROVIDER_NAME, untilShort } from "@server/shared/usageMeter";
import { joinAccounts, sumUsage, type ProviderSum, type UsageSum } from "@server/shared/usageSum";
import { clockTime } from "../../../lib/duration";

/*
 * What the status line's usage and its view say of every provider's accounts,
 * added up by src/shared/usageSum.ts. They read the accounts alone: no
 * thread, tab or model at work moves a number or the order.
 */

/** Every provider with accounts to add up, over the computers' snapshots, always in the app's order. */
export function usageRows(snapshots: Iterable<AccountsSnapshot>, now: number): ProviderSum[] {
  const read = [...snapshots];
  return ACCOUNT_PROVIDERS.flatMap(provider => sumUsage(provider, joinAccounts(provider, read), now) ?? []);
}

/** The most providers the line draws. */
export const MAX_BARS = 3;

export type DrawnRow = ProviderSum & { week: UsageSum };

/** The providers with a week, as the line draws them: all of up to three, else the first two and a count of the rest. */
export function foldRows(rows: readonly ProviderSum[]): { shown: DrawnRow[]; folded: DrawnRow[] } {
  const drawn = rows.filter((row): row is DrawnRow => row.week !== null);
  const cut = drawn.length <= MAX_BARS ? drawn.length : MAX_BARS - 1;
  return { shown: drawn.slice(0, cut), folded: drawn.slice(cut) };
}

const percent = (share: number): string => `${Math.round(share * 100)}%`;

/** A sum with its whole: "896% of 1450%". What is used, never what is left. */
export const sumWords = ({ used, whole }: UsageSum): string => `${percent(used)} of ${percent(whole)}`;

const DAY = 24 * 60 * 60_000;

/** When something still ahead comes: the clock time within a day ("3:10 PM"), else how far off ("in 3d"); null when nothing says. */
export function whenWords(at: number | null, now: number): string | null {
  if (at === null || at <= now) return null;
  return at - now < DAY ? clockTime(at) : `in ${untilShort(at, now)}`;
}

/** What a provider with no room on any account says: "Out, next refill 3:10 PM". */
export function outWords(out: NonNullable<ProviderSum["out"]>, now: number): string {
  const when = whenWords(out.resetsAt, now);
  return when ? `Out, next refill ${when}` : "Out";
}

/** A provider read aloud and in the line's tip: "Claude, 896% of 1450% used, next refill 3:10 PM". */
export function rowSaid({ provider, week, out }: DrawnRow, now: number): string {
  const refill = whenWords(week.resetsAt, now);
  const next = out ? outWords(out, now).replace(/^Out/, "out") : refill && `next refill ${refill}`;
  return [PROVIDER_NAME[provider], `${sumWords(week)} used`, ...(next ? [next] : [])].join(", ");
}

/** What the sums leave out: "3 accounts left out, 2 signed out and 1 not read"; null when nothing is. */
export function leftOutWords({ signedOut, unread }: ProviderSum["leftOut"]): string | null {
  const total = signedOut + unread;
  if (!total) return null;
  const why = signedOut && unread ? `${signedOut} signed out and ${unread} not read` : signedOut ? "signed out" : "not read";
  return `${total} account${total === 1 ? "" : "s"} left out, ${why}`;
}

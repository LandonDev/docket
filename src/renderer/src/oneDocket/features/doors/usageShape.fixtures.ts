import { emptyAccounts, type AccountsSnapshot } from "@server/shared/accounts";

/*
 * The shape his accounts had on 2026-12-20, when the status line drew Fable
 * and Opus empty with a warning-coloured reset: names removed, numbers kept.
 * Most Claude accounts have spent their weekly Fable cap and routing has
 * closed them to Fable; a few have room. The threads' rows name the account
 * their last request answered under, and a side call on another model can
 * land on a Fable-spent account, so a running Fable thread's row named one.
 * usageLines.test.ts and the status line's preview read it.
 */

const HOUR = 60 * 60_000;
const FABLE_MODELS = ["claude-fable-5-2", "claude-fable-5-1", "claude-fable-5"];

type Row = { windows: Record<string, [used: number, hours: number | null]>; fableClosed?: true; rateLimitedFor?: number };

/** Accounts a to f, as letters. b, d and f have Fable room; a, c and e spent it. e's provider also throttles its usage
 *  poll for under an hour, which closes nothing: routing still sends Opus there. */
const ROWS: Record<string, Row> = {
  a: { windows: { "5h": [1, 4.8], Weekly: [66, 128.5], Fable: [100, 128.5] }, fableClosed: true },
  b: { windows: { "5h": [0, 4.8], Weekly: [33, 156.5], Fable: [64, 156.5] } },
  c: { windows: { "5h": [1, 4.8], Weekly: [61, 143.5], Fable: [100, 143.5] }, fableClosed: true },
  d: { windows: { Weekly: [7, 163.5], Fable: [6, 163.5] } },
  e: { windows: { Weekly: [72, 20.5], Fable: [100, 20.5] }, fableClosed: true, rateLimitedFor: 0.85 },
  f: { windows: { "5h": [5, 3.2], Weekly: [9, 117.5], Fable: [17, 117.5] } },
};

/** One computer's Claude accounts in that shape, read at `now`. */
export function realShape(now: number): AccountsSnapshot {
  const made = emptyAccounts();
  made.updatedAt = now;
  const names = Object.keys(ROWS);
  const claude = made.providers.claude;
  claude.profiles = names.map((name) => ({ name, email: "", createdAt: 1, active: true }));
  claude.reports = names.map((name) => {
    const row = ROWS[name]!;
    return {
      profileName: name,
      ok: true,
      fetchedAt: now,
      windows: Object.entries(row.windows).map(([label, [used, hours]]) => ({ label, usedPercent: used, ...(hours === null ? {} : { resetsAt: now + hours * HOUR }) })),
      ...(row.rateLimitedFor ? { rateLimit: { provider: "Claude Code", until: now + row.rateLimitedFor * HOUR } } : {}),
    };
  }) as never;
  claude.routing = {
    models: [...FABLE_MODELS, "claude-opus-5-5", "claude-sonnet-5-5"],
    closed: Object.fromEntries(names.filter((name) => ROWS[name]!.fableClosed).map((name) => [name, { models: FABLE_MODELS }])),
  } as never;
  return made;
}

/** The threads at work then, as `runningKeys` lists them: Fable on the Mac, one row on a Fable-spent account (a) and
 *  one on an open one (b); Opus on the box on c, d and e, e being the throttled one. */
export const REAL_KEYS = [
  ["mac", "claude", "claude", "claude-fable-5-2", "a"],
  ["mac", "claude", "claude", "claude-fable-5-2", "b"],
  ["box", "claude", "claude", "claude-opus-5-5", "c"],
  ["box", "claude", "claude", "claude-opus-5-5", "d"],
  ["box", "claude", "claude", "claude-opus-5-5", "e"],
].map((key) => key.join("\n"));

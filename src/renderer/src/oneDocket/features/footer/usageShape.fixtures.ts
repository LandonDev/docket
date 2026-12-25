import { emptyAccounts, type AccountProvider, type AccountsSnapshot } from "@server/shared/accounts";

/* Made-up accounts for the usage bar's tests and previews. */

const HOUR = 60 * 60_000;

export type Made = { name: string; plan?: { name: string; monthlyUsd?: number }; used?: Record<string, number>; hours?: number; expired?: true; unread?: true };

const MAX_20 = { name: "Max 20x", monthlyUsd: 200 };
const WEEK = [96, 46, 57, 52, 90, 36, 46, 52, 80, 54, 84, 41, 53, 86];
const FABLE = [100, 71, 38, 53, 100, 15, 49, 48, 100, 47, 100, 38, 64, 100];

/** Fifteen Claude accounts, one on a plan of half the price: 896% used of 1450%, and 1002% for Fable, which needs its own cap and the week. */
export const FIFTEEN_CLAUDE: Made[] = [
  ...WEEK.map((week, i): Made => ({ name: `claude-${String(i + 1).padStart(2, "0")}`, plan: MAX_20, used: { "5h": (i * 17) % 60, Weekly: week, Fable: FABLE[i]! }, hours: 20 + i * 9 })),
  { name: "claude-15", plan: { name: "Max 5x", monthlyUsd: 100 }, used: { "5h": 12, Weekly: 46, Fable: 50 }, hours: 31 },
];

/** A $500 Codex plan and one whose price is only in its name: 21% used of 120%. */
export const TWO_CODEX: Made[] = [
  { name: "codex-01", plan: { name: "Pro 500", monthlyUsd: 500 }, used: { "5h": 6, week: 14 }, hours: 90 },
  { name: "codex-02", plan: { name: "Pro 100" }, used: { "5h": 0, week: 34 }, hours: 52 },
];

/** One computer's accounts read at `now`: a 5-hour window refills in 2.4 hours, the others in the row's `hours`. */
export function madeShape(now: number, made: Partial<Record<AccountProvider, Made[]>>): AccountsSnapshot {
  const snapshot = emptyAccounts();
  snapshot.updatedAt = now;
  for (const [provider, rows] of Object.entries(made) as [AccountProvider, Made[]][]) {
    const into = snapshot.providers[provider];
    into.profiles = rows.map(({ name }) => ({ name, createdAt: 1, active: true }));
    into.reports = rows.flatMap(({ name, plan, used = {}, hours = 24, expired, unread }) =>
      unread
        ? []
        : [{
            profileName: name,
            ...(plan && { plan }),
            ...(expired && { expired }),
            windows: Object.entries(used).map(([label, usedPercent]) => ({ label, usedPercent, resetsAt: now + (label === "5h" ? 2.4 : hours) * HOUR })),
          }],
    );
  }
  return snapshot;
}

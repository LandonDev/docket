import type { MailAccount } from "work-kit/mail";

/**
 * A new mail's From in one job's Mail (work-kit's `useNewMailFrom`): the job's own account. Of the
 * accounts whose `defaultSector` is the job's: the sidebar's pick, else the one he last sent from in
 * this job, else the one Settings names, else the first by LifeOS's order. A job with no account of
 * its own names none, and the kit's own rule stands. Anything of another job never wins.
 */
export function newMailFrom(accounts: readonly MailAccount[], sector: string, selected: string | undefined, lastSent: string | undefined, settingsDefault: string | undefined): string | undefined {
  const own = accounts.filter((a) => a.defaultSector === sector);
  for (const id of [selected, lastSent, settingsDefault]) {
    const hit = id ? own.find((a) => a.id === id) : undefined;
    if (hit) return hit.id;
  }
  return own[0]?.id;
}

/** The account he last sent from in one job's Mail: one key per job, so a send in one never moves another's default. */
const keyOf = (sector: string): string => `docket.mail.lastFrom.${sector}`;

export function lastSentFrom(sector: string): string | undefined {
  try {
    return localStorage.getItem(keyOf(sector)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberSentFrom(sector: string, accountId: string): void {
  try {
    localStorage.setItem(keyOf(sector), accountId);
  } catch {
    // A full or refused store keeps the default from before.
  }
}

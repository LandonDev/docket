import type { SetupStep } from "@server/shared/contract-devices";

/**
 * The computer's side of the setup link, as rules apart from the screens
 * (docs/agents/pc-setup.md "The screens"): when the first screen opens by
 * itself. Themes and models are not seeded: they are synced settings
 * (lib/appearanceSync.ts).
 */

/** Set once the first screen was shown and closed, so it never opens by itself again. */
export const SETUP_OFFERED_KEY = "docket.setupOffered";

/** A fresh install: no saved hosts, no workspaces and no accounts, each known (null is not yet read). */
export function isFreshInstall(p: { savedHosts: number | null; workspaces: number | null; accounts: number | null }): boolean {
  return p.savedHosts === 0 && p.workspaces === 0 && p.accounts === 0;
}

/**
 * Whether the first screen opens: on a fresh install, and always on the launch a copied install was made its own
 * (doctor.get's `startFresh`, src/main/freshMove.ts), whatever the counts say: an isolated instance on a shared vault
 * still lists accounts. Null while a count is not yet read and the launch was not a fresh start.
 */
export function setupWanted(p: { startedFresh: boolean; savedHosts: number | null; workspaces: number | null; accounts: number | null }): boolean {
  return p.startedFresh || isFreshInstall(p);
}

/** "docket.landonhale.com" from the box's origin, as the confirm names it. */
export function hostOf(origin: string): string {
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
}

/**
 * A failed step's reason as the row under its title says it, beside the row's own Retry: a sentence with its period,
 * no closing "Retry." (the button says it), and the LifeOS installer's exit code left to the log ("The LifeOS
 * installer did not finish."). Settings says a computer's setup steps in the same words: its copy
 * (surfaces/settings/hosts/computersText.ts) is held equal to this one by setupFlow.test.ts until it imports this.
 */
export function stepReasonWords(step: SetupStep, reason: string | null | undefined): string {
  if (!reason) return "It did not finish.";
  if (step === "lifeos" && /^The installer (stopped with code|did not finish)/.test(reason)) return "The LifeOS installer did not finish.";
  const bare = reason.replace(/\s*Retry\.?$/, "").trim();
  if (!bare) return "It did not finish.";
  return /[.!?]$/.test(bare) ? bare : `${bare}.`;
}


import { lookLetter, looksOfRound, newestRound, pickOf, roundsOf, showingCount, showingWords, type Look, type LooksDoc, type LooksThread } from "@shared/looks";

/**
 * The prototype board's rules (docs/LAYOUT.md "Prototype"): its one state
 * line, and which looks stand side by side in compare. Pure, so the view,
 * its preview and its tests read the same rules.
 */

/** How many looks compare sets side by side at most. */
export const COMPARE_MAX = 4;

/**
 * The header's state line. "Showing you 4 looks" once the thread has
 * stopped and waits on his pick (the words its master's board files under
 * Needs you); the letters he picked from the newest round once he has
 * ("Picked A", "Picked A and C": the edge on the look says which, so the
 * line does not repeat its title); a count while the thread is still
 * building the round; null before the first look.
 */
export function boardLine(thread: LooksThread, doc: LooksDoc): string | null {
  const round = newestRound(doc.looks);
  if (!round) return null;
  const shown = looksOfRound(doc.looks, round);
  const picked = shown.flatMap((look, i) => (pickOf(doc, look.id) ? [lookLetter(i)] : []));
  if (picked.length) return `Picked ${picked.length > 1 ? `${picked.slice(0, -1).join(", ")} and ${picked.at(-1)}` : picked[0]}`;
  const showing = showingCount(thread, doc);
  if (showing) return showingWords(showing);
  const count = `${shown.length} look${shown.length === 1 ? "" : "s"} so far`;
  return round > 1 ? `Round ${round}, ${count}` : count;
}

/** The looks compare opens on: the first two in the strip's order, the newest round first and the rounds before it after. */
export function compareStart(looks: readonly Look[]): string[] {
  return roundsOf(looks)
    .flatMap((round) => round.looks)
    .slice(0, 2)
    .map((look) => look.id);
}

/**
 * A press on a look in compare's strip: it joins the looks side by side, or
 * leaves them. One always stays; past COMPARE_MAX the one chosen longest ago
 * gives its place up.
 */
export function compareToggle(chosen: readonly string[], id: string): string[] {
  if (chosen.includes(id)) return chosen.length > 1 ? chosen.filter((each) => each !== id) : [...chosen];
  const next = [...chosen, id];
  return next.length > COMPARE_MAX ? next.slice(next.length - COMPARE_MAX) : next;
}

/** The chosen looks that still exist, in the order pinned; the start when none does. */
export function compareShown(looks: readonly Look[], chosen: readonly string[]): Look[] {
  const kept = looks.filter((look) => chosen.includes(look.id));
  if (kept.length) return kept;
  const start = compareStart(looks);
  return looks.filter((look) => start.includes(look.id));
}

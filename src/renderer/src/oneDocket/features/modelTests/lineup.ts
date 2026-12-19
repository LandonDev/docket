import { clampReasoning, visibleModels, type ProviderId } from "@shared/catalog";
import { TRIAL_PROVIDERS, seatKey, type Seat } from "@shared/modelTests";

/** The models in use now, each on one harness: the catalog keeps older rows for threads that ran on them. */
const CURRENT: Record<string, (typeof TRIAL_PROVIDERS)[number]> = {
  "claude-fable-5-2": "claude",
  "claude-opus-5-5": "claude",
  "gpt-6.3-astra": "codex",
  "muse-wonder-1.0": "claude",
  "muse-spark-1.3": "claude",
};

/**
 * The models a run may seat: the current ones this window's catalog offers on
 * the harnesses a trial is fenced on (Claude Code and Codex), each at high
 * effort or the nearest its model has. His last lineup is kept on this computer.
 */
export function offeredSeats(): Seat[] {
  return TRIAL_PROVIDERS.flatMap((provider) =>
    visibleModels(provider as ProviderId)
      .filter((m) => CURRENT[m.id] === provider)
      .map((m) => ({ provider, model: m.id, reasoning: clampReasoning(provider as ProviderId, m.id, "high") })),
  );
}

/** The first version's three: Fable 5.2, Opus 5.5 and GPT-6.3 Astra, where offered. */
const FIRST = ["claude-fable-5-2", "claude-opus-5-5", "gpt-6.3-astra"];
const KEY = "modelTests.lineup";

export function savedLineup(offered: readonly Seat[] = offeredSeats()): Seat[] {
  let keys: string[] = [];
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(raw)) keys = raw.filter((k): k is string => typeof k === "string");
  } catch {
    keys = [];
  }
  const kept = offered.filter((s) => keys.includes(seatKey(s)));
  return kept.length ? kept : offered.filter((s) => FIRST.includes(s.model));
}

export function keepLineup(lineup: readonly Seat[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(lineup.map(seatKey)));
  } catch {
    // A window that cannot keep it starts from the first three next time.
  }
}

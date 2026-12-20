import { useMemo } from "react";
import { clampReasoning, visibleModels, type ProviderId } from "@shared/catalog";
import { TRIAL_PROVIDERS, seatKey, type Seat } from "@shared/modelTests";
import { registry } from "../../../lib/connection";
import { useRulesScope } from "../../../lib/tcserver/rules";

/** Until his rules are read: the models in use as this was written, each on one harness. */
const CURRENT: Record<string, (typeof TRIAL_PROVIDERS)[number]> = {
  "claude-fable-5-2": "claude",
  "claude-opus-5-5": "claude",
  "gpt-6.3-astra": "codex",
  "muse-wonder-1.0": "claude",
  "muse-spark-1.3": "claude",
};

/**
 * The models a run may seat: those he allows threads to use (Settings, Orchestration: `rules.models`, any model
 * not turned off) that this window's catalog offers on the harnesses a trial is fenced on, Claude Code then Codex.
 * A model both harnesses serve is seated once, on the first. Each runs at high effort or the nearest its model has.
 * Before his rules are read, the models in use when this was written.
 */
export function offeredSeats(allowed?: Readonly<Record<string, { approved?: boolean | "orchestrators" }>>): Seat[] {
  const seen = new Set<string>();
  return TRIAL_PROVIDERS.flatMap((provider) =>
    visibleModels(provider as ProviderId)
      .filter((m) => (allowed ? (allowed[`${provider}:${m.id}`]?.approved ?? false) !== false : CURRENT[m.id] === provider))
      .filter((m) => !seen.has(m.id) && (seen.add(m.id), true))
      .map((m) => ({ provider, model: m.id, reasoning: clampReasoning(provider as ProviderId, m.id, "high") })),
  );
}

/** `offeredSeats` from his rules as this window's host reads them, live. */
export function useOfferedSeats(): Seat[] {
  const { scope } = useRulesScope(registry.primary().environmentId, null);
  const allowed = scope?.rules.models;
  return useMemo(() => offeredSeats(allowed), [allowed]);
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

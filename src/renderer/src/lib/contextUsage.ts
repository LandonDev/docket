import { compactionPoint } from "@shared/compaction";

/**
 * How much of the model context window the session is currently occupying.
 *
 * This is a level, not a running total: every harness reports the size of the
 * prompt it just sent, so the newest reading replaces the previous one. That
 * keeps compaction free — once the harness compacts, its next report is simply
 * smaller.
 */
export type ContextUsage = {
  /** Tokens in the context window as of the last request. */
  used: number;
  /** Context window for the active model, when the harness reports one. */
  window?: number;
};

/** Fraction of the window in use, or null when the window is unknown. */
export function contextRatio(usage: ContextUsage | undefined): number | null {
  if (!usage || !usage.window || usage.window <= 0) return null;
  if (!Number.isFinite(usage.used) || usage.used < 0) return null;
  return Math.min(1, usage.used / usage.window);
}

/** Whole-percent context used, or null when the window is unknown. */
export function contextPercent(usage: ContextUsage | undefined): number | null {
  const ratio = contextRatio(usage);
  if (ratio === null) return null;
  return Math.round(ratio * 100);
}

/** How near the compaction point the context meter turns amber: the
 *  thread will compact soon (shared/compaction.ts). Never red: red is for
 *  failed (docs/DESIGN.md "Colour"). */
export const CONTEXT_WARN_RATIO = 0.9;

/** Past this percent of the window the composer's row offers Compact beside the meter (chrome/ContextMeter.tsx `CompactNow`). */
export const COMPACT_OFFER_PERCENT = 30;

/** Which Compact a thread offers: compact now at rest, queue it mid-turn, or the one already queued (a press cancels it). */
export type CompactState = "now" | "queue" | "queued";

/** The words of each, the row's button and the meter's popover alike. */
export const COMPACT_WORDS: Record<CompactState, { label: string; hint: string }> = {
  now: { label: "Compact", hint: "Compact the context now" },
  queue: { label: "Queue compact", hint: "Compacts once this turn ends" },
  queued: { label: "Compact queued", hint: "Cancel the queued compact" },
};

/** The Compact on offer: the queued one first, mid-turn (or paused) a queued one where the harness's compaction is a
 *  turn the queue waits behind, at rest one now where the thread can; null when none. */
export function compactState(s: { busy: boolean; queued: boolean; canNow: boolean; canQueue: boolean }): CompactState | null {
  if (s.queued) return "queued";
  if (s.busy) return s.canQueue ? "queue" : null;
  return s.canNow ? "now" : null;
}

/** The harnesses nothing compacts by itself: agy compacts only when asked, so its meter makes no promise of a
 *  compaction point and stays a plain fill. */
export const NO_AUTO_COMPACT: ReadonlySet<string> = new Set(["antigravity"]);

/** The context meter's ink: muted, then amber from 90% of the way to the
 *  compaction point (a 1M window at 765K, a 200k one at 141K, a Claude thread
 *  held to 400K by its `ceiling` at 360K: `claudeCompactCeiling`); always muted
 *  for a harness that never compacts by itself (`NO_AUTO_COMPACT`). */
export function contextTone(used: number, window: number, harness?: string, ceiling?: number): "text-muted-foreground" | "text-warning" {
  if (harness && NO_AUTO_COMPACT.has(harness)) return "text-muted-foreground";
  return used >= compactionPoint(window, ceiling) * CONTEXT_WARN_RATIO ? "text-warning" : "text-muted-foreground";
}

/** When the thread last compacted, of the rows folded: the fold's `thread.compactedAt`; null when none. */
export function compactedAt(session: { thread?: unknown } | null | undefined): number | null {
  return (session?.thread as { compactedAt?: number | null } | undefined)?.compactedAt ?? null;
}

/** A compaction in progress: the fold's `thread.compacting` (fold.ts);
 *  older projections just lack it. */
export function isCompacting(session: { thread?: unknown } | null | undefined): boolean {
  return (session?.thread as { compacting?: boolean } | undefined)?.compacting === true;
}

/** A steer the model has not read while its thread compacts: it is read
 *  after the compaction. The state for the bubble's wait line; lane M5
 *  owns the words ("after compacting"). */
export function steerAfterCompacting(stamp: { state: string } | null | undefined, session: { thread?: unknown } | null | undefined): boolean {
  return stamp?.state === "sent" && isCompacting(session);
}

/** Compact token count for chrome: 980, 176K, 1.2M. */
export function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count < 0) return "0";
  if (count < 1000) return String(Math.round(count));
  if (count < 1_000_000) {
    const thousands = count / 1000;
    return `${thousands < 10 ? thousands.toFixed(1).replace(/\.0$/, "") : Math.round(thousands)}K`;
  }
  const millions = count / 1_000_000;
  return `${millions < 10 ? millions.toFixed(1).replace(/\.0$/, "") : Math.round(millions)}M`;
}

/** Two-line hover text: "69% context used" over "176K / 256K tokens". */
export function contextTooltip(usage: ContextUsage): {
  headline: string;
  detail: string;
} {
  const percent = contextPercent(usage);
  return {
    headline:
      percent === null ? "Context used" : `${percent}% context used`,
    detail: usage.window
      ? `${formatTokens(usage.used)} / ${formatTokens(usage.window)} tokens`
      : `${formatTokens(usage.used)} tokens`,
  };
}

/**
 * Merge a fresh reading into what we already know.
 *
 * Harnesses split the two halves across different messages — Claude reports the
 * window only on the turn `result`, well after the first usage arrives — so a
 * reading without a window keeps the last known one.
 */
export function mergeContextUsage(
  previous: ContextUsage | undefined,
  next: { used?: number; window?: number },
): ContextUsage {
  const used = next.used ?? previous?.used ?? 0;
  const window = next.window ?? previous?.window;
  return window ? { used, window } : { used };
}

/**
 * Forget the window while keeping the level.
 *
 * The window is a property of the model, so switching models invalidates it.
 * The level still roughly holds — it describes the transcript, not the model —
 * and the next turn re-reports both.
 */
export function dropContextWindow(
  usage: ContextUsage | undefined,
): ContextUsage | undefined {
  if (!usage) return undefined;
  return { used: usage.used };
}

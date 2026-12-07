import { useEffect, useSyncExternalStore } from "react";
import type { AccountProvider } from "@server/shared/accounts";
import type { SessionMeta } from "./tcserver/types";

/**
 * What the first paint and the Failed banner read of the limits strip
 * (chrome/LimitStrip.tsx, a lazy chunk): whether any thread may be stopped
 * on a usage limit, which mounts the strip; what the strip under a
 * provider's usage row shows, so the row heads it and does not say its
 * reset again; and whether a strip is on screen at all, so the banner
 * leaves a thread to it only then.
 */

/** A thread the strip may count. The strip's own rule (src/shared/limitStrip.ts) decides; this only keeps its chunk cold until one shows. */
export const limitHeld = (m: SessionMeta): boolean => !!m.failure?.limit && !!m.canContinue && !m.archived;

// Per provider, the resets its strip names; absent while the strip under it has no block.
const shown = new Map<AccountProvider, readonly number[]>();
let seats = 0;
const listeners = new Set<() => void>();

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const tell = (): void => {
  for (const l of listeners) l();
};

/** The strip under `provider`'s row draws blocks that name these resets; null once it draws none. */
export function setLimitShown(provider: AccountProvider, resets: readonly number[] | null): void {
  const before = shown.get(provider) ?? null;
  if (before === resets || (before && resets && before.length === resets.length && before.every((at, i) => at === resets[i]))) return;
  if (resets) shown.set(provider, resets);
  else shown.delete(provider);
  tell();
}

/** The resets the strip under `provider`'s row names; null while it draws no block there. */
export function useLimitShown(provider: AccountProvider): readonly number[] | null {
  return useSyncExternalStore(subscribe, () => shown.get(provider) ?? null);
}

/** A strip that is mounted: called by the strip itself, so a chunk that never landed is no seat. */
export function useStripSeat(): void {
  useEffect(() => {
    seats += 1;
    tell();
    return () => {
      seats -= 1;
      tell();
    };
  }, []);
}

/** Whether a limits strip is on screen in this window: the rail's foot, or the workspace column's while the rail is folded. */
export function useStripSeated(): boolean {
  return useSyncExternalStore(subscribe, () => seats > 0);
}

/** Test seam. */
export function resetLimitShownForTests(): void {
  shown.clear();
  seats = 0;
}

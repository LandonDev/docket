import { useEffect, useState, useSyncExternalStore } from "react";
import { EMPTY_MASTERS, anyNeeds, heldOf, nextExpiry, type MastersState } from "@shared/mastersRules";
import { masters as native } from "./native";

/**
 * Every linked host's masters in this window (docs/agents/master-threads.md
 * "The Masters page"): the state the main process holds for the menu bar
 * item, heard over one subscription a window however many readers it has
 * (the page, the rail's mark). Nothing here asks a host or opens a board.
 *
 * The subscription lasts as long as the window: the main process's watch
 * holds a host's masters as last heard only while someone holds it, so a
 * reader that let go and came back would lose the rows of a host out of
 * reach. This file is in the first paint (the rail's mark), so it reads the
 * shared rules alone; the page's rows are laid over the state in its own
 * chunk (surfaces/MastersView.tsx).
 */

/** The state and when this window heard it: a row's age is true from that moment with no clock tick of its own. */
type Heard = { state: MastersState; at: number };

let heard: Heard = { state: EMPTY_MASTERS, at: 0 };
let watching = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    native.watch((state) => {
      heard = { state, at: Date.now() };
      for (const l of [...listeners]) l();
    });
  }
  return () => void listeners.delete(listener);
}

const snapshot = (): Heard => heard;

/** How often a row's age is read again. */
export const AGE_TICK_MS = 60_000;

/**
 * The masters as the main process holds them, and a clock for their rows:
 * it moves when the state does, each minute, and at the moment a needs-you
 * item expires, which changes a row with no word from any host.
 */
export function useMasters(): { state: MastersState; now: number } {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  // A reader's clock starts at its own first look: with the subscription kept, the state may be hours old, and a
  // page opened after a quiet spell must not read the last push's moment as now.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    // One wait at a time, set again after each: to the next minute, or sooner to the next expiry still ahead.
    const at = Date.now();
    const expiry = nextExpiry(heldOf(current.state), at);
    const wait = expiry === null ? AGE_TICK_MS : Math.min(AGE_TICK_MS, Math.max(1000, expiry - at + 50));
    const timer = setTimeout(() => setTick(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [current, tick]);
  return { state: current.state, now: Math.max(tick, current.at) };
}

/** The rail row's mark: the needs-you mark while a master needs him. No count. */
export function useMastersMark(): "waiting" | null {
  const { state, now } = useMasters();
  return anyNeeds(heldOf(state), now) ? "waiting" : null;
}

/** Non-React readers share this window's existing watch with the Masters page. */
export const masterFeed = { subscribe, getSnapshot: () => snapshot().state };

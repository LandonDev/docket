/**
 * Who is asked before the window goes: a part that holds words he has saved nowhere (a server's file). Small, for the
 * first paint reads it (lib/appLifecycle.ts).
 */
const asks = new Set<() => Promise<boolean>>();
let tell: (() => void) | null = null;

/** `ask` answers false to keep the window open. */
export function beforeLeaving(ask: () => Promise<boolean>): () => void {
  asks.add(ask);
  tell?.();
  tell = null;
  return () => void asks.delete(ask);
}

/** Hears once that there is somebody to ask: main then asks this window too, before a quit that another confirmed. */
export function whenAsked(fn: () => void): void {
  tell = fn;
  if (asks.size) fn();
}

let asking: Promise<boolean> | null = null;
/** Asks each in turn; false at the first that stays. Two that ask at once get one answer. */
export function mayLeave(): Promise<boolean> {
  asking ??= (async () => {
    for (const ask of [...asks]) if (!(await ask())) return false;
    return true;
  })().finally(() => (asking = null));
  return asking;
}

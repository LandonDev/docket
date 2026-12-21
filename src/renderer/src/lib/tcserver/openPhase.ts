/**
 * A host's open in two phases (docs/agents/launch-mirror.md "The open in two phases"). What the first paint needs
 * runs the moment a socket opens: the session changes, the workspaces, the shown thread, its focus, the model
 * catalog, the primary host's Away state. The rest (the inbox, dev servers, port forwards, host jobs, computer
 * sessions and history, thread resources, another host's Away state, the providers' doctor) waits for
 * `afterOpen`: an idle slot once the window's shell has painted from its primary host (`markUsable` at tc:ready)
 * or `RELEASE_AFTER_MS` after the first such task, whichever is first, so no saved host that never answers holds
 * it; one at a time on a remote host; and only while the transport that opened is still the live one, so nothing
 * is asked twice for one open, a route swapped with no close between included. A first load of a thread on the
 * page holds it too until its rows are drawn (`holdSecondPhase`, store.ts): the inbox and the doctor never share the
 * socket or the main thread with the rows the window is waiting for.
 */

import { LOCAL_ENVIRONMENT_ID } from "../connection/registry";

type OpenLink = {
  readonly environmentId: string;
  readonly connected: boolean;
  /** The live socket: replaced on every reconnect and every route swap (EnvLink `transport`). */
  readonly transport?: unknown;
  /** A test's fake may have none: then the transport and `connected` guard a later open. */
  onClose?(listener: () => void): () => void;
};
type Task = () => unknown;

/** The second phase waits at most this long after its first task for the shell's paint. */
export const RELEASE_AFTER_MS = 3_000;
/** An idle slot is waited for at most this long: a busy window still runs the second phase. */
export const IDLE_TIMEOUT_MS = 1_000;

let usable = false;
const usableWaiters: (() => void)[] = [];
let releaseTimer: ReturnType<typeof setTimeout> | null = null;

/** The window's shell has painted from its primary host (main.tsx, at tc:ready): the second phase may run. */
export function markUsable(): void {
  if (usable) return;
  usable = true;
  if (releaseTimer !== null) clearTimeout(releaseTimer);
  releaseTimer = null;
  for (const wake of usableWaiters.splice(0)) wake();
}

function whenUsable(): Promise<void> {
  // A hidden window paints nothing, so nothing waits on it: its second phase runs at once.
  if (usable || (typeof document !== "undefined" && document.visibilityState === "hidden")) return Promise.resolve();
  releaseTimer ??= setTimeout(markUsable, RELEASE_AFTER_MS);
  return new Promise((resolve) => usableWaiters.push(resolve));
}

/** First loads of the threads on the page, each settled: the second phase waits for them (at most RELEASE_AFTER_MS). */
const holds = new Set<Promise<void>>();

/** The second phase waits for this load of a thread on the page (store.ts `startLoad`). */
export function holdSecondPhase(load: Promise<unknown>): void {
  const settled = load.then(
    () => undefined,
    () => undefined,
  );
  holds.add(settled);
  void settled.then(() => holds.delete(settled));
}

function whenHeld(): Promise<void> {
  if (holds.size === 0) return Promise.resolve();
  return Promise.race([Promise.all(holds).then(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, RELEASE_AFTER_MS))]);
}

function idleSlot(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: IDLE_TIMEOUT_MS });
    else setTimeout(resolve, 0);
  });
}

/** Each link's count of closes, for a fake with no transport: a task runs only if no close came since. */
const closes = new WeakMap<OpenLink, { n: number }>();
function closesOf(link: OpenLink): { n: number } {
  let held = closes.get(link);
  if (!held) {
    const fresh = { n: 0 };
    link.onClose?.(() => fresh.n++);
    closes.set(link, fresh);
    held = fresh;
  }
  return held;
}

/** A remote host's second phase, keyed by host and lane (`high` vs `normal`), tracking which socket owns it. */
const remoteChains = new Map<string, { at: number; transport: unknown; chain: Promise<void> }>();

export type AfterOpenOptions = {
  /** `high`: control asks (`hosts.facts`, `remote.ticket`) run in their own second-phase lane so a slow `doctor.get` never delays them. */
  priority?: "high" | "normal";
};

/** Run `task` in the second phase of this open (call it from an `onOpen` listener). */
export function afterOpen(link: OpenLink, task: Task, options: AfterOpenOptions = {}): void {
  const count = closesOf(link);
  const at = count.n;
  const opened = link.transport;
  const alive = (): boolean => count.n === at && link.transport === opened && link.connected;
  const run = async (): Promise<void> => {
    if (!alive()) return;
    try {
      await task();
    } catch {
      // a loader's own failure is its own: the next open asks again
    }
  };
  const schedule = async (): Promise<void> => {
    if (!alive()) return;
    await whenUsable();
    if (!alive()) return;
    await whenHeld();
    if (!alive()) return;
    await idleSlot();
    await run();
  };
  if (link.environmentId === LOCAL_ENVIRONMENT_ID) {
    void schedule();
    return;
  }
  const lane = `${link.environmentId}\0${options.priority ?? "normal"}`;
  const prev = remoteChains.get(lane);
  // A new socket starts a fresh chain: tasks queued for a closed socket drop immediately instead of holding the new open behind idleSlot waits.
  const base = prev && prev.at === at && prev.transport === opened ? prev.chain : Promise.resolve();
  const chain = base.then(schedule);
  remoteChains.set(lane, { at, transport: opened, chain });
}

/** Test seam. */
export function resetOpenPhase(): void {
  usable = false;
  usableWaiters.length = 0;
  if (releaseTimer !== null) clearTimeout(releaseTimer);
  releaseTimer = null;
  remoteChains.clear();
  holds.clear();
}

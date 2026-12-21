import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { ComputerSessionsAnswer } from "@server/shared/contract-computer";
import { screenDriveLine } from "@server/shared/video/screen";
import { computerSessionsStore } from "./computerSessions";
import { isConnectionFailure } from "./connection/link";
import { registry } from "./connection/registry";
import { awaitHandBack, cancelHandBack } from "./driveHold";
import { SCREEN_REFUSED_MS, setScreenDriving, setScreenRefused } from "./screens";
import type { ComputerTile } from "./computers";

/**
 * Predictable Take over state machine (docs/agents/live-video.md "Driving"):
 * a press on Take over always ends either in confirmed control (host granted
 * `driver: 'owner'` AND the drive video/input channel is live, where video runs)
 * within a stated deadline, or in one plain failure reason on the bar — never a
 * silent return back to "Take over". Transient link/relay blips retry inside;
 * policy refusals (in use, locked, watch switch off, managed key, Work off)
 * stop immediately and show the computer's own reason.
 */

/** Stated deadline for a Take over press (excluding waking a sleeping VM). */
export const TAKE_OVER_TIMEOUT_MS = 12_000;
/** Backoff delays between internal retries of transient `computer.drive` failures. */
export const TAKE_OVER_RETRY_MS: readonly number[] = [300, 800];
/** If the host's `computer` push hasn't confirmed `driver: 'owner'` in this time, read `computer.sessions` once. */
const PUSH_FALLBACK_MS = 400;

export type TakeOverStatus =
  | { status: "idle" }
  | { status: "taking"; since: number; attempt: number }
  | { status: "failed"; reason: string; at: number };

const IDLE: TakeOverStatus = { status: "idle" };

interface TakeOverStoreState {
  byKey: Record<string, TakeOverStatus>;
}

export const takeOverStore = createStore<TakeOverStoreState>(() => ({ byKey: {} }));

const failTimers = new Map<string, ReturnType<typeof setTimeout>>();
const inFlight = new Map<string, Promise<{ ok: true } | { ok: false; reason: string }>>();

export const takeOverKey = (tile: Pick<ComputerTile, "entry" | "computer" | "pane">): string => {
  const computer = tile.computer.startsWith("window:") ? `browser:${tile.pane}` : tile.computer;
  return `${tile.entry.host}\n${computer}`;
};

function setKeyState(key: string, next: TakeOverStatus): void {
  const old = failTimers.get(key);
  if (old) {
    clearTimeout(old);
    failTimers.delete(key);
  }
  if (next.status === "failed") {
    failTimers.set(
      key,
      setTimeout(() => {
        failTimers.delete(key);
        const cur = takeOverStore.getState().byKey[key];
        if (cur?.status === "failed" && cur.at === next.at) clearTakeOverState(key);
      }, SCREEN_REFUSED_MS),
    );
  }
  takeOverStore.setState((s) => {
    if (next.status === "idle") {
      if (!(key in s.byKey)) return s;
      const { [key]: _drop, ...rest } = s.byKey;
      return { byKey: rest };
    }
    return { byKey: { ...s.byKey, [key]: next } };
  });
}

export function clearTakeOverState(key: string): void {
  setKeyState(key, IDLE);
}

export function useTakeOverState(key: string | null): TakeOverStatus {
  return useStore(takeOverStore, (s) => (key ? (s.byKey[key] ?? IDLE) : IDLE));
}

/** True for transient link/timeout/peer drops where retrying idempotent `computer.drive(owner)` can succeed. */
export function isTransientTakeOverError(err: unknown): boolean {
  if (isConnectionFailure(err)) return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  // Policy and capability refusals are never transient.
  if (/^(forbidden|refused):/i.test(msg)) return false;
  if (/locked|in use|using .+ right now|doesn't let|watch its screen|work is off|no window|not set up|managed|face id|takes no input/i.test(msg)) return false;
  return /did not answer|timed out|no answer|not connected|connection closed|socket closed|unavailable:|linkdown:|mac offline|peer/i.test(msg);
}

/** Plain reason shown on the bar's status line (or toast in compact pop-out) when Take over fails. Always non-empty. */
export function takeOverFailureLine(err: unknown, tile: Pick<ComputerTile, "screen" | "title">): string {
  const raw = (err instanceof Error ? err.message : typeof err === "string" ? err : "").trim();
  const stripped = raw.replace(/^(unavailable|refused|forbidden):\s*/i, "").trim();
  if (/^not connected\.?$/i.test(stripped) || /the host is not connected/i.test(stripped)) return "Not connected. Try again once it is back";
  if (/connection closed|socket closed|^closed\.?$/i.test(stripped)) return "The connection dropped. Try again once it is back";
  if (/^no answer in \d+ ?s\b|did not answer|\btimed out\b|^timeout\b/i.test(stripped)) return "Did not answer in time. Try again";
  if (/^forbidden: \S+ (needs \w+|is not for a given computer|waits for Allow)/i.test(raw)) return "This computer's key can't drive that computer";
  if (/^forbidden: \S+ is local-only/i.test(raw)) return "Take over is only available on that computer itself";
  if (tile.screen) return stripped ? screenDriveLine(stripped) : "Couldn't take over. Try again";
  if (stripped && !/[/\\]|:\d+|stack|zod|invalid_type|^\[\s*\{/i.test(stripped)) return stripped.replace(/\.$/, "");
  return "Couldn't take over. Try again";
}

function hostRowDriving(host: string, computer: string, pane: string): boolean {
  const rows = computerSessionsStore.getState().byHost[host] ?? [];
  return rows.some((r) => r.driver === "owner" && (r.computer === computer || (computer.startsWith("browser:") && r.threadId === pane)));
}

async function waitForHostDriving(host: string, computer: string, pane: string, deadlineAt: number, refresh: () => Promise<void>): Promise<boolean> {
  if (hostRowDriving(host, computer, pane)) return true;
  return new Promise<boolean>((resolve) => {
    let done = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(timeoutTimer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      unsub();
      resolve(ok);
    };
    const check = (): void => {
      if (hostRowDriving(host, computer, pane)) finish(true);
    };
    const unsub = computerSessionsStore.subscribe(check);
    fallbackTimer = setTimeout(() => {
      fallbackTimer = null;
      if (!done) void refresh().then(check, () => undefined);
    }, PUSH_FALLBACK_MS);
    const timeoutTimer = setTimeout(() => finish(hostRowDriving(host, computer, pane)), Math.max(100, deadlineAt - Date.now()));
    check();
  });
}

export interface TakeOverDeps {
  driveRequest(host: string, computer: string, driver: "owner" | "agent"): Promise<unknown>;
  wakeVm(host: string): Promise<unknown>;
  refreshSessions(host: string): Promise<void>;
  waitForDrive(host: string, previewKey: string, timeoutMs: number): Promise<{ ok: true } | { ok: false; reason: string }>;
  retryDelaysMs?: readonly number[];
  timeoutMs?: number;
}

const defaultDeps: TakeOverDeps = {
  async driveRequest(host, computer, driver) {
    const link = registry.link(host);
    if (!link) throw new Error("not connected");
    return link.request("computer.drive", { computer, driver });
  },
  async wakeVm(host) {
    const link = registry.link(host);
    if (!link) throw new Error("not connected");
    return link.request("work.winvm.wake", {});
  },
  async refreshSessions(host) {
    const link = registry.link(host);
    if (!link) return;
    const answer = await link.request<ComputerSessionsAnswer>("computer.sessions", {});
    computerSessionsStore.setState((s) => ({
      byHost: { ...s.byHost, [host]: answer.sessions },
      serviceByHost: { ...s.serviceByHost, [host]: answer.service },
    }));
  },
  async waitForDrive(host, previewKey, timeoutMs) {
    const { videoStreams } = await import("./video/streams");
    return videoStreams.waitForDrive(host, previewKey, timeoutMs);
  },
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Runs the Take over state machine for `tile`:
 * 1. Cancels pending auto-hand-back and waits for any in-flight hand-back.
 * 2. Wakes the Windows VM first if it is resting.
 * 3. Sends `computer.drive(owner)` with internal retries on transient errors.
 * 4. Confirms host driving state (`screensStore` or `computerSessionsStore` push/fallback) AND waits for the drive
 *    video/input stream to come up live (where video runs).
 * 5. On any failure or timeout, rolls back and records one plain reason in `takeOverStore` (and `screensStore.refused`
 *    for whole screens) so the bar always explains why — never a silent revert.
 */
export function runTakeOver(tile: ComputerTile, deps: TakeOverDeps = defaultDeps): Promise<{ ok: true } | { ok: false; reason: string }> {
  const key = takeOverKey(tile);
  const existing = inFlight.get(key);
  if (existing) return existing;

  const host = tile.entry.host;
  const computer = tile.computer.startsWith("window:") ? `browser:${tile.pane}` : tile.computer;
  const previewHost = tile.entry.previewHost ?? host;
  const previewKey = tile.entry.previewKey ?? (tile.computer.startsWith("vm:") || tile.screen ? tile.computer : tile.entry.row.threadId);
  const retryDelays = deps.retryDelaysMs ?? TAKE_OVER_RETRY_MS;
  const budgetMs = deps.timeoutMs ?? TAKE_OVER_TIMEOUT_MS;

  const work = (async (): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const startedAt = Date.now();
    if (tile.screen) setScreenRefused(host, null);
    setKeyState(key, { status: "taking", since: startedAt, attempt: 1 });
    cancelHandBack(key);
    await awaitHandBack(key);

    try {
      // Waking a resting Windows VM has its own long budget before the Take over handshake starts.
      if (tile.vm) await deps.wakeVm(host);

      const deadlineAt = Date.now() + budgetMs;
      let lastErr: unknown = null;
      let granted = false;
      for (let attempt = 0; ; attempt++) {
        setKeyState(key, { status: "taking", since: startedAt, attempt: attempt + 1 });
        try {
          await deps.driveRequest(host, computer, "owner");
          granted = true;
          break;
        } catch (err) {
          lastErr = err;
          if (!isTransientTakeOverError(err) || attempt >= retryDelays.length || Date.now() >= deadlineAt) break;
          const wait = Math.min(retryDelays[attempt]!, Math.max(0, deadlineAt - Date.now()));
          if (wait > 0) await sleep(wait);
        }
      }

      if (!granted) {
        const reason = takeOverFailureLine(lastErr, tile);
        if (tile.screen) setScreenRefused(host, reason);
        setKeyState(key, { status: "failed", reason, at: Date.now() });
        return { ok: false, reason };
      }

      // Host granted the wheel: flip local screen driving flag (whole screens have no session row) or confirm the host row.
      if (tile.screen) {
        setScreenDriving(host, true);
      } else {
        const confirmed = await waitForHostDriving(host, computer, tile.pane, deadlineAt, () => deps.refreshSessions(host));
        if (!confirmed) {
          void deps.driveRequest(host, computer, "agent").catch(() => undefined);
          const reason = "The computer did not confirm control in time";
          setKeyState(key, { status: "failed", reason, at: Date.now() });
          return { ok: false, reason };
        }
      }

      // Verify the drive video/input channel actually comes up live before ending the busy state.
      const remaining = Math.max(500, deadlineAt - Date.now());
      const streamRes = await deps.waitForDrive(previewHost, previewKey, remaining);
      if (!streamRes.ok) {
        if (tile.screen) setScreenDriving(host, false);
        void deps.driveRequest(host, computer, "agent").catch(() => undefined);
        const reason = takeOverFailureLine(streamRes.reason, tile);
        if (tile.screen) setScreenRefused(host, reason);
        setKeyState(key, { status: "failed", reason, at: Date.now() });
        return { ok: false, reason };
      }

      setKeyState(key, IDLE);
      return { ok: true };
    } catch (err) {
      const reason = takeOverFailureLine(err, tile);
      if (tile.screen) {
        setScreenDriving(host, false);
        setScreenRefused(host, reason);
      }
      setKeyState(key, { status: "failed", reason, at: Date.now() });
      return { ok: false, reason };
    }
  })().finally(() => {
    if (inFlight.get(key) === work) inFlight.delete(key);
  });

  inFlight.set(key, work);
  return work;
}

/** For tests. */
export function resetTakeOver(): void {
  for (const timer of failTimers.values()) clearTimeout(timer);
  failTimers.clear();
  inFlight.clear();
  takeOverStore.setState({ byKey: {} });
}

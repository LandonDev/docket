import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { ComputerSessionsAnswer } from "@server/shared/contract-computer";
import { screenDriveLine } from "@server/shared/video/screen";
import { computerSessionsStore } from "./computerSessions";
import { isConnectionFailure } from "./connection/link";
import { registry } from "./connection/registry";
import { requestTimeoutMs } from "./connection/transport";
import { awaitHandBack, cancelHandBack, trackHandBack } from "./driveHold";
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

/** Stated deadline for a Take over press (excluding waking a resting VM). */
export const TAKE_OVER_TIMEOUT_MS = 12_000;
/** Maximum time allowed to wake a resting Windows VM before the Take over handshake starts. */
export const VM_WAKE_TIMEOUT_MS = requestTimeoutMs("work.winvm.wake");
/** Backoff delays between internal retries of transient `computer.drive` failures. */
export const TAKE_OVER_RETRY_MS: readonly number[] = [300, 800];
/** If the host's `computer` push hasn't confirmed `driver: 'owner'` in this time, read `computer.sessions` once. */
const PUSH_FALLBACK_MS = 400;
/** Timeout for an automatic rollback hand-back after a timed-out or failed Take over. */
const ROLLBACK_TIMEOUT_MS = 4_000;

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
export type TakeOverResult = { ok: true } | { ok: false; reason: string; superseded?: true };

const inFlight = new Map<string, Promise<TakeOverResult>>();
/** Bumped by his Hand back of a key: a Take over still in flight for it ends there, with no words and no rollback. */
const handBacks = new Map<string, number>();
const SUPERSEDED: TakeOverResult = { ok: false, reason: "", superseded: true };
let resetEpoch = 0;

export const takeOverKey = (tile: Pick<ComputerTile, "entry" | "computer" | "pane">): string => {
  const computer = tile.computer.startsWith("window:") ? `browser:${tile.pane}` : tile.computer;
  return `${tile.entry.host}\n${computer}`;
};

export const entryTakeOverKey = (entry: ComputerTile["entry"]): string | null => {
  const computer = entry.row.computer ?? (entry.previewKey?.startsWith("screen:") ? entry.previewKey : null);
  if (computer) return `${entry.host}\n${computer.startsWith("window:") ? `browser:${entry.row.threadId}` : computer}`;
  return entry.row.threadId ? `${entry.host}\nbrowser:${entry.row.threadId}` : null;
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

/**
 * His Hand back of `key`: its state is cleared, and a Take over still in flight for it is over. That press says
 * nothing after this and hands nothing back itself: the Hand back that replaced it does.
 */
export function cancelTakeOver(key: string): void {
  handBacks.set(key, (handBacks.get(key) ?? 0) + 1);
  inFlight.delete(key);
  setKeyState(key, IDLE);
}

/** Records a failed Take over reason on `key` through `setKeyState`, arming the 2-minute auto-clear timer. */
export function setTakeOverFailed(key: string, reason: string): void {
  setKeyState(key, { status: "failed", reason, at: Date.now() });
}

export function useTakeOverState(key: string | null): TakeOverStatus {
  return useStore(takeOverStore, (s) => (key ? (s.byKey[key] ?? IDLE) : IDLE));
}

/** True for transient link/timeout/peer drops where retrying idempotent `computer.drive(owner)` can succeed. */
export function isTransientTakeOverError(err: unknown): boolean {
  if (isConnectionFailure(err)) return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  // Policy, capability, and host-exhausted-budget errors are never retried by the client.
  if (/^(forbidden|refused|exhausted):/i.test(msg)) return false;
  if (/locked|in use|using .+ right now|doesn't let|watch its screen|work is off|no window|not set up|managed|face id|takes no input/i.test(msg)) return false;
  return /did not answer|timed out|no answer|not connected|connection closed|socket closed|unavailable:|linkdown:|mac offline|peer/i.test(msg);
}

/** The computer name used in Take over error sentences ("Mac mini", "the box"). */
function computerHostName(tile: Pick<ComputerTile, "screen" | "title" | "where">): string | undefined {
  if (tile.screen) return tile.title || undefined;
  const where = tile.where?.trim();
  if (!where || /^whole screen$/i.test(where)) return undefined;
  return where;
}

/**
 * Words a Take over failure ONCE through `workErrorWords` (loaded lazily so the renderer entry graph stays Work-free)
 * with the computer named, applying `screenDriveLine` for whole screens. Always returns a plain, non-empty line.
 */
export async function formatTakeOverError(err: unknown, tile: Pick<ComputerTile, "screen" | "title" | "where">): Promise<string> {
  const { workErrorWords } = await import("./workErrorWords");
  const worded = workErrorWords(err, { host: computerHostName(tile) });
  if (tile.screen) {
    const line = worded ? screenDriveLine(worded) : "Couldn't take over. Try again";
    return line.replace(/\.$/, "");
  }
  return worded ? worded.replace(/\.$/, "") : "Couldn't take over. Try again";
}

/** Synchronous fallback wording for tests and pre-import paths; never lets raw JS/path/method errors onto the bar. */
export function takeOverFailureLine(err: unknown, tile: Pick<ComputerTile, "screen" | "title" | "where">): string {
  const raw = (err instanceof Error ? err.message : typeof err === "string" ? err : "").trim();
  const stripped = raw.replace(/^(unavailable|refused|forbidden|exhausted):\s*/i, "").trim();
  const name = computerHostName(tile);
  const Host = name ? name.charAt(0).toUpperCase() + name.slice(1) : "That computer";
  if (/^not connected\.?$/i.test(stripped) || /the host is not connected/i.test(stripped)) return `${Host} is not connected. Try again once it is back`;
  if (/connection closed|socket closed|^closed\.?$/i.test(stripped)) return `The connection to ${name ? name.toLowerCase() === "the box" ? "the box" : name : "that computer"} dropped. Try again once it is back`;
  if (/^no answer in \d+ ?s\b|did not answer|\btimed out\b|^timeout\b/i.test(stripped)) return `${Host} did not answer. Try again once it is connected`;
  if (/^forbidden: \S+ (needs \w+|is not for a given computer|waits for Allow)/i.test(raw)) return `This computer's key may not do that on ${name ?? "that computer"}`;
  if (/^forbidden: \S+ is local-only/i.test(raw)) return `This is done in a window on ${name ?? "that computer"} itself`;
  if (tile.screen) return stripped && !/\b(TypeError|ReferenceError|RangeError|SyntaxError)\b|Cannot read propert|[/\\]|:\d+|stack|zod|invalid_type/i.test(stripped) ? screenDriveLine(stripped) : "Couldn't take over. Try again";
  if (stripped && !/\b(TypeError|ReferenceError|RangeError|SyntaxError)\b|Cannot read propert|No handler registered|[/\\]|:\d+|stack|zod|invalid_type|^\[\s*\{/i.test(stripped)) return stripped.replace(/\.$/, "");
  return "Couldn't take over. Try again";
}

/** A granted Take over the host never confirmed with an owner row. */
export function notConfirmedLine(tile: Pick<ComputerTile, "screen" | "title" | "where">): string {
  const name = computerHostName(tile);
  return `${name ? name.charAt(0).toUpperCase() + name.slice(1) : "That computer"} did not hand it over. Try again`;
}

function ownerRowThreadId(host: string, computer: string, pane: string): string | null {
  const rows = computerSessionsStore.getState().byHost[host] ?? [];
  const row = rows.find((r) => r.driver === "owner" && (r.computer === computer || (computer.startsWith("browser:") && r.threadId === pane)));
  return row?.threadId ?? null;
}

function hostRowDriving(host: string, computer: string, pane: string): boolean {
  return ownerRowThreadId(host, computer, pane) !== null;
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
  driveRequest(host: string, computer: string, driver: "owner" | "agent", timeoutMs?: number): Promise<unknown>;
  wakeVm(host: string, timeoutMs?: number): Promise<unknown>;
  refreshSessions(host: string): Promise<void>;
  prepareDrive?(host: string, previewKey: string): void | Promise<void>;
  waitForDrive(host: string, previewKey: string, timeoutMs: number): Promise<{ ok: true } | { ok: false; reason: string }>;
  retryDelaysMs?: readonly number[];
  timeoutMs?: number;
  wakeTimeoutMs?: number;
}

const defaultDeps: TakeOverDeps = {
  async driveRequest(host, computer, driver, timeoutMs) {
    const link = registry.link(host);
    if (!link) throw new Error("not connected");
    return link.request("computer.drive", { computer, driver }, timeoutMs !== undefined ? { timeoutMs } : undefined);
  },
  async wakeVm(host, timeoutMs) {
    const link = registry.link(host);
    if (!link) throw new Error("not connected");
    return link.request("work.winvm.wake", {}, timeoutMs !== undefined ? { timeoutMs } : undefined);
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
  async prepareDrive(host, previewKey) {
    const { videoStreams } = await import("./video/streams");
    videoStreams.prepareDrive(host, previewKey);
  },
  async waitForDrive(host, previewKey, timeoutMs) {
    const { videoStreams } = await import("./video/streams");
    return videoStreams.waitForDrive(host, previewKey, timeoutMs);
  },
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function raceDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), Math.max(1, ms));
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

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
export function runTakeOver(tile: ComputerTile, deps: TakeOverDeps = defaultDeps): Promise<TakeOverResult> {
  const key = takeOverKey(tile);
  const existing = inFlight.get(key);
  if (existing) return existing;

  const host = tile.entry.host;
  const computer = tile.computer.startsWith("window:") ? `browser:${tile.pane}` : tile.computer;
  const previewHost = tile.entry.previewHost ?? host;
  // For a box browser tile driven by a subagent, Take over replaces the row with the pane's owner key (`tile.pane`),
  // so `waitForDrive` must watch that owner key rather than the lingering subagent threadId.
  const basePreviewKey = computer.startsWith("browser:")
    ? tile.pane
    : (tile.entry.previewKey ?? (tile.computer.startsWith("vm:") || tile.screen ? tile.computer : tile.entry.row.threadId));
  const retryDelays = deps.retryDelaysMs ?? TAKE_OVER_RETRY_MS;
  const budgetMs = deps.timeoutMs ?? TAKE_OVER_TIMEOUT_MS;
  const wakeBudgetMs = deps.wakeTimeoutMs ?? (deps.timeoutMs !== undefined ? budgetMs : VM_WAKE_TIMEOUT_MS);

  const epoch = resetEpoch;
  const handBackAt = handBacks.get(key) ?? 0;
  /** He handed this computer back while the press was in flight. */
  const superseded = (): boolean => (handBacks.get(key) ?? 0) !== handBackAt;
  const rollback = (): void => {
    if (epoch !== resetEpoch || superseded()) return;
    if (tile.screen) setScreenDriving(host, false);
    void trackHandBack(key, () => deps.driveRequest(host, computer, "agent", ROLLBACK_TIMEOUT_MS)).catch(() => undefined);
  };
  /** The one way a press fails: its reason on the bar, unless his Hand back replaced the press. */
  const fail = (reason: string): TakeOverResult => {
    if (superseded()) return SUPERSEDED;
    if (tile.screen) setScreenRefused(host, reason);
    setKeyState(key, { status: "failed", reason, at: Date.now() });
    return { ok: false, reason };
  };

  const work = (async (): Promise<TakeOverResult> => {
    const startedAt = Date.now();
    let driveAttempted = false;
    let confirmedDrive = false;
    if (tile.screen) setScreenRefused(host, null);
    setKeyState(key, { status: "taking", since: startedAt, attempt: 1 });
    cancelHandBack(key);

    try {
      // Waking a resting Windows VM has a bounded wake budget before the 12 s Take over handshake clock starts.
      if (tile.vm) {
        await raceDeadline(deps.wakeVm(host, wakeBudgetMs), wakeBudgetMs, "Timed out waking the Windows VM");
      }

      // The stated 12 s deadline covers waiting for any prior Hand back, `computer.drive`, host confirmation, and stream readiness.
      const deadlineAt = (tile.vm ? Date.now() : startedAt) + budgetMs;
      await raceDeadline(awaitHandBack(key), Math.max(250, deadlineAt - Date.now()), "Timed out waiting for the previous Hand back");

      // Clear any stale drive failure state BEFORE sending `computer.drive(owner)` so a flushed push cannot race ahead of `prepareDrive`.
      await deps.prepareDrive?.(previewHost, basePreviewKey);

      let lastErr: unknown = null;
      let granted = false;
      for (let attempt = 0; ; attempt++) {
        if (superseded()) return SUPERSEDED;
        const left = deadlineAt - Date.now();
        if (left <= 0) {
          lastErr ??= new Error("Did not answer in time");
          break;
        }
        setKeyState(key, { status: "taking", since: startedAt, attempt: attempt + 1 });
        driveAttempted = true;
        try {
          await raceDeadline(deps.driveRequest(host, computer, "owner", left), left, "Did not answer in time");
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
        // If any owner request went out and we gave up on a timeout/transient error (or exhausted host budget), release on the host so no late grant lingers.
        const rawErr = lastErr instanceof Error ? lastErr.message : String(lastErr ?? "");
        if (driveAttempted && (isTransientTakeOverError(lastErr) || /^exhausted:/i.test(rawErr))) rollback();
        return fail(await formatTakeOverError(lastErr, tile));
      }
      if (superseded()) return SUPERSEDED;

      // Host granted the wheel: flip local screen driving flag (whole screens have no session row) or confirm the host row.
      let drivePreviewKey = basePreviewKey;
      if (tile.screen) {
        setScreenDriving(host, true);
      } else {
        const confirmed = await waitForHostDriving(host, computer, tile.pane, deadlineAt, () => deps.refreshSessions(host));
        if (!confirmed) {
          rollback();
          // The host granted the wheel and then never showed him as its driver: the link is up, so the words
          // do not send him to wait for a connection.
          return fail(notConfirmedLine(tile));
        }
        if (computer.startsWith("browser:")) {
          drivePreviewKey = ownerRowThreadId(host, computer, tile.pane) ?? tile.pane;
        }
      }

      // Verify the drive video/input channel actually comes up live before ending the busy state.
      const remaining = deadlineAt - Date.now();
      const streamRes = remaining <= 0 ? { ok: false as const, reason: "The picture did not start in time." } : await deps.waitForDrive(previewHost, drivePreviewKey, remaining);
      if (superseded()) return SUPERSEDED;
      if (!streamRes.ok) {
        rollback();
        return fail(await formatTakeOverError(streamRes.reason, tile));
      }

      confirmedDrive = true;
      setKeyState(key, IDLE);
      return { ok: true };
    } catch (err) {
      if (driveAttempted && !confirmedDrive) rollback();
      return fail(await formatTakeOverError(err, tile));
    }
  })().finally(() => {
    if (inFlight.get(key) === work) inFlight.delete(key);
  });

  inFlight.set(key, work);
  return work;
}

/** For tests. */
export function resetTakeOver(): void {
  resetEpoch++;
  for (const timer of failTimers.values()) clearTimeout(timer);
  failTimers.clear();
  inFlight.clear();
  handBacks.clear();
  takeOverStore.setState({ byKey: {} });
}

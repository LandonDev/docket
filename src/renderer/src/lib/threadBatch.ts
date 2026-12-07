import { useSyncExternalStore } from "react";
import type { SessionBatchResult } from "@server/shared/contract";
import type { Catalog } from "./projectContext";
import { workspacePathOfSession } from "./projectContext";
import { sameProjectPath } from "./recents";
import { registry } from "./connection/registry";
import { linkMay } from "./linkMayCore";
import * as serverCommands from "./tcserver/commands";
import { sessionStore } from "./tcserver/store";
import type { SessionMeta } from "./tcserver/types";

/**
 * The fleet switches: one action over every qualifying thread of a
 * project, a host, or everywhere. The menus call `requestThreadBatch`;
 * what qualifies is `batchTargets`, what the confirm says is
 * `batchConfirm`, and each run leaves one notice for the toast. Subagents follow
 * their parent: only roots are selected, and the server acts on trees.
 */

export type BatchAction = "pause" | "resume" | "stop" | "archiveDone";

export const BATCH_ACTIONS: readonly BatchAction[] = ["pause", "resume", "stop", "archiveDone"];

export type BatchScope =
  | { kind: "all" }
  /** `paths`: a workspace linked across hosts names every copy's folder. */
  | { kind: "project"; path: string; paths?: readonly string[]; name: string }
  | { kind: "host"; environmentId: string; name: string }
  /** A project card in the workspace column: the project and its linked copies' ids. */
  | { kind: "projects"; ids: readonly string[]; name: string }
  /** The threads he selected (a master board's rows), fixed at his press. `done`: the ones their host counts done
   *  now, the batch's own rule, which Archive done takes in place of the read-and-idle rule (a row that just landed
   *  is done there). It is asked again for the confirm's count and at the press, so a thread the host stopped
   *  counting meanwhile is left, as is one no longer at rest (`atRest`). Only the threads whose own host this
   *  window's key may operate are reached, read at the same moments. */
  | { kind: "threads"; ids: readonly string[]; done?: () => readonly string[] };

/** Idle for at least this long before Archive done takes a thread. */
export const ARCHIVE_DONE_AGE_MS = 10 * 60_000;

// A queued thread (created, not booted; CLAUDE.md "Master threads") is not
// live: Pause and Resume leave it. Stop takes it as "remove from the queue"
// and Archive done takes it too (it holds no turn); the server archives it
// on both.
const LIVE = new Set<string>(["starting", "running", "waiting"]);

export const isQueued = (t: SessionMeta): boolean => t.status === "queued";

/** A thread with a turn in flight somewhere in its tree, not paused. The
 *  master board's rows and its Pause all read the same rule. */
export function hasRunningTurn(t: SessionMeta): boolean {
  if (t.status === "paused") return false;
  return LIVE.has(t.status) || !!t.treeHasLiveWork;
}

/** Paused anywhere in the tree, or stopped by a restart (the status a
 *  later build adds; compared as text so this file needs nothing of it). */
function isPausedOrStopped(t: SessionMeta): boolean {
  return t.status === "paused" || !!t.treeHasPaused || t.status === "stopped";
}

export type BatchSelection = {
  catalog: Catalog;
  lastSeen: Record<string, number>;
  /** Threads with no lastSeen entry count as seen up to this time. */
  floor?: number;
  now?: number;
  scope: BatchScope;
};

function inScope(t: SessionMeta, scope: BatchScope, catalog: Catalog): boolean {
  switch (scope.kind) {
    case "all":
      return true;
    case "host":
      return t.environmentId === scope.environmentId;
    case "project": {
      const home = workspacePathOfSession(t, catalog);
      return (scope.paths ?? [scope.path]).some((p) => sameProjectPath(home, p));
    }
    case "projects":
      return !!t.projectId && scope.ids.includes(t.projectId);
    case "threads":
      return scope.ids.includes(t.id) && linkMay(t.environmentId, "session.batch");
  }
}

/** Settled, with nothing live or held under it: what an archive may take without stopping anything. */
function atRest(t: SessionMeta): boolean {
  return (t.status === "idle" || t.status === "done") && !t.treeHasLiveWork && !t.treeHasPaused;
}

/** Does one root qualify for the action, scope aside. */
export function qualifies(
  action: BatchAction,
  t: SessionMeta,
  lastSeen: Record<string, number>,
  floor = 0,
  now = Date.now(),
): boolean {
  switch (action) {
    case "pause":
      return hasRunningTurn(t);
    case "stop":
      return hasRunningTurn(t) || isQueued(t);
    case "resume":
      return isPausedOrStopped(t);
    case "archiveDone":
      if (isQueued(t)) return true;
      return (
        (t.status === "idle" || t.status === "done") &&
        !t.treeHasLiveWork &&
        !t.treeHasPaused &&
        !t.treeCanContinue &&
        !t.canContinue &&
        t.updatedAt <= (lastSeen[t.id] ?? floor) &&
        now - t.updatedAt >= ARCHIVE_DONE_AGE_MS
      );
  }
}

/** The roots the action would touch right now, in the store's order. */
export function batchTargets(
  action: BatchAction,
  metas: readonly SessionMeta[],
  sel: BatchSelection,
): SessionMeta[] {
  const now = sel.now ?? Date.now();
  const floor = sel.floor ?? 0;
  const { scope } = sel;
  // A selection that names its done threads archives those: their host's word, not the rail's guess, read now.
  const done = action === "archiveDone" && scope.kind === "threads" ? scope.done?.() : undefined;
  return metas.filter(
    (t) =>
      !t.parentId &&
      !t.archived &&
      inScope(t, scope, sel.catalog) &&
      (done ? done.includes(t.id) && atRest(t) : qualifies(action, t, sel.lastSeen, floor, now)),
  );
}

// ── copy ───────────────────────────────────────────────────────────────

/** The menu item's label for an action; a row that opens a confirm ends in "…" (`needsConfirm`). */
export const BATCH_LABEL: Record<BatchAction, string> = {
  pause: "Pause all…",
  resume: "Resume all",
  stop: "Stop all…",
  archiveDone: "Archive done…",
};

/** Pause all's confirm says this one line wherever it is asked (the rail's
 *  fleet switches and a master board's ⋯), with the count in its title and
 *  on its button. Whether a reversible act should confirm at all is open. */
export const PAUSE_ALL_BODY = "Each turn holds where it is, until Resume all.";

/** Resume needs no confirm: nothing is lost by resuming. */
export function needsConfirm(action: BatchAction): boolean {
  return action !== "resume";
}

export type BatchFailure = { sessionId: string; environmentId: string; title: string; error: string };

// ── the pending confirm and the notices ──────────────────────────────

export type BatchRequest = { action: BatchAction; scope: BatchScope };

/** What a notice is about: a fleet switch, or one of the limits strip's two presses (chrome/LimitStrip.tsx), which are no menu rows. */
export type NoticeAction = BatchAction | "continueLimit" | "continueAsFallback";

export type BatchNotice = { key: number; action: NoticeAction; succeeded: number; failed: BatchFailure[] };

type State = { pending: BatchRequest | null; notices: readonly BatchNotice[] };
let state: State = { pending: null, notices: [] };
const listeners = new Set<() => void>();
let nextKey = 1;

function set(next: Partial<State>): void {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useBatchPending(): BatchRequest | null {
  return useSyncExternalStore(subscribe, () => state.pending);
}

export function useBatchNotices(): readonly BatchNotice[] {
  return useSyncExternalStore(subscribe, () => state.notices);
}

export function dismissBatchNotice(key: number): void {
  set({ notices: state.notices.filter((n) => n.key !== key) });
}

export function cancelThreadBatch(): void {
  set({ pending: null });
}

/**
 * What releases an archived thread's worktree and devices: set by the
 * build that has one (thread resources), null until then. `count` says
 * how many of the given threads hold something, for the confirm's clause.
 */
export type ResourceCleanup = { count(sessionIds: readonly string[]): number };
let resourceCleanup: ResourceCleanup | null = null;
export function setResourceCleanup(next: ResourceCleanup | null): void {
  resourceCleanup = next;
}
export function resourcesHeldBy(sessionIds: readonly string[]): number | null {
  return resourceCleanup ? resourceCleanup.count(sessionIds) : null;
}

/** A menu picked an action: resume runs at once, the rest wait for the confirm. */
export function requestThreadBatch(action: BatchAction, scope: BatchScope, sel: () => BatchSelection): Promise<void> {
  if (!needsConfirm(action)) return runThreadBatch(action, sel());
  set({ pending: { action, scope } });
  return Promise.resolve();
}

/** The confirm's OK: runs the pending request on what qualifies now. `shown`: the threads its count stood for
 *  ("Archive 1"); one that came to qualify since is left, so the press never does more than it said. */
export async function confirmThreadBatch(sel: BatchSelection, options: { cleanup?: boolean } = {}, shown?: readonly string[]): Promise<void> {
  const pending = state.pending;
  if (!pending) return;
  set({ pending: null });
  await runThreadBatch(pending.action, sel, options, shown);
}

const SERVER_ACTION: Record<BatchAction, serverCommands.SessionBatchAction> = {
  pause: "pause",
  resume: "resume",
  stop: "stop",
  archiveDone: "archive",
};

/**
 * Run the action on every qualifying root: one `session.batch` per host,
 * the hosts in parallel, the threads four at a time on each. The result
 * lands as one notice the toasts read; a thread that failed is named.
 */
export async function runThreadBatch(
  action: BatchAction,
  sel: BatchSelection,
  options: { cleanup?: boolean } = {},
  shown?: readonly string[],
): Promise<void> {
  const targets = batchTargets(action, sessionStore.metas(), sel).filter((t) => !sessionStore.isDraft(t.id) && (!shown || shown.includes(t.id)));
  await batchOver(SERVER_ACTION[action], action, targets, options);
}

/** One `session.batch` per host over these threads, the hosts in parallel, and one notice of the result. */
export async function batchOver(
  serverAction: serverCommands.SessionBatchAction,
  notice: NoticeAction,
  targets: readonly Pick<SessionMeta, "id" | "environmentId">[],
  options: { cleanup?: boolean } = {},
): Promise<void> {
  const byHost = new Map<string, Pick<SessionMeta, "id" | "environmentId">[]>();
  for (const t of targets) {
    const list = byHost.get(t.environmentId);
    if (list) list.push(t);
    else byHost.set(t.environmentId, [t]);
  }
  // An id is never on screen: a thread with no title is "Untitled", as its row says.
  const titleOf = (id: string) => sessionStore.metaOf(id)?.title || sessionStore.get(id)?.title || "Untitled";
  let succeeded = 0;
  const failed: BatchFailure[] = [];
  await Promise.all(
    [...byHost].map(async ([environmentId, list]) => {
      const ids = list.map((t) => t.id);
      let result: SessionBatchResult;
      try {
        result = await serverCommands.sessionBatch(environmentId, serverAction, ids, options);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        for (const id of ids) failed.push({ sessionId: id, environmentId, title: titleOf(id), error });
        return;
      }
      succeeded += result.succeeded.length;
      for (const f of result.failed) failed.push({ sessionId: f.sessionId, environmentId, title: titleOf(f.sessionId), error: f.error });
    }),
  );
  set({ notices: [...state.notices, { key: nextKey++, action: notice, succeeded, failed: [...failed] }] });
}

/** The host's display name for a scope, as the registry knows it. */
export function hostScope(environmentId: string): BatchScope {
  return { kind: "host", environmentId, name: registry.environment(environmentId)?.name ?? environmentId };
}

/** Test seam. */
export function resetThreadBatchForTests(): void {
  state = { pending: null, notices: [] };
  resourceCleanup = null;
  nextKey = 1;
}

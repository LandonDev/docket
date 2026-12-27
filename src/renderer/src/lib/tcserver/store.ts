import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ApprovalToastNotice } from "../approvalToast";
import { noteBootResume } from "../bootResume";
import type { Attachment, Block, HarnessId, LoadState, Session } from "../session";
import { HARNESSES, newSession, sameSessionChrome, withNewThreadModel } from "../session";
import { resolveModel } from "../models";
import { isTurnActive } from "../turnClock";
import {
  ConnectionLostError,
  SLOW_MS,
  Subscriptions,
  TimeoutError,
  asPage,
  isRetryableReadError,
  retryDelay,
  type Link,
  type LinkRequestOptions,
} from "../connection";
import { COLD_OPEN_DEADLINE_MS, firstOfTwo } from "../connection/subscriptions";
import { modeForPolicy } from "./access";
import { applyRowBody, emptyFold, FoldBuilder, foldEvent, foldOptimisticUser, reconcilePending, sealSegment, type FoldState } from "./fold";
import type { EventsPage, SessionChanges, SessionPage } from "@server/shared/wire";
import type { ResumeAsk } from "@server/shared/resumeAsk";
import type { HostFeature } from "@shared/capabilities";
import type { MirrorCursor, MirrorHost } from "@server/shared/launchMirror";
import { HISTORY_PAGE_ROWS, LIST_IDS_MAX } from "@server/shared/wireBudgets";
import type { ContextUsage } from "../contextUsage";
import { emptyThread } from "./todos";
import { CatchUpLane } from "./catchUp";
import { unaskedNames } from "./unaskedNames";
import { holdSecondPhase } from "./openPhase";
import { whenDrawn } from "../perfMarks";
import { openStamps } from "../openStamps";
import { transcriptTailCache, type CachedTail } from "./tailCache";
import type { EventRow, QueuedMessage, ServerPush, SessionMeta, SessionStatus, WireSessionMeta } from "./types";

/**
 * The one session store: every server session's meta, the folded
 * transcript of each one that has been opened, and the drafts the UI
 * minted but has not sent yet. App.tsx reads the OPEN sessions as an
 * array through `useServerSessions()` and writes through `mutate()`, the
 * same updater shape `setSessions` had — so its call sites stay put.
 *
 * Local-only fields on a Session (pendingSwitch, inboxCard, noteCard,
 * handoffCard, composerSeed) never come from the server; a meta push only
 * touches the fields the meta actually changed.
 */

/** One file a running session changed on disk, from the `live-edit` push. */
export type LiveEditState = {
  path: string;
  kind: "changed" | "created" | "deleted";
  adds?: number;
  dels?: number;
  diff: string | null;
  bytes?: number;
  burst?: boolean;
  state: "editing" | "settled";
  startedTs: number;
  ts: number;
};

/** One item of a `live-edits` push (or a lone `live-edit`): the sessions that own it and the edit. */
type LiveEditItem = Pick<Extract<ServerPush, { push: "live-edit" }>, "sessionIds" | "edit">;
/** Told once per live-edit push, after every item landed; reads `liveEditsOf`. */
export type LiveEditListener = () => void;

const MAX_LIVE_EDITS = 500;
const NO_EDITS: Record<string, LiveEditState> = {};
const NO_QUEUE: QueuedMessage[] = [];
const NO_IDS: readonly string[] = [];

export type MetaChanges = {
  ids: ReadonlySet<string>;
  /** Changed ids and their ancestors, before and after each change. */
  affected: ReadonlySet<string>;
};

/**
 * The slow-changing part of an open session: what the shell (App, the
 * tab strip, project grouping) needs to lay things out. Excludes the
 * transcript, busy/status and thread state, which change every turn, so a
 * `useSessionShells()` subscriber sits out streamed turns entirely.
 */
export type SessionShell = Pick<
  Session,
  | "id"
  | "environmentId"
  | "harness"
  | "model"
  | "modelSettings"
  | "runtimeMode"
  | "title"
  | "cwd"
  | "projectId"
  | "workspaceId"
  | "threadType"
  | "threadRules"
  | "createdAt"
  | "parentId"
  | "planPath"
  | "archived"
  | "agentType"
  | "providerSessionId"
  | "branch"
  | "worktreeCwd"
>;

const SHELL_KEYS: readonly (keyof SessionShell)[] = [
  "id",
  "environmentId",
  "harness",
  "model",
  "modelSettings",
  "runtimeMode",
  "title",
  "cwd",
  "projectId",
  "workspaceId",
  "threadType",
  "threadRules",
  "createdAt",
  "parentId",
  "planPath",
  "archived",
  "agentType",
  "providerSessionId",
  "branch",
  "worktreeCwd",
];

/** The previous shell when nothing the shell carries changed, else a fresh one. */
function shellOf(session: Session, previous: SessionShell | undefined): SessionShell {
  if (previous && SHELL_KEYS.every((key) => previous[key] === session[key])) return previous;
  const out = {} as Record<keyof SessionShell, unknown>;
  for (const key of SHELL_KEYS) out[key] = session[key];
  return out as SessionShell;
}

export type { Link };

/** `env|*`, `env|work` or `env|proj:<id>`: which environment an archived scope belongs to. */
const chunksOf = <T>(all: readonly T[], most: number): T[][] => Array.from({ length: Math.ceil(all.length / most) }, (_, i) => all.slice(i * most, (i + 1) * most));

/** The id of a thread's reference: one of another computer is named `<host>:<id>`. */
const threadIdOf = (ref: string): string => ref.slice(ref.lastIndexOf(":") + 1);

function scopeEnvironment(scope: string): string {
  return scope.slice(0, scope.indexOf("|"));
}

/** One environment's socket as the store holds it. */
type Attached = {
  link: Link;
  subs: Subscriptions;
  /** A remote host's transcript fetches, the shown thread first (catchUp.ts). */
  catchUp: CatchUpLane;
  detach: (() => void)[];
  listed: Promise<void> | null;
  /** Sockets this link has opened: a replay names the one it ran on (`Entry.replaying`). */
  opens: number;
  /** One set for each list read under way: the threads named since it began (`hear`). */
  reads: Set<Set<string>>;
  /** Resyncs started: only the newest drops what its list lacks. */
  resyncs: number;
};

/** What `replayShown` started on a socket: whether it replayed there, and which socket that was. */
type EarlyReplay = Promise<{ ran: boolean; socket: number }>;

type Entry = {
  session: Session;
  /** null → a draft: minted locally, not created on the server yet */
  meta: SessionMeta | null;
  /** highest persisted seq folded; drives the reconnect gap replay */
  lastSeq: number;
  latestPost?: { seq: number; line: string };
  /** The time of the row at `lastSeq`, when the fold knows it: a resume names
   *  it (`afterTs`) so a host that gave that seq to another row after a crash
   *  answers a fresh tail (`reset`). Unset, the host checks the seq alone. */
  lastTs?: number;
  nextId: number;
  loaded: boolean;
  loading: Promise<void> | null;
  /** The first load's phase, mirrored on `session.load`. */
  load: LoadState;
  /** A tab opened on the id alone, its meta still being asked for
   *  (`provisional`): never a draft to create, filled whole by the meta. */
  provisional?: boolean;
  /** An archived thread here only because something named it: read by its id and in no list (`metasNamed`), until its
   *  archive is listed, its host speaks of it or it is opened. */
  named?: boolean;
  /** Someone asked for the transcript (a pane, a prefetch): a load that
   *  could not start or failed is retried until it lands or the entry leaves
   *  the mounted set. */
  wanted: boolean;
  /** Flips a load still waiting to `slow`. */
  slowTimer: ReturnType<typeof setTimeout> | null;
  /** The next try of a failed load. */
  retryTimer: ReturnType<typeof setTimeout> | null;
  /** The next resume is a cold open: a tail, with history behind it. */
  coldOpen: boolean;
  /** A page reached this entry during the current load. A load that ends
   *  without one tries again: it never reads as a thread with no rows. */
  answered: boolean;
  /** Pushes held back while a history fetch is in flight; they fold after
   *  it so a live row never lands ahead of the older rows it follows. */
  held: EventRow[] | null;
  /** Held since the host's `resync` push, before the replay's own hold: the replay runs through it. */
  resyncHold?: boolean;
  /** The socket whose pushes `held` holds: a replay on a newer socket drops them (its own page brings what is real). */
  heldOn?: number;
  /** Its last replay failed: the hold stays until a replay of it succeeds, whatever else releases holds. */
  heldFailed?: boolean;
  /** A `resync` came while a replay held its rows: the rows held from this index on came after it, and wait for a
   *  second replay, from the cursor, that brings the rows the host shed before them. */
  resyncAt?: number;
  /** A held transcript whose replay failed tries again on the load retry's delay (`retryHeld`). */
  heldRetry?: { timer: ReturnType<typeof setTimeout>; attempt: number } | null;
  heldAttempts?: number;
  /** Its replay met the host's own refusal: no retry asks again until a replay of it works. */
  heldRefused?: boolean;
  /** Times this entry was unloaded: a fold that yielded across one stops (its rows are no longer this fold's). */
  unloads?: number;
  /** The replay of its gap on its way, and the socket it runs on: one on a newer socket waits it out. */
  replaying?: { socket: number; run: Promise<unknown> } | null;
  /** The socket (`socketOf`) a replay last finished on: that socket's open list replays it no second time. */
  caughtUp?: number;
  /** The part of the log before the tail that painted first: the rows
   *  before `beforeSeq` are still to come, and every row folded since the
   *  tail landed waits in `since` so the refold includes it. */
  head: Head | null;
  /** Remote profile: a jump far into the log opened a window there (`openWindow`), and the rows between it and the
   *  tail are still on the host. */
  hole?: Hole | null;
  /** Remote profile: the persisted rows folded so far, oldest first, so an
   *  older page can refold the log in front of them; null on a local socket.
   *  Only a transcript with a head or a hole needs them: with neither, the array
   *  stays empty, as a busy thread's rows would otherwise double its blocks.
   *  With a hole they are the tail's, below it; the window's are the hole's. */
  rows: EventRow[] | null;
};

/**
 * The rows a window into a long log skipped (remote profile). The window's
 * blocks sit above the gap block, the tail's below it, and the rows with
 * `after < seq < before` are still on the host: `loadLater` brings them
 * forward and, when the last arrives, refolds the whole log once, exactly.
 */
type Hole = {
  /** The window's last row. */
  after: number;
  /** The tail's first row. */
  before: number;
  /** The window's rows, oldest first (an older page lands in front of them). */
  rows: EventRow[];
  /** The later page on its way, if one is. */
  page: Promise<boolean> | null;
  /** The last run for later pages met an ask that failed. */
  failed?: boolean;
};

type Head = {
  beforeSeq: number;
  since: EventRow[];
  /** A preview replaces its first slot so interleaved calls keep their order. */
  previews: Map<string, number>;
  fetching: boolean;
  waiters: (() => void)[];
  /** Remote profile: the older page on its way, if one is. */
  page: Promise<boolean> | null;
  /** The last run for older pages met an ask that failed: what arrived before it is in, the rest is still on the host. */
  failed?: boolean;
};

type EventsResult = EventRow[] | EventsPage;

/** A first load whose fetch never handed this transcript a page: retried, never a failure. */
const UNANSWERED = new Error("no answer yet");

/** One shape for both profiles: a local socket answers the rows and the
 *  renderer reads the head off their seqs; a remote one says itself. */
/** A first load asks for this many newest transcript blocks (prompts, tool
 *  calls, messages) — about 3–5 full screens, fitting inside one 128 KiB
 *  remote frame with no part splitting and reading ~6x faster from SQLite.
 *  Rows, not turns: an agent thread packs tens of thousands of events into
 *  two turns. Older rows load on scroll (remote) or once first paint settles
 *  (local). */
export const COLD_OPEN_TAIL_ROWS = 60;
/** Pages followed after a resume whose page says more rows come after it
 *  (the remote pager caps a page). The server answers the second request
 *  whole or as a fresh tail, so one is the norm; the bound is a guard. */
const MORE_AFTER_PAGES = 8;
/** The longest a pressed thread stays on screen with no pane showing it
 *  (`pressOnScreen`): the open waits OPEN_WAIT_MS at most before its tab
 *  lands, so a press past this was dropped. */
const PRESS_HOLD_MS = 5_000;
/** How long one slice of a page's fold may hold the main thread. */
export const FOLD_SLICE_MS = 8;
/** One macrotask: the window paints and takes input before the fold goes on. */
const yieldToWindow = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
/** A hidden page (a minimized window, a background tab) runs no animation frames. */
const pageHidden = (): boolean => typeof document !== "undefined" && document.visibilityState === "hidden";
/** Host pages a jump to a search hit asks at most before it gives up: each
 *  is cut at HISTORY_PAGE_BYTES (512 KiB), so at most 64 MiB, and 38,400
 *  rows at full pages, the longest thread he keeps (38,000 rows). */
export const JUMP_PAGES = 128;
/** Rows a window holds below its jump's row, so the row lands with what followed it on screen. */
export const WINDOW_BELOW = 150;
/** The one gap block of a windowed transcript: the window's blocks above it, the tail's below. */
export const GAP_BLOCK: Block = { id: "gap", role: "gap", text: "" };
/**
 * Whether a run of older pages has gathered enough to fold: at least the
 * rows already loaded, as each run refolds them all; and when the run after
 * this one would reach the first row anyway (fewer remain on the host than
 * the log will hold), it goes on to the top now. So every run before the
 * last folds no more than half the log at the top, and the climb folds at
 * most twice its rows.
 */
export function olderRunDone(loaded: number, gathered: number, remaining: number): boolean {
  return gathered >= loaded && remaining >= loaded + gathered;
}
/** Rows folded per slice while the head of a long log folds in the background. */
const HEAD_CHUNK = 2000;
/** Rows per `session.events` call while a long head loads: the server reads
 *  one slice per call instead of a 40k-row log in one `.all()`. */
const HEAD_FETCH = 4000;
/** A transcript whose tab left the warm set is dropped after this long. */
const UNLOAD_MS = 3000;
/** Transcripts kept loaded after their pane left, the most recently shown
 *  first: still subscribed, so a switch back paints at once and is current
 *  (a reconnect replays their gap like a mounted pane's). From the Mac a
 *  box thread's first load is a round trip of about 200 ms. */
export const KEEP_RECENT = 6;
/** Folded rows the recently shown transcripts may hold between them: past it, the oldest departed go first. */
export const RECENT_ROW_BUDGET = 20_000;
/** Rows fetched whole for their bodies that stay cached (remote profile). */
const ROW_BODY_CACHE = 200;
/** Transcript loads in one window above this many report a burst line. */
const BURST_WINDOW_MS = 10_000;
const BURST_LIMIT = 20;

const OPEN_STATUSES = new Set(["starting", "running", "waiting"]);
const READY_TIMEOUT_MS = 10_000;
/** The wait before a name whose ask failed on a socket that stayed up is asked for once more. */
const NAMES_AGAIN_MS = 3_000;
/** The rest between two asks for names to one host: ten a second at most, however fast he scrolls. */
const NAMES_REST_MS = 100;
/** How long the boot prune waits for a host's list before taking what the
 *  launch mirror had for it (CLAUDE.md "Launch: the rail paints from the
 *  launch mirror"). */
export const BOOT_SETTLE_MS = 2_000;

const loadingState = (since = Date.now()): LoadState => ({ phase: "loading", since, attempt: 0 });

/** The error as the pane's line shows it: short, no method names. */
/** The host's refusal of an id it shows no row for (`session.events`):
 *  the thread is gone from that host, never a thread with no rows. */
function isUnknownSession(e: unknown): boolean {
  return /\bunknown session\b/.test(e instanceof Error ? e.message : String(e));
}

function shortError(e: unknown): string {
  if (e instanceof TimeoutError) return "timed out";
  const message = e instanceof Error ? e.message : String(e);
  return message.length > 60 ? `${message.slice(0, 59)}…` : message;
}

export function isOpenStatus(status: SessionMeta["status"]): boolean {
  return OPEN_STATUSES.has(status);
}

export function asHarness(provider: string): HarnessId {
  return (HARNESSES as string[]).includes(provider) ? (provider as HarnessId) : "claude";
}

/** The picker id for a native model id; synthesized until the catalog lands. */
export function pickerModelId(harness: HarnessId, nativeId: string): string {
  const resolved = resolveModel(harness, nativeId);
  return resolved.harness === harness && (resolved.nativeId ?? "") === nativeId
    ? resolved.id
    : `${harness}:${nativeId}`;
}

/** A fresh Session for a server meta (no transcript yet). */
export function sessionFromMeta(meta: SessionMeta): Session {
  const harness = asHarness(meta.provider);
  const base: Session = {
    id: meta.id,
    environmentId: meta.environmentId,
    harness,
    model: pickerModelId(harness, meta.model),
    modelSettings: {},
    runtimeMode: modeForPolicy(meta.permission),
    title: meta.title,
    cwd: meta.cwd,
    projectId: meta.projectId,
    workspaceId: meta.workspaceId,
    blocks: [],
    busy: isOpenStatus(meta.status),
  };
  return applyMeta(base, null, meta);
}

/** Merge what changed between two metas into a session; local fields stay. */
export function applyMeta(
  session: Session,
  prev: SessionMeta | null,
  meta: SessionMeta,
): Session {
  const changed = <K extends keyof SessionMeta>(key: K): boolean =>
    !prev || prev[key] !== meta[key];
  let next = session;
  const set = (patch: Partial<Session>): void => {
    next = { ...next, ...patch };
  };
  if (changed("provider") || changed("model")) {
    const harness = asHarness(meta.provider);
    set({ harness, model: pickerModelId(harness, meta.model) });
  }
  if (changed("reasoning") || changed("fast") || changed("ultrafast") || changed("context1m")) {
    set({
      modelSettings: {
        ...next.modelSettings,
        ...(changed("reasoning") ? { effort: meta.reasoning } : {}),
        ...(changed("fast") ? { fast: String(meta.fast) } : {}),
        ...(changed("ultrafast") ? { ultrafast: String(meta.ultrafast) } : {}),
        ...(changed("context1m") ? { context: meta.context1m ? "1m" : "200k" } : {}),
      },
    });
  }
  if (changed("permission")) set({ runtimeMode: modeForPolicy(meta.permission) });
  if (changed("title")) set({ title: meta.title });
  if (changed("cwd")) set({ cwd: meta.cwd });
  if (changed("projectId")) set({ projectId: meta.projectId });
  if (changed("workspaceId")) set({ workspaceId: meta.workspaceId });
  if (changed("nativeId")) {
    set({ providerSessionId: meta.nativeId ?? undefined });
  }
  // A settle ends the click's clock (sentAt) with the turn.
  if (changed("status")) set({ busy: isOpenStatus(meta.status), ...(isOpenStatus(meta.status) ? {} : { sentAt: undefined }) });
  if (meta.context && (!prev || prev.context !== meta.context)) {
    set({
      context: {
        used: meta.context.tokens,
        ...(meta.context.window ? { window: meta.context.window } : {}),
      },
    });
  }
  return applyThreadMeta(next, prev, meta);
}

/** The thread-level fields (type, plan, activity, tasks…) a meta carries.
 *  Also applied when a draft is adopted, since the server minted them. */
export function applyThreadMeta(
  session: Session,
  prev: SessionMeta | null,
  meta: SessionMeta,
): Session {
  const changed = <K extends keyof SessionMeta>(key: K): boolean =>
    !prev || prev[key] !== meta[key];
  let next = session;
  const set = (patch: Partial<Session>): void => {
    next = { ...next, ...patch };
  };
  if (changed("threadType")) set({ threadType: meta.threadType });
  if (changed("planPath")) set({ planPath: meta.planPath });
  if (changed("planCompletedAt")) set({ planCompletedAt: meta.planCompletedAt ?? null });
  if (changed("implementationId")) set({ implementationId: meta.implementationId ?? null });
  if (changed("planThreadId")) set({ planThreadId: meta.planThreadId ?? null });
  if (changed("masterId")) set({ masterId: meta.masterId ?? null });
  if (changed("isMaster")) set({ isMaster: !!meta.isMaster });
  if (changed("after")) set({ after: meta.after ?? null });
  if (changed("parentId")) set({ parentId: meta.parentId });
  if (changed("scope")) set({ scope: meta.scope === "work" ? "work" : undefined });
  if (changed("agentType")) set({ agentType: meta.agentType });
  if (changed("status")) set({ status: meta.status });
  if (changed("archived")) set({ archived: meta.archived });
  if (changed("busySince")) set({ busySince: meta.busySince });
  if (changed("pausedAt")) set({ pausedAt: meta.pausedAt });
  if (changed("frozenActiveElapsed")) set({ frozenActiveElapsed: meta.frozenActiveElapsed });
  if (changed("treeCanContinue")) set({ treeCanContinue: meta.treeCanContinue });
  if (!prev || (prev.failure?.summary ?? null) !== (meta.failure?.summary ?? null)) set({ failure: meta.failure ?? null });
  if (changed("treeHasLiveWork")) set({ treeHasLiveWork: meta.treeHasLiveWork });
  if (changed("treeHasPaused")) set({ treeHasPaused: meta.treeHasPaused });
  if (changed("treeFrozenActiveElapsed")) set({ treeFrozenActiveElapsed: meta.treeFrozenActiveElapsed });
  if (changed("activity")) set({ activity: meta.activity ?? null });
  if (changed("statusDetail")) set({ statusDetail: meta.statusDetail ?? null });
  if (changed("activityKind")) set({ activityKind: meta.activityKind ?? null });
  if (!prev || JSON.stringify(prev.background ?? null) !== JSON.stringify(meta.background ?? null))
    set({ background: meta.background ?? null });
  if (!prev || JSON.stringify(prev.busyWith ?? null) !== JSON.stringify(meta.busyWith ?? null)) set({ busyWith: meta.busyWith ?? null });
  if (!prev || !sameTasks(prev.tasks, meta.tasks)) set({ tasks: meta.tasks ?? null });
  if (!prev || !sameGoal(prev.goal, meta.goal)) set({ goal: meta.goal ?? null });
  return next;
}

function sameTasks(a: SessionMeta["tasks"], b: SessionMeta["tasks"]): boolean {
  if (!a || !b) return !a && !b;
  return a.done === b.done && a.total === b.total && (a.current ?? null) === (b.current ?? null);
}

function sameGoal(a: SessionMeta["goal"], b: SessionMeta["goal"]): boolean {
  if (!a || !b) return !a && !b;
  return a.condition === b.condition && a.iterations === b.iterations && a.setAt === b.setAt;
}

/**
 * The meta's reading wins over the fold's. The server keeps `context`
 * events out of the log, so all the fold ever sees is a compaction's
 * post-token count — the number a relaunch used to show as the level
 * (4.4K on a thread that had long since refilled). The meta carries the
 * last real reading, persisted on the row; the fold's only fills a
 * thread that has none.
 */
function contextAfterFold(
  current: ContextUsage | undefined,
  folded: ContextUsage | undefined,
): { context?: ContextUsage } {
  const context = current ?? folded;
  return context ? { context } : {};
}

/** The blocks a live row folds into: with a window open, the tail's alone, so a turn that ends below the gap
 *  stamps no turn or call of the window's (`withWindow` puts the window back in front). */
function tailBlocks(entry: Entry): Block[] {
  const blocks = entry.session.blocks;
  if (!entry.hole) return blocks;
  const gap = blocks.indexOf(GAP_BLOCK);
  return gap < 0 ? blocks : blocks.slice(gap + 1);
}

function withWindow(entry: Entry, tail: Block[]): Block[] {
  const blocks = entry.session.blocks;
  if (!entry.hole) return tail;
  const gap = blocks.indexOf(GAP_BLOCK);
  return gap < 0 ? tail : [...blocks.slice(0, gap + 1), ...tail];
}

function foldStateOf(entry: Entry): FoldState {
  return {
    blocks: tailBlocks(entry),
    busy: !!entry.session.busy,
    context: entry.session.context,
    lastSeq: entry.lastSeq,
    nextId: entry.nextId,
    thread: entry.session.thread ?? emptyThread(),
  };
}

class SessionStore {
  private entries = new Map<string, Entry>();
  private openOrder: string[] = [];
  private queues = new Map<string, QueuedMessage[]>();
  private listeners = new Set<() => void>();
  private metaListeners = new Set<(changes: MetaChanges) => void>();
  private metaChildren = new Map<string, string[]>();
  /** A master's batch threads (roots that name it), by the master's id: what `mountedClosure` keeps with a mounted master. */
  private masterThreads = new Map<string, Set<string>>();
  private entryOrder = new Map<string, number>();
  private nextEntryOrder = 0;
  private changedMetaIds = new Set<string>();
  private affectedMetaIds = new Set<string>();
  private eventListeners = new Set<(sessionId: string, row: EventRow, session: Session) => void>();
  private addedListeners = new Set<(meta: SessionMeta) => void>();
  private openListeners = new Set<(meta: SessionMeta) => void>();
  private liveEdits = new Map<string, Record<string, LiveEditState>>();
  private liveEditListeners = new Set<LiveEditListener>();
  private queueListeners = new Set<() => void>();
  private reconnectedListeners = new Set<(environmentId: string) => void>();
  private readyDone = false;
  private idleWaiters = new Map<string, Set<() => void>>();
  private snapshot: Session[] = [];
  private ids: readonly string[] = NO_IDS;
  private shells: SessionShell[] = [];
  /** The sessions `shells` were made from, one for one: the open ones as of the last flush, so a closed tab's goes with it. */
  private shelled: Session[] = [];
  private pendingApprovals: ReadonlyMap<string, ApprovalToastNotice> = new Map();
  private approvalListeners = new Set<() => void>();
  private version = 0;
  private pushed = { session: 0, event: 0, liveEdit: 0 };
  /** `metas()` as of the last meta change; the metas hooks' stable snapshot. */
  private metasSnapshot: SessionMeta[] | null = null;
  private namedSnapshot: SessionMeta[] | null = null;
  private metaPending = false;
  private attached = new Map<string, Attached>();
  private offRegistry: (() => void) | null = null;
  private listed: Promise<void> | null = null;
  /** Which environment `listed` belongs to: the primary's list wins. */
  private listedBy: string | null = null;
  /** Environments whose first list on the current socket has landed. */
  private listedDone = new Set<string>();
  /** Environments that have answered a list this run: a draft on one the
   *  host did not claim is a new thread, not a transcript on its way. */
  private listedOk = new Set<string>();
  /** Environments hydrated from the launch mirror this boot, and the ids
   *  still unconfirmed by the host (a resync confirms or drops them). */
  private mirrored = new Map<string, Set<string>>();
  /** Where each host's list stands (`session.changes` head), the cursor the
   *  launch mirror saves and the next resync resumes from. */
  private cursors = new Map<string, MirrorCursor>();
  /** Woken whenever a host settles (its list lands, or the mirror paints it). */
  private settleWaiters = new Set<() => void>();
  private opened: Promise<void> = Promise.resolve();
  private markOpen: () => void = () => {};

  /** The registry, for the freshness word: data is fresh once the first
   *  list on a replacement session has landed. */
  private registryRef: {
    markFresh?(environmentId: string, fresh: boolean): void;
    retry?(environmentId: string): void;
    statusOf?(environmentId: string): { lastHello: { environmentId: string } | null };
    primaryEnvironmentId?: string;
  } | null = null;

  private shownSource: () => string | null = () => null;
  private offShown: (() => void) | null = null;
  /** Threads a mounted view draws (useSessionById), counted per view. */
  private drawn = new Map<string, number>();

  /** Whether a thread is on screen: the focused pane's, or one a mounted
   *  view draws in front of the person at any depth (a master's child, a
   *  subagent, a docked chat). Its fetches never wait behind another
   *  transcript's catch-up. */
  private onScreen(id: string): boolean {
    return id === this.shownSource() || this.drawn.has(id);
  }

  /** What a key's dial to `environmentId` asks its host to push after the hello (src/shared/resumeAsk.ts): the
   *  focused pane's thread when it is loaded there, from the cursor its replay would ask from. A cold open (no
   *  cursor) asks after the hello as before. */
  resumeHint(environmentId: string): ResumeAsk | null {
    const id = this.shownSource();
    const entry = id ? this.entries.get(id) : undefined;
    if (!entry?.loaded || entry.load.phase !== "loaded" || entry.meta?.environmentId !== environmentId || entry.lastSeq <= 0) return null;
    return entry.lastTs === undefined ? { sessionId: entry.session.id, afterSeq: entry.lastSeq } : { sessionId: entry.session.id, afterSeq: entry.lastSeq, afterTs: entry.lastTs };
  }

  private promoteShown(): void {
    for (const attached of this.attached.values()) attached.catchUp.promoteShown();
  }

  /** The thread the window's focused pane shows (FocusSignal.shown). */
  followShown(source: { shown(): string | null; onChange(listener: () => void): () => void }): void {
    this.offShown?.();
    this.shownSource = () => source.shown();
    this.offShown = source.onChange(() => {
      // The pressed thread's pane is up: the pane speaks for it from here.
      if (this.press && this.press.id === source.shown()) this.endPress();
      this.promoteShown();
    });
  }

  /** The thread he pressed to open, on screen before its pane mounts (`pressOnScreen`). */
  private press: { id: string; undo: () => void; timer: ReturnType<typeof setTimeout> } | null = null;

  /**
   * He pressed a thread to open it (App's onSelectHistorySession): it is on
   * screen for the catch-up lane from the click, so its fetch goes in front
   * of a background one even while the open's hold keeps the pane from
   * mounting. It ends when the focused pane shows it, when he presses
   * another (his latest choice), or PRESS_HOLD_MS after the click for an
   * open that was dropped; by then the fetch has left or the pane speaks.
   */
  pressOnScreen(id: string): void {
    this.endPress();
    const undo = this.drawOnScreen(id);
    const timer = setTimeout(() => this.endPress(), PRESS_HOLD_MS);
    this.press = { id, undo, timer };
  }

  private endPress(): void {
    const press = this.press;
    if (!press) return;
    this.press = null;
    clearTimeout(press.timer);
    press.undo();
  }

  /**
   * A mounted view draws `id` in front of the person (useSessionById): until
   * the undo, it is on screen for the catch-up lane. Focus, the host's
   * `session.focus` and the read mark stay the pane's (FocusSignal).
   */
  drawOnScreen(id: string): () => void {
    this.drawn.set(id, (this.drawn.get(id) ?? 0) + 1);
    this.promoteShown();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const left = (this.drawn.get(id) ?? 1) - 1;
      if (left > 0) this.drawn.set(id, left);
      else this.drawn.delete(id);
    };
  }

  /** Follow the registry: every environment's link attaches as it is added
   *  and its data goes when the environment is removed. */
  connect(registry: {
    onLink(listener: (link: Link, event: "added" | "removed") => void): () => void;
    markFresh?(environmentId: string, fresh: boolean): void;
    retry?(environmentId: string): void;
    statusOf?(environmentId: string): { lastHello: { environmentId: string } | null };
    primaryEnvironmentId?: string;
    setResumeHint?(hint: ((environmentId: string) => ResumeAsk | null) | null): void;
  }): void {
    this.offRegistry?.();
    this.registryRef = registry;
    registry.setResumeHint?.((environmentId) => this.resumeHint(environmentId));
    this.offRegistry = registry.onLink((link, event) => {
      if (event === "added") this.attach(link);
      else this.detach(link.environmentId, true);
    });
  }

  /** Attach one environment's link; safe to call again with the same link. */
  attach(link: Link): void {
    const current = this.attached.get(link.environmentId);
    if (current?.link === link) return;
    if (current) this.detach(link.environmentId, false);
    if (this.attached.size === 0) {
      this.opened = new Promise<void>((resolve) => {
        this.markOpen = resolve;
      });
    }
    const subs = new Subscriptions(link);
    const catchUp = new CatchUpLane({ shown: (id) => this.onScreen(id), bytesIn: () => link.bytesIn ?? 0 });
    const entry: Attached = { link, subs, catchUp, detach: [], listed: null, opens: 0, reads: new Set(), resyncs: 0 };
    const list = (): void => {
      entry.opens += 1;
      // Transcripts asked for while the host was away load now, beside the list.
      this.kickWanted(link.environmentId);
      // The hello named the host: the thread on screen replays its gap now, beside the list, not after it.
      const early = this.replayShown(link.environmentId);
      entry.listed = this.resync(link, early)
        .then(() => this.registryRef?.markFresh?.(link.environmentId, true))
        .catch(() => undefined)
        .then(() => {
          this.readyDone = true;
          this.listedDone.add(link.environmentId);
          this.noteSettled();
        });
      // Boot waits on the primary environment's first list (this machine's
      // server); a mirrored remote host registered ahead of it never stands in.
      const primary = this.registryRef?.primaryEnvironmentId;
      if (!this.listed || (link.environmentId === primary && this.listedBy !== primary)) {
        this.listed = entry.listed;
        this.listedBy = link.environmentId;
      }
      this.markOpen();
    };
    // First among the open's listeners: the shown thread's resume is the new socket's first ask, ahead of the
    // focus, the catalog and the workspaces.
    entry.detach = [link.onPush((push) => this.onPush(push, link.environmentId)), link.onOpen(list, { first: true })];
    this.attached.set(link.environmentId, entry);
    if (link.connected) list();
  }

  /** The environment is gone for good: its sessions leave the store. */
  detach(environmentId: string, forgetCache = false): void {
    const entry = this.attached.get(environmentId);
    if (!entry) return;
    for (const off of entry.detach) off();
    entry.subs.dispose();
    this.attached.delete(environmentId);
    this.listedDone.delete(environmentId);
    this.listedOk.delete(environmentId);
    this.mirrored.delete(environmentId);
    this.cursors.delete(environmentId);
    for (const [id, e] of [...this.entries]) {
      if (e.meta ? e.meta.environmentId === environmentId : e.session.environmentId === environmentId) this.drop(id, forgetCache);
    }
    if (forgetCache) transcriptTailCache.forgetHost(environmentId);
    this.bump();
    this.bumpMeta();
  }

  /** The environments attached, in attach order. */
  environmentIds(): string[] {
    return [...this.attached.keys()];
  }

  /** The link a session's requests ride on. */
  linkFor(sessionId: string): Link | undefined {
    const environmentId = this.environmentOf(sessionId);
    return environmentId ? this.attached.get(environmentId)?.link : undefined;
  }

  environmentOf(sessionId: string): string | undefined {
    const entry = this.entries.get(sessionId);
    if (!entry) return undefined;
    return entry.meta?.environmentId ?? entry.session.environmentId;
  }

  /** The attached environment a host's own id names: `local` for this
   *  machine's server (whose hello carries its real id), a saved host by its
   *  id. Undefined when no attached environment is that host. */
  attachedEnvironmentFor(hostId: string): string | undefined {
    if (this.attached.has(hostId)) return hostId;
    for (const id of this.attached.keys()) {
      if (this.registryRef?.statusOf?.(id).lastHello?.environmentId === hostId) return id;
    }
    return undefined;
  }

  /** The host id an attached environment answers as (the inverse of attachedEnvironmentFor). */
  hostIdOf(environmentId: string): string {
    return this.registryRef?.statusOf?.(environmentId).lastHello?.environmentId ?? environmentId;
  }

  linkOfEnvironment(environmentId: string): Link | undefined {
    return this.attached.get(environmentId)?.link;
  }

  private linkOf(entry: Entry): Link | undefined {
    return this.attached.get(entry.meta?.environmentId ?? entry.session.environmentId)?.link;
  }

  private subsOf(entry: Entry): Subscriptions | undefined {
    return this.attached.get(entry.meta?.environmentId ?? entry.session.environmentId)?.subs;
  }

  private anyLink(): Link | undefined {
    for (const a of this.attached.values()) if (a.link.connected) return a.link;
    return this.attached.values().next().value?.link;
  }

  /** Test seam. */
  reset(): void {
    this.offRegistry?.();
    this.offRegistry = null;
    this.offShown?.();
    this.offShown = null;
    this.shownSource = () => null;
    this.endPress();
    this.drawn.clear();
    for (const a of this.attached.values()) {
      for (const off of a.detach) off();
      a.subs.dispose();
    }
    this.attached.clear();
    this.opened = Promise.resolve();
    for (const entry of this.entries.values()) {
      this.settleHead(entry);
      this.stopTimers(entry);
    }
    this.entries.clear();
    this.draftRules.clear();
    this.metaChildren.clear();
    this.masterThreads.clear();
    this.entryOrder.clear();
    this.nextEntryOrder = 0;
    this.changedMetaIds.clear();
    this.namedSnapshot = null;
    this.affectedMetaIds.clear();
    this.metasSnapshot = null;
    this.openOrder = [];
    this.queues.clear();
    this.liveEdits.clear();
    this.reconnectedListeners.clear();
    this.listed = null;
    this.listedBy = null;
    this.listedDone.clear();
    this.listedOk.clear();
    this.mirrored.clear();
    this.cursors.clear();
    this.settleWaiters.clear();
    this.readyDone = false;
    this.archivedScopes.clear();
    this.archivedLoads.clear();
    this.idBatches.clear();
    this.idTurns.clear();
    this.idLoads.clear();
    this.idsAnswered.clear();
    this.idsOld.clear();
    this.askedAgain.clear();
    this.wanted.clear();
    this.wantedOnce.clear();
    this.mounted = null;
    this.apart.clear();
    this.apartOwners.clear();
    this.recent = [];
    this.rowBodies.clear();
    this.rowBodyLoads.clear();
    this.warmingTail.clear();
    this.warmedMarkdownSeq.clear();
    transcriptTailCache.clear();
    if (this.unloadTimer) clearTimeout(this.unloadTimer);
    this.unloadTimer = null;
    this.burst = { since: 0, byWhy: new Map(), reported: false };
    this.bump();
  }

  // ── reads ──────────────────────────────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Listeners of one session, by id, and the session object they last heard. */
  private sessionListeners = new Map<string, { listeners: Set<() => void>; heard: Session | undefined }>();

  /**
   * Hear a flush only when `get(id)` is another object than the one last
   * heard: a pane of one thread sits out every other thread's push, stream
   * and meta (the store's flush calls `subscribe`'s listeners all at once).
   */
  subscribeSession = (id: string, listener: () => void): (() => void) => {
    let group = this.sessionListeners.get(id);
    if (!group) this.sessionListeners.set(id, (group = { listeners: new Set(), heard: this.entries.get(id)?.session }));
    const held = group;
    held.listeners.add(listener);
    return () => {
      held.listeners.delete(listener);
      if (held.listeners.size === 0 && this.sessionListeners.get(id) === held) this.sessionListeners.delete(id);
    };
  };

  /** The open sessions, in the order App last set. Stable until a change. */
  getSnapshot = (): Session[] => this.currentSnapshot();

  /** Open session ids in order. Same array until a session opens, closes or moves. */
  getIds = (): readonly string[] => this.ids;

  /** Open sessions' shells in order. Same array until a shell field changes. */
  getShells = (): SessionShell[] => this.shells;

  getPendingApprovals = (): ReadonlyMap<string, ApprovalToastNotice> => this.pendingApprovals;

  subscribePendingApprovals = (listener: () => void): (() => void) => {
    this.approvalListeners.add(listener);
    return () => this.approvalListeners.delete(listener);
  };

  /** Fires when an environment's socket opens/reconnects (used by transcript pagers to retry dropped older/later pages). */
  onEnvironmentReconnected(listener: (environmentId: string) => void): () => void {
    this.reconnectedListeners.add(listener);
    return () => {
      this.reconnectedListeners.delete(listener);
    };
  }

  /** Fires once per meta flush, with the changed ids and both ancestor chains (not per event). */
  onMetaChange(listener: (changes: MetaChanges) => void): () => void {
    this.metaListeners.add(listener);
    return () => {
      this.metaListeners.delete(listener);
    };
  }

  /** Fires after each event row folds, with the session as it now reads. */
  onEvent(listener: (sessionId: string, row: EventRow, session: Session) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  /** Fires for a top-level session the server created after boot (a plan
   *  handoff, a model's app_start_thread) — the cue to open a tab for it. */
  onSessionAdded(listener: (meta: SessionMeta) => void): () => void {
    this.addedListeners.add(listener);
    return () => {
      this.addedListeners.delete(listener);
    };
  }

  /** Fires when something asks for a known session to come forward (an
   *  appshot's target). Unlike `onSessionAdded`, this is the user's ask. */
  onOpenRequested(listener: (meta: SessionMeta) => void): () => void {
    this.openListeners.add(listener);
    return () => {
      this.openListeners.delete(listener);
    };
  }

  /** Fires when any session's live edits change, with what the push said. */
  onLiveEdit(listener: LiveEditListener): () => void {
    this.liveEditListeners.add(listener);
    return () => {
      this.liveEditListeners.delete(listener);
    };
  }

  /** Files this session changed on disk during the current run, by path. */
  liveEditsOf(id: string): Record<string, LiveEditState> {
    return this.liveEdits.get(id) ?? NO_EDITS;
  }

  get(id: string): Session | undefined {
    return this.entries.get(id)?.session;
  }

  /** A posted status is an event, not a block. Limit it to the cold page even on a warm thread. */
  statusLineOf(session: Session): string | undefined {
    const entry = this.entries.get(session.id);
    const post = entry?.latestPost;
    if (!entry || !post || entry.lastSeq - post.seq >= COLD_OPEN_TAIL_ROWS) return;
    return post.line || undefined;
  }

  metaOf(id: string): SessionMeta | null {
    const entry = this.entries.get(id);
    if (!entry && id) unaskedNames.note(id, this.metaOf);
    return entry?.meta ?? null;
  }

  /** `metaOf` for the store's own reads, which name nothing on screen. */
  private held(id: string): SessionMeta | null {
    return this.entries.get(id)?.meta ?? null;
  }

  /** The thread as the lists hold it, null for one here by its name alone: what a reader that goes by a change's `ids` reads. */
  listedMetaOf(id: string): SessionMeta | null {
    const entry = this.entries.get(id);
    return entry && !entry.named ? entry.meta : null;
  }

  /** Direct children in store order, including archived parents and agents. */
  childrenOf = (id: string): SessionMeta[] => (this.metaChildren.get(id) ?? NO_IDS).flatMap((child) => this.listedMetaOf(child) ?? []);

  /** A master's batch threads this window holds, none for any other thread. */
  threadsOf(masterId: string): SessionMeta[] {
    return [...(this.masterThreads.get(masterId) ?? NO_IDS)].flatMap((id) => this.listedMetaOf(id) ?? []);
  }

  /** The id itself, then its parent chain; a missing parent still names an ancestor. */
  ancestorsOf(id: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (let at: string | null | undefined = id; at && !seen.has(at); at = this.held(at)?.parentId) {
      seen.add(at);
      out.push(at);
    }
    return out;
  }

  private indexMeta(id: string, next: SessionMeta | null): void {
    this.changedMetaIds.add(id);
    this.namedSnapshot = null;
    for (const ancestor of this.ancestorsOf(id)) this.affectedMetaIds.add(ancestor);
    const was = this.held(id);
    const masterWas = was?.masterId && !was.parentId ? was.masterId : undefined;
    const masterNow = next?.masterId && !next.parentId ? next.masterId : undefined;
    if (masterWas !== masterNow) {
      if (masterWas) {
        const threads = this.masterThreads.get(masterWas);
        threads?.delete(id);
        if (threads?.size === 0) this.masterThreads.delete(masterWas);
      }
      if (masterNow) {
        const threads = this.masterThreads.get(masterNow);
        if (threads) threads.add(id);
        else this.masterThreads.set(masterNow, new Set([id]));
      }
    }
    const previous = was?.parentId;
    if (previous !== next?.parentId) {
      if (previous) {
        const siblings = this.metaChildren.get(previous)!;
        const remaining = siblings.filter((child) => child !== id);
        if (remaining.length) this.metaChildren.set(previous, remaining);
        else this.metaChildren.delete(previous);
      }
      if (next?.parentId) {
        const siblings = this.metaChildren.get(next.parentId) ?? [];
        const order = this.entryOrder.get(id)!;
        const before = siblings.findIndex((child) => this.entryOrder.get(child)! > order);
        if (before < 0) siblings.push(id);
        else siblings.splice(before, 0, id);
        this.metaChildren.set(next.parentId, siblings);
      }
    }
    if (next?.parentId) {
      for (const ancestor of this.ancestorsOf(next.parentId)) this.affectedMetaIds.add(ancestor);
    }
  }

  /** Cumulative `session` and `event` pushes and live-edit items received; the stall recorder and the soak difference them. */
  pushCounts(): { session: number; event: number; liveEdit: number } {
    return { session: this.pushed.session, event: this.pushed.event, liveEdit: this.pushed.liveEdit };
  }

  /** Dev facade only (`__app.feed`, lib/appFacade.ts): a synthetic push takes
   *  the exact path a server frame takes. An injected session exists nowhere
   *  but here, so a draft it adopts counts as loaded and nothing is fetched. */
  injectPush(push: ServerPush, environmentId: string): void {
    const draft = push.push === "session" && this.entries.get(push.session.id)?.meta === null;
    this.onPush(push, environmentId);
    if (!draft) return;
    const entry = this.entries.get(push.session.id);
    if (entry) this.finishLoad(entry);
  }

  /** Every server-known meta (drafts excluded), less those here by their name alone (`metasNamed`). The same array until
   *  one of these changes. */
  metas(): SessionMeta[] {
    if (this.metasSnapshot) return this.metasSnapshot;
    const out: SessionMeta[] = [];
    for (const entry of this.entries.values()) if (entry.meta && !entry.named) out.push(entry.meta);
    return (this.metasSnapshot = out);
  }

  /** `metas()` and the archived threads that something named, a new array whenever one of them all changes: for who looks
   *  a thread up by its id in it, or keeps by it what was read by id. No count, list or rule over every thread reads it. */
  metasNamed(): SessionMeta[] {
    return (this.namedSnapshot ??= [...this.entries.values()].flatMap((entry) => entry.meta ?? []));
  }

  isDraft(id: string): boolean {
    const entry = this.entries.get(id);
    return !entry || entry.meta === null;
  }

  isOpen(id: string): boolean {
    return this.openOrder.includes(id);
  }

  /**
   * The session a send goes into, opened if it was not. A chat shown with no tab of its own (a dock, a board's
   * pane) leaves the open set while it idles, and every write of a send maps over the open set: a send into one
   * the store still holds opens it again in place of going nowhere.
   */
  openForSend(id: string): Session | undefined {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    if (!this.openOrder.includes(id)) this.mutate((prev) => [...prev, entry.session]);
    return entry.session;
  }

  queueOf(id: string): QueuedMessage[] {
    return this.queues.get(id) ?? NO_QUEUE;
  }

  /** Fires when any session's queue changes. */
  onQueueChange(listener: () => void): () => void {
    this.queueListeners.add(listener);
    return () => {
      this.queueListeners.delete(listener);
    };
  }

  /** Replace a session's queue view: a `queue.list` reply or an optimistic
   *  reorder. The next `queue` push overwrites it. */
  setQueue(id: string, items: QueuedMessage[]): void {
    this.queues.set(id, items);
    for (const l of this.queueListeners) l();
  }

  /** Resolves when the session's turn has settled (busy false). */
  waitIdle(id: string): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry || !entry.session.busy) return Promise.resolve();
    return new Promise((resolve) => {
      let set = this.idleWaiters.get(id);
      if (!set) {
        set = new Set();
        this.idleWaiters.set(id, set);
      }
      set.add(resolve);
    });
  }

  // ── server sync ────────────────────────────────────────────────────

  /** Archived scopes already fetched: `proj:<id>` for one project's archived
   *  threads (the header's shelf), `*` for all of them (search, a deep
   *  link). Threads asked for by id are `idsAnswered`'s. The default list carries only unarchived sessions, so the
   *  thousands of archived metas never ride the boot frame. */
  private archivedScopes = new Set<string>();
  private archivedLoads = new Map<string, Promise<void>>();

  private archivedParams(scope: string): Record<string, unknown> {
    const what = scope.slice(scope.indexOf("|") + 1);
    if (what === "*") return { archived: true };
    // An older host drops the unknown key and answers every archived thread: more than asked, never less.
    if (what === "work") return { archived: true, scope: "work" };
    return { archived: true, projectId: what.slice(5) };
  }

  private isRemote(entry: Entry): boolean {
    return this.linkOf(entry)?.profile === "remote";
  }

  /** `session.list`, whole. A local socket answers the array; a remote one
   *  a page at a time (working threads first), each merged as it lands so
   *  the shell paints from the first page while the rest walk in. */
  private async fetchList(
    link: Link,
    params: Record<string, unknown> | undefined,
    heard: ReadonlySet<string>,
    options?: LinkRequestOptions,
  ): Promise<{ metas: SessionMeta[]; paged: boolean }> {
    const environmentId = link.environmentId;
    const all: SessionMeta[] = [];
    const archived = params?.archived === true;
    let cursor: string | null = null;
    for (;;) {
      const result: WireSessionMeta[] | SessionPage = await link.request<WireSessionMeta[] | SessionPage>(
        "session.list",
        cursor ? { ...(params ?? {}), cursor } : params,
        options,
      );
      if (Array.isArray(result)) return { metas: result.map((meta) => ({ ...meta, environmentId })), paged: false };
      let changed = false;
      for (const wire of result.sessions ?? []) {
        const meta: SessionMeta = { ...wire, environmentId };
        all.push(meta);
        if (!heard.has(meta.id) && this.mergeMeta(meta, !!params?.ids)) changed = true;
      }
      if (!archived) this.bumpMeta();
      // An answer that changes nothing tells nobody.
      else if (changed) this.bumpMetaSoon();
      cursor = result.cursor;
      if (!cursor) return { metas: all, paged: true };
    }
  }

  /** Runs one read of a host's list. The host's threads go on moving under it (one that starts working jumps ahead of
   *  the page cursor, onto no page), so `heard` gathers each thread named while it runs: that word is the newer one,
   *  and the list neither overwrites it, brings back what it removed nor drops what it showed. */
  private async readList<T>(attached: Attached, read: (heard: ReadonlySet<string>) => Promise<T>): Promise<T> {
    const heard = new Set<string>();
    attached.reads.add(heard);
    try {
      return await read(heard);
    } finally {
      attached.reads.delete(heard);
    }
  }

  /** A push, or a thread made here, named these: the list reads under way on that host leave them be. */
  private hear(environmentId: string, ids: readonly string[]): void {
    for (const heard of this.attached.get(environmentId)?.reads ?? []) for (const id of ids) heard.add(id);
  }

  /** Fetch the archived metas of one project (or all) on one environment,
   *  once per socket. `retry: false` asks once: a socket that drops or a late
   *  answer ends it instead of the safe read's backoff. */
  ensureArchived(environmentId: string, projectId?: string, options?: { retry?: boolean }): Promise<void> {
    return this.ensureArchivedScope(environmentId, projectId ? `proj:${projectId}` : "*", options);
  }

  /** Fetch the archived Work threads on one environment, once per socket: a Work job's archived list and Work
   *  Chats' (work/shell/WorkColumnRows.tsx), loose threads and project threads alike, never the code threads. */
  ensureArchivedWork(environmentId: string): Promise<void> {
    return this.ensureArchivedScope(environmentId, "work");
  }

  /** Whether the archived Work threads of an environment are here (`ensureArchivedWork` answered, or every archived thread). */
  archivedWorkLoaded(environmentId: string): boolean {
    return this.archivedScopes.has(`${environmentId}|work`) || this.archivedScopes.has(`${environmentId}|*`);
  }

  private ensureArchivedScope(environmentId: string, what: string, options?: { retry?: boolean }): Promise<void> {
    const attached = this.attached.get(environmentId);
    const scope = `${environmentId}|${what}`;
    if (!attached || this.archivedScopes.has(scope) || this.archivedScopes.has(`${environmentId}|*`))
      return Promise.resolve();
    const inFlight = this.archivedLoads.get(scope);
    if (inFlight) return inFlight;
    const ask = options?.retry === undefined ? undefined : { retry: options.retry };
    const load = this.readList(attached, async (heard) => {
      const { metas, paged } = await this.fetchList(attached.link, this.archivedParams(scope), heard, ask);
      if (!paged) for (const meta of metas ?? []) if (!heard.has(meta.id)) this.mergeMeta(meta);
      this.archivedScopes.add(scope);
      this.bumpMeta();
    }).catch(() => undefined)
      .finally(() => this.archivedLoads.delete(scope));
    this.archivedLoads.set(scope, load);
    return load;
  }

  /** Threads a part on screen names, with how many parts do (`hold`), and the newest named by a caller that is none
   *  (`want`): each new host, and each new list, is asked for these alone. */
  private wanted = new Map<string, number>();
  private wantedOnce = new Set<string>();
  /** `<env>|<id>`: asked and not answered yet; answered (the thread is here, or that host has none); asked for a second
   *  time after a failed ask (`askNamesAgain`). */
  private idLoads = new Map<string, Promise<void>>();
  private idsAnswered = new Set<string>();
  /** `<env>|<id>`: rows here by an answer given before that host last listed whole (`forgetAnswered`). */
  private idsOld = new Set<string>();
  private askedAgain = new Set<string>();
  /** By host, the ids that go in its next ask, and that ask; when its last one has ended and rested (NAMES_REST_MS). */
  private idBatches = new Map<string, { ids: Set<string>; load: Promise<void> }>();
  private idTurns = new Map<string, Promise<void>>();

  /** Asks one host for a thread its live list lacks, with its family (sessions.ts `familyRows`). One ask at a time to a
   *  host: ids named meanwhile gather for the next, so a scroll through a long list is a few asks, not one a row. */
  private askIds(environmentId: string, id: string): Promise<void> {
    const key = `${environmentId}|${id}`;
    const asked = this.answeredFor(environmentId, id) ? Promise.resolve() : this.idLoads.get(key);
    if (asked) return asked;
    let batch = this.idBatches.get(environmentId);
    if (!batch) {
      const ids = new Set<string>();
      const batches = this.idBatches;
      const load = (this.idTurns.get(environmentId) ?? Promise.resolve()).then(() => {
        if (batches.get(environmentId)?.ids === ids) batches.delete(environmentId);
        return this.readIds(environmentId, [...ids]);
      });
      batch = { ids, load };
      this.idBatches.set(environmentId, batch);
      this.idTurns.set(environmentId, load.then(() => new Promise((rested) => setTimeout(rested, NAMES_REST_MS))));
    }
    batch.ids.add(id);
    this.idLoads.set(key, batch.load);
    return batch.load;
  }

  /** Reads threads by id from one host, LIST_IDS_MAX an ask, once: a dropped socket or a late answer ends it. */
  private async readIds(environmentId: string, ids: readonly string[]): Promise<void> {
    const attached = this.attached.get(environmentId);
    for (const some of chunksOf(ids, LIST_IDS_MAX)) {
      const answered = !!attached && (await this.readList(attached, async (heard) => {
        const { metas, paged } = await this.fetchList(attached.link, { archived: true, ids: some }, heard, { retry: false });
        // The names land together, once a frame: rows on screen never wait for them, nor draw once a thread.
        if (!paged) for (const meta of metas) if (!heard.has(meta.id) && this.mergeMeta(meta, true)) this.bumpMetaSoon();
        // One this host had and names no more is gone; an open pane hears that from its own read.
        const named = new Set(metas.map((meta) => meta.id));
        // Its family is answered for with it.
        for (const { id, archived } of metas) if (archived) this.answered(environmentId, id);
        for (const id of some) {
          const entry = this.entries.get(id);
          if (entry?.meta?.archived && entry.meta.environmentId === environmentId && !entry.loaded && !named.has(id) && !heard.has(id)) {
            this.drop(id);
            this.bumpMetaSoon();
            // Another host may have it: none was asked while the row was here.
            if (this.isWanted(id)) this.askEach(id);
          }
        }
      }).then(() => true, () => false));
      for (const id of some) {
        this.idLoads.delete(`${environmentId}|${id}`);
        if (answered) this.answered(environmentId, id);
      }
      if (!answered) this.askNamesAgain(environmentId, some);
    }
  }

  private answered(environmentId: string, id: string): void {
    this.idsAnswered.add(`${environmentId}|${id}`);
    this.idsOld.delete(`${environmentId}|${id}`);
  }

  /** Names whose ask failed are asked for once more a little later: a late answer leaves the socket up, and no list
   *  comes to ask again (`settleDrafts`). */
  private askNamesAgain(environmentId: string, ids: readonly string[]): void {
    const names = ids.filter((id) => this.isWanted(id) && !this.askedAgain.has(`${environmentId}|${id}`));
    if (!names.length) return;
    for (const id of names) this.askedAgain.add(`${environmentId}|${id}`);
    setTimeout(() => {
      for (const id of names) this.askWanted(environmentId, id);
    }, NAMES_AGAIN_MS);
  }

  /** A host lists whole again: what it answered by id is forgotten. A row of it stays, with no word that it is gone, but
   *  it is old: the host is asked once more when it is named, at once for those on screen (`settleDrafts`). */
  private forgetAnswered(environmentId: string): void {
    const env = `${environmentId}|`;
    for (const key of this.idsAnswered) {
      if (!key.startsWith(env)) continue;
      this.idsAnswered.delete(key);
      const meta = this.held(key.slice(env.length));
      if (meta?.archived && meta.environmentId === environmentId) this.idsOld.add(key);
    }
    for (const key of this.askedAgain) if (key.startsWith(env)) this.askedAgain.delete(key);
  }

  /** Whether the host reads `session.list`'s `ids`. */
  private takesIds(environmentId: string): boolean {
    return this.attached.get(environmentId)?.link.features?.includes("list.ids" satisfies HostFeature) ?? false;
  }

  /** Whether a host has answered for this id: asked by it, or its whole archive listed. */
  private answeredFor(environmentId: string, id: string): boolean {
    return this.archivedScopes.has(`${environmentId}|*`) || this.idsAnswered.has(`${environmentId}|${id}`);
  }

  /**
   * Something names these threads (a mention, a plan's link, a task's mark): one this window has no meta for, an
   * archived one mostly, is asked of every host that takes an id, once each. A name is never worth a whole archive, so
   * an older host is not asked, and a host still listing is asked once it has listed (`settleDrafts`): for the newest
   * LIST_IDS_MAX of these, and for all a part on screen holds (`hold`).
   */
  want(ids: readonly string[]): void {
    for (const id of ids.map(threadIdOf)) {
      if (!id || this.entries.has(id)) continue;
      this.wantedOnce.delete(id);
      this.wantedOnce.add(id);
      if (this.wantedOnce.size > LIST_IDS_MAX) this.wantedOnce.delete(this.wantedOnce.values().next().value!);
      this.askEach(id);
    }
  }

  /** `want` for a part on screen, until the call it answers. A row from before its host last listed whole is asked for
   *  too, so a name changed or gone meanwhile is put right. */
  hold(refs: readonly string[]): () => void {
    const ids = refs.map(threadIdOf).filter(Boolean);
    for (const id of ids) {
      this.wanted.set(id, (this.wanted.get(id) ?? 0) + 1);
      this.askEach(id);
    }
    return () => {
      for (const id of ids.splice(0)) {
        const left = (this.wanted.get(id) ?? 1) - 1;
        if (left) this.wanted.set(id, left);
        else this.wanted.delete(id);
      }
    };
  }

  private isWanted(id: string): boolean {
    return this.wanted.has(id) || this.wantedOnce.has(id);
  }

  private askEach(id: string): void {
    unaskedNames.asked(id);
    for (const environmentId of this.listedOk) void this.askWanted(environmentId, id);
  }

  /** The hosts of this window that have not listed their threads, and how many of them it reaches. */
  unlisted(): { reached: number; off: number } {
    const out = { reached: 0, off: 0 };
    for (const [environmentId, { link }] of this.attached) if (!this.listedOk.has(environmentId)) out[link.connected ? "reached" : "off"] += 1;
    return out;
  }

  private askWanted(environmentId: string, id: string): Promise<void> | undefined {
    if ((this.entries.has(id) && !this.idsOld.has(`${environmentId}|${id}`)) || !this.takesIds(environmentId) || !this.attached.get(environmentId)?.link.connected) return undefined;
    return this.askIds(environmentId, id);
  }

  /** `want` for a caller that waits: the thread as soon as a host names it, or null once each has answered. A host too
   *  old to take an id is asked for its whole archive (`ensureMeta`), and only when no other had it. */
  async named(id: string, hostId?: string): Promise<SessionMeta | null> {
    this.want([id]);
    const asks = [...this.listedOk].map(async (environmentId) => {
      await this.askWanted(environmentId, id);
      return this.held(id) ?? Promise.reject(new Error("not there"));
    });
    const found = await Promise.any(asks).catch(() => null);
    return found ?? ([...this.listedOk].every((environmentId) => this.takesIds(environmentId)) ? null : this.ensureMeta(id, hostId));
  }

  /** The threads a host's own answer named by their ids (a search's hits), asked of that host alone. */
  async namedBy(environmentId: string, ids: readonly string[]): Promise<void> {
    for (const id of ids) unaskedNames.asked(id);
    await Promise.all(ids.map((id) => this.askWanted(environmentId, id)));
  }

  /** Whether a thread read by its id is here, or some host was asked for it, by the id or with its whole archive
   *  (unaskedNames.ts). */
  heldOrAskedFor(ref: string): boolean {
    const id = threadIdOf(ref);
    return this.entries.has(id) || this.isWanted(id) || [...this.attached.keys()].some((environmentId) => this.answeredFor(environmentId, id) || this.idLoads.has(`${environmentId}|${id}`));
  }

  /**
   * The meta for `id`, asking the archived sets when the live lists lack it
   * (a tab or link to a thread archived since). The owning host goes first
   * when it is known (the entry's host, a launch-mirror row's, or `hostId`:
   * an `@thread:<env>:<id>` reference's), then the other hosts; only a
   * connected host is asked, once, with no retry, so a host that is down or
   * stalled never holds the open.
   */
  async ensureMeta(id: string, hostId?: string): Promise<SessionMeta | null> {
    const known = this.held(id);
    if (known) return known;
    const connected = (environmentId: string): boolean => !!this.attached.get(environmentId)?.link.connected;
    const named = hostId ?? this.environmentOf(id);
    const owner = named ? this.attachedEnvironmentFor(named) : undefined;
    if (owner && connected(owner)) {
      await this.ensureArchived(owner, undefined, { retry: false });
      const found = this.held(id);
      if (found) return found;
    }
    const rest = this.environmentIds().filter((environmentId) => environmentId !== owner && connected(environmentId));
    await Promise.all(rest.map((environmentId) => this.ensureArchived(environmentId, undefined, { retry: false })));
    return this.held(id);
  }

  /**
   * A tab for `id` before its meta has come: the entry reads `loading` (the
   * pane draws its skeleton, `slow` after SLOW_MS), knows nothing of the
   * thread but its host and where it was opened from (`here`, so the window
   * stays put), and is never a draft to create. The meta, when it lands,
   * fills it whole; `markGone` when no host knows the id.
   */
  provisional(
    id: string,
    environmentId: string,
    here?: Pick<Session, "cwd" | "projectId" | "workspaceId"> & { title?: string },
  ): Session {
    const existing = this.entries.get(id);
    if (existing) return existing.session;
    const load = loadingState();
    const session: Session = {
      ...newSession(environmentId, "claude", here?.cwd ?? "~"),
      id,
      // A saved tab's title, so its chip keeps its name until the meta lands.
      title: here?.title ?? "",
      projectId: here?.projectId ?? null,
      workspaceId: here?.workspaceId ?? null,
      loaded: false,
      load,
    };
    const entry: Entry = {
      session,
      meta: null,
      provisional: true,
      lastSeq: 0,
      nextId: 1,
      loaded: false,
      loading: null,
      load,
      wanted: false,
      slowTimer: null,
      retryTimer: null,
      coldOpen: false,
      answered: false,
      held: null,
      head: null,
      rows: null,
    };
    this.entries.set(id, entry);
    this.entryOrder.set(id, this.nextEntryOrder++);
    this.bump();
    return session;
  }

  /** Whether a host's first list has landed this run (the store's word on
   *  a missing id is worth reading only then). */
  hasListed(): boolean {
    return this.readyDone;
  }

  /** Whether `id` is a provisional entry still waiting on its meta. */
  isProvisional(id: string): boolean {
    return !!this.entries.get(id)?.provisional;
  }

  /** A provisional entry deleted on its host leaves here too, whatever the host knew. */
  forgetProvisional(id: string): void {
    if (!this.entries.get(id)?.provisional) return;
    this.drop(id);
    this.bump();
  }

  /**
   * A provisional entry resolves on its host's word, never as a draft: the
   * archived sets are asked (the owner first, then the other connected
   * hosts), a meta found fills the entry, and with none it reads `gone` only
   * once the owner has listed and answered its archived set. While the owner
   * is down the entry keeps loading (the pane says slow); its first list asks
   * again (`settleDrafts`). Its transcript loads for a person who opens it;
   * `unasked`, a saved tab nobody has looked at yet, it waits for its pane as
   * any thread not loaded does.
   */
  async resolveProvisional(id: string, unasked = false): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    // Filled already (a push, a list, an earlier ask): it only has to load.
    const owner = this.attachedEnvironmentFor(entry.session.environmentId) ?? entry.session.environmentId;
    const meta = entry.provisional ? await this.ensureMeta(id, owner) : entry.meta;
    if (meta) {
      if (!unasked || this.entries.get(id)?.wanted || this.onScreen(id)) void this.ensureLoaded(id, "load").catch(() => undefined);
      return;
    }
    if (this.listedOk.has(owner) && this.archivedScopes.has(`${owner}|*`)) this.markGone(id);
  }

  /**
   * Every host this window holds is connected, listed, and answered for this id, by the id or with its whole archive:
   * a thread none of them names, after `named` or `ensureMeta`, is gone (deleted), not merely on a host that is down.
   */
  everyHostListed(id: string): boolean {
    const ids = this.environmentIds();
    return ids.length > 0 && ids.every((e) => !!this.attached.get(e)?.link.connected && this.listedOk.has(e) && this.answeredFor(e, id));
  }

  /** No host knew a provisional entry's id: its pane says so. */
  markGone(id: string): void {
    const entry = this.entries.get(id);
    if (!entry?.provisional) return;
    this.stopTimers(entry);
    this.setLoad(entry, { phase: "gone", since: entry.load.since, attempt: 0 });
  }

  private archivedScopeLoaded(meta: SessionMeta): boolean {
    return (
      this.archivedScopes.has(`${meta.environmentId}|*`) ||
      (meta.scope === "work" && this.archivedScopes.has(`${meta.environmentId}|work`)) ||
      (!!meta.projectId && this.archivedScopes.has(`${meta.environmentId}|proj:${meta.projectId}`))
    );
  }

  // ── the launch mirror ──────────────────────────────────────────────

  /**
   * Paint from the launch mirror before any socket is up: every host's
   * summaries land as metas (stamped with the host they came from) and its
   * cursor is where the resync resumes. A mirrored row is unconfirmed until
   * the host lists: `resync` updates it in place, or drops it quietly when
   * the host no longer has it. Synchronous, so the first render has the rows.
   */
  hydrate(hosts: readonly MirrorHost[]): void {
    let any = false;
    for (const host of hosts) {
      const ids = new Set<string>();
      for (const summary of host.sessions) {
        if (typeof summary.id !== "string" || this.entries.has(summary.id)) continue;
        const meta = { ...(summary as unknown as SessionMeta), environmentId: host.environmentId };
        this.mergeMeta(meta);
        ids.add(meta.id);
        any = true;
      }
      this.mirrored.set(host.environmentId, ids);
      if (host.cursor) this.cursors.set(host.environmentId, host.cursor);
    }
    this.noteSettled();
    if (!any) return;
    this.bump();
    this.bumpMeta();
  }

  private noteSettled(): void {
    const waiters = [...this.settleWaiters];
    this.settleWaiters.clear();
    for (const wake of waiters) wake();
  }

  /** The attached environments neither listed on this socket nor painted from the mirror. */
  private unsettled(): string[] {
    return [...this.attached.keys()].filter((id) => !this.mirrored.has(id) && !this.listedDone.has(id));
  }

  /** The host's list cursor: what the launch mirror saves. Null until the
   *  host has answered `session.changes` once this boot or the mirror had one. */
  cursorOf(environmentId: string): MirrorCursor | null {
    return this.cursors.get(environmentId) ?? null;
  }

  /** The environment painted from the mirror this boot and not yet confirmed by its host. */
  isMirrored(environmentId: string): boolean {
    return this.mirrored.has(environmentId);
  }

  /** The environments whose list has landed on the current socket; the
   *  launch mirror writes only these (a mirrored host would be rewritten from itself). */
  listedEnvironmentIds(): string[] {
    return [...this.listedDone];
  }

  /**
   * The environments the rail can paint: each attached host once it has
   * listed, at once for one the mirror had rows for, else at the deadline.
   * The boot prune reads the known set from this, so a host away at boot
   * never holds it; the mirror says what threads that host had. A host
   * whose link opens inside the deadline counts once its list lands.
   */
  async settledEnvironments(timeoutMs = BOOT_SETTLE_MS): Promise<Set<string>> {
    let timedOut = false;
    const deadline = new Promise<void>((r) =>
      setTimeout(() => {
        timedOut = true;
        r();
      }, timeoutMs),
    );
    await Promise.race([this.opened, deadline]);
    while (!timedOut && this.unsettled().length > 0) {
      await Promise.race([new Promise<void>((r) => this.settleWaiters.add(r)), deadline]);
    }
    return new Set<string>([...this.mirrored.keys(), ...this.listedDone]);
  }

  /** Resolves once every attached environment has rows on screen: its
   *  list landed, or the mirror painted it. The launch-timing mark. */
  async whenPainted(): Promise<void> {
    await this.opened;
    while (this.unsettled().length > 0) {
      await new Promise<void>((r) => this.settleWaiters.add(r));
    }
  }

  /**
   * Resume one host's list from its cursor: `session.changes` answers the
   * metas that changed and the ids that left since, and the whole list is
   * never fetched. Not `resumed` when the host says `reset` (another run of
   * its server, a cursor older than its log keeps), refuses the method (an
   * older build) or has no cursor here: the caller lists whole, and the
   * `head` that came back is the new cursor once that list is whole.
   */
  private async resumeList(link: Link): Promise<{ resumed: boolean; head: MirrorCursor | null }> {
    const environmentId = link.environmentId;
    const cursor = this.cursors.get(environmentId);
    let changes: SessionChanges | null;
    try {
      changes = await link.request<SessionChanges>("session.changes", {
        afterSeq: cursor?.seq ?? 0,
        ...(cursor ? { generation: cursor.generation } : {}),
      });
    } catch {
      changes = null;
    }
    if (!changes) return { resumed: false, head: null };
    const head: MirrorCursor = { seq: changes.seq, generation: changes.generation };
    if (changes.reset || !cursor) return { resumed: false, head };
    this.cursors.set(environmentId, head);
    for (const wire of changes.sessions) this.mergeMeta({ ...wire, environmentId });
    for (const id of changes.removed) {
      const entry = this.entries.get(id);
      if (entry?.meta && entry.meta.environmentId === environmentId) this.drop(id);
    }
    this.mirrored.delete(environmentId);
    this.bumpMeta();
    return { resumed: true, head };
  }

  /** `session.list` on one environment (plus the archived scopes already
   *  loaded there), then replay any gap for the sessions whose panes are
   *  mounted. Runs once per replacement session of that environment. A
   *  host with a cursor here resumes from it instead (`resumeList`). */
  async resync(link: Link, early?: ReadonlyMap<string, EarlyReplay>): Promise<void> {
    const environmentId = link.environmentId;
    const attached = this.attached.get(environmentId);
    if (!attached) return;
    const turn = (attached.resyncs += 1);
    const { resumed, head } = await this.resumeList(link);
    if (resumed) {
      this.settleDrafts(environmentId);
      await this.replayMounted(environmentId, early);
      return;
    }
    this.forgetAnswered(environmentId);
    await this.readList(attached, async (heard) => {
      let missed = false;
      const lists = await Promise.all([
        this.fetchList(link, undefined, heard),
        ...[...this.archivedScopes]
          .filter((scope) => scopeEnvironment(scope) === environmentId)
          .map((scope) => this.fetchList(link, this.archivedParams(scope), heard).catch(() => {
            missed = true;
            return { metas: [] as SessionMeta[], paged: false };
          })),
      ]);
      const seen = new Set<string>(heard);
      for (const { metas, paged } of lists) {
        for (const meta of metas) {
          if (!meta) continue;
          seen.add(meta.id);
          if (!paged && !heard.has(meta.id)) this.mergeMeta(meta);
        }
      }
      // A newer resync reads the list too, and its socket may have missed what moved between the two: the drop is its to
      // make. No cursor is kept until then, so that one lists whole.
      if (this.attached.get(environmentId) !== attached || attached.resyncs !== turn) return;
      for (const [id, entry] of this.entries) {
        if (!entry.meta || entry.meta.environmentId !== environmentId) continue;
        // An archived meta that came by push stays until its scope is listed, and all of them when an ask for them
        // failed: no word that they are gone. No cursor is kept then, so the next resync lists whole again.
        if (!seen.has(id) && !(entry.meta.archived && (missed || !this.archivedScopeLoaded(entry.meta)))) this.drop(id);
      }
      if (head && !missed) this.cursors.set(environmentId, head);
    });
    this.mirrored.delete(environmentId);
    this.bumpMeta();
    this.settleDrafts(environmentId);
    await this.replayMounted(environmentId, early);
  }

  /** On a new socket, before the list: each loaded thread on screen replays its gap at once. Their ids, which
   *  the list's own replay (`replayMounted`) then leaves alone, so each asks once. */
  private replayShown(environmentId: string): Map<string, EarlyReplay> {
    const early = new Map<string, EarlyReplay>();
    for (const entry of this.entries.values()) {
      if (!entry.loaded || entry.load.phase !== "loaded" || entry.meta?.environmentId !== environmentId) continue;
      if (!this.onScreen(entry.session.id)) continue;
      const socket = this.socketOf(entry);
      const replay = this.replayGap(entry, "resync");
      // The inbox and the doctor wait for it (openPhase.ts), as they wait for a first load.
      holdSecondPhase(replay);
      early.set(
        entry.session.id,
        replay.then(
          (ran) => {
            this.bump();
            return { ran, socket };
          },
          () => ({ ran: false, socket }),
        ),
      );
    }
    return early;
  }

  /** After a list or a resume: the transcripts on screen replay their gap (those in `early` already are). */
  private async replayMounted(environmentId: string, early?: ReadonlyMap<string, EarlyReplay>): Promise<void> {
    // Only the transcripts on screen replay their gap; a loaded one whose
    // tab is no longer mounted is dropped and fetched again if it comes
    // back. A reconnect once replayed every transcript ever opened — 2,560
    // session.events in ninety seconds, 2.9 GB of main-process RSS; the
    // recently shown are KEEP_RECENT at most.
    const keep = this.keptLoaded();
    const replay: Entry[] = [];
    const shared: Promise<void>[] = [];
    for (const entry of this.entries.values()) {
      if (!entry.loaded || !entry.meta || entry.meta.environmentId !== environmentId) continue;
      if (early?.has(entry.meta.id)) {
        // Shared when it replayed on this same socket; run again when it did not (a failure, or held by an
        // older socket's replay that has since ended). The list's freshness waits for it either way.
        const socket = this.socketOf(entry);
        shared.push(
          early.get(entry.meta.id)!.then(({ ran, socket: on }) =>
            ran && on === socket && this.socketOf(entry) === socket ? undefined : this.replayGap(entry, "resync").then(() => undefined, () => undefined),
          ),
        );
        continue;
      }
      // An open's list (`early` given): a first load or replay that ran on this socket before the list answered
      // (a reload's shown thread) has current rows and a live subscription, so it asks no second time. A host's
      // resync push on the same socket comes with no `early` and replays them all.
      const socket = this.socketOf(entry);
      if (early && entry.replaying?.socket === socket) {
        shared.push(entry.replaying.run.then(() => undefined, () => undefined));
        continue;
      }
      if (early && entry.caughtUp === socket && entry.load.phase === "loaded") continue;
      if (!keep || keep.has(entry.meta.id)) replay.push(entry);
      // A transcript the unload refuses (a send of his pending, a load out)
      // keeps its rows, so it replays its gap like a kept one: a resync's hold
      // on it must never release past the rows the host shed. A busy one goes
      // too: its rows are stale after the cut whatever it streams, and the
      // threads only in the rail's Working list were each fetched again here.
      else if (!this.unload(entry)) replay.push(entry);
    }
    // On a remote host they take turns (catchUp.ts): the shown one, then the
    // panes on the page, then the transcripts only kept.
    const onPage = (entry: Entry): number =>
      this.onScreen(entry.session.id) ? 0 : this.mounted?.has(entry.session.id) || this.apart.has(entry.session.id) ? 1 : 2;
    replay.sort((a, b) => onPage(a) - onPage(b));
    // A pane restored from a saved layout is a loaded draft until its host
    // claims it; its first fetch is a load with a phase like any other.
    await Promise.all([
      ...shared,
      ...replay.map((entry) =>
        entry.load.phase === "loaded" ? this.replayGap(entry, "resync") : this.startLoad(entry, "resync").catch(() => undefined),
      ),
    ]);
    this.bump();
  }

  // ── the mounted set ────────────────────────────────────────────────

  /** Sessions whose panes are mounted (the warm tabs' leaves); null until
   *  the shell has said, when every loaded transcript counts as mounted. */
  private mounted: Set<string> | null = null;
  private unloadTimer: ReturnType<typeof setTimeout> | null = null;
  /** Sessions whose panes left the mounted set, the latest first, at most KEEP_RECENT. */
  private recent: string[] = [];

  /** The shell tells the store which sessions have panes on the page; a
   *  transcript outside that set (and its subagents, which the pane's
   *  board shows) unloads after a grace period. */
  setMounted(ids: Iterable<string>): void {
    const before = this.mounted;
    const now = new Set(ids);
    this.mounted = now;
    const left = before ? [...before].filter((id) => !now.has(id)) : [];
    // The same panes again (a tab change that moved none) with the unload already on its way: nothing to
    // rearm, and the pass keeps its time.
    if (before && left.length === 0 && before.size === now.size && this.unloadTimer) return;
    this.leave(left, now);
  }

  /** Sessions shown outside every pane (a Work dock's chat): mounted as a pane's are while shown. */
  private apart = new Set<string>();
  private apartOwners = new Map<string, Set<symbol | undefined>>();
  private apartListeners = new Set<(owner?: symbol) => void>();

  onApartChange(listener: (owner?: symbol) => void): () => void {
    this.apartListeners.add(listener);
    return () => { this.apartListeners.delete(listener); };
  }

  /**
   * A chat drawn outside every pane (a Work dock) shows `id`, or (`shown` false) let it go. While shown it is in
   * the mounted set: its transcript stays loaded and a reconnect replays its gap, as a pane's; let go, it is
   * recently shown and unloads as a pane that left does. Also what the idle sweep keeps in the open set.
   */
  showApart(id: string, shown: boolean, owner?: symbol): void {
    // Each surface can repeat its own request, but cannot release another surface's hold.
    const owners = this.apartOwners.get(id) ?? new Set<symbol | undefined>();
    if (owners.has(owner) === shown) return;
    if (shown) {
      owners.add(owner);
      this.apartOwners.set(id, owners);
      this.apart.add(id);
    } else {
      owners.delete(owner);
      if (!owners.size) {
        this.apartOwners.delete(id);
        this.apart.delete(id);
        this.leave([id], this.mounted ?? new Set());
      }
    }
    for (const listener of this.apartListeners) listener(owner);
  }

  /** Sessions held by at least one surface other than the optional caller. */
  shownApart(except?: symbol): ReadonlySet<string> {
    if (!except) return this.apart;
    const others = new Set<string>();
    for (const [id, owners] of this.apartOwners) {
      if (owners.size > 1 || !owners.has(except)) others.add(id);
    }
    return others;
  }

  /** `left` went off screen: recently shown, and the unload runs after the grace period. */
  private leave(left: string[], now: ReadonlySet<string>): void {
    const recent = [...left, ...this.recent.filter((id) => !now.has(id) && !left.includes(id))]
      .filter((id) => this.entries.has(id) && !this.apart.has(id))
      .slice(0, KEEP_RECENT);
    const same = left.length === 0 && recent.length === this.recent.length && recent.every((id, i) => id === this.recent[i]);
    this.recent = recent;
    // Nothing left and the recently shown are as they were: a pass already on its way keeps its time.
    if (same && this.unloadTimer) return;
    if (this.unloadTimer) clearTimeout(this.unloadTimer);
    this.unloadTimer = setTimeout(() => {
      this.unloadTimer = null;
      this.unloadOutsideMounted();
    }, UNLOAD_MS);
  }

  /** Mounted sessions (a dock's chat with them) plus their children (the agent boards), and a
   *  mounted master's batch threads (its board opens one in its own pane,
   *  ChildPane, so the transcript it loaded stays while the board shows). */
  private mountedClosure(): Set<string> | null {
    if (!this.mounted) return null;
    const keep = new Set([...this.mounted, ...this.apart]);
    // Walked from the kept ids through the two indexes, never over every thread: a switch costs what is on
    // the page, whatever the rail holds.
    for (const id of [...keep]) for (const thread of this.masterThreads.get(id) ?? NO_IDS) keep.add(thread);
    const walk = [...keep];
    for (let at = 0; at < walk.length; at++) {
      for (const child of this.metaChildren.get(walk[at]) ?? NO_IDS) {
        if (keep.has(child)) continue;
        keep.add(child);
        walk.push(child);
      }
    }
    return keep;
  }

  /** What stays loaded: the mounted closure and the recently shown, the
   *  latter under RECENT_ROW_BUDGET folded rows between them (a 40k-row
   *  transcript held for a switch back is the memory the budget guards). */
  private keptLoaded(): Set<string> | null {
    const keep = this.mountedClosure();
    if (!keep) return keep;
    let rows = 0;
    for (const id of this.recent) {
      const held = this.entries.get(id)?.session.blocks.length ?? 0;
      if (rows + held > RECENT_ROW_BUDGET) break;
      rows += held;
      keep.add(id);
    }
    return keep;
  }

  private unloadOutsideMounted(): void {
    const keep = this.keptLoaded();
    if (!keep) return;
    let dropped = 0;
    for (const entry of this.entries.values()) {
      if (!entry.meta || keep.has(entry.meta.id)) continue;
      if (!entry.loaded) {
        // A load nobody shows any more stops retrying.
        if (this.forgetLoad(entry)) dropped++;
        continue;
      }
      if (this.unload(entry)) dropped++;
    }
    if (dropped) this.bump();
  }

  /** Forget a transcript: blocks and seq reset, subscription released, so
   *  the next ensureLoaded fetches it afresh. One with a send still pending
   *  keeps its rows. A running one goes too (perf2 M8): outside the kept set
   *  it would fold every delta of a turn no one reads; its meta tells the
   *  rail how it runs, and a show fetches it whole. Returns whether it dropped. */
  private unload(entry: Entry): boolean {
    if (!entry.meta || entry.loading) return false;
    if (entry.session.blocks.some((b) => b.pending)) return false;
    if (this.isRemote(entry)) {
      if (entry.replaying) {
        // An unload interrupted an in-flight replay fold: drop any cached tail so reopening starts cleanly from the host tail.
        transcriptTailCache.forgetSession(entry.meta.environmentId, entry.meta.id);
      } else if (entry.rows && entry.rows.length > 0 && entry.lastSeq > 0) {
        // Save the newest rows before dropping live state so reopening this remote thread paints at once from cache.
        transcriptTailCache.put(entry.meta.environmentId, entry.meta.id, entry.rows, !!entry.head);
      }
    }
    entry.unloads = (entry.unloads ?? 0) + 1;
    entry.hole = null;
    this.settleHead(entry);
    this.subsOf(entry)?.remove(entry.meta.id);
    entry.loaded = false;
    entry.lastSeq = 0;
    entry.latestPost = undefined;
    entry.lastTs = undefined;
    entry.nextId = 1;
    entry.held = null;
    entry.resyncAt = undefined;
    entry.resyncHold = false;
    entry.rows = null;
    this.stopTimers(entry);
    entry.wanted = false;
    entry.load = loadingState();
    entry.session = { ...sessionFromMeta(entry.meta), loaded: false, load: entry.load };
    return true;
  }

  /** A first load that is not in flight and no longer wanted: its retry and
   *  slow timers stop and it reads as not started. True when it changed. */
  private forgetLoad(entry: Entry): boolean {
    if (entry.loading || (!entry.wanted && entry.load.phase === "loading")) return false;
    this.stopTimers(entry);
    entry.wanted = false;
    entry.load = loadingState();
    entry.session = { ...entry.session, load: entry.load };
    return true;
  }

  /** How many transcripts the store holds loaded (tests, the stall log). */
  loadedCount(): number {
    let n = 0;
    for (const entry of this.entries.values()) if (entry.loaded) n++;
    return n;
  }

  // ── load bursts ────────────────────────────────────────────────────

  private burst: { since: number; byWhy: Map<string, number>; reported: boolean } = {
    since: 0,
    byWhy: new Map(),
    reported: false,
  };

  /** Count a transcript fetch under its caller; past BURST_LIMIT in one
   *  window the window reports itself once through `stall.report`, naming
   *  the call sites, so the next storm says where it came from. */
  private noteLoad(why: string): void {
    const now = Date.now();
    if (now - this.burst.since > BURST_WINDOW_MS) {
      this.burst = { since: now, byWhy: new Map(), reported: false };
    }
    this.burst.byWhy.set(why, (this.burst.byWhy.get(why) ?? 0) + 1);
    let total = 0;
    for (const n of this.burst.byWhy.values()) total += n;
    if (total <= BURST_LIMIT || this.burst.reported) return;
    this.burst.reported = true;
    const parts = [...this.burst.byWhy.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${k}=${n}`)
      .join(",");
    const line = `transcript-burst ${total} loads in ${BURST_WINDOW_MS / 1000}s (${parts}) loaded=${this.loadedCount()} mounted=${this.mounted?.size ?? "?"}`;
    this.reportLine(line);
  }

  private reportLine(line: string): void {
    void this.anyLink()?.request("stall.report", { line }).catch(() => undefined);
  }

  /** The first `session.list` after the socket opens. Boot waits on it, but
   *  not forever: with the sidecar down the app still renders and the list
   *  fills in on connect. */
  ready(timeoutMs = READY_TIMEOUT_MS): Promise<void> {
    const listed = this.opened.then(() => this.listed ?? Promise.resolve());
    return Promise.race([listed, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
  }

  /** Fetch the transcript once and subscribe to its live pushes. `why`
   *  names the caller for the burst report. */
  ensureLoaded(id: string, why = "unknown"): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return Promise.resolve();
    // A hover, a tab warmed at boot or a row that quotes a thread opens nothing, so it never lists an archive.
    if (why === "pane" || why === "press") this.listOpened(entry);
    // A tab opened on the id alone keeps the ask: its load starts when the meta fills it (`mergeMeta`).
    if (!entry.meta) {
      if (entry.provisional && !entry.wanted) {
        entry.wanted = true;
        if (entry.load.phase === "loading") this.markLoading(entry, true);
      }
      return Promise.resolve();
    }
    // Loaded but held behind a gap a replay never closed: opening it replays now.
    if (entry.loaded && entry.held && entry.resyncHold) return this.replayHeld(entry);
    if (entry.loaded) return Promise.resolve();
    if (entry.loading) return entry.loading;
    return this.startLoad(entry, why);
  }

  // ── the load phase ─────────────────────────────────────────────────

  /**
   * One try at a transcript's first load, its phase on the session: loading,
   * slow past SLOW_MS, loaded on the answer, failed on an error with the
   * next try scheduled (1, 2, 4, 8, then every 15 s) on whatever socket the
   * link has then, until it loads or leaves the mounted set. A host that is
   * not connected yet keeps it loading: the load starts when the socket
   * opens (`kickWanted`), which also cuts a failed one's wait short without
   * resetting its count.
   */
  private warmingTail = new Set<string>();
  /** Last cached tail seq whose markdown was already handed to `tailRowsListener` via neighbor warming. */
  private warmedMarkdownSeq = new Map<string, number>();
  /** Optional listener invoked when a tail page or cached tail lands, used to pre-parse markdown off the main thread. */
  private tailBlocksListener: ((blocks: readonly Block[]) => void) | null = null;
  private tailRowsListener: ((rows: readonly EventRow[]) => void) | null = null;

  onTailWarm(hooks: { blocks?: (blocks: readonly Block[]) => void; rows?: (rows: readonly EventRow[]) => void }): void {
    this.tailBlocksListener = hooks.blocks ?? null;
    this.tailRowsListener = hooks.rows ?? null;
  }

  /** Fetch the newest COLD_OPEN_TAIL_ROWS of a remote thread into the local tail cache
   *  without subscribing or marking the session loaded (so live memory and D18 stay untouched). */
  async warmTailCache(id: string): Promise<boolean> {
    const entry = this.entries.get(id);
    if (!entry?.meta || entry.provisional || entry.loaded || entry.loading || entry.wanted || this.onScreen(id) || this.warmingTail.has(id)) return false;
    if (!this.isRemote(entry)) return false;
    const envId = entry.meta.environmentId;
    const cached = transcriptTailCache.getSync(envId, id);
    if (cached) {
      if (this.tailRowsListener && this.warmedMarkdownSeq.get(id) !== cached.lastSeq) {
        this.warmedMarkdownSeq.set(id, cached.lastSeq);
        this.tailRowsListener(cached.rows);
      }
      return false;
    }
    const link = this.linkOf(entry);
    if (!link?.connected) return false;
    this.warmingTail.add(id);
    const run = async (): Promise<boolean> => {
      if (this.entries.get(id) !== entry || entry.loaded || entry.loading || entry.wanted || this.onScreen(id) || transcriptTailCache.has(envId, id)) return false;
      const result = await link.request<EventsResult>("session.events", {
        sessionId: id,
        afterSeq: 0,
        tail: COLD_OPEN_TAIL_ROWS,
      });
      if (this.entries.get(id) !== entry || !entry.meta) return false;
      const page = asPage(result, true);
      if (page.rows.length === 0) return false;
      const stored = transcriptTailCache.put(envId, id, page.rows, page.moreBefore);
      const lastSeq = page.rows[page.rows.length - 1]?.seq ?? 0;
      if (lastSeq > 0) this.warmedMarkdownSeq.set(id, lastSeq);
      this.tailRowsListener?.(page.rows);
      return stored;
    };
    const lane = link.profile === "remote" ? this.attached.get(envId)?.catchUp : undefined;
    try {
      return await (lane ? lane.run(id, run) : run());
    } catch {
      return false;
    } finally {
      this.warmingTail.delete(id);
    }
  }

  /** Paint a cached tail synchronously before reconciling with the host (`startLoad`). */
  private paintFromCache(entry: Entry, cached: CachedTail): boolean {
    if (!entry.meta || entry.provisional || entry.lastSeq || entry.loaded || cached.rows.length === 0) return false;
    if (this.isRemote(entry) && !entry.rows) entry.rows = [];
    if (cached.moreBefore) {
      entry.head = { beforeSeq: cached.rows[0].seq, since: [], previews: new Map(), fetching: false, waiters: [], page: null };
    }
    const base = foldStateOf(entry);
    const builder = new FoldBuilder(base, entry.session.cwd);
    for (const row of cached.rows) {
      this.noteRow(entry, row);
      builder.add(row);
      if (entry.rows && !row.ephemeral && row.seq > 0) entry.rows.push(row);
    }
    const after = builder.state();
    if (this.landFold(entry, after, base.blocks)) {
      entry.lastTs = cached.lastTs;
      this.tailBlocksListener?.(entry.session.blocks);
      this.bump();
      return true;
    }
    return false;
  }

  private startLoad(entry: Entry, why: string): Promise<void> {
    if (entry.loading) return entry.loading;
    this.clearRetry(entry);
    // A load nobody had asked for begins now; a retry keeps when it began.
    const fresh = !entry.wanted || entry.load.phase === "loaded";
    entry.wanted = true;
    // Paint synchronously from the local tail cache for remote threads so frame 1 shows
    // real content with zero network wait, then reconcile with the host via afterSeq + afterTs.
    if (!entry.loaded && entry.lastSeq === 0 && !entry.provisional && entry.meta && this.isRemote(entry)) {
      const cached = transcriptTailCache.getSync(entry.meta.environmentId, entry.session.id);
      if (cached) this.paintFromCache(entry, cached);
    }
    const link = this.linkOf(entry);
    if (!link?.connected) {
      const down = new ConnectionLostError("not connected");
      if (entry.load.phase === "failed") this.failLoad(entry, down);
      else this.markLoading(entry, fresh);
      return Promise.reject(down);
    }
    this.markLoading(entry, fresh);
    const id = entry.session.id;
    const fail = (e: unknown): never => {
      if (this.entries.get(id) === entry) {
        // A failed first load starts over as one: a subscription left
        // live would fold pushes into the empty transcript, and the
        // retry would then ask only for what follows them.
        this.subsOf(entry)?.remove(id);
        entry.held = null;
        entry.resyncAt = undefined;
        this.resetFold(entry);
        if (entry.wanted) this.failLoad(entry, e);
      }
      throw e;
    };
    entry.answered = false;
    const tracked: Promise<void> = this.replayGap(entry, why)
      .then(() => {
        if (this.entries.get(id) !== entry) return;
        if (!entry.answered) fail(UNANSWERED);
        this.finishLoad(entry);
      }, fail)
      .finally(() => {
        if (entry.loading === tracked) entry.loading = null;
      });
    entry.loading = tracked;
    // A thread on the page is what the window waits for: the open's second phase asks once its rows are drawn
    // (openPhase.ts), or 2 s after they came if they never draw (an empty thread).
    if (this.onScreen(id) || this.mounted?.has(id)) holdSecondPhase(tracked.then(() => whenDrawn([id], 2_000)));
    return tracked;
  }

  /**
   * Resolves once each of these threads has loaded, failed or gone, or after `ms`; starts no load. A host still
   * connecting keeps a load waiting (`startLoad`), where `ensureLoaded` would have settled at once.
   */
  whenLoaded(ids: readonly string[], ms: number): Promise<void> {
    const settled = (): boolean => ids.every((id) => {
      const phase = this.entries.get(id)?.load.phase;
      return phase === undefined || phase === "loaded" || phase === "failed" || phase === "gone";
    });
    if (settled()) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        off();
        resolve();
      };
      const timer = setTimeout(done, ms);
      const off = this.subscribe(() => {
        if (settled()) done();
      });
    });
  }

  /** Loading from now (`fresh`) or still (keeping when it began), slow at SLOW_MS. */
  private markLoading(entry: Entry, fresh: boolean): void {
    if (!fresh && entry.load.phase === "loading" && entry.slowTimer) return;
    const since = fresh ? Date.now() : entry.load.since;
    const attempt = fresh ? 0 : entry.load.attempt;
    this.stopTimers(entry);
    if (fresh || entry.load.phase !== "slow") this.setLoad(entry, { phase: "loading", since, attempt });
    this.armSlow(entry);
  }

  /** A load still loading SLOW_MS from now reads slow. */
  private armSlow(entry: Entry): void {
    if (entry.slowTimer) clearTimeout(entry.slowTimer);
    entry.slowTimer = setTimeout(() => {
      entry.slowTimer = null;
      if (entry.load.phase === "loading" && this.entries.get(entry.session.id) === entry) {
        this.setLoad(entry, { ...entry.load, phase: "slow" });
      }
    }, SLOW_MS);
  }

  private finishLoad(entry: Entry): void {
    this.stopTimers(entry);
    entry.loaded = true;
    entry.wanted = false;
    // The host answered: no persisted row folded means it has none.
    entry.load = { phase: "loaded", since: entry.load.since, attempt: 0, empty: entry.lastSeq === 0 };
    entry.session = { ...entry.session, loaded: true, load: entry.load };
    this.bump();
  }

  /** Failed: a lost socket or a late answer tries again by itself; the
   *  host's own refusal waits for Retry now. */
  private failLoad(entry: Entry, e: unknown): void {
    this.stopTimers(entry);
    if (isUnknownSession(e)) {
      // Its host no longer shows it (deleted, moved, a mirror row or a tab
      // left over): the meta leaves the lists, so its rail row goes, and the
      // entry stays to say so, as one no host answered for does. A meta that
      // comes back fills it again.
      const envId = entry.meta?.environmentId ?? entry.session.environmentId;
      if (envId) transcriptTailCache.forgetSession(envId, entry.session.id);
      this.indexMeta(entry.session.id, null);
      entry.meta = null;
      entry.provisional = true;
      entry.wanted = false;
      this.metasSnapshot = null;
      this.setLoad(entry, { phase: "gone", since: entry.load.since, attempt: 0 });
      this.bumpMeta();
      return;
    }
    const attempt = entry.load.attempt + 1;
    const failed: LoadState = { phase: "failed", since: entry.load.since, attempt, error: shortError(e) };
    if (!isRetryableReadError(e) && e !== UNANSWERED) {
      this.setLoad(entry, failed);
      return;
    }
    const wait = retryDelay(attempt - 1);
    this.setLoad(entry, { ...failed, retryAt: Date.now() + wait });
    entry.retryTimer = setTimeout(() => {
      entry.retryTimer = null;
      if (this.entries.get(entry.session.id) !== entry || !entry.wanted) return;
      // Nobody shows it any more (its pane closed while it was in flight).
      if (!this.isShown(entry)) {
        if (this.forgetLoad(entry)) this.bump();
        return;
      }
      void this.startLoad(entry, "retry").catch(() => undefined);
    }, wait);
  }

  /** In the mounted set (or the shell has not said yet). */
  private isShown(entry: Entry): boolean {
    const keep = this.mountedClosure();
    return !keep || keep.has(entry.session.id);
  }

  private setLoad(entry: Entry, load: LoadState): void {
    entry.load = load;
    entry.session = { ...entry.session, load };
    this.bump();
  }

  private clearRetry(entry: Entry): void {
    if (entry.retryTimer) clearTimeout(entry.retryTimer);
    entry.retryTimer = null;
  }

  private stopTimers(entry: Entry): void {
    this.clearRetry(entry);
    if (entry.slowTimer) clearTimeout(entry.slowTimer);
    entry.slowTimer = null;
  }

  /** A host's socket opened: every transcript asked for there and not in yet tries now, and failed older/later
   *  pagers are told so any page lost to a drop retries at once. */
  private kickWanted(environmentId: string): void {
    const currentSocket = this.attached.get(environmentId)?.opens ?? 0;
    for (const entry of this.entries.values()) {
      if (entry.meta?.environmentId !== environmentId) continue;
      if (entry.head?.failed) entry.head.failed = false;
      if (entry.hole?.failed) entry.hole.failed = false;
      if (!entry.wanted || entry.loaded) continue;
      if (!entry.loading) {
        void this.startLoad(entry, "open").catch(() => undefined);
      } else if (entry.replaying && entry.replaying.socket !== currentSocket) {
        // A route swap opened the new socket before the old one closed: retry on the new socket once the stale load settles.
        const stale = entry.loading;
        void stale
          .catch(() => undefined)
          .then(() => {
            if (this.entries.get(entry.session.id) === entry && entry.wanted && !entry.loaded && !entry.loading && this.linkOf(entry)?.connected) {
              void this.startLoad(entry, "open").catch(() => undefined);
            }
          });
      }
    }
    for (const l of this.reconnectedListeners) l(environmentId);
  }

  /** The host listed: drafts it did not claim are new threads, nothing is on
   *  its way. A provisional entry it did not claim is a thread that exists
   *  somewhere (archived, moved, deleted), never a draft: it is asked after. */
  private settleDrafts(environmentId: string): void {
    this.listedOk.add(environmentId);
    for (const id of [...this.wanted.keys(), ...this.wantedOnce]) void this.askWanted(environmentId, id);
    let changed = false;
    for (const [id, entry] of this.entries) {
      if (entry.provisional) {
        if (entry.session.environmentId === environmentId && entry.load.phase !== "gone") void this.resolveProvisional(id, true);
        continue;
      }
      if (entry.meta || entry.session.environmentId !== environmentId || entry.load.phase === "loaded") continue;
      this.stopTimers(entry);
      entry.load = { phase: "loaded", since: entry.load.since, attempt: 0 };
      entry.session = { ...entry.session, load: entry.load };
      changed = true;
    }
    if (changed) this.bump();
  }

  /**
   * The pane's Retry: a failed load tries at once; one waiting its turn in
   * the catch-up lane starts now; a load still waiting on the host asks the
   * connection to check its socket (a dead one reconnects, and the load
   * fails over to its own retry).
   */
  retryLoad(id: string): void {
    const entry = this.entries.get(id);
    if (!entry || entry.load.phase === "loaded") return;
    const environmentId = entry.meta?.environmentId ?? entry.session.environmentId;
    const lane = this.attached.get(environmentId)?.catchUp;
    if (lane?.queued().includes(id)) {
      lane.promote(id);
      return;
    }
    if (entry.load.phase === "failed" && entry.meta && this.linkOf(entry)?.connected) {
      void this.startLoad(entry, "retry").catch(() => undefined);
      return;
    }
    this.registryRef?.retry?.(environmentId);
  }

  /** Loaded and every row of the log folded (no head still on its way). */
  isComplete(id: string): boolean {
    const entry = this.entries.get(id);
    return !!entry && entry.loaded && !entry.head && !entry.hole;
  }

  /** `ensureLoaded`, then wait for the head of a tail-first load: a local
   *  socket's head folds in by itself; a remote one pages it all in here. */
  async ensureComplete(id: string): Promise<void> {
    await this.ensureLoaded(id, "complete");
    const entry = this.entries.get(id);
    if (entry?.rows) {
      while (this.entries.get(id)?.head) {
        if (!(await this.loadOlder(id))) break;
      }
      while (this.entries.get(id)?.hole) {
        if (!(await this.loadLater(id)) || this.entries.get(id)?.hole?.failed) break;
      }
      return;
    }
    const head = entry?.head;
    if (head) {
      if (!head.fetching) void this.fetchHead(entry);
      await new Promise<void>((resolve) => head.waiters.push(resolve));
    }
  }

  /** The subscription set's view of one transcript: where its fold is and
   *  how a page lands. `page.reset` (D2) throws the fold away first. */
  private handlersFor(entry: Entry, socket = this.socketOf(entry)) {
    const id = entry.session.id;
    return {
      cursor: () => entry.lastSeq,
      cursorTs: () => entry.lastTs,
      shown: () => this.onScreen(id),
      begin: () => {
        // Rows held from an older socket go: a host that restarted may never have kept them, and this socket's page
        // brings whatever is real. Rows held since a resync push on this socket stay held: they fold after the page.
        if (entry.held && entry.heldOn !== socket) {
          entry.held = null;
          entry.resyncAt = undefined;
        }
        entry.held ??= [];
        entry.heldOn = socket;
        entry.resyncHold = false;
      },
      asked: () => openStamps.asked(id),
      page: async (page: EventsPage) => {
        if (this.entries.get(id) !== entry) return;
        openStamps.answered(id);
        entry.answered = true;
        const coldOpen = entry.coldOpen;
        entry.coldOpen = false;
        // A remote resume whose gap outgrew the budget comes back as a fresh
        // tail: what was folded is history the next pages bring back.
        if (page.reset) this.resetFold(entry);
        if (this.isRemote(entry) && !entry.rows) entry.rows = [];
        // Seqs are contiguous from 1, so a tail that starts later has a head.
        if ((coldOpen || page.reset) && page.moreBefore && page.rows.length > 0) {
          entry.head = { beforeSeq: page.rows[0].seq, since: [], previews: new Map(), fetching: false, waiters: [], page: null };
        }
        await this.foldSliced(entry, page.rows);
        if (this.entries.get(id) === entry && entry.meta && entry.lastSeq > 0) {
          this.tailBlocksListener?.(entry.session.blocks);
          if (this.isRemote(entry)) {
            const fromEntry = entry.rows && entry.rows.length > 0 ? entry.rows : null;
            if (fromEntry) {
              transcriptTailCache.put(entry.meta.environmentId, id, fromEntry, !!entry.head || page.moreBefore);
            } else if (page.rows.length > 0) {
              const prev = !page.reset && !coldOpen ? transcriptTailCache.getSync(entry.meta.environmentId, id) : null;
              const combined = prev ? [...prev.rows, ...page.rows.filter((r) => r.seq > prev.lastSeq)] : page.rows;
              transcriptTailCache.put(entry.meta.environmentId, id, combined, !!entry.head || page.moreBefore || !!prev?.moreBefore);
            }
          }
        }
        openStamps.folded(id);
      },
      end: (ok: boolean, error?: unknown) => {
        // A replay on an older socket never drains the hold a newer one made.
        if (entry.heldOn !== socket) return;
        // A failed read: the rows pushed meanwhile may be past rows it never brought, so they stay held, and the next
        // replay runs through the hold (`resyncHold`) and folds them after its page.
        if (!ok && entry.held) {
          entry.resyncHold = true;
          entry.heldFailed = true;
          entry.resyncAt = undefined;
          // The link's failure tries again; the host's own answer (the thread gone, the read refused) does not, as
          // a load's does not: the hold and his unechoed sends stay as they are.
          entry.heldRefused = error !== undefined && !isRetryableReadError(error);
          this.retryHeld(entry);
          return;
        }
        entry.heldFailed = false;
        entry.heldRefused = false;
        entry.heldAttempts = 0;
        const at = entry.resyncAt;
        entry.resyncAt = undefined;
        if (at !== undefined && entry.held) {
          // Rows from before the host's resync fold now; those after it stay held for a replay from the cursor, once,
          // which brings the rows the host shed between them.
          const after = entry.held.slice(at);
          const before = entry.held.slice(0, at);
          entry.held = null;
          for (const row of before) this.applyPush(entry, row);
          entry.held = after;
          entry.heldOn = socket;
          entry.resyncHold = true;
          void this.replayGap(entry, "resync").catch(() => undefined);
          return;
        }
        const held = entry.held;
        entry.held = null;
        // The fold drops whatever history already covered.
        for (const row of held ?? []) this.applyPush(entry, row);
      },
    };
  }

  /** A page's rows folded in order, giving the window back every
   *  FOLD_SLICE_MS: a 300-row tail folded in one piece held the main thread
   *  for seconds when six landed together. Pushes stay held (`begin`) until
   *  the last slice, so nothing folds between two of a page's rows. */
  private async foldSliced(entry: Entry, rows: EventRow[]): Promise<void> {
    let sliceAt = performance.now();
    const unloads = entry.unloads ?? 0;
    for (let i = 0; i < rows.length; ) {
      // One builder a slice: the thread's blocks copy once a slice, not once a row (a 1 MiB gap page
      // into a long thread was rows × blocks). Built again after each yield, from what the entry holds
      // then: his own send or a fetched body may have landed between two slices.
      const base = foldStateOf(entry);
      const builder = new FoldBuilder(base, entry.session.cwd);
      let seq = entry.lastSeq;
      let ts: number | undefined;
      for (; i < rows.length; ) {
        const row = rows[i++];
        this.noteRow(entry, row);
        builder.add(row);
        // What `foldRow` keeps of a row the fold took: a persisted row past the cursor.
        if (!row.ephemeral && row.seq > seq) {
          seq = row.seq;
          ts = row.ts;
          if (entry.head || entry.hole) entry.rows?.push(row);
        }
        if (performance.now() - sliceAt > FOLD_SLICE_MS) break;
      }
      const after = builder.state();
      if (after.lastSeq !== entry.lastSeq) entry.lastTs = ts;
      this.landFold(entry, after, base.blocks);
      if (i >= rows.length) return;
      await yieldToWindow();
      // Unloaded while it yielded (same entry, cleared): the rest would move a cursor that starts over.
      if (this.entries.get(entry.session.id) !== entry || (entry.unloads ?? 0) !== unloads) return;
      sliceAt = performance.now();
    }
  }

  /** A transcript still held from a resync push whose replay never came (the host dropped, the entry left the kept set): its rows fold now. */
  private releaseResyncHolds(environmentId: string, socket?: number): void {
    for (const entry of this.entries.values()) {
      if (!entry.resyncHold || entry.meta?.environmentId !== environmentId) continue;
      // A newer socket's hold is that socket's to release.
      if (socket !== undefined && entry.heldOn !== socket) continue;
      // Its replay failed: what it holds may be past rows it never brought, so it waits for a replay that works.
      if (entry.heldFailed) continue;
      const held = entry.held;
      entry.held = null;
      entry.resyncAt = undefined;
      entry.resyncHold = false;
      for (const row of held ?? []) this.applyPush(entry, row);
    }
  }

  /** A held transcript's replay, once more after the load retry's delay (1, 2, 4, 8, then every 15 s), on the live
   *  socket; the cursor stays behind the gap until one works. */
  private retryHeld(entry: Entry): void {
    if (entry.heldRetry || entry.heldRefused) return;
    const attempt = entry.heldAttempts ?? 0;
    entry.heldRetry = {
      attempt,
      timer: setTimeout(() => {
        entry.heldRetry = null;
        if (this.entries.get(entry.session.id) !== entry || !entry.held || !entry.resyncHold) return;
        entry.heldAttempts = attempt + 1;
        void this.replayHeld(entry);
      }, retryDelay(attempt)),
    };
  }

  /** The held transcript's replay now, through its hold. */
  private replayHeld(entry: Entry): Promise<void> {
    if (entry.heldRetry) clearTimeout(entry.heldRetry.timer);
    entry.heldRetry = null;
    return this.replayGap(entry, "resync").then(
      () => this.bump(),
      () => undefined,
    );
  }

  /** Which socket of its link a transcript's replay would run on now. */
  private socketOf(entry: Entry): number {
    return this.attached.get(entry.meta?.environmentId ?? entry.session.environmentId)?.opens ?? 0;
  }

  /** Replays a transcript's gap on the live socket. True when it ran there; false when another replay already
   *  holds it on this socket, or nothing could run. A replay still out on an older socket (a better route took
   *  over with no close between) is waited out, then this one runs: the new socket must carry the thread. */
  private async replayGap(entry: Entry, why: string): Promise<boolean> {
    const link = this.linkOf(entry);
    const subs = this.subsOf(entry);
    if (!link || !subs) {
      if (entry.resyncHold) this.releaseResyncHolds(entry.meta?.environmentId ?? "");
      return false;
    }
    const id = entry.session.id;
    const socket = this.socketOf(entry);
    if (entry.held && !entry.resyncHold) {
      const prior = entry.replaying;
      if (!prior || prior.socket === socket) return false;
      await prior.run.catch(() => undefined);
      if (this.entries.get(id) !== entry || this.socketOf(entry) !== socket || (!entry.loaded && !entry.wanted)) return false;
      if (entry.held && !entry.resyncHold) return false;
    }
    this.noteLoad(why);
    // A first load paints the last turns first; the rest folds behind them.
    // The cursor decides, never the loaded flag: a pane restored from a
    // saved layout is a loaded draft with no rows, and a resume from seq 0
    // on a remote socket answers the OLDEST page, turn one still open.
    const tailFirst = entry.lastSeq === 0 && !entry.head;
    entry.coldOpen = tailFirst;
    subs.add(id, this.handlersFor(entry));
    const askQueue = (): Promise<void> =>
      link
        .request<QueuedMessage[]>("queue.list", { sessionId: id })
        .then((items) => this.setQueue(id, items ?? []))
        .catch(() => undefined);
    const firstLoad = !entry.loaded;
    const fetch = (): Promise<unknown> =>
      tailFirst && link.profile === "remote"
        ? // On a remote cold open, let `session.events` ride the socket alone so
          // nothing shares the first RTT; refresh the queue right after the rows land.
          this.resumeThrough(entry, subs, true, true).then(() => {
            this.bump();
            void askQueue();
          })
        : Promise.all([
            // The rows paint as they land: the queue's answer never holds them back.
            this.resumeThrough(entry, subs, tailFirst, firstLoad).then(() => this.bump()),
            // The queue lives in server memory: a restart empties it, so the
            // strip refills from the list rather than keeping stale rows.
            askQueue(),
          ]);
    // Another host's transcripts take turns, the shown one first: a reconnect
    // once asked for six at once, 8 MiB deep on the socket (catchUp.ts).
    const lane = link.profile === "remote" ? this.attached.get(entry.meta?.environmentId ?? entry.session.environmentId)?.catchUp : undefined;
    // A transcript unloaded while it waited its turn has nobody to fold for.
    const run = lane ? lane.run(id, () => (subs.has(id) ? fetch() : Promise.resolve())) : fetch();
    const mine = { socket, run };
    entry.replaying = mine;
    try {
      await run;
      entry.caughtUp = socket;
    } finally {
      if (entry.replaying === mine) entry.replaying = null;
    }
    // A local socket folds the whole head behind the tail once first paint has
    // settled; a remote one pages it in on demand (loadOlder), oldest page last.
    if (entry.head && !entry.head.fetching && !entry.rows) this.scheduleHeadFetch(entry);
    return true;
  }

  /** Defer local head backfill until after the tail has painted so a 30k-row
   *  thread never storms IPC and refolds on top of first paint. In non-DOM
   *  tests (no rAF) or when `ensureComplete` asks explicitly, run at once. */
  private scheduleHeadFetch(entry: Entry): void {
    const head = entry.head;
    if (!head || head.fetching || entry.rows) return;
    if (typeof requestAnimationFrame !== "function") {
      void this.fetchHead(entry);
      return;
    }
    const id = entry.session.id;
    const go = (): void => {
      if (this.entries.get(id) !== entry || entry.head !== head || head.fetching) return;
      void this.fetchHead(entry);
    };
    void whenDrawn([id], 300).then(() => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (typeof requestIdleCallback === "function") requestIdleCallback(go, { timeout: 400 });
          else setTimeout(go, 100);
        }),
      );
    });
  }

  /** Resume, then follow a page that says rows come after it (the remote
   *  pager caps a page): the next request carries the cursor the page left,
   *  which the server answers whole or as a fresh tail (`reset`). Bounded,
   *  so a page that never stops saying so cannot hold the load open. */
  private async resumeThrough(entry: Entry, subs: Subscriptions, tailFirst: boolean, hedge = false): Promise<void> {
    const id = entry.session.id;
    let page = await subs.resume(id, { ...(tailFirst ? { tail: COLD_OPEN_TAIL_ROWS } : {}), ...(hedge ? { hedge: true } : {}) });
    for (let n = 0; page.moreAfter && page.rows.length > 0 && n < MORE_AFTER_PAGES; n++) {
      if (this.entries.get(id) !== entry) return;
      page = await subs.resume(id);
    }
  }

  /** Ask for one history page, hedging on remote links past COLD_OPEN_DEADLINE_MS so a hung/dropped page never stalls 30 s.
   *  The losing ask is aborted immediately via AbortController so it never times out at 30 s or runs background retries. */
  private askHistoryPage(link: Link, params: Record<string, unknown>): Promise<EventsResult> {
    const ask = (opts?: LinkRequestOptions): Promise<EventsResult> =>
      link.request<EventsResult>("session.events", params, opts);
    if (link.profile !== "remote") return ask();
    const firstCtrl = new AbortController();
    const hedgeCtrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, COLD_OPEN_DEADLINE_MS);
    });
    const hedge = (): Promise<EventsResult> =>
      link.connected ? ask({ retry: false, signal: hedgeCtrl.signal }) : Promise.reject(new Error("offline"));
    return firstOfTwo(ask({ signal: firstCtrl.signal }), hedge, deadline)
      .then(({ answer, second }) => {
        (second ? firstCtrl : hedgeCtrl).abort();
        return answer;
      })
      .catch((err) => {
        firstCtrl.abort();
        hedgeCtrl.abort();
        throw err;
      })
      .finally(() => {
        if (timer !== null) clearTimeout(timer);
      });
  }

  /** Drop a transcript's fold so a fresh tail can take its place; the
   *  user's own unechoed turns stay. */
  private resetFold(entry: Entry): void {
    if (!entry.meta) return;
    const pending = entry.session.blocks.filter((b) => b.pending);
    entry.hole = null;
    this.settleHead(entry);
    entry.lastSeq = 0;
    entry.latestPost = undefined;
    entry.lastTs = undefined;
    entry.nextId = 1;
    if (entry.rows) entry.rows = [];
    entry.session = { ...sessionFromMeta(entry.meta), loaded: entry.session.loaded, load: entry.load, blocks: pending };
  }

  /** Remote profile: whether rows older than the loaded ones remain on the server. */
  hasOlderHistory(id: string): boolean {
    return !!this.entries.get(id)?.head;
  }

  /** Local history arrives automatically after the first paint. Only remote entries keep rows for paging. */
  awaitingLocalHead(id: string): boolean {
    const entry = this.entries.get(id);
    return !!entry?.head && !entry.rows;
  }

  /** Remote profile: the oldest seq loaded while older rows remain on the server (a row before it is not in yet). */
  olderBefore(id: string): number | null {
    return this.entries.get(id)?.head?.beforeSeq ?? null;
  }

  /** The last run for older rows stopped on an ask that failed (the host out of reach, a dropped call): the press that asked says so, with Retry. */
  olderFailed(id: string): boolean {
    return this.entries.get(id)?.head?.failed === true;
  }

  /**
   * Remote profile: fetch older rows below what is loaded and refold the log
   * with them in front. Resolves to whether more remain. One run at a time:
   * an ask while one is out waits for it, never doubles it.
   *
   * A run is host pages asked one after another (each cut by the host at
   * HISTORY_PAGE_ROWS and HISTORY_PAGE_BYTES), folded once at its end. The
   * refold is exact and costs every loaded row (foldOlder), so a run gathers
   * at least as many rows as are loaded (`olderRunDone`): the climb to the
   * top folds about twice the rows of the log, not a refold per 300 rows.
   * `through` (a search hit's seq) runs until that row is in instead, at
   * most JUMP_PAGES pages; what came before a failed ask still folds.
   */
  loadOlder(id: string, through?: number): Promise<boolean> {
    const entry = this.entries.get(id);
    const head = entry?.head;
    if (!entry || !head) return Promise.resolve(false);
    const link = this.linkOf(entry);
    if (!entry.rows || !link) return Promise.resolve(true);
    if (head.page) return through === undefined ? head.page : head.page.then(() => this.loadOlder(id, through));
    if (entry.hole?.page) return entry.hole.page.then(() => this.loadOlder(id, through));
    if (through !== undefined && head.beforeSeq <= through) return Promise.resolve(true);
    const hole = entry.hole ?? null;
    const live = (): boolean => this.entries.get(id) === entry && entry.head === head && (entry.hole ?? null) === hole;
    head.fetching = true;
    head.failed = false;
    head.page = (async (): Promise<boolean> => {
      // Newest page first, each oldest row first.
      const pages: EventRow[][] = [];
      let gathered = 0;
      let before = head.beforeSeq;
      let top = false;
      try {
        for (let asks = 1; ; asks++) {
          const result = await this.askHistoryPage(link, {
            sessionId: id,
            afterSeq: 0,
            beforeSeq: before,
            tail: HISTORY_PAGE_ROWS,
            ...(this.onScreen(id) ? { shown: true } : {}),
          });
          if (!live() || !entry.rows) return false;
          const page = asPage(result, true);
          if (page.rows.length > 0) {
            pages.push(page.rows);
            gathered += page.rows.length;
            before = page.rows[0].seq;
          }
          if (!page.moreBefore || page.rows.length === 0) {
            top = true;
            break;
          }
          // Seqs are contiguous from 1: `before - 1` rows remain on the host.
          if (through === undefined ? olderRunDone(hole ? hole.rows.length : entry.rows.length, gathered, before - 1) : before <= through || asks >= JUMP_PAGES) break;
        }
      } catch {
        if (!live()) return false;
        // Whoever asked says so (`olderFailed`): the pages that arrived fold in below, and the next press asks from where this one stopped.
        head.failed = true;
        if (gathered === 0) {
          head.fetching = false;
          head.page = null;
          return true;
        }
      }
      if (!entry.rows) return false;
      const older: EventRow[] = [];
      for (let p = pages.length - 1; p >= 0; p--) for (const row of pages[p]) older.push(row);
      if (hole) {
        // A window is open: the older rows refold with its rows alone, and the tail below the gap stands.
        hole.rows = older.concat(hole.rows);
        const blocks = await this.foldWindow(entry, hole.rows, live);
        if (!blocks) return false;
        this.showWindow(entry, blocks);
        if (top) this.settleHead(entry);
        else {
          head.beforeSeq = before;
          head.fetching = false;
          head.page = null;
        }
        this.bump();
        return !!entry.head;
      }
      if (!(await this.refoldWhole(entry, older.concat(entry.rows), live))) return false;
      if (top) this.settleHead(entry);
      else {
        head.beforeSeq = before;
        head.fetching = false;
        head.page = null;
      }
      this.bump();
      return !!entry.head;
    })();
    return head.page;
  }

  /** Remote profile: the rows a jump's window skipped, still on the host (`after < seq < before`), or null. */
  gap(id: string): { after: number; before: number } | null {
    const hole = this.entries.get(id)?.hole;
    return hole ? { after: hole.after, before: hole.before } : null;
  }

  /** The last run for later rows stopped on an ask that failed. */
  laterFailed(id: string): boolean {
    return this.entries.get(id)?.hole?.failed === true;
  }

  /**
   * Remote profile: a jump to `seq`, far above the loaded rows, opens a
   * window there in one ask, the rows before `seq + WINDOW_BELOW` cut as an
   * older page is, folded alone above a gap block; the tail's blocks stay as
   * they are below it. The climb to the top pages in front of the window
   * (`loadOlder`) and `loadLater` fills the gap. Pushes fold into the tail
   * and the cursor stays where it was. Resolves to whether a window opened.
   */
  openWindow(id: string, seq: number): Promise<boolean> {
    const entry = this.entries.get(id);
    const head = entry?.head ?? null;
    const hole = entry?.hole ?? null;
    const link = entry && this.linkOf(entry);
    // A window already open may have climbed to the top (no head): its gap still takes a window.
    const lock = head ?? hole;
    if (!entry || !lock || !entry.rows || !link) return Promise.resolve(false);
    const busy = head?.page ?? hole?.page;
    if (busy) return busy.then(() => this.openWindow(id, seq));
    // The tail's first row: a window already open gives way to this one.
    const tailTop = hole?.before ?? head!.beforeSeq;
    // A hit just above the tail of an open window: its page joins the tail and the gap closes.
    const join = tailTop - seq <= WINDOW_BELOW;
    if (join && !hole) return Promise.resolve(false);
    const live = (): boolean => this.entries.get(id) === entry && (entry.head ?? null) === head && (entry.hole ?? null) === hole;
    if (head) {
      head.fetching = true;
      head.failed = false;
    }
    const run = (async (): Promise<boolean> => {
      let page: EventsPage | null = null;
      try {
        const beforeSeq = join ? tailTop : seq + WINDOW_BELOW;
        page = asPage(
          await this.askHistoryPage(link, {
            sessionId: id,
            afterSeq: 0,
            beforeSeq,
            tail: HISTORY_PAGE_ROWS,
            ...(this.onScreen(id) ? { shown: true } : {}),
          }),
          true,
        );
      } catch {
        if (live() && head) head.failed = true;
      }
      if (!live() || !entry.rows) return false;
      if (!page || page.rows.length === 0) {
        if (head) head.fetching = false;
        lock.page = null;
        return false;
      }
      if (join) {
        if (!(await this.refoldWhole(entry, page.rows.concat(entry.rows), live))) return false;
        entry.hole = null;
      } else {
        const next: Hole = { after: page.rows[page.rows.length - 1].seq, before: tailTop, rows: page.rows, page: null };
        const blocks = await this.foldWindow(entry, next.rows, live);
        if (!blocks) return false;
        entry.hole = next;
        this.showWindow(entry, blocks);
      }
      lock.page = null;
      if (!page.moreBefore) this.settleHead(entry);
      else if (head) {
        head.beforeSeq = page.rows[0].seq;
        head.fetching = false;
      } else entry.head = { beforeSeq: page.rows[0].seq, since: [], previews: new Map(), fetching: false, waiters: [], page: null };
      if (!entry.head && !entry.hole) entry.rows = [];
      this.bump();
      return true;
    })();
    lock.page = run.then(() => (head ? !!entry.head : !!entry.hole));
    return run;
  }

  /**
   * Remote profile: the rows of a window's gap, asked forward from the
   * window's last row; resolves to whether a gap remains. A run gathers as
   * `loadOlder`'s does (`through` runs until that row is in, at most
   * JUMP_PAGES pages), refolding the window with what came. The run that
   * brings the gap's last row refolds the whole kept log once, exactly, as
   * a climb to the top does, and the gap block goes.
   */
  loadLater(id: string, through?: number): Promise<boolean> {
    const entry = this.entries.get(id);
    const hole = entry?.hole;
    if (!entry || !hole) return Promise.resolve(false);
    const link = this.linkOf(entry);
    if (!entry.rows || !link) return Promise.resolve(true);
    if (hole.page) return through === undefined ? hole.page : hole.page.then(() => this.loadLater(id, through));
    if (entry.head?.page) return entry.head.page.then(() => this.loadLater(id, through));
    if (through !== undefined && hole.after >= through) return Promise.resolve(true);
    const live = (): boolean => this.entries.get(id) === entry && entry.hole === hole;
    hole.failed = false;
    hole.page = (async (): Promise<boolean> => {
      const later: EventRow[] = [];
      let after = hole.after;
      let closed = false;
      try {
        for (let asks = 1; ; asks++) {
          const result = await this.askHistoryPage(link, {
            sessionId: id,
            afterSeq: after,
            beforeSeq: hole.before,
            limit: HISTORY_PAGE_ROWS,
            ...(this.onScreen(id) ? { shown: true } : {}),
          });
          if (!live() || !entry.rows) return false;
          const page = asPage(result, false);
          for (const row of page.rows) later.push(row);
          if (page.rows.length > 0) after = page.rows[page.rows.length - 1].seq;
          if (!page.moreAfter || page.rows.length === 0) {
            closed = true;
            break;
          }
          if (through === undefined ? olderRunDone(hole.rows.length, later.length, hole.before - after - 1) : after >= through || asks >= JUMP_PAGES) break;
        }
      } catch {
        if (!live()) return false;
        hole.failed = true;
        if (later.length === 0) {
          hole.page = null;
          return true;
        }
      }
      if (!entry.rows) return false;
      if (!closed) {
        hole.rows = hole.rows.concat(later);
        hole.after = after;
        const blocks = await this.foldWindow(entry, hole.rows, live);
        if (!blocks) return false;
        this.showWindow(entry, blocks);
        hole.page = null;
        this.bump();
        return true;
      }
      // The gap is in: the log refolds whole, as `loadOlder` does.
      if (!(await this.refoldWhole(entry, hole.rows.concat(later, entry.rows), live))) return false;
      entry.hole = null;
      if (!entry.head) entry.rows = [];
      this.bump();
      return false;
    })();
    return hole.page;
  }

  /**
   * The kept log folded whole, exactly, as the thread's blocks (the climb to the top, a gap that closes); false
   * when the entry moved on meanwhile. `rows` becomes the array pushes append to, and `rows.length` is read each
   * step, so a push that lands mid-way folds too. One builder: each row folds once and the blocks never copy a
   * row; the window gets the thread back every FOLD_SLICE_MS.
   */
  private async refoldWhole(entry: Entry, rows: EventRow[], live: () => boolean): Promise<boolean> {
    entry.rows = rows;
    const builder = new FoldBuilder(emptyFold(), entry.session.cwd);
    let sliceAt = performance.now();
    for (let i = 0; i < rows.length; i++) {
      builder.add(rows[i]);
      if (i + 1 < rows.length && performance.now() - sliceAt > FOLD_SLICE_MS) {
        await yieldToWindow();
        if (!live()) return false;
        sliceAt = performance.now();
      }
    }
    // The person's unechoed rows meet the refolded log: an echo among
    // the rows stands for its row, the rest stay pending in their place.
    const state = reconcilePending(builder.state(), entry.session.blocks.filter((b) => b.pending));
    this.refoldCursor(entry, state.lastSeq);
    entry.nextId = Math.max(state.nextId, entry.nextId);
    entry.session = {
      ...entry.session,
      blocks: state.blocks,
      thread: state.thread,
      ...contextAfterFold(entry.session.context, state.context),
    };
    return true;
  }

  /** A window's rows folded alone, in slices, its streams ended at the gap; null when the entry moved on meanwhile. */
  private async foldWindow(entry: Entry, rows: EventRow[], live: () => boolean): Promise<Block[] | null> {
    const builder = new FoldBuilder(emptyFold(), entry.session.cwd);
    let sliceAt = performance.now();
    for (let i = 0; i < rows.length; i++) {
      builder.add(rows[i]);
      if (i + 1 < rows.length && performance.now() - sliceAt > FOLD_SLICE_MS) {
        await yieldToWindow();
        if (!live()) return null;
        sliceAt = performance.now();
      }
    }
    return sealSegment(builder.state().blocks);
  }

  /** The window's blocks over the gap block, over the tail as it stands now (pushes fold into it meanwhile). */
  private showWindow(entry: Entry, windowBlocks: Block[]): void {
    const blocks = entry.session.blocks;
    const gap = blocks.findIndex((b) => b.role === "gap");
    entry.session = { ...entry.session, blocks: [...windowBlocks, GAP_BLOCK, ...(gap < 0 ? blocks : blocks.slice(gap + 1))] };
  }

  // ── bodies off the wire (remote profile) ───────────────────────────

  /** Rows fetched whole, by `sessionId:seq`, so a block fetched once is
   *  whole again after a refold without another round trip. */
  private rowBodies = new Map<string, EventRow>();
  private rowBodyLoads = new Map<string, Promise<EventRow | null>>();

  private fetchRowBody(sessionId: string, seq: number): Promise<EventRow | null> {
    const key = `${sessionId}:${seq}`;
    const cached = this.rowBodies.get(key);
    if (cached) return Promise.resolve(cached);
    const inFlight = this.rowBodyLoads.get(key);
    if (inFlight) return inFlight;
    const entry = this.entries.get(sessionId);
    const link = entry ? this.linkOf(entry) : undefined;
    if (!link) return Promise.resolve(null);
    const load = link
      .request<{ row: EventRow }>("session.rowBody", { sessionId, seq })
      .then((result) => {
        const row = result?.row ?? null;
        if (row) {
          if (this.rowBodies.size >= ROW_BODY_CACHE) {
            const oldest = this.rowBodies.keys().next().value;
            if (oldest !== undefined) this.rowBodies.delete(oldest);
          }
          this.rowBodies.set(key, row);
        }
        return row;
      })
      .catch(() => null)
      .finally(() => this.rowBodyLoads.delete(key));
    this.rowBodyLoads.set(key, load);
    return load;
  }

  private patchTool(entry: Entry, blockId: string, patch: Partial<NonNullable<Block["tool"]>>): void {
    const idx = entry.session.blocks.findIndex((b) => b.id === blockId);
    if (idx < 0) return;
    const blocks = entry.session.blocks.slice();
    const prev = blocks[idx];
    blocks[idx] = { ...prev, tool: { ...prev.tool, ...patch } };
    entry.session = { ...entry.session, blocks };
    this.bump();
  }

  /** Remote profile: fetch the rows whose bodies stayed on the server for
   *  this block and fold them over it; the block loses its `omitted` once
   *  whole, or keeps it marked failed. Safe to call again. */
  async loadRowBodies(block: Block): Promise<void> {
    const want = block.tool?.omitted;
    if (!want || want.loading) return;
    const entry = this.entries.get(want.sessionId);
    if (!entry) return;
    this.patchTool(entry, block.id, { omitted: { ...want, loading: true, failed: false } });
    const rows = await Promise.all(want.seqs.map((seq) => this.fetchRowBody(want.sessionId, seq)));
    if (this.entries.get(want.sessionId) !== entry) return;
    const full = rows.filter((r): r is EventRow => !!r).sort((a, b) => a.seq - b.seq);
    if (full.length < want.seqs.length) {
      this.patchTool(entry, block.id, { omitted: { ...want, loading: false, failed: true } });
      return;
    }
    let blocks = entry.session.blocks;
    for (const row of full) blocks = applyRowBody(blocks, entry.session.cwd, row);
    const idx = blocks.findIndex((b) => b.id === block.id);
    if (idx >= 0) {
      if (blocks === entry.session.blocks) blocks = blocks.slice();
      blocks[idx] = { ...blocks[idx], tool: { ...blocks[idx].tool, omitted: undefined } };
    }
    entry.session = { ...entry.session, blocks };
    // A refold from the kept rows folds the whole row from now on.
    for (const kept of [entry.rows, entry.hole?.rows]) {
      if (!kept) continue;
      for (const row of full) {
        const at = kept.findIndex((r) => r.seq === row.seq);
        if (at >= 0) kept[at] = row;
      }
    }
    this.bump();
  }

  /** Fetch the rows before a tail-first paint and refold the whole log
   *  from the start, in slices off the main path, then swap it in. Ids
   *  come from seqs, so the blocks the tail already showed keep theirs. */
  private async fetchHead(entry: Entry): Promise<void> {
    const head = entry.head;
    const link = this.linkOf(entry);
    if (!head || head.fetching || !link) return;
    const id = entry.session.id;
    head.fetching = true;
    const live = (): boolean => this.entries.get(id) === entry && entry.head === head;
    // One builder for the whole head: its blocks are never copied a row.
    const builder = new FoldBuilder(emptyFold(), entry.session.cwd);
    // The head arrives in slices: each call reads at most HEAD_FETCH rows
    // on the server and folds here in HEAD_CHUNK pieces with a yield
    // between, so neither process holds a 40k-row log in one breath.
    let cursor = 0;
    for (;;) {
      let rows: EventRow[];
      try {
        rows = await link.request<EventRow[]>("session.events", {
          sessionId: id,
          afterSeq: cursor,
          beforeSeq: head.beforeSeq,
          limit: HEAD_FETCH,
          ...(this.onScreen(id) ? { shown: true } : {}),
        });
      } catch {
        // The next reconnect replay tries again.
        head.fetching = false;
        return;
      }
      if (!live()) return;
      for (let i = 0; i < rows.length; i += HEAD_CHUNK) {
        if (!live()) return;
        const end = Math.min(rows.length, i + HEAD_CHUNK);
        for (let at = i; at < end; at++) builder.add(rows[at]);
        if (i + HEAD_CHUNK < rows.length) await new Promise((r) => setTimeout(r, 0));
      }
      // A page can be cut short by bytes (the host reads 4 MiB pages), not
      // only by rows: only an empty page, or one that reached the tail's
      // first row, is the end of the head.
      if (rows.length === 0) break;
      cursor = rows[rows.length - 1].seq;
      if (cursor >= head.beforeSeq - 1) break;
      await new Promise((r) => setTimeout(r, 0));
    }
    if (!live()) return;
    // Pushes that landed while the head folded are in `since`, after the tail.
    for (const row of head.since) builder.add(row);
    const state = reconcilePending(builder.state(), entry.session.blocks.filter((b) => b.pending));
    this.refoldCursor(entry, state.lastSeq);
    entry.nextId = Math.max(state.nextId, entry.nextId);
    entry.session = {
      ...entry.session,
      blocks: state.blocks,
      thread: state.thread,
      ...contextAfterFold(entry.session.context, state.context),
    };
    this.settleHead(entry);
    this.bump();
  }

  private settleHead(entry: Entry): void {
    const head = entry.head;
    if (!head) return;
    entry.head = null;
    // Nothing older is left to refold in front of them (a hole still refolds them when it closes).
    if (entry.rows && !entry.hole) entry.rows = [];
    for (const w of head.waiters) w();
  }

  private applyPush(entry: Entry, row: EventRow): void {
    if (entry.held) {
      entry.held.push(row);
      return;
    }
    if (this.foldRow(entry, row)) {
      this.bumpSoon();
      for (const l of this.eventListeners) l(row.sessionId, row, entry.session);
    }
  }

  private onPush(push: ServerPush, environmentId: string): void {
    switch (push.push) {
      case "resync": {
        const attached = this.attached.get(environmentId);
        if (attached) {
          // The host shed this socket's pushes and asks for a replay: every
          // loaded transcript holds what arrives from here, so no row folds
          // past the ones the host dropped before the replay reads the cursor.
          // The socket this resync came on: its cleanup releases only the holds that socket owns, and an older
          // socket's hold is replaced (that host may never have kept its rows).
          const socket = attached.opens;
          for (const entry of this.entries.values()) {
            if (entry.meta?.environmentId !== environmentId) continue;
            // A read on this socket already holds its rows (a replay, or a first load still waiting for its page):
            // the marker is noted, and its end replays again.
            if (entry.held && entry.heldOn === socket) {
              entry.resyncAt ??= entry.held.length;
              continue;
            }
            if (!entry.loaded) continue;
            entry.held = [];
            entry.resyncAt = undefined;
            entry.heldOn = socket;
            entry.resyncHold = true;
          }
          attached.listed = (attached.listed ?? Promise.resolve())
            .catch(() => undefined)
            .then(() => {
              if (this.attached.get(environmentId) === attached && attached.link.connected) return this.resync(attached.link);
            })
            // No release here: a hold ends only when that transcript's replay works (its `end`), never because the
            // list failed first; a newer socket's replay drops it (`heldOn`). One still held tries again later.
            .catch(() => undefined)
            .then(() => {
              for (const entry of this.entries.values())
                if (entry.meta?.environmentId === environmentId && entry.held && entry.resyncHold && entry.heldOn === socket) this.retryHeld(entry);
            });
        }
        break;
      }
      case "session": {
        this.pushed.session += 1;
        this.hear(environmentId, [push.session.id]);
        const fresh = this.entries.get(push.session.id)?.named ?? !this.entries.has(push.session.id);
        const meta: SessionMeta = { ...push.session, environmentId };
        // The same facts again tell nobody anything: no flush is scheduled.
        if (!this.mergeMeta(meta)) break;
        // The view is current at once; listeners hear once per frame, so a
        // fleet pushing many times a second costs one reconcile per frame
        // and never interrupts a render in progress.
        this.bumpSoon();
        this.bumpMetaSoon();
        if (fresh) this.noteAdded(meta);
        break;
      }
      case "sessions": {
        // A list push (a reconcile, a fleet switch) merges every row, then
        // schedules once: one snapshot, one notify, whatever the batch's size.
        const fresh: SessionMeta[] = [];
        let changed = false;
        this.hear(environmentId, push.sessions.map((session) => session.id));
        for (const session of push.sessions) {
          this.pushed.session += 1;
          const meta: SessionMeta = { ...session, environmentId };
          const isFresh = this.entries.get(meta.id)?.named ?? !this.entries.has(meta.id);
          if (this.mergeMeta(meta)) changed = true;
          if (isFresh) fresh.push(meta);
        }
        if (!changed) break;
        this.bumpSoon();
        this.bumpMetaSoon();
        for (const meta of fresh) this.noteAdded(meta);
        break;
      }
      case "events": {
        this.pushed.event += push.rows.length;
        const entry = this.entries.get(push.sessionId);
        if (entry) for (const row of push.rows) this.applyPush(entry, row);
        break;
      }
      case "live-edits":
        this.applyLiveEdits(push.items);
        break;
      case "live-edit":
        this.applyLiveEdits([push]);
        break;
      case "resume": {
        // The host pushed the page this socket's dial asked for and subscribed the socket to the thread. Its
        // replay takes the page (Subscriptions.resume): the open's replay of the shown thread already holds its
        // rows; one not under way holds them now, ahead of the live rows that follow the page, and replays.
        const entry = this.entries.get(push.sessionId);
        if (!push.page) break;
        if (!entry?.loaded || (entry.meta?.environmentId ?? entry.session.environmentId) !== environmentId) {
          this.attached.get(environmentId)?.link.request("session.unsubscribe", { sessionId: push.sessionId }).catch(() => undefined);
          break;
        }
        const socket = this.socketOf(entry);
        // Held already, or caught up on this socket (a late push after the ask its wait fell back to).
        if ((entry.held && entry.heldOn === socket) || entry.caughtUp === socket) break;
        entry.held = [];
        entry.heldOn = socket;
        entry.resyncAt = undefined;
        entry.resyncHold = true;
        if (entry.replaying?.socket !== socket) void this.replayGap(entry, "resume").then(() => this.bump(), () => undefined);
        break;
      }
      case "event": {
        this.pushed.event += 1;
        const entry = this.entries.get(push.row.sessionId);
        if (entry) this.applyPush(entry, push.row);
        break;
      }
      case "session-removed":
        // A removal speaks for the environment that sent it: the copy another
        // host holds under the same id (a thread that moved there) stays.
        this.hear(environmentId, push.sessionIds);
        for (const id of push.sessionIds) {
          const entry = this.entries.get(id);
          if (entry && (entry.meta?.environmentId ?? entry.session.environmentId) !== environmentId) continue;
          this.drop(id);
        }
        this.bumpSoon();
        this.bumpMetaSoon();
        break;
      case "session-moved":
        this.onMoved(push.sessionIds, environmentId, push.to);
        break;
      case "boot-resume":
        noteBootResume(environmentId, push.count, push.at);
        break;
      case "queue":
        this.setQueue(push.sessionId, push.items);
        this.retractHeldPending(push.sessionId, push.items);
        break;
      default:
        break;
    }
  }

  /** A live-edit push in one pass, however many items it carries: each
   *  session's map is copied once, every item written into the copy (the
   *  path's earlier adds, dels, diff and start carried), the oldest path past
   *  MAX_LIVE_EDITS evicted as each new one lands, and the listeners told
   *  once. A flood of hundreds of items once copied the whole map per item. */
  private applyLiveEdits(items: readonly LiveEditItem[]): void {
    if (items.length === 0) return;
    this.pushed.liveEdit += items.length;
    // Insertion order is the eviction order; a Map gives the oldest in O(1).
    const copies = new Map<string, Map<string, LiveEditState>>();
    for (const { sessionIds, edit } of items) {
      for (const sid of sessionIds) {
        let cur = copies.get(sid);
        if (!cur) copies.set(sid, (cur = new Map(Object.entries(this.liveEdits.get(sid) ?? NO_EDITS))));
        const prev = cur.get(edit.path);
        cur.set(edit.path, {
          path: edit.path,
          kind: edit.kind,
          adds: edit.adds ?? prev?.adds,
          dels: edit.dels ?? prev?.dels,
          diff: edit.diff ?? prev?.diff ?? null,
          bytes: edit.bytes,
          burst: edit.burst,
          state: edit.settled ? "settled" : "editing",
          startedTs: prev?.startedTs ?? edit.ts,
          ts: edit.ts,
        });
        if (!prev && cur.size > MAX_LIVE_EDITS) cur.delete(cur.keys().next().value!);
      }
    }
    for (const [sid, cur] of copies) this.liveEdits.set(sid, Object.fromEntries(cur));
    for (const l of this.liveEditListeners) l();
  }

  /** A refold of the whole kept log moved the cursor past what the fold knew:
   *  its row's time is not at hand, so the next resume checks the seq alone. */
  private refoldCursor(entry: Entry, foldedSeq: number): void {
    if (foldedSeq <= entry.lastSeq) return;
    entry.lastSeq = foldedSeq;
    entry.lastTs = undefined;
  }

  /** Cold pages, cached rows and pushes all pass here before the fold. */
  private noteRow(entry: Entry, row: EventRow): void {
    if (row.event.type === "status-update" && !row.ephemeral && row.seq > entry.lastSeq && row.seq > (entry.latestPost?.seq ?? 0)) {
      entry.latestPost = { seq: row.seq, line: row.event.line.trim() };
    }
    // While a head is on its way, keep new rows to fold after it (a call's partial rows in one slot).
    const head = entry.head;
    if (!head) return;
    if (row.ephemeral && row.event.type === "tool-call" && row.event.partial) {
      const slot = head.previews.get(row.event.callId);
      if (slot === undefined) {
        head.previews.set(row.event.callId, head.since.length);
        head.since.push(row);
      } else head.since[slot] = row;
    } else head.since.push(row);
  }

  /** A fold's answer written into the entry; false when it is the state the entry already held. */
  private landFold(entry: Entry, after: FoldState, tail: Block[]): boolean {
    if (after.blocks === tail && after.busy === !!entry.session.busy && after.lastSeq === entry.lastSeq && after.nextId === entry.nextId && after.thread === entry.session.thread && after.context === entry.session.context) {
      return false;
    }
    entry.lastSeq = after.lastSeq;
    entry.nextId = after.nextId;
    entry.session = {
      ...entry.session,
      blocks: withWindow(entry, after.blocks),
      busy: after.busy,
      thread: after.thread,
      ...contextAfterFold(entry.session.context, after.context),
    };
    return true;
  }

  private foldRow(entry: Entry, row: EventRow): boolean {
    this.noteRow(entry, row);
    const before = foldStateOf(entry);
    const after = foldEvent(before, row, entry.session.cwd);
    if (after === before) return false;
    if (entry.rows && (entry.head || entry.hole) && !row.ephemeral && row.seq >= 0) entry.rows.push(row);
    if (after.lastSeq !== entry.lastSeq) entry.lastTs = row.ts;
    entry.lastSeq = after.lastSeq;
    entry.nextId = after.nextId;
    entry.session = {
      ...entry.session,
      blocks: withWindow(entry, after.blocks),
      busy: after.busy,
      thread: after.thread,
      ...contextAfterFold(entry.session.context, after.context),
    };
    return true;
  }

  /** Folds a meta in; false when it changed nothing, so the caller notifies nobody. `byName`: the answer to an ask by
   *  id. Any other word puts the thread in the lists, and none takes it out again. */
  private mergeMeta(meta: SessionMeta, byName = false): boolean {
    const entry = this.entries.get(meta.id);
    const named = byName && !!meta.archived && (entry ? !!entry.meta && !!entry.named : !this.archivedScopeLoaded(meta));
    // The same facts again (a list reconcile, a reconnect's replay): the
    // metas array and the view stay the objects they are.
    if (entry?.meta && !entry.provisional && !!entry.named === named && metaEqual(entry.meta, meta)) return false;
    if (!entry) this.entryOrder.set(meta.id, this.nextEntryOrder++);
    this.indexMeta(meta.id, meta);
    if (!named) this.metasSnapshot = null;
    if (!entry) {
      const load = loadingState();
      this.entries.set(meta.id, {
        session: { ...sessionFromMeta(meta), load },
        meta,
        named,
        lastSeq: 0,
        nextId: 1,
        loaded: false,
        loading: null,
        load,
        wanted: false,
        slowTimer: null,
        retryTimer: null,
        coldOpen: false,
        answered: false,
        held: null,
        head: null,
        rows: null,
      });
      return true;
    }
    entry.named = named;
    if (entry.provisional) {
      // A tab opened on the id alone: the meta is the whole of what it knew.
      entry.provisional = false;
      if (entry.load.phase === "gone") entry.load = loadingState();
      entry.meta = meta;
      entry.session = { ...sessionFromMeta(meta), loaded: false, load: entry.load };
      // A pane asked for it before its meta came: the load it asked for starts now, out of the merge. Left alone it
      // read slow forever, with nothing on its way and no Retry that could start it (the pane asks only on mount).
      if (entry.wanted && !entry.loading && !entry.loaded) {
        queueMicrotask(() => {
          if (this.entries.get(meta.id) === entry && entry.wanted && !entry.loading && !entry.loaded) void this.startLoad(entry, "meta").catch(() => undefined);
        });
      }
      return true;
    }
    if (!entry.meta) {
      // Draft adoption: the server echoes what the UI sent, so the local
      // view stays; only what the server adds comes across, and what the
      // draft left to the host's defaults (commands.ts `modelParams`,
      // lib/session.ts `accessParams`): the composer shows what runs.
      // A pane restored from a saved layout before its host listed it is
      // a stub too: the host that answers for it is the one it lives on.
      const local = entry.session;
      const harness = asHarness(meta.provider);
      entry.session = applyThreadMeta(
        {
          ...local,
          ...(local.modelPicked
            ? {}
            : {
                harness,
                model: pickerModelId(harness, meta.model),
                modelSettings: { ...local.modelSettings, effort: meta.reasoning, context: meta.context1m ? "1m" : "200k" },
              }),
          ...(local.accessPicked ? {} : { runtimeMode: modeForPolicy(meta.permission) }),
          environmentId: meta.environmentId,
          busy: entry.session.busy || isOpenStatus(meta.status),
          ...(meta.nativeId ? { providerSessionId: meta.nativeId } : {}),
        },
        null,
        meta,
      );
      // A stub already settled as a new thread (its host listed without it,
      // then named it: a tab whose row left the list and came back) has
      // never fetched the thread: it loads like any other, never reads as
      // empty. One still loading is loaded by the replay after the list.
      if (!entry.loading && entry.load.phase === "loaded" && entry.session.blocks.length === 0) {
        this.stopTimers(entry);
        entry.loaded = false;
        entry.wanted = false;
        entry.load = loadingState();
        entry.session = { ...entry.session, loaded: false, load: entry.load };
      }
    } else {
      // The same thread, now answered by another host (it moved there):
      // follow it before the old host's removal arrives.
      if (entry.meta.environmentId !== meta.environmentId) this.repoint(entry, entry.meta.environmentId, meta.environmentId);
      entry.session = applyMeta(entry.session, entry.meta, meta);
      // A settled session with no send in flight is not busy, whatever a
      // lost `running` push left behind.
      if (
        entry.session.busy &&
        !isOpenStatus(meta.status) &&
        !entry.session.blocks.some((b) => b.pending)
      ) {
        entry.session = { ...entry.session, busy: false, sentAt: undefined };
      }
    }
    entry.meta = meta;
    return true;
  }

  /** A thread he opens joins the lists at once, and its host's archive is listed behind it, as for any archived one. */
  private listOpened({ named, meta }: Entry): void {
    if (!named || !meta) return;
    this.mergeMeta(meta);
    this.bumpMetaSoon();
    void this.ensureArchived(meta.environmentId, undefined, { retry: false });
  }

  /** A server-minted top-level session, first seen after boot. Children
   *  render on their parent's board and archived ones are history. */
  private noteAdded(meta: SessionMeta): void {
    if (!this.readyDone || meta.parentId || meta.archived) return;
    for (const l of this.addedListeners) l(meta);
  }

  /** Ask the shell to show a session it already knows: App opens or
   *  focuses its tab. A server-made thread goes through `noteAdded`
   *  instead and opens in the background. */
  requestOpen(id: string): void {
    const meta = this.held(id);
    if (!meta) return;
    for (const l of this.openListeners) l(meta);
  }

  /** Listeners for threads that moved to another host (open tabs follow them). */
  private movedListeners = new Set<(sessionIds: string[], from: string, to: string) => void>();

  onSessionMoved(listener: (sessionIds: string[], from: string, to: string) => void): () => void {
    this.movedListeners.add(listener);
    return () => {
      this.movedListeners.delete(listener);
    };
  }

  /** `session-moved` from `from`: the thread and its subagents now live on
   *  host `hostId`. Entries keep their transcript and point at the new
   *  environment; a loaded one resumes there from its last seq (a move keeps
   *  every seq). A host this window does not attach leaves the entry for the
   *  removal that follows. */
  private onMoved(sessionIds: string[], from: string, hostId: string): void {
    const to = this.attachedEnvironmentFor(hostId);
    if (!to || to === from) return;
    this.hear(from, sessionIds);
    this.hear(to, sessionIds);
    const moved: string[] = [];
    for (const id of sessionIds) {
      const entry = this.entries.get(id);
      if (!entry || (entry.meta?.environmentId ?? entry.session.environmentId) !== from) continue;
      this.repoint(entry, from, to);
      moved.push(id);
    }
    if (moved.length === 0) return;
    this.metasSnapshot = null;
    this.bumpSoon();
    this.bumpMetaSoon();
    for (const l of this.movedListeners) l(moved, from, to);
  }

  private repoint(entry: Entry, from: string, to: string): void {
    const id = entry.session.id;
    this.attached.get(from)?.subs.remove(id);
    if (entry.meta) {
      const next = { ...entry.meta, environmentId: to };
      this.indexMeta(id, next);
      entry.meta = next;
      entry.named = false;
    }
    entry.session = { ...entry.session, environmentId: to };
    this.metasSnapshot = null;
    const subs = this.attached.get(to)?.subs;
    if (entry.loaded && subs) {
      subs.add(id, this.handlersFor(entry));
      const tailFirst = entry.lastSeq === 0 && !entry.head;
      entry.coldOpen = tailFirst;
      void this.resumeThrough(entry, subs, tailFirst).catch(() => undefined);
    }
  }

  private drop(id: string, forgetCache = true): void {
    this.draftRules.delete(id);
    const entry = this.entries.get(id);
    if (!entry?.named) this.metasSnapshot = null;
    if (entry?.meta) {
      if (forgetCache) transcriptTailCache.forgetSession(entry.meta.environmentId, id);
      this.indexMeta(id, null);
    }
    if (entry) {
      this.settleHead(entry);
      this.stopTimers(entry);
    }
    this.entries.delete(id);
    this.entryOrder.delete(id);
    this.queues.delete(id);
    this.liveEdits.delete(id);
    this.openOrder = this.openOrder.filter((x) => x !== id);
  }

  // ── writes ─────────────────────────────────────────────────────────

  /**
   * The `setSessions` shim. The updater sees the open sessions and returns
   * the new open set: sessions it drops close, new ones open (drafts until
   * their first send), edited ones replace their entry's view.
   */
  mutate = (updater: Session[] | ((prev: Session[]) => Session[])): void => {
    const prev = this.currentSnapshot();
    const next = typeof updater === "function" ? updater(prev) : updater;
    if (next === prev) return;
    const order: string[] = [];
    for (const session of next) {
      order.push(session.id);
      const entry = this.entries.get(session.id);
      if (!entry) {
        // A draft is a new thread once its host has listed without it; until
        // then it may be a pane restored from a saved layout whose rows are
        // on their way, so it reads as loading, never as an empty thread.
        const load: LoadState = this.listedOk.has(session.environmentId)
          ? { phase: "loaded", since: Date.now(), attempt: 0 }
          : loadingState();
        const draft: Entry = {
          session: { ...session, load },
          meta: null,
          lastSeq: 0,
          nextId: 1,
          loaded: true,
          loading: null,
          load,
          wanted: false,
          slowTimer: null,
          retryTimer: null,
          coldOpen: false,
        answered: false,
          held: null,
          head: null,
          rows: null,
        };
        this.entries.set(session.id, draft);
        this.entryOrder.set(session.id, this.nextEntryOrder++);
        if (load.phase === "loading") this.armSlow(draft);
      } else if (entry.session !== session) {
        // The load phase is the store's: an updater never sets it.
        const view = session.load === entry.load ? session : { ...session, load: entry.load };
        // A layout stub (born of newSession, so it carries no status) for a
        // thread the host has named takes the meta's fields: the stub
        // overwriting a listed master's view once hid its board, since
        // later metas patch only what changed.
        entry.session = entry.meta && view.status === undefined ? applyMeta(view, null, entry.meta) : view;
      }
      if (entry) this.listOpened(entry);
    }
    this.openOrder = order;
    this.bump();
  };

  /** A draft's own rule, kept over every re-seed: a mail chat's draft never runs on Muse (work/dock `seed`). */
  private draftRules = new Map<string, (draft: Session) => Session>();
  keepDraftRule(id: string, rule: (draft: Session) => Session): void {
    this.draftRules.set(id, rule);
  }

  /** Unsent drafts he picked no model on, set again to his Thread defaults
   *  (lib/session.ts `withNewThreadModel`), then to their own rule: run when they load or change. */
  reseedDrafts = (): void => {
    this.mutate((prev) => {
      const next = prev.map((s) => {
        if (!this.isDraft(s.id) || this.isProvisional(s.id) || s.blocks.length > 0) return s;
        const seeded = withNewThreadModel(s);
        return this.draftRules.get(s.id)?.(seeded) ?? seeded;
      });
      return next.some((s, i) => s !== prev[i]) ? next : prev;
    });
  };

  /** A thread just made on the server: adopt its meta. A session the UI
   *  created whole (a plan handoff, a started thread) counts as added, once,
   *  whether the create response or the server's push lands first.
   *  `created`: this window made it empty (a draft's first send, an empty
   *  chat), so its rows arrive as pushes from the start. Any other thread
   *  may hold rows already (the host stored its brief before answering):
   *  it loads as any thread does, and those rows fold in.
   *  `folded`: a draft's first send rode its create, so the entry is that draft even when the host's push of the new
   *  thread landed before the create's reply and gave it its meta (a mail chat's adopt step pushes it). */
  adopt(meta: SessionMeta, options: { created?: boolean; folded?: boolean } = {}): void {
    const before = this.entries.get(meta.id);
    const fresh = !before;
    const draft = !!before && (!before.meta || !!options.folded) && !before.provisional;
    this.hear(meta.environmentId, [meta.id]);
    this.mergeMeta(meta);
    const entry = this.entries.get(meta.id);
    if (entry && options.created) {
      if (entry.load.phase !== "loaded" || !entry.loaded) this.finishLoad(entry);
      const subs = this.subsOf(entry);
      if (subs && !subs.isLive(meta.id)) {
        subs.add(meta.id, this.handlersFor(entry));
        void subs.subscribe(meta.id).catch(() => undefined);
      }
    } else if (entry && draft && entry.loaded && !entry.loading) {
      // A draft whose first send rode its create (commands.ts `createDraft`) reads as loaded, his unechoed message its
      // only row: it follows the host from the first row, the message staying on screen until its echo claims it.
      void this.replayGap(entry, "adopt").catch(() => undefined);
    } else if (entry) {
      void this.ensureLoaded(meta.id, "adopt").catch(() => undefined);
    }
    this.bump();
    this.bumpMeta();
    if (fresh) this.noteAdded(meta);
  }

  /** A message this window showed as sent that the host holds in the queue instead (behind a start it owes): the queued
   *  item is its one copy, so the bubble goes. The host's own row brings it back when it really goes. */
  private retractHeldPending(id: string, items: QueuedMessage[]): void {
    const entry = this.entries.get(id);
    if (!entry || items.length === 0) return;
    let blocks = entry.session.blocks;
    for (const item of items) {
      const at = blocks.findIndex((b) => b.role === "user" && b.pending && b.text === item.text);
      if (at >= 0) blocks = [...blocks.slice(0, at), ...blocks.slice(at + 1)];
    }
    if (blocks === entry.session.blocks) return;
    entry.session = { ...entry.session, blocks };
    this.bump();
  }

  /** Show the user's message now; the echoed row claims it. */
  appendOptimisticUser(
    id: string,
    text: string,
    attachments: Attachment[] = [],
    extra?: { secondOpinion?: Block["secondOpinion"]; noteCard?: Block["noteCard"] },
    newPass?: boolean,
  ): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    // A send that starts a turn stamps the click; a steer or a queue drain
    // into a turn already open keeps that turn's clock.
    const sentAt = isTurnActive(entry.session) ? entry.session.sentAt : Date.now();
    const after = foldOptimisticUser(foldStateOf(entry), text, attachments, extra, newPass);
    entry.nextId = after.nextId;
    entry.session = { ...entry.session, blocks: withWindow(entry, after.blocks), busy: true, thread: after.thread, sentAt };
    this.bump();
  }

  /** Patch one open session in place (title, busy, …). */
  patch(id: string, patch: Partial<Session>): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.session = { ...entry.session, ...patch };
    this.bump();
  }

  private bumpMeta(): void {
    this.metaPending = false;
    const changes: MetaChanges = { ids: this.changedMetaIds, affected: this.affectedMetaIds };
    this.changedMetaIds = new Set();
    this.affectedMetaIds = new Set();
    for (const listener of this.metaListeners) listener(changes);
  }

  /** Meta listeners hear with the next flush (or the next sync bump, whichever is first). */
  private bumpMetaSoon(): void {
    this.metaPending = true;
    this.bumpSoon();
  }

  private notifyPending: number | null = null;
  /** The pending flush waits on a frame, not a timer. */
  private notifyOnFrame = false;

  /**
   * Streamed events arrive far faster than frames paint. The snapshot updates
   * now; listeners hear once per frame, so React reconciles once per frame
   * instead of once per delta. A synchronous bump() flushes it early. A
   * hidden page (a minimized window) paints no frames, so it flushes on a
   * timer: the Dock badge and the rail still hear a thread go unread.
   */
  private bumpSoon(): void {
    this.version += 1;
    // The open-session snapshot is built once, by the first read or the
    // flush, however many merges land before it: a 1,000-row list push is
    // one build, not a thousand.
    this.snapshotDirty = true;
    const onFrame = typeof requestAnimationFrame === "function" && !pageHidden();
    if (this.notifyPending != null) {
      // A frame asked for before the page hid never comes: move it to a timer.
      if (onFrame || !this.notifyOnFrame) return;
      this.cancelNotify();
    }
    const flush = () => {
      if (this.notifyPending == null) return;
      this.notifyPending = null;
      this.bump();
    };
    this.notifyOnFrame = onFrame;
    this.notifyPending = onFrame ? requestAnimationFrame(flush) : (setTimeout(flush, 0) as unknown as number);
  }

  private cancelNotify(): void {
    if (this.notifyPending == null) return;
    if (this.notifyOnFrame) cancelAnimationFrame(this.notifyPending);
    else clearTimeout(this.notifyPending);
    this.notifyPending = null;
  }

  /**
   * Recompute the id list and shells, keeping identities where nothing
   * changed. A streamed event bumps once per frame with no shell field
   * touched, so this allocates nothing on that path: a new array only
   * once a shell differs, copied from the first change on. A session that is
   * the same object holds the same shell: only a changed one's fields are read.
   */
  private refreshProjections(): void {
    const sessions = this.currentSnapshot();
    const was = this.shelled;
    this.shelled = sessions;
    const sameIds =
      sessions.length === this.ids.length && sessions.every((s, i) => s.id === this.ids[i]);
    if (!sameIds) this.ids = sessions.map((s) => s.id);
    let next: SessionShell[] | null = sessions.length === this.shells.length ? null : [];
    for (let i = 0; i < sessions.length; i++) {
      const session = sessions[i];
      const previous = this.shells[i]?.id === session.id ? this.shells[i] : undefined;
      const shell = previous && was[i] === session ? previous : shellOf(session, previous);
      if (!next && shell !== previous) next = this.shells.slice(0, i);
      if (next) next.push(shell);
    }
    if (next) this.shells = next;
    this.refreshPendingApprovals(sessions);
  }

  /** How a session's pending approval reads as a toast, from lib/approvalToast.ts, which installs it
   *  when it loads: the store keeps no transcript wording of its own, and importing it here closed an
   *  import cycle through the transcript's tool labels. */
  private approvalNoticeOf: ((session: Session, previous?: ApprovalToastNotice) => ApprovalToastNotice | null) | null = null;

  setApprovalNoticeBuilder(build: (session: Session, previous?: ApprovalToastNotice) => ApprovalToastNotice | null): void {
    this.approvalNoticeOf = build;
    this.approvalVisited = new Map();
    this.refreshPendingApprovals(this.currentSnapshot());
  }

  /** Each open session as the approval index last read it: a notice is the
   *  session's own (approvalToast.ts), so one that is the same object holds it still. */
  private approvalVisited = new Map<string, Session>();
  /** Sessions the approval index read on the last flush; tests count them. */
  approvalVisits = 0;

  private refreshPendingApprovals(sessions: Session[]): void {
    const approvalToastNotice = this.approvalNoticeOf;
    if (!approvalToastNotice) return;
    let next: Map<string, ApprovalToastNotice> | null = null;
    const update = (): Map<string, ApprovalToastNotice> => next ??= new Map(this.pendingApprovals);
    const removed = this.pendingApprovals.size ? new Set(this.pendingApprovals.keys()) : null;
    this.approvalVisits = 0;
    const visited = new Map<string, Session>();
    const was = this.approvalVisited;
    this.approvalVisited = visited;
    for (const session of sessions) {
      removed?.delete(session.id);
      visited.set(session.id, session);
      if (was.get(session.id) === session) continue;
      this.approvalVisits++;
      const previous = this.pendingApprovals.get(session.id);
      const notice = approvalToastNotice(session, previous);
      if (!notice) {
        if (previous) update().delete(session.id);
      } else if (notice !== previous) {
        update().set(session.id, notice);
      }
    }
    for (const id of removed ?? []) update().delete(id);
    if (!next) return;
    this.pendingApprovals = next;
    for (const listener of this.approvalListeners) listener();
  }

  private buildSnapshot(): Session[] {
    const next: Session[] = [];
    for (const id of this.openOrder) {
      const entry = this.entries.get(id);
      if (entry) next.push(entry.session);
    }
    return next;
  }

  /** True while a merge has not been built into `snapshot` yet. */
  private snapshotDirty = false;

  /** The open sessions as of the last merge: built on demand, once per batch of merges. */
  private currentSnapshot(): Session[] {
    if (this.snapshotDirty) {
      this.snapshotDirty = false;
      // The same sessions in the same order keep the array: a flush for a
      // thread no tab holds (its meta, another's stream) re-renders no reader.
      const next = this.buildSnapshot();
      if (next.length !== this.snapshot.length || next.some((session, i) => session !== this.snapshot[i])) this.snapshot = next;
    }
    return this.snapshot;
  }

  private bump(): void {
    // A sync bump supersedes the scheduled one; the flush sees null and skips.
    this.cancelNotify();
    this.version += 1;
    this.snapshotDirty = true;
    this.refreshProjections();
    for (const listener of this.listeners) listener();
    for (const [id, group] of this.sessionListeners) {
      const now = this.entries.get(id)?.session;
      if (now === group.heard) continue;
      group.heard = now;
      for (const listener of [...group.listeners]) listener();
    }
    if (this.metaPending) this.bumpMeta();
    for (const [id, waiters] of this.idleWaiters) {
      const entry = this.entries.get(id);
      if (!entry || !entry.session.busy) {
        this.idleWaiters.delete(id);
        for (const resolve of waiters) resolve();
      }
    }
  }

  /** The launch snapshot's newest rows of a thread on screen (launchSnapshotHydrate.ts), folded as a cold open's
   *  tail before any socket: the first frame shows them, the load resumes after their last seq and the head folds
   *  in behind them. Only for a thread that holds no rows yet. */
  paintFromLaunch(meta: SessionMeta, rows: readonly EventRow[], moreBefore: boolean): boolean {
    if (rows.length === 0) return false;
    if (!this.entries.has(meta.id)) this.mergeMeta(meta);
    const entry = this.entries.get(meta.id);
    if (!entry?.meta || entry.provisional || entry.lastSeq || entry.loaded || entry.loading) return false;
    if (moreBefore) entry.head = { beforeSeq: rows[0].seq, since: [], previews: new Map(), fetching: false, waiters: [], page: null };
    const base = foldStateOf(entry);
    const builder = new FoldBuilder(base, entry.session.cwd);
    for (const row of rows) {
      this.noteRow(entry, row);
      builder.add(row);
    }
    if (this.landFold(entry, builder.state(), base.blocks)) entry.lastTs = rows[rows.length - 1].ts;
    this.bump();
    return true;
  }
}

/** The same facts: a deep compare of two wire metas (small, JSON-shaped values). */
export function metaEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((v, i) => metaEqual(v, other[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  for (const key in left) {
    if (!metaEqual(left[key], right[key])) return false;
  }
  for (const key in right) {
    if (Object.prototype.hasOwnProperty.call(left, key)) continue;
    if (!metaEqual(undefined, right[key])) return false;
  }
  return true;
}

export const sessionStore = new SessionStore();

/** The open sessions as React state; re-renders on any store change. */
export function useServerSessions(): Session[] {
  return useSyncExternalStore(sessionStore.subscribe, sessionStore.getSnapshot);
}

/** Open session ids as React state; the same array until the set or order changes. */
export function useSessionIds(): readonly string[] {
  return useSyncExternalStore(sessionStore.subscribe, sessionStore.getIds);
}

/** Open sessions' shells as React state; unchanged through streamed turns. */
export function useSessionShells(): SessionShell[] {
  return useSyncExternalStore(sessionStore.subscribe, sessionStore.getShells);
}

const NO_SUBSCRIPTION = (): (() => void) => () => {};

/** `subscribeSession` for one id, the same function while the id holds. */
function useSessionSubscription(id: string | null | undefined): (listener: () => void) => () => void {
  return useMemo(() => (id ? (listener: () => void) => sessionStore.subscribeSession(id, listener) : NO_SUBSCRIPTION), [id]);
}

/** One open session as React state; re-renders only when that session changes,
 *  and hears no other thread's flush (`subscribeSession`). */
export function useSession(id: string | null | undefined): Session | undefined {
  return useSyncExternalStore(useSessionSubscription(id), () =>
    id ? sessionStore.get(id) : undefined,
  );
}

/** One session as `useSession` gives it, kept while only streamed text
 *  changed (`sameSessionChrome`): chrome that reads its host, status or
 *  model never re-renders for a delta of the thread on screen. */
export function useSessionChrome(id: string | null | undefined): Session | undefined {
  const kept = useRef<Session | undefined>(undefined);
  return useSyncExternalStore(useSessionSubscription(id), () => {
    const next = id ? sessionStore.get(id) : undefined;
    if (!next || !kept.current || !sameSessionChrome(kept.current, next)) kept.current = next;
    return kept.current;
  });
}

/** One session's server status ("idle" for a draft); re-renders on that value alone. */
export function useSessionStatus(id: string | null | undefined): SessionStatus | undefined {
  return useSyncExternalStore(useSessionSubscription(id), () => {
    if (!id) return undefined;
    const session = sessionStore.get(id);
    if (!session) return undefined;
    return session.status ?? (session.busy ? "running" : "idle");
  });
}

/** Whether one session has a turn in flight. */
export function useSessionBusy(id: string | null | undefined): boolean {
  return useSyncExternalStore(useSessionSubscription(id), () =>
    id ? !!sessionStore.get(id)?.busy : false,
  );
}

const readMetas = (): SessionMeta[] => sessionStore.metas();
const subscribeMetas = (l: () => void): (() => void) => sessionStore.onMetaChange(l);

/** One value of a session's meta, by a selector that returns a primitive:
 *  re-renders when that value changes, never for the rest of the meta (a
 *  busy master's activity moves on every batch push). */
export function useSessionMetaValue<T extends string | number | boolean | null | undefined>(
  id: string | null | undefined,
  read: (meta: SessionMeta) => T,
): T | undefined {
  return useSyncExternalStore(subscribeMetas, () => {
    const meta = id ? sessionStore.metaOf(id) : null;
    return meta ? read(meta) : undefined;
  });
}

/** Every server-known meta as React state, open or not. */
export function useSessionMetas(): SessionMeta[] {
  return useSyncExternalStore(subscribeMetas, readMetas);
}

/** `useSessionMetas` with the archived threads something on screen named (`metasNamed`). */
export const useSessionMetasNamed = (): SessionMeta[] => useSyncExternalStore(subscribeMetas, () => sessionStore.metasNamed());

/**
 * The titles of these sessions as one string (NUL-joined, empty for an id
 * the store does not hold): a component that needs titles alone renders
 * again only when one of them changes, never on another thread's push.
 */
export function useSessionTitles(ids: readonly string[]): string {
  return useSyncExternalStore(subscribeMetas, () => ids.map((id) => sessionStore.metaOf(id)?.title ?? "").join("\u0000"));
}

const NO_METAS: SessionMeta[] = [];

/** Every meta while `enabled`, else a constant empty list that never re-renders. */
export function useSessionMetasWhen(enabled: boolean): SessionMeta[] {
  return useSyncExternalStore(subscribeMetas, enabled ? readMetas : () => NO_METAS);
}

/** One session's server meta as React state; null for a draft or unknown id. */
export function useSessionMeta(id: string | null | undefined): SessionMeta | null {
  return useSyncExternalStore(subscribeMetas, () => (id ? sessionStore.metaOf(id) : null));
}

/** Asks the hosts for the threads drawn here that this window has no meta for (`SessionStore.hold`): an archived one is
 *  in no live list, so a component that names a thread it did not open calls this beside its read of the meta. */
export function useWanted(ids: readonly (string | null | undefined)[]): void {
  const key = ids.filter(Boolean).join("\n");
  useEffect(() => {
    if (key) return sessionStore.hold(key.split("\n"));
  }, [key]);
}

/** The meta of a thread drawn here that this one did not open, archived by now or not: read and asked for in one. */
export function useNamed(id: string | null | undefined): SessionMeta | null {
  useWanted([id]);
  return useSessionMeta(id);
}

/** The meta at the top of a session's parent chain (itself when it has no parent, the last before a cycle closes);
 *  null when a parent is missing. */
export const rootMetaOf = (id: string): SessionMeta | null => sessionStore.metaOf(sessionStore.ancestorsOf(id).at(-1)!);

export function useRootSessionMeta(id: string | null | undefined): SessionMeta | null {
  return useSyncExternalStore(subscribeMetas, () => (id ? rootMetaOf(id) : null));
}

const subscribeLiveEdits = (l: () => void): (() => void) => sessionStore.onLiveEdit(l);

/** A session's live disk edits as React state. */
export function useLiveEdits(sessionId: string): Record<string, LiveEditState> {
  return useSyncExternalStore(subscribeLiveEdits, () => sessionStore.liveEditsOf(sessionId));
}

const subscribeQueues = (l: () => void): (() => void) => sessionStore.onQueueChange(l);

/** A session's queued messages as React state; `[]` until the server lists them. */
export function useQueue(sessionId: string): QueuedMessage[] {
  return useSyncExternalStore(subscribeQueues, () => sessionStore.queueOf(sessionId));
}

/** Only approval facts change this snapshot; ordinary transcript deltas do not. */
export function usePendingApprovals(): ReadonlyMap<string, ApprovalToastNotice> {
  return useSyncExternalStore(sessionStore.subscribePendingApprovals, sessionStore.getPendingApprovals);
}

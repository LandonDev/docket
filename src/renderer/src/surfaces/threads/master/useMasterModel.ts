import { needEnds, staleFailureBlock } from "@shared/needEnds";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  newerSeen,
  BATCH_STEP_LOG_LINES,
  DEFAULT_BATCH_RULES,
  emptyBatch,
  type BatchBoard,
  type BatchRules,
  type BatchState,
  type BoardDigest,
  type BoardWait,
  type FeedSeen,
  type MasterStatus,
  type NeedsYou,
} from "@server/shared/contract-batch";
import type { BatchEta } from "@server/shared/contract-eta";
import { judgedStatus } from "./rowBody";
import { BOARD_GROUPS, boardGroupOf, waitOf, type BoardGroupId } from "./boardModel";
import { archiveToasts, batchThreadId, names, type ArchiveWhich, type HostIdOf } from "./boardActions";
import { loadToast } from "../../../components/ui/toaster";
import { AgentSummaries, subtreeOf } from "./agentSummary";
import { registry } from "../../../lib/connection";
import { useEnvironmentStatuses } from "../../../lib/connection/status";
import { hostWords, takesWork, type HostState } from "@shared/hostState";
import { failureReason } from "../../../lib/threadActionFailure";
import type { SessionBatchResult } from "@server/shared/contract";
import { sessionStore, useSessionMeta, useSessionMetaValue, useWanted } from "../../../lib/tcserver/store";
import type { SessionMeta, SessionStatus, ThreadType } from "../../../lib/tcserver/types";
import { REASONING_LEVELS, type ProviderId, type Reasoning } from "@server/shared/catalog";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import { ForecastStage } from "./forecastStage";
import { liveStep, stepsOf, type LiveStep } from "./steps";
import { sameData } from "../../../lib/keptValue";
import { sameMetas } from "../../../lib/sameMetas";

/**
 * The master's batch as one model (CLAUDE.md "Master threads"): one
 * `batch.board` answer from the master's host (its children there, a
 * digest per child, the batch's state), kept live by the `board` and
 * `batch` pushes that host sends only to sockets watching this master.
 * The rows are the children of every host the renderer knows (the session
 * store holds each connected or mirrored host's rows) folded into rows (a
 * plan and the build it started are one row) and grouped by what they
 * need from the person. The list's layout changes only when a row joins,
 * leaves, changes section, plan or host; each row reads its own meta and
 * digest, so one child's activity re-renders that row alone. Nothing here
 * loads a transcript, polls a context or reads notes. Pure helpers carry
 * the rules; the hooks wire them to the store and the master's host.
 */

// ── rows ────────────────────────────────────────────────────────────────

/** One row of the board: the thread it shows and, when a plan started
 *  it, that plan. The row keeps the plan's key and title across the
 *  hand-off, so it stays in place and reads as the same piece of work. */
export type MasterRowModel = {
  key: string;
  /** The thread the row shows: the build once it exists, else the plan. */
  meta: SessionMeta;
  /** The planning thread the build came from, when it is in this batch. */
  plan: SessionMeta | null;
  title: string;
};

/** Unarchived root threads carrying this master's id, on any host, oldest first. */
export function masterChildrenOf(metas: readonly SessionMeta[], masterId: string): SessionMeta[] {
  return metas
    .filter((m) => m.masterId === masterId && !m.parentId && !m.archived)
    .sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * The children as rows. A build whose `planThreadId` names a thread of
 * the same batch keeps the plan's key. While the planner works again it
 * gets a separate key and both rows use their own titles. A plan that
 * started several builds lends its row to the first (children come oldest
 * first) and each later build is a row of its own, so no two rows share a
 * key: a repeated key never lets the layout settle (`boardLayout`), and the
 * board's snapshot looped (React #185). `metas` finds a plan by id (the
 * whole store, or a lookup into it) so an archived plan still lends its
 * title.
 */
export function foldRows(
  children: readonly SessionMeta[],
  metas: readonly SessionMeta[] | ((id: string) => SessionMeta | null | undefined),
  masterId: string,
): MasterRowModel[] {
  const find = typeof metas === "function" ? metas : lookupOf(metas);
  const planOf = (build: SessionMeta): SessionMeta | null => {
    if (!build.planThreadId) return null;
    const plan = find(build.planThreadId);
    return plan && plan.masterId === masterId && !plan.parentId ? plan : null;
  };
  const taken = new Set<string>();
  const planners: MasterRowModel[] = [];
  const rows: MasterRowModel[] = [];
  for (const child of children) {
    const lent = planOf(child);
    const plan = lent && !taken.has(lent.id) ? lent : null;
    if (plan) taken.add(plan.id);
    if (plan && boardGroupOf(plan, { wait: null, blocked: false }) !== "landed") {
      planners.push({ key: `planner:${plan.id}`, meta: plan, plan: null, title: plan.title });
      rows.push({ key: plan.id, meta: child, plan: null, title: child.title });
    } else {
      rows.push({ key: plan?.id ?? child.id, meta: child, plan, title: plan?.title || child.title });
    }
  }
  return rows
    .filter((r) => !taken.has(r.meta.id))
    .concat(planners)
    .sort((a, b) => (a.plan ?? a.meta).createdAt - (b.plan ?? b.meta).createdAt);
}

function lookupOf(metas: readonly SessionMeta[]): (id: string) => SessionMeta | undefined {
  const byId = new Map(metas.map((m) => [m.id, m]));
  return (id) => byId.get(id);
}

// ── the row's host ──────────────────────────────────────────────────────

/** A row's host when it is not the master's: its name, whether it cannot take work by its one state (lib/hostState.ts:
 *  offline, asleep, reconnecting past the link's grace, signed out; its rows are the launch mirror's, under the offline
 *  tint) and then that state as a sentence ("Mac mini is asleep"), the glyph's label and a held press's reason. The row
 *  draws the host's glyph either way (chrome/HostGlyph.tsx). */
export type RowHost = { id: string; name: string; offline: boolean; said?: string };

export function rowHost(
  meta: Pick<SessionMeta, "environmentId">,
  master: Pick<SessionMeta, "environmentId">,
  environments: readonly { id: string; name: string }[],
  stateOf: (id: string) => HostState | null,
): RowHost | null {
  if (meta.environmentId === master.environmentId) return null;
  const name = environments.find((e) => e.id === meta.environmentId)?.name ?? meta.environmentId;
  const state = stateOf(meta.environmentId);
  // A host the window does not hold is down at once, as every held control counts it.
  if (state && takesWork(state.link)) return { id: meta.environmentId, name, offline: false };
  const said = hostWords(state ?? { name, own: false, link: { is: "offline", since: null } }).sentence;
  return { id: meta.environmentId, name, offline: true, said };
}

/** The held sentence of a row's host: its own, else the one state's offline sentence for its name. */
export const hostSaid = (host: RowHost): string => host.said ?? hostWords({ name: host.name, own: false, link: { is: "offline", since: null } }).sentence;

/** One child as `batch.get` may list it once the host spans hosts: the
 *  thread, its host and its state as the master's host last saw them.
 *  Read by shape (`batchChildrenOf`), so a host without the list, or one
 *  listing more than this, changes nothing. */
export type BatchChild = {
  sessionId: string;
  environmentId: string;
  title?: string;
  status?: SessionStatus;
  threadType?: ThreadType | null;
  provider?: string;
  model?: string;
  reasoning?: string;
  /** A child on another host whose host the batch cannot reach now. */
  linkDown?: boolean;
};

const str = (c: Record<string, unknown>, key: string): string | undefined => (typeof c[key] === "string" && c[key] ? (c[key] as string) : undefined);

export function batchChildrenOf(state: unknown): BatchChild[] {
  const list = (state as { children?: unknown } | null)?.children;
  if (!Array.isArray(list)) return [];
  const out: BatchChild[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    if (typeof c.sessionId !== "string" || typeof c.environmentId !== "string") continue;
    out.push({
      sessionId: c.sessionId,
      environmentId: c.environmentId,
      ...(typeof c.title === "string" ? { title: c.title } : {}),
      ...(typeof c.status === "string" ? { status: c.status as SessionStatus } : {}),
      ...(typeof c.threadType === "string" ? { threadType: c.threadType as ThreadType } : typeof c.type === "string" ? { threadType: c.type as ThreadType } : {}),
      ...(str(c, "provider") ? { provider: str(c, "provider") } : {}),
      ...(str(c, "model") ? { model: str(c, "model") } : {}),
      ...(str(c, "reasoning") ? { reasoning: str(c, "reasoning") } : {}),
      ...(c.linkDown === true ? { linkDown: true } : {}),
    });
  }
  return out;
}

/**
 * The batch's own child list laid over the rows: the master's host is the
 * authority on a child's host and state, the session rows keep the bodies.
 * A row the list names takes its host and status when they differ (a new
 * meta object, so the row re-renders once); a child the store has no row
 * for (its host unknown here) becomes a plain row with what the list says;
 * a row the list does not name stays as it is. Without a list, the rows.
 */
export function mergeBatchChildren(rows: readonly MasterRowModel[], children: readonly BatchChild[], masterId: string): readonly MasterRowModel[] {
  if (children.length === 0) return rows;
  const byId = new Map(children.map((c) => [c.sessionId, c]));
  const seen = new Set<string>();
  let changed = false;
  const out = rows.map((row) => {
    const child = byId.get(row.meta.id);
    if (!child) return row;
    seen.add(child.sessionId);
    const status = child.status ?? row.meta.status;
    if (child.environmentId === row.meta.environmentId && status === row.meta.status) return row;
    changed = true;
    return { ...row, meta: { ...row.meta, environmentId: child.environmentId, status } };
  });
  for (const child of children) {
    if (seen.has(child.sessionId) || rows.some((r) => r.plan?.id === child.sessionId)) continue;
    const meta = standInMeta(child, masterId);
    out.push({ key: child.sessionId, meta, plan: null, title: meta.title });
    changed = true;
  }
  return changed ? out : rows;
}

const PROVIDERS: ReadonlySet<string> = new Set<ProviderId>(["claude", "codex", "cursor", "grok", "opencode", "pi", "omp", "fx"]);
const REASONINGS: ReadonlySet<string> = new Set(REASONING_LEVELS);

/**
 * A whole meta for a child the store has no row for: what the batch's
 * list says (its host, state, title, type, provider, model and effort) and
 * the rest at rest. A provider this build does not know, or a list from a
 * host that names none, leaves the model empty, so the row draws no model
 * mark (ModelMark) instead of a wrong one; the effort is kept only when it
 * is one the catalog knows. Never cast: a field the row reads is here.
 */
export function standInMeta(child: BatchChild, masterId: string): SessionMeta {
  const known = !!child.provider && PROVIDERS.has(child.provider);
  return {
    id: child.sessionId,
    environmentId: child.environmentId,
    parentId: null,
    projectId: null,
    workspaceId: null,
    masterId,
    threadType: child.threadType ?? null,
    planPath: null,
    provider: known ? (child.provider as ProviderId) : "claude",
    model: known ? (child.model ?? "") : "",
    reasoning: child.reasoning && REASONINGS.has(child.reasoning) ? (child.reasoning as Reasoning) : "medium",
    agentType: "implementer",
    title: child.title ?? "",
    cwd: "",
    status: child.status ?? "idle",
    pinned: false,
    archived: false,
    permission: "edits",
    fast: false,
    ultrafast: false,
    context1m: false,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: null,
    nativeId: null,
    createdAt: Number.MAX_SAFE_INTEGER,
    updatedAt: 0,
  };
}

/** A thread's type in a word: the row glyph's tooltip, the adopt sheet's rows. */
export const TYPE_WORD: Record<string, string> = {
  implementation: "Implementation",
  planning: "Plan",
  "project-plan": "Project plan",
  orchestration: "Orchestration",
  research: "Research",
  chat: "Chat",
};

export function typeWord(child: Pick<SessionMeta, "threadType">): string {
  return (child.threadType && TYPE_WORD[child.threadType]) || "";
}

// ── the rules ───────────────────────────────────────────────────────────

export type { BatchRules };

export type Rules = BatchRules;

/** Set some or all of the batch's rules: the host keeps what a call leaves out. */
export async function setBatchRules(environmentId: string, masterId: string, rules: Partial<Rules>): Promise<void> {
  const link = registry.link(environmentId);
  if (!link) throw new Error("The master's host is not connected");
  await link.request("batch.setRules", { masterId, rules });
}

/** Stop the step the batch is running now (the console's Stop). */
export async function stopBatchStep(environmentId: string, masterId: string, stepId: string): Promise<void> {
  const link = registry.link(environmentId);
  if (!link) throw new Error("The master's host is not connected");
  const answer = await link.request<{ stopped?: boolean } | null>("batch.stopStep", { masterId, stepId });
  // The host stops only what it can; a press that stopped nothing says so.
  if (answer?.stopped === false) throw new Error("The step could not be stopped");
}

/**
 * Archive done's eligibility as the master's host answers NOW (`batch.done`), asked while the board's menu or a
 * dialog reads: a member he archived by hand on its host is read at the press, never trusted from the cache, so a
 * prototype he just restored counts without waiting for the next board read
 * (docs/agents/prototype-threads.md "In a batch"). Null until the host answers — the cached list stands meanwhile —
 * and cleared when the menus close.
 */
export function useFreshDone(master: Pick<SessionMeta, "id" | "environmentId"> | null | undefined, reading: boolean, live?: readonly string[]): string[] | null {
  const [done, setDone] = useState<string[] | null>(null);
  const masterId = master?.id;
  const environmentId = master?.environmentId;
  const liveAtAsk = useRef(live);
  liveAtAsk.current = live;
  useEffect(() => {
    if (!reading || !masterId) {
      setDone(null);
      return;
    }
    let alive = true;
    const link = environmentId ? registry.link(environmentId) : undefined;
    if (!link) return;
    const before = liveAtAsk.current ?? [];
    void link
      .request<{ done: string[] }>("batch.done", { masterId })
      .then((r) => {
        // Only the shelved extras the board has not caught up with (I R13-S4): a current host answers only those,
        // and an id the live list already knew — or later drops — is never put back by this answer, whatever an
        // older host sends.
        if (alive) setDone(r.done.filter((id) => !before.includes(id)));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [reading, masterId, environmentId]);
  return done;
}

/** Archive the batch's done children, or every one (the title bar's menu): one `batch.archive` on the master's host,
 *  which archives its own children and, each on its host, the far ones (Archive done's only while still at rest
 *  there). What it only took out of the batch, or left at work, is said in a toast; a thread it could not archive is
 *  named with why, thrown. No second pass from this window: an archive here would skip the host's at-rest check.
 *  A BATCH ARCHIVE NEVER DELETES ANYTHING (I R15): no cleanup flag rides this request — resources are removed only
 *  from a thread's Resources, by name. (Round 12's confirmed-ids field stays withdrawn, I R13.) */
export async function archiveBatch(
  master: Pick<SessionMeta, "id" | "environmentId">,
  rows: readonly MasterRowModel[],
  which: ArchiveWhich,
  hostIdOf?: HostIdOf,
): Promise<void> {
  const link = registry.link(master.environmentId);
  if (!link) throw new Error("The master's host is not connected");
  const result = await link.request<SessionBatchResult | null>("batch.archive", { masterId: master.id, which });
  const titleOf = (id: string) => rows.find((r) => batchThreadId(r.meta, master, hostIdOf) === id || `${r.meta.environmentId}:${r.meta.id}` === id)?.title || id;
  const said = archiveToasts(result, titleOf);
  if (said.length) void loadToast().then((toast) => said.forEach((w) => toast.message(w.title, { description: w.description })));
  const failed = result?.failed ?? [];
  if (failed.length) throw new Error(failed.map((f) => `${titleOf(f.sessionId)}: ${failureReason(new Error(f.error))}`).join("\n"));
}

/** Existing root threads of the project, on any host, join the batch
 *  ("Add existing thread…"): one `batch.adopt` on the master's host, a
 *  thread of another host named in the cross-host id form. The server's
 *  refusals come back as one error naming each. */
export async function adoptThreads(
  master: Pick<SessionMeta, "id" | "environmentId">,
  threads: readonly Pick<SessionMeta, "id" | "environmentId" | "title">[],
  hostIdOf: HostIdOf = (slot) => sessionStore.hostIdOf(slot),
): Promise<void> {
  const link = registry.link(master.environmentId);
  if (!link) throw new Error("The master's host is not connected");
  const result = await link.request<{ refused?: { sessionId: string; why: string }[] } | null>("batch.adopt", {
    masterId: master.id,
    sessionIds: threads.map((t) => batchThreadId(t, master, hostIdOf)),
  });
  const refused = result?.refused ?? [];
  if (refused.length) {
    const titleOf = (id: string) => threads.find((t) => batchThreadId(t, master, hostIdOf) === id)?.title || id;
    throw new Error(refused.map((r) => `${titleOf(r.sessionId)}: ${r.why}`).join("\n"));
  }
}

// ── the board's data ────────────────────────────────────────────────────

const NO_DIGEST: BoardDigest = Object.freeze({}) as BoardDigest;
const NO_METAS: SessionMeta[] = [];

/**
 * The digests of one board, by child: the `batch.board` answer's, then the
 * `board` push's for one child. A digest that reads the same keeps its
 * object, so a row subscribed to its own (`useBoardDigest`) re-renders only
 * when its own changed.
 */
export class BoardDigests {
  private readonly map = new Map<string, BoardDigest>();
  private readonly json = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  /** What the list's layout reads of a digest: why the row waits, since when, whether a prototype shows looks, whether it has a finish time, and whether its job is between turns. */
  private readonly facts = new Map<string, string>();
  /** Moves with every one of those facts: the layout's key, so it never keeps an answer from before one. */
  factsVersion = 0;
  private readonly factListeners = new Set<() => void>();
  private factsMoved = false;

  /** Told only when a row's wait or its time in state moved: the layout's subscription, so a task tick lays nothing out. */
  subscribeFacts = (listener: () => void): (() => void) => {
    this.factListeners.add(listener);
    return () => {
      this.factListeners.delete(listener);
    };
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get = (id: string): BoardDigest => this.map.get(id) ?? NO_DIGEST;
  /** Whether the row's host has said anything of it yet (a row may be drawn before its digest is in). */
  has = (id: string): boolean => this.map.has(id);

  /** A whole answer: every digest it names (a child it leaves out keeps what it had). */
  replace(record: Record<string, BoardDigest>): void {
    let changed = false;
    for (const [id, digest] of Object.entries(record)) changed = this.put(id, digest) || changed;
    if (changed) this.emit();
  }

  set(id: string, digest: BoardDigest): void {
    if (this.put(id, digest)) this.emit();
  }

  /** The rows' times dropped (`of`: which rows), the rest of each digest kept: a host's link opened a new session,
   *  and a time from before it is not shown until that session says one. */
  dropTimes(of: (id: string) => boolean): void {
    let changed = false;
    for (const [id, digest] of [...this.map]) {
      if (!digest.eta || !of(id)) continue;
      const { eta: _eta, ...rest } = digest;
      changed = this.put(id, rest) || changed;
    }
    if (changed) this.emit();
  }

  /** Membership comes from the whole board, since one host's answer may omit other hosts. */
  retain(ids: ReadonlySet<string>): void {
    let changed = false;
    for (const id of this.map.keys()) {
      if (ids.has(id)) continue;
      this.map.delete(id);
      this.json.delete(id);
      this.facts.delete(id);
      this.factsVersion++;
      changed = true;
    }
    if (changed) this.emit();
  }

  private put(id: string, digest: BoardDigest): boolean {
    const json = JSON.stringify(digest ?? {});
    if (this.json.get(id) === json) return false;
    this.json.set(id, json);
    this.map.set(id, digest ?? NO_DIGEST);
    const facts = JSON.stringify([digest?.wait ?? null, digest?.since ?? null, digest?.looks?.showing ?? false, !!digest?.eta, digest?.eta?.job?.between ?? false]);
    if (this.facts.get(id) !== facts) {
      this.facts.set(id, facts);
      this.factsVersion++;
      this.factsMoved = true;
    }
    return true;
  }

  private emit(): void {
    for (const l of this.listeners) l();
    if (!this.factsMoved) return;
    this.factsMoved = false;
    for (const l of this.factListeners) l();
  }
}

export const BoardDigestContext = createContext<BoardDigests | null>(null);

/** The time up to which he has seen the master's account, as the board draws it (feedSeen.ts): a row whose line was
 *  written after it reads new. Null before the host said, when nothing reads new. */
export const SeenMarkContext = createContext<number | null>(null);

const noSubscribe = (): (() => void) => () => {};

/** One child's digest on the board in context; the same object until its own changes. */
export function useBoardDigest(id: string): BoardDigest {
  const store = useContext(BoardDigestContext);
  return useSyncExternalStore(store ? store.subscribe : noSubscribe, () => (store ? store.get(id) : NO_DIGEST));
}

/** The `batch-delta` push (`{ push: 'batch-delta', state }`, contract.ts),
 *  or an older host's `batch`, read by
 *  shape so a malformed frame never breaks the view. Its steps' logs are
 *  as the host sent them: the lines since the last push (`{ from, lines }`)
 *  or, from an older host, the whole log; `foldBatchPush` lays them on the
 *  state held. */
export function batchFromPush(push: unknown, masterId: string): BatchState | null {
  if (!push || typeof push !== "object") return null;
  const rec = push as { push?: unknown; state?: unknown };
  if ((rec.push !== "batch-delta" && rec.push !== "batch") || !rec.state || typeof rec.state !== "object") return null;
  const batch = rec.state as Partial<BatchState>;
  if (batch.masterId !== masterId || !Array.isArray(batch.steps)) return null;
  const children = batchChildrenOf(batch);
  return {
    masterId,
    rules: batch.rules && typeof batch.rules === "object" ? { ...DEFAULT_BATCH_RULES, ...batch.rules } : DEFAULT_BATCH_RULES,
    steps: batch.steps,
    landed: Array.isArray(batch.landed) ? batch.landed : [],
    ...(batch.landedAt ? { landedAt: batch.landedAt } : {}),
    pending: Array.isArray(batch.pending) ? batch.pending : [],
    held: Array.isArray(batch.held) ? batch.held : [],
    blocked: batch.blocked ?? null,
    // The host's done list, an empty one included: without it Archive done falls back to the old rule.
    ...(Array.isArray(batch.done) ? { done: batch.done } : {}),
    finishedAt: batch.finishedAt ?? null,
    ...(children.length ? { children } : {}),
    ...(Array.isArray(batch.needs) ? { needs: batch.needs } : {}),
  } as BatchState;
}

type LogDelta = { from: number; lines: string[] };

const isDelta = (log: unknown): log is LogDelta =>
  !!log && typeof log === "object" && typeof (log as LogDelta).from === "number" && Array.isArray((log as LogDelta).lines);

/**
 * A push laid on the state held: each step's new lines appended to its log
 * (numbered from the step's start, so an overlap is dropped), the newest
 * BATCH_STEP_LOG_LINES kept. A step that started again begins from its
 * first line. `gap` when a push starts past what is held (a push missed):
 * the caller asks `batch.get` for the whole state.
 */
export function foldBatchPush(prev: BatchState, next: BatchState): { state: BatchState; gap: boolean } {
  let gap = false;
  const steps = next.steps.map((step) => {
    const log: unknown = (step as { log?: unknown }).log;
    if (!isDelta(log)) return step;
    const before = prev.steps.find((s) => s.id === step.id);
    const fresh = !before || before.startedAt !== step.startedAt;
    const held = fresh ? [] : (before.log ?? []);
    const count = fresh ? 0 : (before.logCount ?? held.length);
    if (log.from > count) {
      gap = true;
      return { ...step, log: held, logCount: count };
    }
    const lines = [...held, ...log.lines.slice(count - log.from)];
    return { ...step, log: lines.slice(-BATCH_STEP_LOG_LINES), logCount: Math.max(count, log.from + log.lines.length) };
  });
  return { state: { ...next, steps }, gap };
}

/** How often the board asks again while it is on screen: the host keeps a
 *  socket watching a master for a minute after its `batch.board`
 *  (BOARD_WATCH_MS), and the answer settles anything a push missed. */
export const BOARD_RENEW_MS = 45_000;

/**
 * The batch's state as the host's answers and pushes leave it, held outside
 * React: the running step's log (four `batch-delta` pushes a second) moves
 * only the step's own row (`useBatchStep`); the board
 * reads `useBatchView`, which keeps its object while what it draws reads the
 * same. The menus and dialogs read `get()` when they open. The answer's
 * children and whether it is in ride here too, so a reader of the holder
 * sees the state and the answer of one moment in one render.
 */
export class BatchHolder {
  private state: BatchState;
  private answer: BoardAnswer = { children: NO_METAS, loaded: false, failed: false, stale: false };
  /** A state from the host is in (an answer or a push): its rules are the batch's, not the defaults. */
  private known = false;
  /** The board's read while `useBoard` watches: the head's Retry. */
  private read: (() => Promise<void>) | null = null;
  readonly retry = (): Promise<void> => this.read?.() ?? Promise.resolve();
  /** Hand Retry the board's read; the returned call takes it back. */
  reader(read: () => Promise<void>): () => void {
    this.read = read;
    return () => {
      if (this.read === read) this.read = null;
    };
  }
  private readonly listeners = new Set<() => void>();
  /** The master's own status (the board's head), with listeners of its own: a new line renders the head alone. */
  private status: MasterStatus | null = null;
  private readonly statusListeners = new Set<() => void>();
  readonly statusOf = (): MasterStatus | null => this.status;
  /** The answer's status or the `board-status` push's; `undefined` (an older host) changes nothing. */
  setStatus(status: MasterStatus | null | undefined): void {
    if (status === undefined || sameData(this.status, status)) return;
    this.status = status;
    for (const listener of this.statusListeners) listener();
  }
  readonly subscribeStatus = (listener: () => void): (() => void) => {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  };
  /** What he has seen of the master's account, as the host holds it (`batch.board`, `batch.timeline`, the `board-seen` push); null before it said. */
  private seen: FeedSeen | null = null;
  private readonly seenListeners = new Set<() => void>();
  readonly seenOf = (): FeedSeen | null => this.seen;
  /** The host's mark; it only moves forward, so an older answer changes nothing (`newerSeen`). `undefined` (an older host) changes nothing. */
  setSeen(seen: FeedSeen | undefined): void {
    if (!seen || (this.seen && !newerSeen(seen, this.seen))) return;
    this.seen = seen;
    for (const listener of this.seenListeners) listener();
  }
  /** When the batch is done and what has not started, as the host says it (`batch.board`, the `board-eta` push); null
   *  before it said, and from a host that keeps no times. Its own listeners: a moved time renders the head and the list. */
  private eta: BatchEta | null = null;
  private readonly etaListeners = new Set<() => void>();
  readonly etaOf = (): BatchEta | null => this.eta;
  /** A whole answer's times (null from a host that sent none: what was held goes with it), or a push's. A look
   *  that says the same times as the one held, worked out a moment later (`asOf`), tells nobody. */
  setEta(eta: BatchEta | null): void {
    if (sameTimes(this.eta, eta)) return;
    this.eta = eta;
    for (const listener of this.etaListeners) listener();
  }
  readonly subscribeEta = (listener: () => void): (() => void) => {
    this.etaListeners.add(listener);
    return () => this.etaListeners.delete(listener);
  };
  /** Whether the host says the master has ever run a batch. */
  private past = false;
  readonly pastOf = (): boolean => this.past;
  /** `undefined` (an older host) changes nothing. Told to whoever follows the mark. */
  setPast(past: boolean | undefined): void {
    if (past === undefined || past === this.past) return;
    this.past = past;
    for (const listener of this.seenListeners) listener();
  }
  readonly subscribeSeen = (listener: () => void): (() => void) => {
    this.seenListeners.add(listener);
    return () => this.seenListeners.delete(listener);
  };
  /** When the first answer came in (`performance.now()`): the board's open clock (`board-paint answer=`). */
  answeredAt: number | null = null;
  constructor(
    masterId: string,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.state = emptyBatch(masterId);
  }
  readonly get = (): BatchState => this.state;
  readonly answered = (): BoardAnswer => this.answer;
  /** A new state; with `answer`, the answer's children (when it names them), that it is in, and how the read went:
   *  `ok` for the host's own state, `failed` when no read answered (the head says so until a good one, and the rules stay closed, never the defaults). */
  set(state: BatchState, answer?: { children?: SessionMeta[]; loaded?: boolean; read?: "ok" | "failed" }): void {
    let moved = state !== this.state;
    this.state = state;
    if (answer) {
      if (answer.read === "ok") this.known = true;
      const children = answer.children ?? this.answer.children;
      const loaded = this.answer.loaded || !!answer.loaded;
      const failed = answer.read === undefined ? this.answer.failed : answer.read === "failed" && !this.known;
      // A read that fails after one answered keeps what is held, and says it could not be read again until one answers.
      const stale = answer.read === undefined ? this.answer.stale : answer.read === "failed" && this.known;
      if (children !== this.answer.children || loaded !== this.answer.loaded || failed !== this.answer.failed || stale !== this.answer.stale) {
        if (loaded && !this.answer.loaded) this.answeredAt = this.now();
        this.answer = { children, loaded, failed, stale };
        moved = true;
      }
    }
    if (moved) for (const listener of this.listeners) listener();
  }
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

/** The answer's rows for children the store does not hold yet, whether the first answer is in, whether
 *  every read so far failed (the batch's rules are not known), and whether the newest read failed after one
 *  answered (`stale`: the board keeps what it holds and says so, with Retry). */
export type BoardAnswer = { children: SessionMeta[]; loaded: boolean; failed: boolean; stale: boolean };

/** The master's own status, followed: the board's head and the strip above the composer. */
export function useMasterStatus(holder: BatchHolder): MasterStatus | null {
  return useSyncExternalStore(holder.subscribeStatus, holder.statusOf);
}

/** The same times, whenever each look worked them out. A batch whose percent runs is read from its finish's own
 *  instant (`percentOf(progress, finish.asOf, now)`), so there a look worked out later is a new look. */
const sameTimes = (a: BatchEta | null, b: BatchEta | null): boolean =>
  a === b || (!!a && !!b && JSON.stringify(a, sansAsOf) === JSON.stringify(b, sansAsOf) && (!(a.progress?.rate || b.progress?.rate) || a.finish?.asOf === b.finish?.asOf));
const sansAsOf = (key: string, value: unknown): unknown => (key === "asOf" ? undefined : value);

/** When the batch is done and what has not started, followed: the head's finish and the rows for what is coming. */
export function useBatchEta(holder: BatchHolder): BatchEta | null {
  return useSyncExternalStore(holder.subscribeEta, holder.etaOf);
}

/** What he has seen of the master's account, as the host holds it now. */
export function useHostSeen(holder: BatchHolder): FeedSeen | null {
  return useSyncExternalStore(holder.subscribeSeen, holder.seenOf);
}

/** One step of the batch by id, the same object while it reads alike: a log line renders that step's row alone. */
export function useBatchStep(holder: BatchHolder, stepId: string): LiveStep | null {
  const kept = useRef<LiveStep | null>(null);
  return useSyncExternalStore(holder.subscribe, () => {
    const state = holder.get();
    const wire = state.steps.find((s) => s.id === stepId);
    const next = wire ? liveStep(wire, state, stepsOf(state.rules)) : null;
    if (!next || !kept.current || !sameData(kept.current, next)) kept.current = next;
    return kept.current;
  });
}

/** Whether a step of the batch is running. */
export function stepRunning(batch: Pick<BatchState, "steps">): boolean {
  return batch.steps.some((s) => s.status === "running");
}

/** What the board itself draws from the batch: its list of children, the
 *  landed, the host's done list, the child that blocks the end, and whether a step runs. */
export type BatchView = Pick<BatchState, "landed" | "landedAt" | "finishedAt" | "blocked" | "children" | "done"> & {
  running: boolean;
  /** Each step's id, kind and status: which are rows now (boardModel.ts `stepRowsOf`). */
  steps: { id: string; kind: BatchState["steps"][number]["kind"]; status: BatchState["steps"][number]["status"] }[];
  /** What the master raised that only he can do. */
  needs: NeedsYou[];
};

const NO_NEEDS: NeedsYou[] = [];

const viewOf = (state: BatchState): BatchView => ({
  landed: state.landed,
  landedAt: state.landedAt,
  finishedAt: state.finishedAt,
  blocked: state.blocked,
  children: state.children,
  done: state.done,
  running: stepRunning(state),
  steps: state.steps.filter((s) => !s.resolved).map((s) => ({ id: s.id, kind: s.kind, status: s.status })),
  needs: state.needs ?? NO_NEEDS,
});

/** The board's projection of the batch, the same object while it reads alike: a step's log line renders no row. */
export function useBatchView(holder: BatchHolder): BatchView {
  const kept = useRef<BatchView | null>(null);
  return useSyncExternalStore(holder.subscribe, () => {
    const next = viewOf(holder.get());
    const was = kept.current;
    if (was && sameData(was, next)) return was;
    // A need that reads the same keeps its object, so a push that adds one renders that row alone.
    if (was) next.needs = next.needs.map((n) => { const old = was.needs.find((o) => o.id === n.id); return old && sameData(old, n) ? old : n; });
    kept.current = next;
    return next;
  });
}

export type Board = {
  batch: BatchHolder;
  /** The master's children on its host, as the answer had them: rows for ids the store does not hold yet. */
  children: SessionMeta[];
  digests: BoardDigests;
  /** The first answer is in. */
  loaded: boolean;
};

/**
 * The board from the master's host: `batch.board` when the pane shows (on
 * mount, on a new socket, every BOARD_RENEW_MS while it shows); then the
 * `board` push (one child's digest) and the `batch` push (the state, logs as
 * deltas), into the holder. Parking asks nothing, and a show asks again only
 * once the last answer is BOARD_RENEW_MS old (the host's watch, and so its
 * pushes, outlive it). A host without `batch.board` answers `batch.get` alone.
 */
export function useBoard(masterId: string, environmentId: string): Board {
  const digests = useMemo(() => new BoardDigests(), [masterId, environmentId]);
  const holder = useMemo(() => new BatchHolder(masterId), [masterId, environmentId]);
  const answer = useSyncExternalStore(holder.subscribe, holder.answered);
  const visible = usePaneVisible();
  const reads = useShownReads(visible);
  useEffect(() => {
    let alive = true;
    const link = registry.link(environmentId);
    if (!link) return;
    // An answer marks the board loaded; a push only moves the state it holds.
    const take = (state: BatchState, children?: SessionMeta[], answer = true) => holder.set(state, answer ? { children, loaded: true, read: "ok" } : { read: "ok" });
    const readState = () =>
      link
        .request<BatchState>("batch.get", { masterId })
        .then((state) => {
          if (alive && state && Array.isArray(state.steps)) take(state);
        })
        .catch(() => {
          if (alive) holder.set(holder.get(), { loaded: true, read: "failed" });
        });
    // A host that answers `batch.get` alone keeps no times: what was held is from another.
    const readOlder = () => {
      holder.setEta(null);
      return readState();
    };
    const read = (): Promise<void> => {
      reads.asked();
      return link.request<BatchBoard>("batch.board", { masterId }).then(
        (answer) => {
          if (!alive || !answer?.state || !Array.isArray(answer.state.steps)) return;
          digests.replace(answer.digests ?? {});
          holder.setStatus(answer.status);
          holder.setSeen(answer.seen);
          holder.setPast(answer.past);
          holder.setEta(answer.eta ?? null);
          // The wire's metas name no host: they are the master's host's, as the store stamps a list.
          take(answer.state, Array.isArray(answer.children) ? answer.children.map((m) => ({ ...m, environmentId })) : NO_METAS);
        },
        () => readOlder(),
      );
    };
    const offReader = holder.reader(read);
    const offRead = reads.start(() => void read());
    // A new session of the link: every time held is from before it, and none is shown until this one answers.
    // A row that left its host with a forecast waits for that forecast's head: the two are drawn together.
    const stage = new ForecastStage<BoardDigest>((sessionId, digest) => digests.set(sessionId, digest));
    const offOpen = link.onOpen(() => {
      stage.reset();
      holder.setEta(null);
      // Its own rows' times too: a row the store holds on another host is that host's link's to drop.
      digests.dropTimes((id) => (sessionStore.metaOf(id)?.environmentId ?? environmentId) === environmentId);
      reads.reopened();
    });
    const offPush = link.onPush((push) => {
      if (!alive) return;
      if (push.push === "board") {
        if (push.masterId === masterId) stage.row(push.sessionId, push.digest, push.rev);
        return;
      }
      if (push.push === "board-status") {
        if (push.masterId === masterId) holder.setStatus(push.status);
        return;
      }
      if (push.push === "board-seen") {
        if (push.masterId === masterId) holder.setSeen(push.seen);
        return;
      }
      if (push.push === "board-eta") {
        if (push.masterId !== masterId) return;
        stage.arrived(push.rev);
        holder.setEta(push.eta ?? null);
        return;
      }
      // A child gone from its host leaves the answer's rows with it.
      if (push.push === "session-removed") {
        const gone = new Set(push.sessionIds);
        const held = holder.get();
        const listed = held.children?.some((c) => gone.has(c.sessionId)) ? { ...held, children: held.children.filter((c) => !gone.has(c.sessionId)) } : held;
        const { children } = holder.answered();
        holder.set(listed, children.some((c) => gone.has(c.id)) ? { children: children.filter((c) => !gone.has(c.id)) } : undefined);
        return;
      }
      const next = batchFromPush(push, masterId);
      if (!next) return;
      const folded = foldBatchPush(holder.get(), next);
      take(folded.state, undefined, false);
      if (folded.gap) void readState();
    });
    return () => {
      alive = false;
      stage.reset();
      offReader();
      offRead();
      offOpen();
      offPush();
    };
  }, [masterId, environmentId, digests, holder, reads]);
  return { ...answer, batch: holder, digests };
}

/**
 * The digests of the batch's threads on other hosts: each host in reach
 * that has rows on the board answers `batch.board` for its own threads
 * carrying the master's id (its index by master), and sends their `board`
 * pushes to this socket while it watches. Only the digests are taken; the
 * batch's state is the master's host's.
 */
export function useFarDigests(masterId: string, hostsKey: string, digests: BoardDigests): void {
  const visible = usePaneVisible();
  const reads = useShownReads(visible);
  useEffect(() => {
    if (!hostsKey) return;
    let alive = true;
    const offs: (() => void)[] = [];
    const asks: (() => void)[] = [];
    for (const environmentId of hostsKey.split("\n")) {
      const link = registry.link(environmentId);
      if (!link) continue;
      const read = () =>
        void link.request<BatchBoard>("batch.board", { masterId }).then(
          (answer) => {
            if (alive && answer?.digests) digests.replace(answer.digests);
          },
          () => undefined,
        );
      asks.push(read);
      offs.push(
        link.onOpen(() => {
          // This host's rows' times are from before the new session.
          digests.dropTimes((id) => sessionStore.metaOf(id)?.environmentId === environmentId);
          reads.reopened(read);
        }),
      );
      offs.push(
        link.onPush((push) => {
          if (alive && push.push === "board" && push.masterId === masterId) digests.set(push.sessionId, push.digest);
        }),
      );
    }
    offs.push(
      reads.start(() => {
        reads.asked();
        for (const read of asks) read();
      }),
    );
    return () => {
      alive = false;
      for (const off of offs) off();
    };
  }, [masterId, hostsKey, digests, reads]);
}

/**
 * When a board asks: on show, and every BOARD_RENEW_MS while it shows. A
 * park asks nothing; a show asks only once the last ask is BOARD_RENEW_MS
 * old, since the host keeps a socket watching for a minute after it and
 * pushes what moves meanwhile. A new socket asks at once while shown, and
 * on the next show while parked. `start` arms the ask (asking at once when
 * shown) and returns its stop.
 */
function useShownReads(visible: boolean) {
  const shown = useRef(visible);
  shown.current = visible;
  const reads = useMemo(() => {
    let ask: (() => void) | null = null;
    let askedAt = -Infinity;
    const due = () => {
      if (Date.now() - askedAt >= BOARD_RENEW_MS) ask?.();
    };
    return {
      asked: () => void (askedAt = Date.now()),
      start(read: () => void) {
        ask = read;
        askedAt = -Infinity;
        if (shown.current) read();
        return () => {
          if (ask === read) ask = null;
        };
      },
      reopened(read?: () => void) {
        if (!shown.current) askedAt = -Infinity;
        else (read ?? ask)?.();
      },
      /** While shown: what is due now, then every BOARD_RENEW_MS. */
      showing() {
        due();
        const timer = window.setInterval(due, BOARD_RENEW_MS);
        return () => window.clearInterval(timer);
      },
    };
  }, []);
  useEffect(() => (visible ? reads.showing() : undefined), [visible, reads]);
  return reads;
}

// ── the layout ──────────────────────────────────────────────────────────

/** One row as the list lays it out: the thread, the plan it came from, its
 *  section and host. `fallback` is the meta for a thread the store does not
 *  hold (from the answer or the batch's list); `override` the batch's own
 *  word on the host and status of one it does (mergeBatchChildren). */
export type BoardRowRef = {
  key: string;
  id: string;
  planId: string | null;
  /** Where the row sits on the board (boardModel.ts `boardGroupOf`). */
  group: BoardGroupId;
  /** Why it only waits, when it does (the digest's `wait`, else what its meta says). */
  wait: BoardWait["kind"] | null;
  /** A Landed row: when it settled (the digest's `since`, else its last change). A row a limit holds: when it stopped, once its host says. 0 for every other row. */
  at: number;
  /** A row a limit holds: when the limit resets, if its host knows; 0 otherwise. */
  until: number;
  /** Its host says when it will be done (the digest's `eta`): its group's clock column holds finish times. */
  timed?: boolean;
  environmentId: string;
  fallback: SessionMeta | null;
  override: { environmentId: string; status: SessionStatus } | null;
};

export type BoardGroup = { id: BoardGroupId; label: string; rows: BoardRowRef[] };

export type BoardLayout = { rows: BoardRowRef[]; groups: BoardGroup[] };

const EMPTY_LAYOUT: BoardLayout = { rows: [], groups: [] };

/** What the limit's row reads of a stand-in: its host's stamp of the limit, and whether it still waits on it. */
const stampSig = (m: SessionMeta): string => (m.failure?.limit ? JSON.stringify([m.failure.limit, m.failure.resume ?? null, m.canContinue ?? null]) : "");

const refSig = (r: BoardRowRef): string =>
  [r.key, r.id, r.planId ?? "", r.group, r.wait ?? "", r.at, r.until, r.timed ? 1 : 0, r.environmentId, r.override?.status ?? "", r.fallback ? `${r.fallback.title}\u0001${r.fallback.status}\u0001${stampSig(r.fallback)}` : ""].join("\u0000");

/** What the layout reads beyond the metas: each row's digest facts and the batch's word on what blocks its end. */
export type LayoutFacts = {
  landed?: readonly string[];
  landedAt?: BatchState["landedAt"];
  finishedAt?: number | null;
  /** A row's digest (its `wait` and `since`, a prototype's `looks`, and whether it has a finish time). */
  digestOf?: (id: string) => Pick<BoardDigest, "wait" | "since" | "looks" | "eta"> | undefined;
  /** The child the batch names as blocking its end. */
  blocked?: BatchState["blocked"];
  /** A window's slot as its host's own id, which the batch names a far child by (R1-S6). */
  hostIdOf?: HostIdOf;
  /** Whether a live subagent under the row waits on him (R1-O6). */
  asks?: (id: string) => boolean;
};

const NO_FACTS: LayoutFacts = {};

/** What the layout reads of a meta the store holds: a child's, its plan's and its subagents'. A row's own words (its
 *  title, its step, its tasks) are its leaf's to read (`useRowMeta`). */
export const LAYOUT_FIELDS = [
  "id",
  "parentId",
  "masterId",
  "planThreadId",
  "archived",
  "createdAt",
  "updatedAt",
  "environmentId",
  "status",
  "serverAsks",
  "treeCanContinue",
  "treeHasPaused",
  "failure",
  "after",
  "threadType",
  "background",
] as const satisfies readonly (keyof SessionMeta)[];

type LandingOf = (meta: SessionMeta) => string | undefined;
/** The landed id that names a row: the first of `landed` that does, as `names` reads one (its bare id, or under its slot or its host's own id). */
export function landingsOf(landed: readonly string[] | undefined, hostIdOf?: HostIdOf): LandingOf {
  if (!landed?.length) return () => undefined;
  const at = new Map<string, number>();
  landed.forEach((id, i) => {
    if (!at.has(id)) at.set(id, i);
  });
  return (meta) => {
    const first = Math.min(
      at.get(meta.id) ?? Infinity,
      at.get(`${meta.environmentId}:${meta.id}`) ?? Infinity,
      hostIdOf ? (at.get(`${hostIdOf(meta.environmentId)}:${meta.id}`) ?? Infinity) : Infinity,
    );
    return landed[first];
  };
}

/** When a thread stopped on a usage limit has room again, by its host (`failure.limit.resetsAt`); 0 when it cannot say. */
function resetOf(meta: SessionMeta): number {
  return meta.failure?.limit?.resetsAt ?? 0;
}

/**
 * Where one thread of the batch sits and why it waits, from its meta, its digest and the batch's word on it. The one
 * decision behind every row of the board and of the run plan (rowState.ts), so the two never say a thread stands
 * in two places. A failure or a stop that a landing or the batch's finish has ended needs nobody (`needEnds.thread`).
 * `landingOf`: the batch's landings by thread, looked up once for all its rows. `down`: the batch cannot reach its computer.
 */
export function rowPlace(row: SessionMeta, digest: ReturnType<NonNullable<LayoutFacts["digestOf"]>>, facts: LayoutFacts, landingOf: LandingOf, down: boolean): { group: BoardGroupId; wait: BoardWait | null; landing: string | undefined; blocks: boolean } {
  const { blocked } = facts;
  const status = judgedStatus(row);
  const meta = status === row.status ? row : { ...row, status };
  const landing = landingOf(meta);
  const resolved = needEnds.thread(
    meta.status, meta.archived, landing ? (facts.landedAt?.[landing] ?? 0) : undefined,
    meta.failure?.at ?? digest?.since ?? meta.updatedAt, facts.finishedAt,
  );
  const wait = resolved && (meta.status === "error" || meta.status === "stopped") ? null : waitOf(meta, digest?.wait, down);
  // The batch's blocker by its id here or as `<env>:<session>`; a host out of reach is a wait, never his to fix.
  const blocks = !!blocked && blocked.why !== "unreachable" && !staleFailureBlock(blocked.why, meta.status) && names(blocked.sessionId, meta, facts.hostIdOf);
  const group = boardGroupOf(meta, { wait: wait?.kind ?? null, blocked: blocks, resolved, showing: !!digest?.looks?.showing, asks: !!facts.asks?.(meta.id), between: digest?.eta?.job?.between });
  return { group, wait, landing, blocks };
}

/**
 * The board's rows from the store's metas, the answer's children it does
 * not hold and the batch's own list, as refs. The list speaks for a child
 * the store does not hold, or holds from a host out of reach (`live`); a
 * child the store follows live keeps its own host and status, which are
 * newer than the list's last answer. `previous` lends every ref whose
 * signature is unchanged, and the whole layout when nothing moved, so the
 * list re-renders only when a row joins, leaves, changes section, plan or
 * host.
 */
export function boardLayout(
  masterId: string,
  metas: readonly SessionMeta[],
  metaOf: (id: string) => SessionMeta | null,
  answer: readonly SessionMeta[],
  listed: readonly BatchChild[],
  previous: BoardLayout = EMPTY_LAYOUT,
  live: (environmentId: string) => boolean = () => false,
  removed: (id: string) => boolean = () => false,
  facts: LayoutFacts = NO_FACTS,
): BoardLayout {
  const down = new Set(listed.filter((c) => c.linkDown).map((c) => c.sessionId));
  listed = listed.filter((c) => {
    const held = metaOf(c.sessionId);
    // A child deleted since the list was answered leaves at once, not at the next answer.
    if (!held) return !removed(c.sessionId);
    return !live(held.environmentId);
  });
  const extra = answer.filter((m) => !metaOf(m.id) && m.masterId === masterId && !m.parentId && !m.archived);
  const children = extra.length ? [...masterChildrenOf(metas, masterId), ...extra].sort((a, b) => a.createdAt - b.createdAt) : masterChildrenOf(metas, masterId);
  const answered = extra.length ? lookupOf(extra) : () => undefined;
  const rows = mergeBatchChildren(foldRows(children, (id) => metaOf(id) ?? answered(id), masterId), listed, masterId);
  const before = new Map(previous.rows.map((r) => [r.key, r]));
  const landingOf = landingsOf(facts.landed, facts.hostIdOf);
  let same = rows.length === previous.rows.length;
  const refs = rows.map((row, i): BoardRowRef => {
    const stored = metaOf(row.meta.id);
    const digest = facts.digestOf?.(row.meta.id);
    const { group, wait } = rowPlace(row.meta, digest, facts, landingOf, down.has(row.meta.id));
    const ref: BoardRowRef = {
      key: row.key,
      id: row.meta.id,
      planId: row.plan?.id ?? null,
      group,
      wait: wait?.kind ?? null,
      at: group === "landed" ? (digest?.since ?? row.meta.updatedAt) : wait?.kind === "limit" ? (digest?.since ?? 0) : 0,
      until: wait?.kind === "limit" ? (wait.until ?? resetOf(row.meta)) : 0,
      ...(digest?.eta ? { timed: true } : {}),
      environmentId: row.meta.environmentId,
      fallback: stored ? null : row.meta,
      override:
        stored && (stored.environmentId !== row.meta.environmentId || stored.status !== row.meta.status)
          ? { environmentId: row.meta.environmentId, status: row.meta.status }
          : null,
    };
    const had = before.get(ref.key);
    const kept = had && refSig(had) === refSig(ref) ? had : ref;
    if (kept !== previous.rows[i]) same = false;
    return kept;
  });
  if (same) return previous;
  const by = new Map<BoardGroupId, BoardRowRef[]>();
  for (const ref of refs) (by.get(ref.group) ?? by.set(ref.group, []).get(ref.group)!).push(ref);
  const groups = BOARD_GROUPS.filter((g) => by.has(g.id)).map((g) => ({ ...g, rows: by.get(g.id)! }));
  return { rows: refs, groups };
}

const subscribeMetas = (listener: () => void): (() => void) => sessionStore.onMetaChange(listener);
const storeMetaOf = (id: string): SessionMeta | null => sessionStore.metaOf(id);

/** The board's layout, the same object until a row joins, leaves, or changes section, plan or host. */
export function useBoardLayout(
  masterId: string,
  answer: readonly SessionMeta[],
  listed: readonly BatchChild[],
  live: (environmentId: string) => boolean,
  digests?: BoardDigests,
  blocked: BatchState["blocked"] = null,
  landed?: readonly string[],
  landedAt?: BatchState["landedAt"],
  finishedAt?: number | null,
): BoardLayout {
  const cache = useRef<BoardLayout>(EMPTY_LAYOUT);
  // What that layout stood on: while none of it moved, a push (another thread's step, a child's context) lays nothing out.
  const laid = useRef<{ metas: readonly SessionMeta[]; inputs: readonly unknown[] } | null>(null);
  // The metas, and the digests' wait and time in state: a task tick or a last word lays nothing out.
  const subscribe = useCallback(
    (listener: () => void) => {
      const offMetas = subscribeMetas(listener);
      const offFacts = digests?.subscribeFacts(listener);
      return () => {
        offMetas();
        offFacts?.();
      };
    },
    [digests],
  );
  const facts = useMemo<LayoutFacts>(
    () => ({ digestOf: digests ? (id) => digests.get(id) : undefined, blocked, landed, landedAt, finishedAt, hostIdOf: (slot) => sessionStore.hostIdOf(slot), asks: agentAsks }),
    [digests, blocked, landed, landedAt, finishedAt],
  );
  // A child the store held and no longer does was removed by its host: the
  // batch's list, answered before that, must not stand it back up.
  const gone = useRef<{ held: Set<string>; removed: Set<string> }>({ held: new Set(), removed: new Set() });
  const layout = useSyncExternalStore(subscribe, () => {
    // A row's plan is read by its id, archived or not.
    const metas = sessionStore.metasNamed();
    const inputs = [masterId, answer, listed, live, facts, digests?.factsVersion];
    const kept = laid.current;
    if (kept && kept.inputs.every((input, i) => input === inputs[i]) && sameMetas(kept.metas, metas, LAYOUT_FIELDS)) {
      kept.metas = metas;
      return cache.current;
    }
    laid.current = { metas, inputs };
    const seen = gone.current;
    for (const c of listed) {
      if (storeMetaOf(c.sessionId)) seen.held.add(c.sessionId);
      else if (seen.held.has(c.sessionId)) seen.removed.add(c.sessionId);
    }
    cache.current = boardLayout(masterId, sessionStore.metas(), storeMetaOf, answer, listed, cache.current, live, (id) => seen.removed.has(id), facts);
    return cache.current;
  });
  // A build's row takes its plan's title, and the plan is archived once the build starts. The master above, archived
  // or not, is where its standing rules come from (standingEdit.ts).
  const plans = useMemo(() => layout.rows.map((row) => storeMetaOf(row.id)?.planThreadId), [layout]);
  useWanted([useSessionMetaValue(masterId, (meta) => meta.masterId), ...plans]);
  return layout;
}

/** A row's meta as the board shows it: the store's (with the batch's word
 *  on its host and status), else the fallback. The same object while
 *  neither changed. */
export function useRowMeta(ref: Pick<BoardRowRef, "id" | "fallback" | "override">): SessionMeta | null {
  const stored = useSessionMeta(ref.id);
  const { override, fallback } = ref;
  return useMemo(() => (stored ? (override ? { ...stored, ...override } : stored) : fallback), [stored, override, fallback]);
}

/** The rows with their metas as the store holds them now, for the menus,
 *  the dialogs and the archive split (read when one opens, never per frame). */
export function rowModels(layout: BoardLayout): MasterRowModel[] {
  const out: MasterRowModel[] = [];
  for (const ref of layout.rows) {
    const stored = storeMetaOf(ref.id);
    const meta = stored ? (ref.override ? { ...stored, ...ref.override } : stored) : ref.fallback;
    if (!meta) continue;
    const plan = ref.planId ? storeMetaOf(ref.planId) : null;
    out.push({ key: ref.key, meta, plan, title: plan?.title || meta.title });
  }
  return out;
}

/** Whether a live subagent under a row waits on him, or an act of its on a server does: read with the layout, which every meta change already reads. */
export function agentAsks(id: string): boolean {
  return !!sessionStore.metaOf(id)?.serverAsks || subtreeOf({ get: sessionStore.childrenOf }, id).some((m) => m.status === "waiting");
}

/** The rows' subagents: only changed subtrees are rebuilt; a new layout
 *  adds and prunes rows, keeping summaries for those that stayed. */
export function useAgentSummaries(masterId: string, layout: BoardLayout): AgentSummaries {
  const summaries = useMemo(() => new AgentSummaries(), [masterId]);
  useLayoutEffect(() => {
    const ids = layout.rows.map((r) => r.id);
    const index = { get: sessionStore.childrenOf };
    summaries.update(ids, index, new Set());
    return sessionStore.onMetaChange((changes) => summaries.update(ids, index, changes.affected));
  }, [layout, summaries]);
  return summaries;
}

/** Whether `id` is a row of the board or a subagent under one, by the
 *  store's parentId chain (a far child's agents carry its bare id). */
export function underRow(id: string, rows: readonly Pick<BoardRowRef, "id">[]): boolean {
  const ids = new Set(rows.map((r) => r.id));
  const seen = new Set<string>();
  for (let at: string | null | undefined = id; at && !seen.has(at); at = sessionStore.metaOf(at)?.parentId) {
    if (ids.has(at)) return true;
    seen.add(at);
  }
  return false;
}

/** The board shows while the batch has a row, or a step still runs (a batch
 *  archived by `then` keeps its board until its last step ends), or the master has named a thread it will start
 *  (`planned`: what is coming is the board's to say before the first thread exists); otherwise
 *  the master is its transcript alone. */
export function boardShown(layout: Pick<BoardLayout, "rows">, running: boolean, needs = 0, planned = false): boolean {
  return layout.rows.length > 0 || running || needs > 0 || planned;
}

/** Whether the master has named a thread it will start and has not. */
export const hasPlanned = (eta: BatchEta | null): boolean => !!eta?.coming.some((c) => c.kind === "planned");

/** Whether the batch has a past: something landed, a step ran, or it ended. A master with one keeps its board for
 *  the account it wrote, after the last thread is archived; one that has started nothing is its transcript alone. */
export function batchHasPast(batch: Pick<BatchState, "landed" | "landedCount" | "finishedAt" | "steps">): boolean {
  return batch.landed.length > 0 || (batch.landedCount ?? 0) > 0 || batch.finishedAt !== null || batch.steps.some((step) => step.status !== "pending");
}

// ── the model ───────────────────────────────────────────────────────────

export type MasterModel = {
  layout: BoardLayout;
  /** The batch's whole state, outside React: a step's row follows its own step, a menu reads it when it opens. */
  batch: BatchHolder;
  /** What the board draws from it (`useBatchView`). */
  view: BatchView;
  /** `boardShown` for this layout and batch. */
  showBoard: boolean;
  digests: BoardDigests;
  /** Each row's subagents, refreshed only when its subtree changes. */
  summaries: AgentSummaries;
  /** The first `batch.board` answer is in. */
  loaded: boolean;
  landed: ReadonlySet<string>;
  /** The child open in the board's place, if any. */
  openId: string | null;
  setOpenId: (id: string | null) => void;
};

export function useMasterModel(master: Pick<SessionMeta, "id" | "environmentId">): MasterModel {
  const board = useBoard(master.id, master.environmentId);
  const view = useBatchView(board.batch);
  const listed = useMemo(() => batchChildrenOf(view), [view]);
  const statuses = useEnvironmentStatuses();
  const live = useCallback((environmentId: string) => statuses.get(environmentId)?.transport === "open", [statuses]);
  const layout = useBoardLayout(master.id, board.children, listed, live, board.digests, view.blocked, view.landed, view.landedAt, view.finishedAt);
  // The other hosts in reach with rows on the board, as one stable key.
  const farHosts = useMemo(
    () => [...new Set(layout.rows.map((r) => r.environmentId))].filter((id) => id !== master.environmentId && live(id)).sort().join("\n"),
    [layout, master.environmentId, live],
  );
  useFarDigests(master.id, farHosts, board.digests);
  const summaries = useAgentSummaries(master.id, layout);
  useLayoutEffect(() => {
    board.digests.retain(new Set(layout.rows.map((r) => r.id)));
  }, [layout, board.digests]);
  const landed = useMemo(() => new Set(view.landed), [view.landed]);
  const [openId, setOpenId] = useState<string | null>(null);
  // A child that left the batch (archived, removed) closes its view, and
  // so does an agent of one (a row's agent lines open in the same place).
  useEffect(() => {
    if (openId && !underRow(openId, layout.rows)) setOpenId(null);
  }, [layout, openId]);
  const planned = useSyncExternalStore(board.batch.subscribeEta, () => hasPlanned(board.batch.etaOf()));
  return { layout, batch: board.batch, view, showBoard: boardShown(layout, view.running, view.needs.length, planned), digests: board.digests, summaries, loaded: board.loaded, landed, openId, setOpenId };
}

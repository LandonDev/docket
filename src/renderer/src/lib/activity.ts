import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { unwrapBashCommand } from "@server/shared/bashMarks";
import type { BackgroundTaskKind, EndedTask, RunLife } from "@server/shared/events";
import type { MacBridgeRequest } from "@server/shared/contract-macbridge";
import type { TaskLog } from "@server/shared/contract";
import { STALE_WATCH_MS, isStaleWatch } from "@server/shared/watch";
import { COMPUTER_TIER_WORDS } from "@server/shared/statusWords";
import { FRESH_MS, endedWords, lifeWords } from "@server/shared/runWords";
import { stopComputer, useComputerEntries, type ComputerEntry } from "./computerSessions";
import { stopLiveServer, useLiveDevServers, type LiveServer } from "./devServers";
import { stopMacBridgeAll, useMacBridgeRunning } from "./macBridge";
import { killBackground, stopTask, taskLog } from "./tcserver/commands";
import { watchSection, type Section } from "./rightPanel";
import { useSessionMeta } from "./tcserver/store";
import { useSessionTree } from "./tcserver/metaSelect";
import type { SessionMeta } from "./tcserver/types";

/**
 * A thread's background work as the right panel's Activity section and the
 * watching strip read it: the meta's `background` (CLAUDE.md "Background
 * work and watching") joined with the thread's dev servers, its running
 * Mac calls and its live computer sessions. One row per task, one for a
 * master's batch and one per computer session this desktop cannot draw; a
 * session it can draw is the Computer section's (lib/computerSection.ts) and
 * subagents are the Agents section's, never a row here: each thing is shown
 * once.
 */

export type ActivityKind = BackgroundTaskKind | "batch" | "dev" | "mac" | "computer";

export type StopTarget =
  | { type: "task"; sessionId: string; taskId: string }
  | { type: "dev"; server: LiveServer }
  | { type: "mac"; request: MacBridgeRequest }
  | { type: "computer"; entry: ComputerEntry };

export interface ActivityRow {
  key: string;
  kind: ActivityKind;
  label: string;
  /** A shell task's command, when it says more than the label. */
  detail?: string;
  since: number;
  stop?: StopTarget;
  /** A computer row's tier in a person's words, drawn muted after the label ("in the background"). */
  tierWords?: string;
  /** What a click opens: the task's output, the dev servers pane, a computer session's lines (a card on its Mac, a held step). */
  open?: "log" | "dev" | "lines";
  /** `log` rows: the task whose output session.taskLog reads. */
  taskId?: string;
  /** `dev` rows: the dev servers pane's key for the server. */
  devKey?: string;
  /** `computer` rows: the session, for its lines and its Stop. */
  computer?: ComputerEntry;
  /** A command or a monitor: what the host has seen of its life (when it last printed, a quiet, a count). */
  life?: RunLife;
  /** `log` rows: where the output is read from, by name, the first the one to open ("suite10.log", "Output"). */
  sources?: string[];
  /** The index in `sources` to open first, when not the first (the host's: a log not there yet, or one it cannot read). */
  opens?: number;
  /** A command the open turn waits on: it has no Stop of its own (the turn's Stop ends it). */
  foreground?: boolean;
  /** The call that started it: a command keeps its row when it moves to the background. */
  callId?: string;
  /** It ended a short while ago: when, and how. */
  ended?: { at: number; outcome: EndedTask["outcome"] };
}

export interface ActivitySources {
  meta: Pick<SessionMeta, "id" | "status" | "background"> & Partial<Pick<SessionMeta, "busyWith">>;
  /** Dev servers the thread or one of its subagents opened. */
  devServers: LiveServer[];
  /** The thread's Mac calls in flight. */
  macCalls: MacBridgeRequest[];
  /** The live computer sessions of the thread's tree, on its host. */
  computer?: ComputerEntry[];
}

/** A shell command writes an output file the host can tail, and so does a monitor (its events, as the CLI reads them). */
const LOG_KINDS: ReadonlySet<ActivityKind> = new Set(["shell", "monitor"]);
const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The rows, the batch first, then oldest first. */
export function activityRows(src: ActivitySources): ActivityRow[] {
  const bg = src.meta.background;
  const head: ActivityRow[] = [];
  const rest: ActivityRow[] = [];
  // A master watching with every batch thread done and nothing else live waits on its batch's steps
  // (a finished batch keeps its tally, so its own monitor alone is no steps row).
  const steps = src.meta.status === "watching" && !bg?.tasks.length && !bg?.agents.length;
  if (bg?.batch && (bg.batch.out > 0 || steps)) {
    head.push({
      key: "batch",
      kind: "batch",
      label: bg.batch.out > 0 ? `${bg.batch.out} of ${bg.batch.total} batch threads` : "Batch steps",
      since: bg.watchingSince ?? Date.now(),
    });
  }
  for (const t of bg?.tasks ?? []) {
    const cron = t.kind === "cron";
    // The host's guard marks a call's shell; the row shows the command as written.
    const command = t.command ? unwrapBashCommand(t.command) : undefined;
    // A background shell that opened a listed dev server is that server's row.
    if (src.devServers.some((s) => opened(s, t.callId, command))) continue;
    rest.push({
      key: `task:${t.id}`,
      kind: t.kind,
      label: cron ? upperFirst(t.label) : t.label,
      ...(command && command !== t.label ? { detail: command } : {}),
      since: t.startedAt,
      // A command the open turn waits on ends with the turn's Stop, never one of its own.
      ...(cron || t.foreground ? {} : { stop: { type: "task" as const, sessionId: src.meta.id, taskId: t.id } }),
      ...(LOG_KINDS.has(t.kind) ? { open: "log" as const, taskId: t.id } : {}),
      ...(t.life ? { life: t.life } : {}),
      ...(t.sources ? { sources: t.sources } : {}),
      ...(t.opens ? { opens: t.opens } : {}),
      ...(t.foreground ? { foreground: true } : {}),
      ...(t.callId ? { callId: t.callId } : {}),
    });
  }
  for (const server of src.devServers) {
    rest.push({
      key: `dev:${server.key}`,
      kind: "dev",
      // What it is in plain words ("Vite dev server"), never its port: the dev servers pane it opens shows that.
      label: server.title || "Dev server",
      since: server.startedAt,
      stop: { type: "dev", server },
      open: "dev",
      devKey: server.key,
    });
  }
  for (const request of src.macCalls) {
    // A computer call through the bridge is its session's row, never a command's.
    if (request.status !== "running" || (request.kind as string) === "computer") continue;
    rest.push({
      key: `mac:${request.id}`,
      kind: "mac",
      label: request.command ?? "Mac command",
      since: request.createdAt,
      stop: { type: "mac", request },
    });
  }
  // A session this desktop can draw is the Computer section's: its window, its steps and its Stop are there.
  // an idle page (the box's, after its last act) is nothing running
  for (const entry of src.computer ?? []) if (!entry.previewable && !entry.row.idle) rest.push(computerRow(entry));
  rest.sort((a, b) => a.since - b.since);
  // What just ended, last and newest first: its row says how it ended and still opens its output.
  const ended: ActivityRow[] = (bg?.ended ?? []).map((t) => {
    const command = t.command ? unwrapBashCommand(t.command) : undefined;
    return {
      key: `ended:${t.id}`,
      kind: t.kind,
      label: t.label,
      ...(command && command !== t.label ? { detail: command } : {}),
      since: t.startedAt,
      ...(LOG_KINDS.has(t.kind) ? { open: "log" as const, taskId: t.id } : {}),
      ...(t.sources ? { sources: t.sources } : {}),
      ...(t.opens ? { opens: t.opens } : {}),
      ...(t.callId ? { callId: t.callId } : {}),
      ended: { at: t.endedAt, outcome: t.outcome },
    };
  });
  return [...head, ...rest, ...ended];
}

/** The row whose output shows before the reader picks one: the row the thread's line names (`busyWith.item`), else
 *  the oldest live row that opens onto output, else what ended last (how it ended is what he came to read), else none. */
export function leadRow(rows: readonly ActivityRow[], item: string | null | undefined): ActivityRow | null {
  const named = item ? rows.find((r) => r.taskId === item && !r.ended) : undefined;
  return named ?? rows.find((r) => r.open === "log" && !r.ended) ?? rows.find((r) => r.open === "log") ?? null;
}

/** Whose output the Activity section shows: a row by its key, and by the call that started it, so a command keeps
 *  its place when it moves to the background. */
export type ActivityPick = { key: string; callId?: string };

const picks = new Map<string, ActivityPick>();
const pickListeners = new Set<() => void>();
const onPick = (l: () => void): (() => void) => {
  pickListeners.add(l);
  return () => {
    pickListeners.delete(l);
  };
};

/** The reader's pick per thread, kept outside the section: it holds while the panel is closed or shows another
 *  section, and a press on the thread's line can name the item the line is about. Never persisted. */
export const activityPick = {
  get: (threadId: string): ActivityPick | null => picks.get(threadId) ?? null,
  set(threadId: string, pick: ActivityPick): void {
    const prev = picks.get(threadId);
    if (prev?.key === pick.key && prev.callId === pick.callId) return;
    picks.set(threadId, pick);
    for (const l of pickListeners) l();
  },
  /** Test seam. */
  clear(): void {
    picks.clear();
    for (const l of pickListeners) l();
  },
};

export function useActivityPick(threadId: string): ActivityPick | null {
  return useSyncExternalStore(
    onPick,
    () => activityPick.get(threadId),
    () => null,
  );
}

/** The row a pick means among these rows: the one with its key, else the one its call became. */
export function pickedRow(rows: readonly ActivityRow[], pick: ActivityPick | null): ActivityRow | undefined {
  if (!pick) return undefined;
  return rows.find((r) => r.key === pick.key && r.open === "log") ?? (pick.callId ? rows.find((r) => r.callId === pick.callId && r.open === "log") : undefined);
}

/** What a press on a thread's line opens: Activity on the item the line names when that is a command or a monitor
 *  (its output is there), else its subagents when it waits on any, else Activity. */
export function lineOpens(meta: Pick<SessionMeta, "background" | "busyWith"> | null | undefined): { section: Section; pick?: ActivityPick } {
  const item = meta?.busyWith?.item;
  const task = item ? meta?.background?.tasks.find((t) => t.id === item) : undefined;
  if (task && LOG_KINDS.has(task.kind)) return { section: "activity", pick: { key: `task:${task.id}`, ...(task.callId ? { callId: task.callId } : {}) } };
  return { section: watchSection(meta?.background) };
}

/** "Untitled in TextEdit" for the app the session used last (the one its preview shows); the app alone when its window has no title; "Computer use" before any app. */
export function computerLabel(entry: ComputerEntry): string {
  const app = entry.row.apps[0];
  if (!app) return "Computer use";
  return app.window ? `${app.window} in ${app.name}` : app.name;
}

function computerRow(entry: ComputerEntry): ActivityRow {
  const { row } = entry;
  const opens = row.running?.held === true || !!row.asking;
  return {
    key: `computer:${entry.host}:${row.threadId}`,
    kind: "computer",
    label: computerLabel(entry),
    ...(row.tier ? { tierWords: COMPUTER_TIER_WORDS[row.tier] } : {}),
    since: row.since,
    stop: { type: "computer", entry },
    ...(opens ? { open: "lines" as const } : {}),
    computer: entry,
  };
}

/** The server came from this task: by the call that opened it, else (an id missing) by its command. */
function opened(server: LiveServer, callId: string | undefined, command: string | undefined): boolean {
  if (server.callId && callId) return server.callId === callId;
  return !!command && command === server.command;
}

/** One fact about a row's life, for the line under its name or the head of its output, and its tone. */
export interface RowFact {
  text: string;
  /** warning: it has gone quiet past what is normal for it, or never started; danger: it failed. */
  tone: "muted" | "warning" | "danger";
  /** The count its tool printed last, "79 of 94". */
  count?: string;
  /** Its output is moving now (or has not begun): the output itself says as much to whoever is reading it. */
  fresh?: boolean;
}

/** A command's or a monitor's one fact: how it ended, else what the host has seen of its output ("Last output 4m
 *  ago", "No output for 11m", "Not started", "Watches gate.log"); null when there is nothing true to say. */
export function rowFact(row: ActivityRow, now: number): RowFact | null {
  if (now <= 0) return null;
  if (row.ended) return { text: endedWords(row.ended.outcome, row.ended.at, now), tone: row.ended.outcome === "failed" ? "danger" : "muted" };
  const text = lifeWords(row.life, now);
  if (!text) return null;
  const count = row.life?.count;
  const alarm = row.life?.quietSince !== undefined || !!row.life?.notStarted;
  const at = row.life?.lastOutputAt;
  return {
    text,
    tone: alarm ? "warning" : "muted",
    // The count in the file a wait watches is another command's, never said as the wait's own.
    ...(count && !row.life?.watches ? { count: `${count.done} of ${count.total}` } : {}),
    ...(!alarm && (at === undefined || now - at < FRESH_MS) ? { fresh: true } : {}),
  };
}

/** Which of a row's sources a console reads: the index the reader chose, else the one the host says to open first
 *  (the log its command names, where the output is; its own output while that log is not there or cannot be
 *  read); the last source is the item's own output, which the host reads with no index. */
export function sourceOf(row: Pick<ActivityRow, "sources" | "opens">, chosen: number | undefined): { index: number; own: boolean } {
  const count = row.sources?.length ?? 1;
  const first = row.opens !== undefined && row.opens < count ? row.opens : 0;
  const index = chosen !== undefined && chosen < count ? chosen : first;
  return { index, own: index === count - 1 };
}

/** How long after a read of a log that fell to "Output" it is tried again, while "Output" stands in for it. */
export const FELL_RETRY_MS = 5_000;

type ReadLog = (sessionId: string, taskId: string, from?: number, source?: number) => Promise<TaskLog>;

/** The retry read in flight, by reader, then by thread, item and source: kept outside any one effect, so a pane hidden
 *  and shown again waits on the read it started rather than sending another. True when the log answered (it is there and may be read). */
const retrying = new WeakMap<ReadLog, Map<string, Promise<boolean>>>();

/**
 * A log a console meant to read, which the host answered with the item's own output in place of (the log is being
 * written over, or refused for a moment): "Output" stands in for it (`standIn`), the place meant kept apart and never
 * moved, until the host's word on what opens first moves (`opens`: the log is back, or gone for good), `clear` (his
 * press on a place), or a read of the log succeeds again, when the log meant opens once more. While it stands in and is
 * on screen (`active`), the log is read again every FELL_RETRY_MS, one read at a time per item and source: the next
 * waits for the last to answer, so a slow link never stacks them. Activity's console and the narrow one under the
 * working line share it, so both come back to the log the same way.
 */
export function useLogFallback({
  sessionId,
  taskId,
  item,
  opens,
  index,
  active,
  read = taskLog,
}: {
  sessionId: string;
  taskId: string | undefined;
  /** The item the console shows (its call, else its task): a fallback is kept per item. */
  item: string | null;
  /** The host's word on what opens first. */
  opens: number | null;
  /** The log meant, by its index; undefined when the place meant is the item's own output. */
  index: number | undefined;
  active: boolean;
  read?: ReadLog;
}): { standIn: boolean; fall: () => void; clear: () => void } {
  const [fell, setFell] = useState<Record<string, { opens: number | null; index: number }>>({});
  const at = item ? fell[item] : undefined;
  // The host's word moved: the fallback is spent, whatever it says next.
  if (item && at !== undefined && at.opens !== opens) setFell((prev) => without(prev, item));
  const standIn = !!item && index !== undefined && at?.opens === opens && at.index === index;
  const retryItem = standIn ? item : null;
  useEffect(() => {
    if (!retryItem || !taskId || index === undefined || !active) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const key = `${sessionId}\n${taskId}\n${index}`;
    const pending = retrying.get(read) ?? new Map<string, Promise<boolean>>();
    retrying.set(read, pending);
    const again = (): void => {
      if (alive) timer = setTimeout(retry, FELL_RETRY_MS);
    };
    // The first read of the log that answers spends the fallback, and the log opens in a console of its own.
    const heard = (back: Promise<boolean>): void => {
      void back.then((good) => {
        if (!alive) return;
        if (!good) return again();
        setFell((prev) => (prev[retryItem]?.opens === opens && prev[retryItem]?.index === index ? without(prev, retryItem) : prev));
      });
    };
    const retry = (): void => {
      timer = null;
      const back = read(sessionId, taskId, undefined, index).then(
        (log) => !log.own && log.source !== "none",
        () => false,
      );
      pending.set(key, back);
      void back.then(() => {
        if (pending.get(key) === back) pending.delete(key);
      });
      heard(back);
    };
    const inFlight = pending.get(key);
    if (inFlight) heard(inFlight);
    else again();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [retryItem, taskId, index, opens, active, sessionId, read]);
  return {
    standIn,
    fall: () => {
      if (!item || index === undefined) return;
      setFell((prev) => (prev[item]?.opens === opens && prev[item]?.index === index ? prev : { ...prev, [item]: { opens, index } }));
    },
    clear: () => {
      if (item) setFell((prev) => (prev[item] === undefined ? prev : without(prev, item)));
    },
  };
}

/** A map with one key gone. */
function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  const next = { ...map };
  delete next[key];
  return next;
}

/** A row whose work may be stuck: it has gone quiet past what is normal for it, or never started (the host's `life`).
 *  Against an older host, which sends none: a task, a cron or the batch as old as its thread's stale watch. */
export function rowStale(row: ActivityRow, meta: Pick<SessionMeta, "status" | "background" | "busyWith">, now: number): boolean {
  if (row.kind === "dev" || row.kind === "mac" || row.kind === "computer") return false;
  if (row.life) return row.life.quietSince !== undefined || !!row.life.notStarted;
  if (meta.busyWith) return false;
  return isStaleWatch(meta, now) && now - row.since > STALE_WATCH_MS;
}

/** The Activity section exists only with rows to show. */
export function hasActivity(rows: readonly ActivityRow[]): boolean {
  return rows.length > 0;
}

/** The dev servers of a thread's tree: a ledger row by the thread that opened it, a run started from the pane by the thread on screen then. */
export function threadServers(servers: readonly LiveServer[], tree: ReadonlySet<string>): LiveServer[] {
  return servers.filter((s) => tree.has(s.resource?.sessionId ?? s.sessionId ?? ""));
}

/** Every session in the thread's tree, the thread first. */
export function treeIds(rootId: string, metas: readonly SessionMeta[]): Set<string> {
  const ids = new Set([rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const m of metas) {
      if (m.parentId && ids.has(m.parentId) && !ids.has(m.id)) {
        ids.add(m.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** The thread's Activity rows, live. */
export function useActivity(threadId: string): { rows: ActivityRow[]; meta: SessionMeta | null } {
  const meta = useSessionMeta(threadId);
  const servers = useLiveDevServers();
  const macCalls = useMacBridgeRunning({ environmentId: meta?.environmentId, sessionId: threadId });
  // Read by parent: a push of a thread outside the tree renders nothing here.
  const tree = useSessionTree(threadId);
  const computer = useComputerEntries(tree, meta?.environmentId);
  const rows = useMemo(() => {
    if (!meta) return [];
    return activityRows({
      meta,
      devServers: threadServers(servers, tree),
      macCalls,
      computer,
    });
  }, [computer, macCalls, meta, servers, tree]);
  return { rows, meta };
}

/** A row's Stop. */
export function stopActivity(row: ActivityRow): Promise<void> {
  const stop = row.stop;
  if (!stop) return Promise.resolve();
  if (stop.type === "task") return stopTask(stop.sessionId, stop.taskId);
  if (stop.type === "dev") return stopLiveServer(stop.server);
  if (stop.type === "computer") return stopComputer(stop.entry);
  return stopMacBridgeAll([stop.request]);
}

/** Stop everything a watching thread waits on (session.killBackground). */
export function stopAll(sessionId: string): Promise<void> {
  return killBackground(sessionId);
}

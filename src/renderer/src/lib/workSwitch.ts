import { useSyncExternalStore } from "react";
import type { MenuRow } from "../chrome/menuRows";
import type { Link } from "./connection/link";
import type { Environment } from "./connection/types";
import type { OpenFileFn } from "./search";
import type { Session } from "./session";
import type { DraftSource } from "./sourceDraft";

/**
 * The Work switch as this window knows it (docs/agents/work.md "The
 * switch"): one `work.get` per host when its socket opens, kept current by
 * the `work` push. It is first-paint code, so it holds only the answer and
 * the seams Work's own chunk (work/shell) fills when it loads: nothing of
 * Work's screens or wire types comes in through here.
 *
 * The rail, the column and Settings show Work things only while some host
 * has the switch on; with every host off they are today's app. The last
 * answers are remembered so a launch paints the rail it had, and the first
 * answer of this launch replaces them.
 *
 * A remembered host joins the registry later (a saved one after this
 * machine's link, a far one after the box names it). Until then it keeps
 * the rail's heading (`anyOn`) and is no host to ask (`hosts`).
 */

const STORAGE_KEY = "work.on.v1";
const REMEMBERED_GRACE_MS = 15_000;
type Listener = () => void;

function remembered(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

let on = remembered();
/** Whether this window holds a host's link; unset (a test), every answer counts. */
let held: ((environmentId: string) => boolean) | null = null;
/** The hosts of `on` this window holds, the same set until one changes. */
let reachable: ReadonlySet<string> = on;
let outboxWaiting = 0;
let outboxFailed = 0;
let writers: readonly OutboxWriter[] = [];
const listeners = new Set<Listener>();
const links = new Map<string, () => void>();

/** Reads `reachable` again; true when it changed. */
function settle(): boolean {
  const next = held ? new Set([...on].filter(held)) : on;
  if (next.size === reachable.size && [...next].every((id) => reachable.has(id))) return false;
  reachable = next;
  return true;
}

function write(next: Set<string>): void {
  if (next.size === on.size && [...next].every((id) => on.has(id))) return;
  on = next;
  settle();
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...on]));
  } catch {
    // private mode / quota
  }
  for (const listener of listeners) listener();
}

/** One host's switch, as it answered. */
export function setWorkOn(environmentId: string, enabled: boolean): void {
  const next = new Set(on);
  if (enabled) next.add(environmentId);
  else next.delete(environmentId);
  write(next);
}

function attach(link: Link): void {
  links.get(link.environmentId)?.();
  const ask = (): void => {
    link
      .request<{ enabled: boolean }>("work.get")
      .then((answer) => setWorkOn(link.environmentId, !!answer?.enabled))
      // A host from before Work cannot answer: it has no Work. A dropped socket says nothing: the next open asks again.
      .catch((error: unknown) => {
        if (/unknown method|bad request|invalid request/i.test(error instanceof Error ? error.message : String(error))) setWorkOn(link.environmentId, false);
      });
  };
  const offPush = link.onPush((push) => {
    if (push.push === "work") setWorkOn(link.environmentId, !!push.settings.enabled);
  });
  const offOpen = link.onOpen(ask);
  if (link.connected) ask();
  links.set(link.environmentId, () => {
    offPush();
    offOpen();
  });
  // A remembered host counts from here.
  if (settle()) for (const listener of listeners) listener();
}

export const workSwitch = {
  /** Follow the registry: each host's switch while its link lives. */
  connect(registry: { onLink(listener: (link: Link, event: "added" | "removed") => void): () => void; holds?(environmentId: string): boolean }): () => void {
    held = (id) => links.has(id) || !!registry.holds?.(id);
    // A host remembered on that never comes back (unpaired while the app was closed) stops counting once the links have had their time.
    const prune = setTimeout(() => write(new Set([...on].filter((id) => links.has(id)))), REMEMBERED_GRACE_MS);
    const off = registry.onLink((link, event) => {
      if (event === "added") attach(link);
      else {
        links.get(link.environmentId)?.();
        links.delete(link.environmentId);
        setWorkOn(link.environmentId, false);
      }
    });
    if (settle()) for (const listener of listeners) listener();
    return () => {
      clearTimeout(prune);
      off();
    };
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** The hosts whose switch is on, of those this window holds a link to. */
  hosts: (): ReadonlySet<string> => reachable,
  /** Whether any host has Work on, a remembered one included. */
  anyOn: (): boolean => on.size > 0,
  /** Test seam. */
  reset(): void {
    for (const off of links.values()) off();
    links.clear();
    held = null;
    on = new Set();
    reachable = on;
    outboxWaiting = 0;
    outboxFailed = 0;
    writers = [];
    writerReaders = 0;
    lifeosProjects.clear();
    openView = null;
    for (const listener of listeners) listener();
  },
};

/** True while some host has Work on. */
export function useWorkOn(): boolean {
  return useSyncExternalStore(workSwitch.subscribe, workSwitch.anyOn, workSwitch.anyOn);
}

/** The hosts whose switch is on, the same set until one changes. */
export function useWorkHosts(): ReadonlySet<string> {
  return useSyncExternalStore(workSwitch.subscribe, workSwitch.hosts, workSwitch.hosts);
}

/** How many held items wait in the Outbox, across hosts: the Outbox's
 *  milestone (14) sets it; the rail shows its row only while it is above 0. */
export function setOutboxWaiting(count: number): void {
  if (count === outboxWaiting) return;
  outboxWaiting = count;
  for (const listener of listeners) listener();
}

/** Of those waiting, how many failed to send: the rail's Outbox row then shows the failed mark in place of its count. */
export function setOutboxFailed(count: number): void {
  if (count === outboxFailed) return;
  outboxFailed = count;
  for (const listener of listeners) listener();
}

/** Who wrote a held item that waits on him, and on which computer's Outbox it sits. */
export type OutboxWriter = { environmentId: string; sessionId: string };

/**
 * The writers of the items that wait on him, set with the count. A thread asks here, in the main bundle, whether its
 * tree holds one (`useHoldsSend`, lib/threads/agents.ts), so a thread that holds none loads nothing of Work.
 */
export function setOutboxWriters(next: readonly OutboxWriter[]): void {
  if (next.length === writers.length && next.every((w, i) => w.environmentId === writers[i].environmentId && w.sessionId === writers[i].sessionId)) return;
  writers = next;
  for (const listener of listeners) listener();
}

export const outboxWriters = (): readonly OutboxWriter[] => writers;

let writerReaders = 0;
let writersWanted: (() => void) | null = null;

/**
 * A thread on screen reads the writers. While one does, the Outbox's store keeps its lists current as it does for a
 * reader of its own, and it reads what went stale when the first one comes: a send held a moment ago is known here.
 */
export function watchOutboxWriters(): () => void {
  if (writerReaders++ === 0) writersWanted?.();
  return () => void (writerReaders = Math.max(0, writerReaders - 1));
}
export const outboxWritersWatched = (): boolean => writerReaders > 0;
/** The Outbox's store says here what the first reader of the writers starts. */
export const onOutboxWritersWanted = (fn: (() => void) | null): void => void (writersWanted = fn);

export function useOutboxFailed(): number {
  const read = (): number => outboxFailed;
  return useSyncExternalStore(workSwitch.subscribe, read, read);
}

export function useOutboxWaiting(): number {
  const read = (): number => outboxWaiting;
  return useSyncExternalStore(workSwitch.subscribe, read, read);
}

/**
 * What the rail asks of Work's chunk (work/shell/WorkRailHost.tsx registers it
 * when the chunk loads): the rows of the Work heading's + menu and of a
 * code workspace's "LifeOS sector" submenu, and what a pick does. Null
 * until the chunk has loaded.
 */
export interface WorkRailPort {
  addRows(): MenuRow[];
  sectorRows(workspacePath: string): MenuRow[];
  /** A code workspace's or a job's Link to… (docs/agents/workspace-links.md); none where the window may not link. */
  linkRows?(workspacePath: string): MenuRow[];
  pick(action: string, workspacePath: string | null): void;
  /** Hears each change to the rows, so an open menu reads them again. */
  subscribe?(listener: () => void): () => void;
}

let port: WorkRailPort | null = null;
let portWaiters: (() => void)[] = [];
export const workRailPort = {
  get: (): WorkRailPort | null => port,
  set(next: WorkRailPort | null): void {
    port = next;
    if (next) for (const resolve of portWaiters.splice(0)) resolve();
  },
  /** Resolves once the chunk's host has registered (it does so a commit after the chunk lands). */
  ready: (): Promise<void> => (port ? Promise.resolve() : new Promise((resolve) => portWaiters.push(resolve))),
};

/** The menu id of the Work heading's +, and the prefix of every row the port answers. */
export const WORK_ADD_MENU = "work:add";
export const isWorkMenuAction = (action: string): boolean => action.startsWith("work:");

// ── the Work column ────────────────────────────────────────────────────

/** A LifeOS project of a linked Work workspace, as Work's chunk lists it live. */
export interface LifeosProjectRow {
  id: string;
  name: string;
}

const lifeosProjects = new Map<string, readonly LifeosProjectRow[]>();
const NO_PROJECTS: readonly LifeosProjectRow[] = [];

/** A Work workspace's LifeOS projects, set by Work's column (work/shell/WorkColumn.tsx) while it is on screen. */
export function setLifeosProjects(workspaceId: string, rows: readonly LifeosProjectRow[]): void {
  const prev = lifeosProjects.get(workspaceId) ?? NO_PROJECTS;
  if (prev.length === rows.length && prev.every((p, i) => p.id === rows[i]!.id && p.name === rows[i]!.name)) return;
  lifeosProjects.set(workspaceId, rows);
  for (const listener of listeners) listener();
}

export function useLifeosProjects(workspaceId: string | null | undefined): readonly LifeosProjectRow[] {
  const read = (): readonly LifeosProjectRow[] => (workspaceId ? (lifeosProjects.get(workspaceId) ?? NO_PROJECTS) : NO_PROJECTS);
  return useSyncExternalStore(workSwitch.subscribe, read, read);
}

/** The id of a LifeOS project's card before it holds a thread: no project row exists yet. */
export const LIFEOS_CARD = "lifeos:";

/** What the column asks of Work's chunk: the project that holds a LifeOS project's threads, made at the first ask. */
export interface WorkColumnPort {
  openProject(workspaceId: string, lifeosProjectId: string): Promise<string>;
}
let columnPort: WorkColumnPort | null = null;
/** The shown column head's; a release clears only its own claim. */
export const workColumnPort = {
  get: (): WorkColumnPort | null => columnPort,
  claim(port: WorkColumnPort): () => void {
    columnPort = port;
    return () => void (columnPort === port && (columnPort = null));
  },
};

/** A Work view open in the main pane, under the thread strip (Mail, Tasks, Agenda or Files of one workspace). */
export interface OpenWorkView {
  workspaceId: string;
  view: string;
  /** Projects alone: the LifeOS project to stand on (a card's Open project, a sent project chip), or the task (a sent card chip). The view takes it once and clears it. */
  project?: string;
  /** Projects: the task of a sent card chip; Tasks: the task whose sheet to open (a person's page). Taken once, then cleared. */
  task?: string;
  /** Mail alone: the LifeOS mail thread to open (a sent mail chip). The view takes it once and clears it. */
  mail?: string;
  /** Agenda: the LifeOS event to stand on (an invitation's Open in Agenda): the view opens Week at its day, then clears it. A meeting's page (view `prep`): the event the page is of, kept while it shows. */
  event?: string;
  /** People alone: the LifeOS person whose page to open (a sender pressed in Mail, an attendee in Agenda, a sent person chip). Taken once, then cleared. */
  person?: string;
  /** A way in that still names the Docs view (`view: "docs"`, which folded into Files): the LifeOS document to open in a Files tab; none stands on the LifeOS place. Taken once by work/shell/WorkViewPage.tsx. */
  doc?: { id: string; title: string };
  /** Messages alone: the LifeOS conversation to open (a sent conversation chip, a search hit, a tell), and the message in it to stand on. Taken once, then cleared. */
  chat?: string;
  message?: string;
  /** Scheduling: its poll or page, "poll:<id>" or "page:<id>". */
  at?: string;
}
let openView: OpenWorkView | null = null;
/** How many times he has chosen somewhere to go: see `choose`. */
let choice = 0;

/** What makes two ways in the same: every field. */
const SAME = ["workspaceId", "view", "project", "task", "mail", "event", "person", "doc", "chat", "message", "at"] as const;
export function openWorkView(next: OpenWorkView | null): void {
  if (SAME.every((k) => openView?.[k] === next?.[k])) return;
  // Another view is a choice of his. The same view shedding what it was opened on (Agenda taking its event) is not.
  if (next && (openView?.workspaceId !== next.workspaceId || openView?.view !== next.view)) choice++;
  openView = next;
  for (const listener of listeners) listener();
}

/** The view open now, read outside React. */
export const workViewNow = (): OpenWorkView | null => openView;

/** Claim the window at the press. A slow file or thread may open only if stillChosen accepts this number. */
export const choose = (): number => ++choice;

/**
 * Whether a door that took `mine` and saw `before` open may still show its view in `workspaceId`: nothing was
 * chosen since, and he has not left this workspace's own view for a thread. A view of another workspace that
 * went away is the window entering this one (WorkViewSurface), not a move of his.
 */
export function stillChosen(mine: number, before: OpenWorkView | null, workspaceId: string): boolean {
  if (mine !== choice) return false;
  return !(openView === null && before?.workspaceId === workspaceId);
}

export function useWorkView(): OpenWorkView | null {
  const read = (): OpenWorkView | null => openView;
  return useSyncExternalStore(workSwitch.subscribe, read, read);
}

/** A Work view frame is kept hidden (lib/keptPlaces.ts): App keeps its surface mounted. */
let keptFrames = false;
export function setKeptFrames(on: boolean): void {
  if (on !== keptFrames) for (const listener of ((keptFrames = on), listeners)) listener();
}
const readKept = (): boolean => keptFrames;
export const useKeptFrames = (): boolean => useSyncExternalStore(workSwitch.subscribe, readKept, readKept);

function registration<T>() {
  let value: T | null = null;
  return {
    get: () => value,
    set(next: T | null) {
      value = next;
    },
  };
}

/** How Work's views start a thread (App registers it): a new thread's draft, focused, in `projectId` or none,
 *  in the window's workspace or, given `cwd`, in that workspace, which the window moves to (a task's code
 *  thread); answers the draft's id, which the caller gives its chip (`source`: lib/sourceDraft.ts). */
type StartPort = (projectId: string | null, cwd?: string, source?: DraftSource) => string;
export const workStartPort = registration<StartPort>();

/** How Work's views open a thread (App registers it): a routine's run, the thread that set a watch. */
type OpenWorkThread = (sessionId: string, failed?: () => void) => void;
export const workOpenPort = registration<OpenWorkThread>();

/** How a page of Work's moves the window to a workspace as its rail row does (App registers it); `after`, its view,
 *  lands in the entry's commit. */
export type WorkEntry = { workspaceId: string; environmentId?: string; sector?: string | null };
type EnterPort = (path: string, after?: () => void, owner?: WorkEntry) => void;
export const workEnterPort = registration<EnterPort>();

/**
 * How a chat docked beside a file gets what only App has (App registers it; work/files/dockThread.ts): `draft` answers a
 * new thread's draft in the workspace, seeded as New thread seeds one, with `id` when one is given (the dock's draft
 * from before, so its composer keeps what he typed). It places no tab, records no project draft and leaves the view
 * where it is; nothing is on the host until the draft's first send. `openFile` and `openDiff` are a pane's own, for
 * the links in the docked transcript.
 */
export interface WorkDockPort {
  draft(workspace: { id: string; environmentId: string; path: string }, id?: string): Session;
  openFile: OpenFileFn;
  openDiff(path?: string): void;
}
export const workDockPort = registration<WorkDockPort>();

/** A file drop Work opens (work/canvas/fileDrop.tsx), marked first; the composer lets it pass. */
const claimedDrops = new WeakSet<Event>();
export const claimFileDrop = (event: Event): void => void claimedDrops.add(event);
export const fileDropClaimed = (event: Event): boolean => claimedDrops.has(event);

/** Open File…, filled by work/canvas/fileDrop.tsx; empty, the row is greyed. */
type FilePort = { can(): boolean; open(): void };
let filePort: FilePort | null = null;
export const workFilePort = {
  get: () => filePort,
  set(next: FilePort | null): void {
    filePort = next;
    for (const listener of listeners) listener();
  },
};

/** Where the Work page's pick of a home is kept (its writer is work/shell/actions.ts `setWorkHome`). */
export const WORK_HOME_KEY = "work.home.v1";

/**
 * The host new Work things go to (a Work workspace from the + menu, a Work
 * Chat): the one picked on the Work page, else the box (the Linux host, the
 * owner's default), else this machine, else any; always one whose switch is
 * on. Null while no host has Work on.
 */
export function workHome(environments: readonly Pick<Environment, "id" | "platform">[], primary: string): string | null {
  const candidates = environments.filter((e) => reachable.has(e.id));
  let picked: string | null = null;
  try {
    picked = globalThis.localStorage?.getItem(WORK_HOME_KEY) ?? null;
  } catch {
    picked = null;
  }
  if (picked && candidates.some((e) => e.id === picked)) return picked;
  return (candidates.find((e) => e.platform === "linux") ?? candidates.find((e) => e.id === primary) ?? candidates[0])?.id ?? null;
}

/**
 * What the plays answer (docs/agents/work-plays.md), filled by Work's shell
 * while Work is on: Run a play… on a mail, task, event or file of a
 * workspace, with that thing's chip, and Save as a play… on a Work thread.
 * The chip is typed loosely here so the first paint takes nothing of Work's.
 */
export interface WorkPlayPort {
  run(ask: { environmentId: string; workspaceId: string; chip: { kind: string; label: string } }): void;
  save(ask: { environmentId: string; sessionId: string }): void;
  /** Whether this window's key may save a play there (`linkMay`). */
  maySave(environmentId: string): boolean;
}
export const workPlayPort = registration<WorkPlayPort>();

import { useMemo, useSyncExternalStore } from "react";
import type { ServerRun, ServersState, ServerTerminal } from "@shared/contract-servers";
import { farThread } from "@shared/servers/peer";
import { loadToast } from "../components/ui/toaster";
import { registry } from "./connection/registry";
import type { ServerStepAt } from "./serverSteps";
import { servers, wordsOf, type ServersKept } from "./servers";
import { sessionStore } from "./tcserver/store";
import { answersFor, seatOf, setSeat, subscribeMetas } from "./threadServers";
import { isJobThread } from "./workRow";

/**
 * What a thread has on a server, as its pane shows it: the terminals and commands of its rows at home whose thread is
 * this one, the view he is on, and his own open. Which servers there are is lib/threadServers.ts.
 */

/** A thread as home's rows name it: by its own id where it runs on home, else with its computer's. Null until that is known. */
export function threadKey(sessionId: string, threadHost: string | undefined, homeHost: string | undefined): string | null {
  if (!threadHost || !homeHost) return null;
  return threadHost === homeHost ? sessionId : farThread(threadHost, sessionId);
}
const hostOf = (env: string): string | undefined => registry.statusOf(env).lastHello?.environmentId;
const keyOf = (sessionId: string, homeEnv: string): string | null => threadKey(sessionId, hostOf(sessionStore.environmentOf(sessionId) ?? ""), hostOf(homeEnv));

/** A thread as home's rows name it; null while either computer has not said its id. */
export const keyAtHome = (sessionId: string): string | null => keyOf(sessionId, servers.store.getState().env);

export interface ThreadKeys {
  /** a row's `sessionId` → the thread's own title; the pane's own thread has none */
  titles: ReadonlyMap<string, string | null>;
  /** a terminal or a command → the subagent that started it */
  made: ReadonlyMap<string, string>;
}
const readKeys = (rootId: string, homeEnv: string): string =>
  JSON.stringify([
    answersFor(rootId).flatMap((m) => {
      const key = keyOf(m.id, homeEnv);
      return key ? [[key, m.id === rootId ? null : m.title]] : [];
    }),
    answersFor(rootId).flatMap((m) => sessionStore.childrenOf(m.id).flatMap((c) => (c.servers ?? []).flatMap((u) => u.made.map((id) => [id, c.title])))),
  ]);
export function useThreadKeys(rootId: string, homeEnv: string): ThreadKeys {
  const key = useSyncExternalStore((fn) => {
    const offs = [subscribeMetas(fn), registry.subscribe(fn)];
    return () => offs.forEach((off) => off());
  }, () => readKeys(rootId, homeEnv));
  return useMemo(() => {
    const [titles, made] = JSON.parse(key) as [[string, string | null][], [string, string][]];
    return { titles: new Map(titles), made: new Map(made) };
  }, [key]);
}

// ── what stands in one of them ───────────────────────────────────────────

export interface ServerViews {
  runs: ServerRun[];
  terminals: ServerTerminal[];
}
/** A server's commands and terminals of these threads, the oldest first. */
export function viewsOf(state: Pick<ServersState, "runs" | "terminals">, serverId: string, threads: ReadonlyMap<string, unknown>): ServerViews {
  const mine = (row: { serverId: string; sessionId: string | null }): boolean => row.serverId === serverId && row.sessionId !== null && threads.has(row.sessionId);
  return {
    // one that waits for his Allow has not run: the ask in the chat shows it
    runs: state.runs.filter((r) => mine(r) && r.state !== "waiting").sort((a, b) => a.startedAt - b.startedAt),
    terminals: state.terminals.filter(mine).sort((a, b) => a.openedAt - b.openedAt),
  };
}

/** The commands' own view, beside each terminal's id. */
export const RUNS = "runs";
/** The view shown: the one he picked while it stands, else the one something last began in. */
export function shownView(views: ServerViews, picked: string | null): string | null {
  if (picked === RUNS ? views.runs.length : views.terminals.some((t) => t.id === picked)) return picked;
  const open = views.terminals.filter((t) => t.state === "open").at(-1) ?? views.terminals.at(-1);
  const run = views.runs.at(-1);
  if (!run) return open?.id ?? null;
  return open && open.state === "open" && open.openedAt > run.startedAt ? open.id : RUNS;
}

/** What a tab of the second row says of a terminal: its title, or whose it is where several agents have one each. */
export function terminalLabel(t: ServerTerminal, keys: ThreadKeys): string {
  return keys.made.get(t.id) ?? (t.sessionId ? keys.titles.get(t.sessionId) : null) ?? t.title;
}

// ── where he is in it ────────────────────────────────────────────────────

export interface ServerPlace {
  /** `RUNS`, a terminal's id, or null: the newest */
  view: string | null;
  files: boolean;
  /** the folder its files start in; null: where they were */
  folder: string | null;
  /** a command to bring into view; the count makes a second press of the same row act again */
  run: { id: string; press: number } | null;
  /** the terminal he has just opened, which takes the caret; one an agent opened never does */
  caret: string | null;
}
const PLACE: ServerPlace = { view: null, files: false, folder: null, run: null, caret: null };
const places = new Map<string, ServerPlace>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const placeKey = (rootId: string, serverId: string): string => `${rootId}\n${serverId}`;
export const placeOf = (rootId: string, serverId: string): ServerPlace => places.get(placeKey(rootId, serverId)) ?? PLACE;
export function setPlace(rootId: string, serverId: string, patch: Partial<ServerPlace>): void {
  places.set(placeKey(rootId, serverId), { ...placeOf(rootId, serverId), ...patch });
  for (const fn of [...listeners]) fn();
}
export const useServerPlace = (rootId: string, serverId: string): ServerPlace => useSyncExternalStore(subscribe, () => placeOf(rootId, serverId));

// ── his own open ─────────────────────────────────────────────────────────

let presses = 0;

/**
 * He opens a server beside a thread: from the composer, by a drop, or by pressing a step of the transcript (`at`). With
 * no shell of the thread's there yet, one is opened in the thread, so its agent can use the same one.
 */
export async function openServer(sessionId: string, server: { id: string; name: string }, at: ServerStepAt | null = null, writing = false): Promise<void> {
  const rootId = sessionStore.ancestorsOf(sessionId).at(-1) ?? sessionId;
  const root = sessionStore.metaOf(rootId);
  if (!root) return;
  const known = root.servers?.some((u) => u.id === server.id) ?? false;
  if (at) setPlace(rootId, server.id, placeAt(rootId, server.id, at));
  setSeat(rootId, { server: server.id, over: true, closed: seatOf(rootId).closed.filter((id) => id !== server.id) });
  // a batch thread's server is on its own row: the master's row takes it only when he opens it there himself
  if (!known || isJobThread(root)) await registry.linkOf(root.environmentId).request("session.server", { sessionId: rootId, serverId: server.id, title: server.name });
  if (!at) await firstTerminal(rootId, server.id, writing);
}

/** A step's place among what is there now. What it was is gone (the newest 200 commands are kept): the server alone. */
function placeAt(rootId: string, serverId: string, at: ServerStepAt): Partial<ServerPlace> {
  const { env, state } = servers.store.getState();
  if (at.folder) return { files: true, folder: at.folder };
  if (at.terminal) return { view: at.terminal, files: false, run: null };
  const threads = new Map(answersFor(rootId).flatMap((m) => { const key = keyOf(m.id, env); return key ? [[key, null] as const] : []; }));
  const runs = state ? viewsOf(state, serverId, threads).runs : [];
  const run = runs.find((r) => r.id === at.run) ?? runs.findLast((r) => r.command === at.command);
  return run ? { view: RUNS, files: false, run: { id: run.id, press: ++presses } } : { files: false };
}

/** A terminal in the thread, where it has none open on that server and nothing it ran there to show. */
async function firstTerminal(rootId: string, serverId: string, writing: boolean): Promise<void> {
  const { env, state } = servers.store.getState();
  const key = keyOf(rootId, env);
  if (!state || !key) return;
  const views = viewsOf(state, serverId, new Map([[key, null]]));
  if (!views.runs.length && !views.terminals.some((t) => t.state === "open")) await newTerminal(rootId, serverId, undefined, writing);
}

export async function newTerminal(rootId: string, serverId: string, folder?: string, writing = false): Promise<void> {
  const key = keyAtHome(rootId);
  const made = await servers.call("servers.terminal.open", { serverId, cols: 100, rows: 30, ...(key ? { sessionId: key } : {}), ...(folder ? { folder } : {}) });
  setPlace(rootId, serverId, { view: made.id, files: false, caret: writing ? null : made.id });
}

/** His servers once home has answered; null when it refused. For a press, which waits for them. */
const firstServers = (): Promise<ServersState | null> => {
  servers.start();
  return new Promise((resolve) => {
    const look = ({ state, refused }: ServersKept): boolean => {
      if (!state && !refused) return false;
      resolve(state);
      return true;
    };
    if (look(servers.store.getState())) return;
    const off = servers.store.subscribe((kept) => void (look(kept) && off()));
  });
};

/** A server as a step names it: by its id, its name, or the group it is in, whose first server the thread used is meant. */
export function serverCalled(state: Pick<ServersState, "servers" | "groups">, ref: string, used: readonly string[]): { id: string; name: string } | null {
  const same = (name: string): boolean => name.toLowerCase() === ref.toLowerCase();
  const one = state.servers.find((s) => s.id === ref) ?? state.servers.find((s) => same(s.name));
  if (one) return one;
  const group = state.groups.find((g) => same(g.name));
  const inIt = group ? state.servers.filter((s) => s.groupId === group.id) : [];
  return inIt.find((s) => used.includes(s.id)) ?? inIt[0] ?? null;
}

/** The same by its id or name alone, its failure said once in a toast: a drop, a step of the transcript, a menu. */
export async function openServerNamed(sessionId: string, ref: string, at: ServerStepAt | null = null, writing = false): Promise<void> {
  const state = await firstServers();
  const rootId = sessionStore.ancestorsOf(sessionId).at(-1) ?? sessionId;
  const server = state && serverCalled(state, ref, answersFor(rootId).flatMap((m) => m.servers?.map((u) => u.id) ?? []));
  const failed = (why: string | undefined): Promise<void> => loadToast().then((toast) => void toast.error(`Couldn't open ${server?.name ?? (state ? ref : "the server")}`, { description: why }));
  if (!server) return failed(state ? "It is not in your servers any more." : (servers.store.getState().refused ?? undefined));
  await openServer(sessionId, server, at, writing).catch((err: unknown) => failed(wordsOf(err)));
}

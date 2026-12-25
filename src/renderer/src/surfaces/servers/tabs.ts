import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { ServersState } from "@shared/contract-servers";
import type { AppCommand } from "../../lib/appCommands";
import { codeOf, servers, wordsOf } from "../../lib/servers";
import { terminalFinders } from "../../lib/serverTerminals";
import { serverWindows } from "../../lib/serverWindows";
import {
  EMPTY,
  GRID_MAX,
  activate,
  activeTab,
  addTab,
  closeTab,
  dropPane,
  findPane,
  focusPane,
  focusTo,
  focusedPane,
  nameTab,
  newId,
  newPane,
  panesOf,
  prune,
  readLayout,
  reopen,
  reorder,
  resize,
  setOut,
  setTerminal,
  shownTabs,
  split,
  step,
  tabOf,
  takeOut,
  terminalTab,
  type Layout,
  type Line,
  type Pane,
  type Side,
  type Tab,
} from "./layout";
import { letGo } from "./holds";

/**
 * What is open on the Servers page, and every act on it. Kept for the window and on this computer, so the page comes
 * back as he left it. A shell is opened here, by a press, and never by a part that draws: a part drawn twice would open
 * two. Closing a tab or a window leaves its shells running; `end` alone ends one.
 */

/** A dialog or a sheet the page shows. */
export type Asked = { is: "add"; groupId?: string | null } | { is: "settings"; serverId: string } | { is: "group"; groupId: string | null; serverIds?: string[] } | { is: "access"; groupId: string } | { is: "identity"; serverId: string } | { is: "rename"; tabId: string } | { is: "web"; serverId: string } | { is: "import" } | { is: "lend"; serverId: string };

interface PageState {
  layout: Layout;
  /** why a pane has no terminal */
  trouble: Readonly<Record<string, { code: string | null; words: string }>>;
  asked: Asked | null;
  /** the tab whose panes all take what he types in one of them */
  cast: string | null;
  /** goes up as he asks for a terminal, one already in front too: the caret goes there */
  looks: number;
}

const KEPT = "docket.servers.layout";
const read = (): Layout => {
  try {
    return readLayout(localStorage.getItem(KEPT));
  } catch {
    return EMPTY;
  }
};

export const pageStore = createStore<PageState>(() => ({ layout: read(), trouble: {}, asked: null, cast: null, looks: 0 }));
export const usePage = <T>(pick: (state: PageState) => T): T => useStore(pageStore, pick);

const layoutNow = (): Layout => pageStore.getState().layout;

function change(make: (l: Layout) => Layout): void {
  const was = layoutNow();
  const layout = make(was);
  if (layout === was) return;
  const { cast, trouble } = pageStore.getState();
  const held = layout.tabs.flatMap(panesOf);
  const ids = new Set(held.map((p) => p.id));
  const castTab = layout.tabs.find((t) => t.id === cast);
  pageStore.setState({
    layout,
    // off the moment he leaves the tab, or one pane is left
    cast: castTab && layout.active === cast && panesOf(castTab).length > 1 ? cast : null,
    ...(Object.keys(trouble).some((id) => !ids.has(id)) ? { trouble: Object.fromEntries(Object.entries(trouble).filter(([id]) => ids.has(id))) } : {}),
  });
  try {
    localStorage.setItem(KEPT, JSON.stringify(layout));
  } catch {
    // a full disk of settings costs him the layout, not the page
  }
  for (const id of lending.keys()) if (!ids.has(id)) lending.delete(id);
  for (const id of inTmux) if (!ids.has(id)) inTmux.delete(id);
  for (const id of serverWindows.get()) if (!layout.tabs.some((t) => t.id === id && t.kind === "terminal" && t.out)) serverWindows.drop(id);
}

const forgive = (paneId: string): void => {
  const { [paneId]: gone, ...trouble } = pageStore.getState().trouble;
  if (gone) pageStore.setState({ trouble });
};

/** What the service calls a new terminal: its server's name, and "web-1 (2)" once there is another: "web-1 2" reads as a server's own name. */
export function titleOf(state: Pick<ServersState, "servers" | "terminals">, serverId: string): string {
  const name = state.servers.find((s) => s.id === serverId)?.name ?? "Terminal";
  const taken = new Set(state.terminals.filter((t) => t.serverId === serverId && t.state === "open").map((t) => t.title));
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name} (${n})`)) n++;
  return `${name} (${n})`;
}

const starting = new Set<string>();
/** The servers he lends a pane's shell a key for. In this window alone and never kept: a layout read again lends nothing. */
const lending = new Map<string, readonly string[]>();
/** The panes whose shell he asked for inside tmux, until it is there. */
const inTmux = new Set<string>();
const titles = new Map<string, string>();
/** Opens a pane's shell, once. A pane closed before it is there ends it. */
async function start(pane: Pane): Promise<void> {
  const state = servers.now();
  if (!state || starting.has(pane.id)) return;
  starting.add(pane.id);
  forgive(pane.id);
  const last = state.terminals.findLast((t) => t.state === "open" && t.sessionId === null);
  // two of one server asked for in one press are told apart too
  const asked = [...titles.values()].map((title) => ({ title, serverId: pane.serverId, state: "open" as const }));
  const lend = lending.get(pane.id);
  const title = titleOf({ servers: state.servers, terminals: [...state.terminals, ...(asked as ServersState["terminals"])] }, pane.serverId);
  titles.set(pane.id, title);
  try {
    const { id } = await servers.call("servers.terminal.open", { serverId: pane.serverId, cols: last?.cols ?? 120, rows: last?.rows ?? 32, title, ...(pane.folder ? { folder: pane.folder } : {}), ...(inTmux.has(pane.id) ? { tmux: true } : {}), ...(lend ? { lend: [...lend] } : {}) });
    if (tabOf(layoutNow(), pane.id)) change((l) => setTerminal(l, pane.id, id));
    else void servers.call("servers.terminal.close", { terminalId: id }).catch(() => undefined);
  } catch (err) {
    if (tabOf(layoutNow(), pane.id)) pageStore.setState((s) => ({ trouble: { ...s.trouble, [pane.id]: { code: codeOf(err), words: wordsOf(err) } } }));
  } finally {
    starting.delete(pane.id);
    titles.delete(pane.id);
  }
}
const startAll = (panes: readonly Pane[]): void => {
  for (const pane of panes) if (!pane.terminalId) void start(pane);
};

/** Terminals of the page itself, still open, that no tab shows: what he left running. A thread's are its own. */
export const leftRunning = (state: Pick<ServersState, "terminals">, l: Layout, serverId?: string): ServersState["terminals"] => {
  const shown = new Set(l.tabs.flatMap(panesOf).map((p) => p.terminalId));
  return state.terminals.filter((t) => t.state === "open" && t.sessionId === null && (serverId === undefined || t.serverId === serverId) && !shown.has(t.id));
};

/** Where a pane's shell stands, as it said last. */
export const folderOf = (pane: Pane | null): string | null => servers.now()?.terminals.find((t) => t.id === pane?.terminalId)?.folder ?? null;

const show = (tab: Tab): void => {
  change((l) => addTab(l, tab));
  startAll(panesOf(tab));
};
const only = (kind: "keys" | "files" | "record", serverId: string | null, make: () => Tab): void => {
  const held = shownTabs(layoutNow()).find((t) => t.kind === kind && ("serverId" in t ? t.serverId : null) === serverId);
  if (held) change((l) => activate(l, held.id));
  else show(make());
};

export const page = {
  /**
   * One press on a server: its terminal that is on screen or in a tab, else the ones it had when he closed it, else
   * one he left running, else a new one.
   */
  open(serverId: string): void {
    const l = layoutNow();
    const held = findPane(l, { serverId });
    if (held) return page.show(held.pane.id);
    const state = servers.now();
    if (!state) return;
    const running = leftRunning(state, l, serverId);
    const had = (l.last[serverId] ?? []).map((column) => column.map((id) => running.find((t) => t.id === id)?.id ?? null));
    const count = had.flat().length;
    if (count) {
      const tab = terminalTab([newPane(serverId)]);
      const columns = had.map((column) => ({ size: 1, sizes: column.map(() => 1), panes: column.map((id) => newPane(serverId, id)) }));
      return show({ ...tab, columns, focus: columns[0]!.panes[0]!.id });
    }
    show(terminalTab([newPane(serverId, running[running.length - 1]?.id ?? null)]));
  },
  /** One more on it, whatever is open. `lend`: the servers it may sign in to while it is open; `tmux`: it outlives its connection. */
  newTerminal(serverId: string, folder?: string, lend?: readonly string[], tmux = false): void {
    const pane = newPane(serverId, null, folder);
    if (tmux) inTmux.add(pane.id);
    if (lend?.length) lending.set(pane.id, lend);
    show(terminalTab([pane]));
  },
  /** A terminal that runs already: where it is shown, else in a tab. */
  showTerminal(terminalId: string): void {
    const held = findPane(layoutNow(), { terminalId });
    if (held) return page.show(held.pane.id);
    const row = servers.now()?.terminals.find((t) => t.id === terminalId);
    if (row) show(terminalTab([newPane(row.serverId, terminalId)]));
  },
  /** Brings a pane's tab, or its window, to him. */
  show(paneId: string): void {
    const tab = tabOf(layoutNow(), paneId);
    if (!tab) return;
    change((l) => focusPane(tab.out ? l : activate(l, tab.id), paneId));
    if (tab.out) serverWindows.raise(tab.id);
    else pageStore.setState((s) => ({ looks: s.looks + 1 }));
  },
  /** Many side by side in one tab, each on a shell he left running there or a new one. */
  grid(serverIds: readonly string[], name?: string): void {
    const state = servers.now();
    if (!state || !serverIds.length) return;
    const panes = serverIds.slice(0, GRID_MAX).map((id) => newPane(id, leftRunning(state, layoutNow(), id).at(-1)?.id ?? null));
    show(terminalTab(panes, name));
  },
  /** Its files: the tab that shows them, or one more that starts in a folder he names. */
  files: (serverId: string, folder?: string | null): void => (folder ? show({ id: newId("t"), kind: "files", serverId, folder }) : only("files", serverId, () => ({ id: newId("t"), kind: "files", serverId }))),
  keys: (): void => only("keys", null, () => ({ id: newId("t"), kind: "keys" })),
  record: (serverId: string | null): void => only("record", serverId, () => ({ id: newId("t"), kind: "record", serverId })),
  ask: (asked: Asked | null): void => pageStore.setState({ asked }),

  activate: (tabId: string): void => change((l) => activate(l, tabId)),
  reorder: (ids: readonly string[]): void => change((l) => reorder(l, ids)),
  close: (tabId: string): void => letGo(tabId, () => change((l) => closeTab(l, tabId))),
  closePane: (paneId: string): void => change((l) => dropPane(l, paneId)),
  focus: (paneId: string): void => change((l) => focusPane(l, paneId)),
  /** null makes the panes of its row or column equal. */
  resize: (tabId: string, line: Pick<Line, "dir" | "index" | "column">, to: number | null): void => change((l) => resize(l, tabId, line, to)),
  reopen(): void {
    const state = servers.now();
    const live = new Set(state?.terminals.map((t) => t.id));
    change((l) => {
      const next = reopen(l);
      const tab = activeTab(next);
      // a shell that ended since is opened again in its place
      return tab ? panesOf(tab).reduce((at, p) => (p.terminalId && !live.has(p.terminalId) ? setTerminal(at, p.id, null) : at), next) : next;
    });
    startAll(panesOf(activeTab(layoutNow()) ?? { id: "", kind: "keys" }));
  },
  /** Beside or under a pane: the same server, in the folder that shell stands in, or the one dragged there. */
  split(side: Side, serverId?: string, paneId = focusedPane(activeTab(layoutNow()))?.id): void {
    const tab = paneId ? tabOf(layoutNow(), paneId) : null;
    const at = tab && panesOf(tab).find((p) => p.id === paneId);
    if (!at) return serverId ? page.newTerminal(serverId) : undefined;
    const pane = newPane(serverId ?? at.serverId, null, serverId ? null : folderOf(at));
    change((l) => split(l, at.id, side, pane));
    void start(pane);
  },
  /** Opens a pane's shell again: after a failure, or in place of one that ended. */
  again(paneId: string): void {
    const tab = tabOf(layoutNow(), paneId);
    const pane = tab && panesOf(tab).find((p) => p.id === paneId);
    if (!pane) return;
    const old = pane.terminalId;
    if (old) void servers.call("servers.terminal.close", { terminalId: old }).catch(() => undefined);
    change((l) => setTerminal(l, paneId, null));
    void start({ ...pane, terminalId: null });
  },
  /** Ends the shell and what runs in it, and closes its pane. */
  async end(paneId: string): Promise<void> {
    const tab = tabOf(layoutNow(), paneId);
    const id = tab && panesOf(tab).find((p) => p.id === paneId)?.terminalId;
    if (id) await servers.call("servers.terminal.close", { terminalId: id });
    change((l) => dropPane(l, paneId));
  },
  /** His name: a tab's own when it holds several, else its terminal's, which every window shows. */
  async rename(tabId: string, name: string): Promise<void> {
    const tab = layoutNow().tabs.find((t) => t.id === tabId);
    const panes = tab ? panesOf(tab) : [];
    if (panes.length === 1 && panes[0]!.terminalId) {
      if (name) await servers.call("servers.terminal.rename", { terminalId: panes[0]!.terminalId, title: name });
    } else change((l) => nameTab(l, tabId, name));
  },

  /** A pane, or a whole tab, in a window of its own. */
  popOut(at: { paneId: string } | { tabId: string }): void {
    const out = "tabId" in at ? { layout: layoutNow(), tab: layoutNow().tabs.find((t) => t.id === at.tabId) } : takeOut(layoutNow(), at.paneId);
    if (out?.tab?.kind !== "terminal") return;
    const { id } = out.tab;
    change(() => setOut(out.layout, id, true));
    startAll(panesOf(out.tab));
    serverWindows.add(id);
  },
  /** Straight into a window: a new terminal on it. */
  popNew(serverId: string): void {
    const tab = terminalTab([newPane(serverId)]);
    change((l) => ({ ...setOut(addTab(l, tab), tab.id, true), active: l.active }));
    startAll(panesOf(tab));
    serverWindows.add(tab.id);
  },
  putBack: (tabId: string): void => change((l) => setOut(l, tabId, false)),

  /** What he types in one pane goes to all of the tab's, until he stops it, leaves the tab or pauses. */
  cast: (on: boolean): void => pageStore.setState((s) => ({ cast: on && panesOf(activeTab(s.layout) ?? { id: "", kind: "keys" }).length > 1 ? s.layout.active : null })),

};

/**
 * The kept layout met with what the service has: once, as it first answers. Nothing is opened: he pressed nothing.
 *
 * Only a service that answers is believed. A host that has just started, or whose service is away, says so with lists
 * that may be empty, and taking those for his servers would close every tab while its shells run on.
 */
let settled = false;
let heard: ServersState | null = null;
servers.store.subscribe(({ state }, { state: before }) => {
  if (state === before) return;
  // another home: what this one had says nothing of it
  if (!state) return void (heard = null);
  if (state.service.state !== "ready") return;
  const was = heard;
  heard = state;
  if (!settled) {
    settled = true;
    const far = new Set(state.servers.filter((s) => s.reachFrom).map((s) => s.id));
    const open = new Set(state.terminals.filter((t) => t.state === "open").map((t) => t.id));
    // a computer that is away takes its rows with it for a while: a shell it has is not known to have ended
    const unknown = layoutNow().tabs.flatMap(panesOf).filter((p) => p.terminalId && far.has(p.serverId) && !state.terminals.some((t) => t.id === p.terminalId));
    return change((l) => prune(l, new Set([...open, ...unknown.map((p) => p.terminalId!)]), new Set(state.servers.map((s) => s.id))));
  }
  if (!was) return;
  if (state.terminals !== was.terminals) {
    const now = new Set(state.terminals.map((t) => t.id));
    // ended for good from another window, or by a thread
    const gone = was.terminals.filter((t) => !now.has(t.id) && !state.servers.find((s) => s.id === t.serverId)?.reachFrom);
    for (const t of gone) change((l) => l.tabs.flatMap(panesOf).filter((p) => p.terminalId === t.id).reduce((at, p) => dropPane(at, p.id), l));
  }
  if (state.servers.length < was.servers.length) {
    const now = new Set(state.servers.map((s) => s.id));
    change((l) => l.tabs.filter((t) => "serverId" in t && t.serverId && !now.has(t.serverId)).reduce((at, t) => closeTab(at, t.id), l));
  }
});

/** What the list's own Find goes by (lib/serverTerminals.ts `terminalFinders`): the app's key finds a server with no terminal on screen. */
export const LIST = "list";

/** The page's tabs and splits under the app's own keys (lib/serversPort.ts). False: the key is the app's. */
export function takeCommand(cmd: AppCommand): boolean {
  const l = layoutNow();
  const tab = activeTab(l);
  const pane = focusedPane(tab);
  const did = (fn: () => void): boolean => (fn(), true);
  switch (cmd.id) {
    case "close_tab":
      if (!tab) return false;
      return did(() => (pane && panesOf(tab).length > 1 ? page.closePane(pane.id) : page.close(tab.id)));
    case "next_tab":
      return did(() => change((x) => step(x, 1)));
    case "prev_tab":
      return did(() => change((x) => step(x, -1)));
    case "activate_tab": {
      const to = shownTabs(l).at(cmd.index ?? 0);
      return did(() => to && page.activate(to.id));
    }
    case "split_right":
    case "split_down":
      return did(() => page.split(cmd.id === "split_right" ? "right" : "down"));
    case "new_terminal":
    case "new_terminal_tab": {
      const id = pane?.serverId;
      return did(() => id && page.newTerminal(id));
    }
    case "focus_left":
    case "focus_right":
    case "focus_up":
    case "focus_down":
      return did(() => tab && change((x) => focusTo(x, tab.id, cmd.id.slice(6) as "left")));
    case "find":
      return terminalFinders.run(pane?.terminalId ?? tab?.id) || terminalFinders.run(LIST);
    // ⌘⇧T is Today everywhere else: here, while focus is on the page, it is the tab he just closed
    case "open_today":
      return l.closed.length > 0 && !!document.activeElement?.closest("[data-servers-place]") && did(page.reopen);
    default:
      return false;
  }
}

/** The app's keys while he is in a terminal's own window: they are that window's, and any other is the app's. */
export function takeWindowCommand(cmd: AppCommand): boolean {
  const id = serverWindows.focused();
  const tab = layoutNow().tabs.find((t) => t.id === id);
  const pane = focusedPane(tab);
  if (!tab || !pane) return false;
  switch (cmd.id) {
    case "close_tab":
      if (panesOf(tab).length > 1) page.closePane(pane.id);
      else page.close(tab.id);
      return true;
    case "split_right":
    case "split_down":
      page.split(cmd.id === "split_right" ? "right" : "down", undefined, pane.id);
      return true;
    case "focus_left":
    case "focus_right":
    case "focus_up":
    case "focus_down":
      change((l) => focusTo(l, tab.id, cmd.id.slice(6) as "left"));
      return true;
    case "new_terminal":
    case "new_terminal_tab":
      page.popNew(pane.serverId);
      return true;
    case "find":
      terminalFinders.run(pane.terminalId);
      return true;
    // it is one tab: the page's do not move behind him
    case "next_tab":
    case "prev_tab":
    case "activate_tab":
      return true;
    default:
      return false;
  }
}

/** Tests: an empty page. */
export function resetPageForTest(layout: Layout = EMPTY): void {
  for (const id of serverWindows.get()) serverWindows.drop(id);
  settled = false;
  heard = null;
  starting.clear();
  lending.clear();
  inTmux.clear();
  titles.clear();
  pageStore.setState({ layout, trouble: {}, asked: null, cast: null });
}

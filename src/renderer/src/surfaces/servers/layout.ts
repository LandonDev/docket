/**
 * What is open on the Servers page: tabs, and in a terminal's tab its panes, side by side in columns and one under
 * another in each (docs/agents/servers.md "6. Servers page"). Pure: every change answers a new layout, or the same one
 * when there is nothing to change. The shells are the service's; a pane only shows one.
 */
export interface Pane {
  id: string;
  serverId: string;
  /** null while its terminal is being opened, or could not be */
  terminalId: string | null;
  /** where its shell starts, when not where the server says */
  folder?: string;
}
export interface Column {
  /** its share of the width, beside the others' */
  size: number;
  panes: Pane[];
  /** each pane's share of the height; a missing one is 1 */
  sizes: number[];
}
export interface TerminalTab {
  id: string;
  kind: "terminal";
  columns: Column[];
  /** the pane he types in */
  focus: string;
  /** his name for a tab of several; a tab of one is named by its terminal */
  name?: string;
  /** it is in a window of its own */
  out?: true;
}
export type Tab = TerminalTab | { id: string; kind: "files"; serverId: string; /** where it starts */ folder?: string } | { id: string; kind: "keys" } | { id: string; kind: "record"; serverId: string | null };
export interface Layout {
  tabs: Tab[];
  active: string | null;
  /** closed ones, the newest last, for ⌘⇧T */
  closed: Tab[];
  /** how each server's own terminals last stood, for the next press on it */
  last: Record<string, string[][]>;
}
export type Side = "right" | "down";
export type Direction = "left" | "right" | "up" | "down";

export const EMPTY: Layout = { tabs: [], active: null, closed: [], last: {} };
const CLOSED_KEPT = 10;
/** Terminals one press may open side by side: past it none is big enough to read. */
export const GRID_MAX = 16;

let made = 0;
/** An id of this window's own: tabs and panes are kept across a reload, so it says when it was made too. */
export const newId = (kind: "t" | "p"): string => `${kind}${Date.now().toString(36)}${(made++).toString(36)}`;
export const newPane = (serverId: string, terminalId: string | null = null, folder?: string | null): Pane => ({ id: newId("p"), serverId, terminalId, ...(folder ? { folder } : {}) });
const columnOf = (panes: Pane[], size = 1): Column => ({ size, panes, sizes: panes.map(() => 1) });

export const panesOf = (tab: Tab): Pane[] => (tab.kind === "terminal" ? tab.columns.flatMap((c) => c.panes) : []);
export const focusedPane = (tab: Tab | null | undefined): Pane | null => (tab?.kind === "terminal" ? (panesOf(tab).find((p) => p.id === tab.focus) ?? panesOf(tab)[0] ?? null) : null);
/** The tabs of the page itself: one in a window of its own is not among them. */
export const shownTabs = (l: Layout): Tab[] => l.tabs.filter((t) => t.kind !== "terminal" || !t.out);
export const activeTab = (l: Layout): Tab | null => shownTabs(l).find((t) => t.id === l.active) ?? null;
export const tabOf = (l: Layout, paneId: string): TerminalTab | null => (l.tabs.find((t) => panesOf(t).some((p) => p.id === paneId)) as TerminalTab | undefined) ?? null;
/** The server a tab is about, for the list's mark. */
export const serverOf = (tab: Tab | null): string | null => (!tab || tab.kind === "keys" ? null : tab.kind === "terminal" ? (focusedPane(tab)?.serverId ?? null) : tab.serverId);

/** Panes as a grid as near square as it goes, filled a column at a time so it reads down, then across. */
export function gridOf(panes: Pane[]): Column[] {
  const wide = Math.ceil(Math.sqrt(panes.length));
  const out: Column[] = [];
  for (let at = 0, left = wide; at < panes.length; left--) {
    const tall = Math.ceil((panes.length - at) / left);
    out.push(columnOf(panes.slice(at, at + tall)));
    at += tall;
  }
  return out;
}
export const terminalTab = (panes: Pane[], name?: string): TerminalTab => ({ id: newId("t"), kind: "terminal", columns: gridOf(panes), focus: panes[0]!.id, ...(name ? { name } : {}) });

const put = (l: Layout, tab: Tab): Layout => ({ ...l, tabs: l.tabs.map((t) => (t.id === tab.id ? tab : t)) });

/** A new tab, beside the one he is on, and on screen. */
export function addTab(l: Layout, tab: Tab): Layout {
  const at = l.tabs.findIndex((t) => t.id === l.active);
  return { ...l, tabs: at < 0 ? [...l.tabs, tab] : [...l.tabs.slice(0, at + 1), tab, ...l.tabs.slice(at + 1)], active: tab.id };
}
export const activate = (l: Layout, id: string): Layout => (l.active === id || !l.tabs.some((t) => t.id === id) ? l : { ...l, active: id });

/** The next tab along, round the end. */
export function step(l: Layout, by: 1 | -1): Layout {
  const shown = shownTabs(l);
  if (!shown.length) return l;
  const at = shown.findIndex((t) => t.id === l.active);
  return activate(l, shown[(at + by + shown.length) % shown.length]!.id);
}
/** The strip in his order; tabs in windows of their own keep their places among them. */
export function reorder(l: Layout, ids: readonly string[]): Layout {
  const next = ids.map((id) => l.tabs.find((t) => t.id === id)).filter((t): t is Tab => !!t);
  let at = 0;
  const shown = new Set(ids);
  return { ...l, tabs: l.tabs.map((t) => (shown.has(t.id) ? next[at++]! : t)) };
}

/** Each server's own terminals as they stand in a tab: what pressing it again brings back. */
function remember(last: Layout["last"], tab: Tab): Layout["last"] {
  if (tab.kind !== "terminal") return last;
  const next = { ...last };
  for (const serverId of new Set(panesOf(tab).map((p) => p.serverId)))
    next[serverId] = tab.columns.map((c) => c.panes.filter((p) => p.serverId === serverId && p.terminalId).map((p) => p.terminalId!)).filter((c) => c.length);
  return next;
}

export function closeTab(l: Layout, id: string): Layout {
  const tab = l.tabs.find((t) => t.id === id);
  if (!tab) return l;
  const shown = shownTabs(l);
  const at = shown.findIndex((t) => t.id === id);
  const rest = shown.filter((t) => t.id !== id);
  const { out: _out, ...kept } = tab as TerminalTab;
  return {
    tabs: l.tabs.filter((t) => t.id !== id),
    active: l.active === id ? (rest[Math.min(Math.max(at, 0), rest.length - 1)]?.id ?? null) : l.active,
    closed: [...l.closed, kept as Tab].slice(-CLOSED_KEPT),
    last: remember(l.last, tab),
  };
}
/** The tab he closed last, back where he is. A page there is one of is brought forward instead. */
export function reopen(l: Layout): Layout {
  const tab = l.closed[l.closed.length - 1];
  if (!tab) return l;
  const rest = { ...l, closed: l.closed.slice(0, -1) };
  const same = tab.kind === "keys" ? l.tabs.find((t) => t.kind === "keys") : null;
  return same ? activate(rest, same.id) : addTab(rest, tab);
}

/** `add` beside or under a pane, half of its room, and focused. */
export function split(l: Layout, paneId: string, side: Side, add: Pane): Layout {
  const tab = tabOf(l, paneId);
  if (!tab) return l;
  const at = tab.columns.findIndex((c) => c.panes.some((p) => p.id === paneId));
  const column = tab.columns[at]!;
  if (side === "right") {
    const half = column.size / 2;
    return put(l, { ...tab, focus: add.id, columns: [...tab.columns.slice(0, at), { ...column, size: half }, columnOf([add], half), ...tab.columns.slice(at + 1)] });
  }
  const row = column.panes.findIndex((p) => p.id === paneId);
  const half = (column.sizes[row] ?? 1) / 2;
  const sizes = column.panes.map((_, i) => (i === row ? half : (column.sizes[i] ?? 1)));
  const next: Column = { ...column, panes: [...column.panes.slice(0, row + 1), add, ...column.panes.slice(row + 1)], sizes: [...sizes.slice(0, row + 1), half, ...sizes.slice(row + 1)] };
  return put(l, { ...tab, focus: add.id, columns: tab.columns.map((c) => (c === column ? next : c)) });
}

/** A pane gone from its tab, its room to its neighbours; the tab goes with its last one. */
export function dropPane(l: Layout, paneId: string): Layout {
  const tab = tabOf(l, paneId);
  if (!tab) return l;
  const all = panesOf(tab);
  if (all.length === 1) return closeTab(l, tab.id);
  const at = all.findIndex((p) => p.id === paneId);
  const columns = tab.columns
    .map((c) => {
      const row = c.panes.findIndex((p) => p.id === paneId);
      return row < 0 ? c : { ...c, panes: c.panes.filter((_, i) => i !== row), sizes: c.sizes.filter((_, i) => i !== row) };
    })
    .filter((c) => c.panes.length);
  const rest = all.filter((p) => p.id !== paneId);
  return put(l, { ...tab, columns, focus: tab.focus === paneId ? rest[Math.max(0, at - 1)]!.id : tab.focus });
}
/** A pane of several in a tab of its own; a tab's only pane is that tab already. */
export function takeOut(l: Layout, paneId: string): { layout: Layout; tab: TerminalTab } | null {
  const from = tabOf(l, paneId);
  const pane = from && panesOf(from).find((p) => p.id === paneId);
  if (!from || !pane) return null;
  if (panesOf(from).length === 1) return { layout: l, tab: from };
  const tab = terminalTab([pane]);
  return { layout: addTab({ ...dropPane(l, paneId) }, tab), tab };
}
export function setOut(l: Layout, tabId: string, out: boolean): Layout {
  const tab = l.tabs.find((t) => t.id === tabId);
  if (tab?.kind !== "terminal" || !!tab.out === out) return l;
  const { out: _was, ...rest } = tab;
  const next = put(l, out ? { ...rest, out } : rest);
  if (!out) return { ...next, active: tabId };
  const shown = shownTabs(l);
  const at = shown.findIndex((t) => t.id === tabId);
  return l.active === tabId ? { ...next, active: shown[at + 1]?.id ?? shown[at - 1]?.id ?? null } : next;
}

export function focusPane(l: Layout, paneId: string): Layout {
  const tab = tabOf(l, paneId);
  return !tab || tab.focus === paneId ? l : put(l, { ...tab, focus: paneId });
}
/** The pane beside the focused one, by where it stands; none that way changes nothing. */
export function focusTo(l: Layout, tabId: string, to: Direction): Layout {
  const tab = l.tabs.find((t) => t.id === tabId);
  if (tab?.kind !== "terminal") return l;
  const at = tab.columns.findIndex((c) => c.panes.some((p) => p.id === tab.focus));
  const column = tab.columns[at];
  if (!column) return l;
  const row = column.panes.findIndex((p) => p.id === tab.focus);
  if (to === "up" || to === "down") {
    const next = column.panes[row + (to === "up" ? -1 : 1)];
    return next ? focusPane(l, next.id) : l;
  }
  const beside = tab.columns[at + (to === "left" ? -1 : 1)];
  if (!beside) return l;
  // the one level with this one's middle
  const shares = (c: Column): number[] => {
    const total = c.panes.reduce((sum, _, i) => sum + (c.sizes[i] ?? 1), 0);
    return c.panes.map((_, i) => (c.sizes[i] ?? 1) / total);
  };
  const mine = shares(column);
  const middle = mine.slice(0, row).reduce((a, b) => a + b, 0) + mine[row]! / 2;
  let end = 0;
  const level = shares(beside).findIndex((share) => (end += share) > middle);
  return focusPane(l, beside.panes[level < 0 ? beside.panes.length - 1 : level]!.id);
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const share = (sizes: readonly number[]): number[] => {
  const total = sizes.reduce((a, b) => a + b, 0) || 1;
  return sizes.map((s) => s / total);
};
/** The line between two columns (`dir` right) or two panes of one, as `Sash` draws it: shares, never pixels. */
export interface Line {
  dir: Side;
  index: number;
  sizes: number[];
  group: Rect;
  column: number;
}
/** Where each pane stands in its tab, and the lines between them, all in shares of the tab's room. */
export function placesOf(tab: TerminalTab): { panes: { pane: Pane; rect: Rect }[]; lines: Line[] } {
  const panes: { pane: Pane; rect: Rect }[] = [];
  const lines: Line[] = [];
  const widths = share(tab.columns.map((c) => c.size));
  let x = 0;
  tab.columns.forEach((c, column) => {
    const w = widths[column]!;
    const heights = share(c.panes.map((_, i) => c.sizes[i] ?? 1));
    if (column) lines.push({ dir: "right", index: column - 1, sizes: widths, group: { x: 0, y: 0, w: 1, h: 1 }, column });
    let y = 0;
    c.panes.forEach((pane, i) => {
      if (i) lines.push({ dir: "down", index: i - 1, sizes: heights, group: { x, y: 0, w, h: 1 }, column });
      panes.push({ pane, rect: { x, y, w, h: heights[i]! } });
      y += heights[i]!;
    });
    x += w;
  });
  return { panes, lines };
}
/** A line moved to a share of its group; null makes them all equal. */
export function resize(l: Layout, tabId: string, line: Pick<Line, "dir" | "index" | "column">, to: number | null): Layout {
  const tab = l.tabs.find((t) => t.id === tabId);
  if (tab?.kind !== "terminal") return l;
  const column = tab.columns[line.column];
  const now = line.dir === "right" ? share(tab.columns.map((c) => c.size)) : column ? share(column.panes.map((_, i) => column.sizes[i] ?? 1)) : [];
  if (now[line.index + 1] === undefined) return l;
  const before = now.slice(0, line.index).reduce((a, b) => a + b, 0);
  const pair = now[line.index]! + now[line.index + 1]!;
  const least = Math.min(0.08, pair / 2);
  const first = to === null ? 0 : Math.max(least, Math.min(pair - least, to - before));
  const sizes = now.map((s, i) => (to === null ? 1 : i === line.index ? first : i === line.index + 1 ? pair - first : s));
  return put(l, { ...tab, columns: tab.columns.map((c, i) => (line.dir === "right" ? { ...c, size: sizes[i]! } : i === line.column ? { ...c, sizes } : c)) });
}

export function setTerminal(l: Layout, paneId: string, terminalId: string | null): Layout {
  const tab = tabOf(l, paneId);
  return tab ? put(l, { ...tab, columns: tab.columns.map((c) => ({ ...c, panes: c.panes.map((p) => (p.id === paneId ? { ...p, terminalId } : p)) })) }) : l;
}
export function nameTab(l: Layout, tabId: string, name: string): Layout {
  const tab = l.tabs.find((t) => t.id === tabId);
  if (tab?.kind !== "terminal") return l;
  const { name: _was, ...rest } = tab;
  return put(l, name ? { ...rest, name } : rest);
}

/** The pane that shows a terminal, or any of a server's: the tab he is on first, then the newest. */
export function findPane(l: Layout, want: { serverId: string } | { terminalId: string }): { tab: TerminalTab; pane: Pane } | null {
  const has = (p: Pane): boolean => ("terminalId" in want ? p.terminalId === want.terminalId : p.serverId === want.serverId);
  const here = l.tabs.find((t) => t.id === l.active);
  for (const tab of [...(here ? [here] : []), ...[...l.tabs].reverse()]) {
    if (tab.kind !== "terminal") continue;
    const focused = focusedPane(tab);
    const pane = focused && has(focused) ? focused : panesOf(tab).find(has);
    if (pane) return { tab, pane };
  }
  return null;
}

/** A kept layout met with what the service still has: panes with no shell now go, and of servers he deleted. */
export function prune(l: Layout, terminals: ReadonlySet<string>, servers: ReadonlySet<string>): Layout {
  let next = l;
  for (const tab of l.tabs) {
    if (tab.kind === "terminal") for (const p of panesOf(tab)) if (!servers.has(p.serverId) || !p.terminalId || !terminals.has(p.terminalId)) next = dropPane(next, p.id);
    if ((tab.kind === "files" || tab.kind === "record") && tab.serverId && !servers.has(tab.serverId)) next = closeTab(next, tab.id);
  }
  const alive = (tab: Tab): boolean => (tab.kind === "terminal" ? panesOf(tab).every((p) => servers.has(p.serverId)) : tab.kind === "keys" || !tab.serverId || servers.has(tab.serverId));
  const closed = l.closed.filter(alive);
  const last = Object.fromEntries(Object.entries(next.last).filter(([id]) => servers.has(id)));
  // what a pruned tab leaves behind is no press of his, so ⌘⇧T does not bring it back
  return next === l && closed.length === l.closed.length && Object.keys(last).length === Object.keys(l.last).length ? l : { ...next, closed, last };
}

/** What was kept on this computer, read with care: anything else is an empty page. */
export function readLayout(raw: string | null): Layout {
  if (!raw) return EMPTY;
  try {
    const l = JSON.parse(raw) as Partial<Layout>;
    const ok = (t: Tab): boolean => typeof t?.id === "string" && (t.kind === "keys" || t.kind === "record" || t.kind === "files" || (t.kind === "terminal" && t.columns.length > 0 && t.columns.every((c) => c.panes.length > 0 && Array.isArray(c.sizes))));
    const tabs = (l.tabs ?? []).filter(ok).map((t) => {
      const { out: _out, ...rest } = t as TerminalTab;
      return rest as Tab;
    });
    return { tabs, active: tabs.some((t) => t.id === l.active) ? l.active! : (tabs[0]?.id ?? null), closed: (l.closed ?? []).filter(ok), last: l.last ?? {} };
  } catch {
    return EMPTY;
  }
}

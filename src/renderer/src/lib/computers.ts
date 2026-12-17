import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import type { ComputerSessionRow } from "@server/shared/contract-computer";
import { parseMacComputerKey } from "@server/shared/computer/macKey";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";
import { BOX_BROWSER_BUNDLE, computerSessionsStore, entriesOf, previewContext, startComputerSessions, type ComputerEntry, type PreviewContext } from "./computerSessions";
import { threadRoot } from "./devServers";
import { sessionStore, useSessionMetas } from "./tcserver/store";
import { hostName } from "./threadResources";
import { screenEnvOf } from "@server/shared/video/screen";
import { screenRowKey, screenTiles, setScreenDriving, useScreensState } from "./screens";
import { hostWords, type HostState } from "@server/shared/hostState";
import { platformOf } from "./hostPlatform";
import { drivenScreen, type DrivenScreen } from "./video/videoInput";
import type { VmState } from "./winvmWake";

/**
 * Every computer being driven now, on every connected host
 * (docs/agents/computer-use.md "Computers"): one tile for each live session,
 * read from the store that already holds the hosts' rows and joined to its
 * thread's title. The Computers page draws them; the full view of one reads
 * the same tile, so its row says what the tile says.
 */

export interface ComputerTile {
  /** the host and the thread, as one key */
  id: string;
  entry: ComputerEntry;
  /** the thread's title, as the rail says it */
  title: string;
  /** what it is doing now, in the step's own words; null between calls */
  doing: string | null;
  /** where it runs, said once: the Mac a box thread drives, else the thread's host */
  where: string;
  /** he drives this page himself */
  driving: boolean;
  /** the session has a driver to take over from or hand back to: the Work browser's own page on its host */
  browser: boolean;
  /** the thread whose pane holds that browser: who drives is kept by it */
  pane: string;
  /** the machine that alone draws it, when this desktop may not; null when it draws here */
  shownOn: string | null;
  /** its name on its host, which outlives a session: `browser:<pane>`, `vm:windows`, `window:<thread>` */
  computer: string;
  /** nothing drives it now: the box's page after its last act, still there to watch and take over */
  idle: boolean;
  /** it shows its picture but takes none of his input now: the Windows VM with no window of its own */
  pictureOnly?: boolean;
  /** the Windows VM while it is not awake (or awake with no row yet): its tile is drawn from its state, with no stream */
  vm?: VmState;
  /** a computer's whole screen he asked to see (lib/screens.ts), `screen:<envId>`: Sharper is his choice of its size */
  screen?: { sharp: boolean };
}

export const tileId = (host: string, threadId: string): string => `${host}\n${threadId}`;

/** A row this Mac's own push carries for a session a box thread drives here: the box's push has it under the thread. */
const bridgedHere = (host: string, row: ComputerSessionRow): boolean => host === LOCAL_ENVIRONMENT_ID && parseMacComputerKey(row.threadId) !== null;

/**
 * The tiles, the one that acted last first. A session a box thread drives
 * on this Mac is one tile, the box's: this Mac's own row for it is the same
 * session under the bridge's key.
 */
export function computerTiles(
  byHost: Readonly<Record<string, readonly ComputerSessionRow[]>>,
  titleOf: (host: string, threadId: string) => string | null,
  nameOf: (host: string) => string,
  ctx: PreviewContext,
  paneOf: (threadId: string) => string = (id) => id,
): ComputerTile[] {
  const tiles: ComputerTile[] = [];
  for (const [host, rows] of Object.entries(byHost)) {
    const mine = rows.filter((row) => !bridgedHere(host, row));
    if (!mine.length) continue;
    for (const entry of entriesOf(mine, new Set(mine.map((r) => r.threadId)), host, ctx)) {
      const { row } = entry;
      const where = row.macName ?? nameOf(host);
      tiles.push({
        id: tileId(host, row.threadId),
        entry,
        title: titleOf(host, row.threadId) ?? row.apps[0]?.window ?? row.apps[0]?.name ?? "Untitled",
        doing: row.driver === "owner" ? null : (row.running?.words ?? null),
        where,
        driving: row.driver === "owner",
        browser: !row.macPeer && row.apps.some((a) => a.bundleId === BOX_BROWSER_BUNDLE),
        pane: paneOf(row.threadId),
        shownOn: entry.previewable ? null : where,
        computer: row.computer ?? `window:${row.threadId}`,
        idle: !!row.idle,
        ...(row.pictureOnly ? { pictureOnly: true } : {}),
      });
    }
  }
  return tiles.sort((a, b) => b.entry.row.lastCallAt - a.entry.row.lastCallAt || a.id.localeCompare(b.id));
}

/** Every computer being driven now, and the whole screen he picked, live. */
export function useComputers(): ComputerTile[] {
  useEffect(startComputerSessions, []);
  const byHost = useStore(computerSessionsStore, (s) => s.byHost);
  const screens = useScreensState();
  const metas = useSessionMetas();
  // only the titles of threads that drive something matter: the same string while none of them changed
  const titles = useMemo(() => {
    const driven = new Set(Object.values(byHost).flatMap((rows) => rows.map((r) => r.threadId)));
    return new Map(metas.filter((m) => driven.has(m.id)).map((m) => [tileId(m.environmentId ?? LOCAL_ENVIRONMENT_ID, m.id), m.title ?? null] as const));
  }, [byHost, metas]);
  const key = [...titles].map(([id, title]) => `${id}\n${title ?? ""}`).join("\0");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the titles' content
  const driven = useMemo(
    () => computerTiles(byHost, (host, thread) => titles.get(tileId(host, thread)) ?? null, hostName, previewContext(), (id) => threadRoot(id, (t) => sessionStore.metaOf(t)?.parentId)),
    [byHost, key],
  );
  // a screen is drawn where a picture may be (never at /ui)
  return useMemo(() => {
    const shown = previewContext().desktop ? screenTiles(screens, hostName) : [];
    return shown.length ? [...driven, ...shown] : driven;
  }, [driven, screens]);
}

/** The label over the list's second group: each thing an agent drives now. */
export const BEING_DRIVEN = "Being driven";
/** The Windows VM's row, whatever holds it: its own name, never a thread's. */
export const WINDOWS_VM = "Windows VM";
const VM_COMPUTER = "vm:windows";

/** One computer of the list's input, in his order: `screen` when its whole screen is listed (lib/screenMachines.ts). */
export interface ScreenMachine {
  id: string;
  name: string;
  screen: boolean;
}

/** A row of Screens' list. */
export interface ScreenRow {
  /** the stage's key and the remembered pick's: a screen's `screenRowKey`, the VM's and a session's `tileKey` */
  key: string;
  kind: "screen" | "vm" | "session";
  /** the computer that answers it */
  host: string;
  name: string;
  /** the one muted word at its end when it is not simply up; a session has none */
  word: string | null;
  /** a card waits on the session (the VM's, while one holds it) */
  asking: boolean;
  /** when a session last acted, which ranks its group; null for a computer, which never moves */
  lastCallAt: number | null;
  /** the session's tile, or the VM's while a session holds it */
  tile: ComputerTile | null;
}

export interface ScreenGroup {
  /** null for the computers, which need none */
  label: string | null;
  rows: ScreenRow[];
}

/** The VM's word at its row's end: asleep, waking, not set up; awake says nothing. */
export function vmWord(vm: VmState | undefined): string | null {
  switch (vm?.state) {
    case "asleep":
    case "going-to-sleep":
      return "Asleep";
    case "waking":
      return "Waking";
    case "setting-up":
      return "Setting up";
    case "none":
      return "Not set up";
    default:
      return null;
  }
}

/**
 * The list's rows (docs/DESIGN.md "Computers", Screens): first the computers in his order, each listed screen with
 * its state's one word (`hostWords`), the Windows VM where its host stands; then, under "Being driven", each thing an
 * agent drives, the one that acted last first. The VM's own sessions are its row, never a second one. No group is
 * empty: with nothing driven there is one.
 */
export function screenRows(
  machines: readonly ScreenMachine[],
  states: Readonly<Record<string, HostState | undefined>>,
  vms: Readonly<Record<string, VmState>>,
  sessions: readonly ComputerTile[],
): ScreenGroup[] {
  const vmTile = new Map(sessions.filter((t) => t.computer === VM_COMPUTER).map((t) => [t.entry.host, t] as const));
  const vmHosts = new Set([...Object.keys(vms), ...vmTile.keys()]);
  const vmRow = (host: string): ScreenRow => {
    const tile = vmTile.get(host) ?? null;
    return { key: tileId(host, VM_COMPUTER), kind: "vm", host, name: WINDOWS_VM, word: tile ? null : vmWord(vms[host]), asking: !!tile?.entry.row.asking, lastCallAt: null, tile };
  };
  const computers: ScreenRow[] = [];
  for (const m of machines) {
    if (m.screen) {
      const state = states[m.id];
      computers.push({ key: screenRowKey(m.id), kind: "screen", host: m.id, name: m.name, word: state ? hostWords({ ...state, own: false }).word : null, asking: false, lastCallAt: null, tile: null });
    }
    if (vmHosts.delete(m.id)) computers.push(vmRow(m.id));
  }
  // a VM whose host is not in his list still shows, after the rest
  for (const host of [...vmHosts].sort()) computers.push(vmRow(host));
  const driven = sessions
    .filter((t) => t.computer !== VM_COMPUTER && !t.screen && !t.vm)
    .map((t): ScreenRow => ({ key: tileKey(t, sessions), kind: "session", host: t.entry.host, name: t.title, word: null, asking: !!t.entry.row.asking, lastCallAt: t.entry.row.lastCallAt, tile: t }))
    .sort((a, b) => (b.lastCallAt ?? 0) - (a.lastCallAt ?? 0) || a.key.localeCompare(b.key));
  const groups: ScreenGroup[] = [];
  if (computers.length) groups.push({ label: null, rows: computers });
  if (driven.length) groups.push({ label: BEING_DRIVEN, rows: driven });
  return groups;
}

/**
 * The tile a view opened on `threadId` shows now: that thread's, else the
 * browser page of its pane. Take over moves a page's row from the thread
 * that drove it to the pane's own thread, and a full view opened before it
 * is still looking at that page.
 */
export function findComputer(tiles: readonly ComputerTile[], host: string, threadId: string, pane: string): ComputerTile | null {
  // the Windows VM and a whole screen are opened by their own names: the thread a VM's row is listed under changes as he takes it over
  if (threadId.startsWith("vm:") || screenEnvOf(threadId)) return tiles.find((t) => t.entry.host === host && t.computer === threadId) ?? null;
  return tiles.find((t) => t.id === tileId(host, threadId)) ?? tiles.find((t) => t.browser && t.entry.host === host && t.pane === pane) ?? null;
}

/** What a full window or a pop-out names a tile by: the Windows VM by its own name, which outlives the threads listed for it; any other by its thread. */
export const viewKey = (tile: Pick<ComputerTile, "computer" | "entry">): string => (tile.computer.startsWith("vm:") || screenEnvOf(tile.computer) ? tile.computer : tile.entry.row.threadId);

/** One tile by its host and thread, or null once nothing drives it. */
export function useComputer(host: string, threadId: string): ComputerTile | null {
  const tiles = useComputers();
  return findComputer(tiles, host, threadId, threadRoot(threadId, (t) => sessionStore.metaOf(t)?.parentId));
}

/**
 * What a tile is to React: its thread, except the one browser page of a
 * pane, which is the pane's. Take over stops the session of the thread that
 * drove the page and the host lists the page under the pane's own thread
 * from then on; it is the same page, so it stays the same tile, and its
 * picture the same element.
 */
export function tileKey(tile: ComputerTile, all: readonly ComputerTile[]): string {
  // the Windows VM is one machine whoever drives it: a thread's session, its idle row, his Take over; a screen is its computer's
  if (tile.computer.startsWith("vm:") || tile.screen) return `${tile.entry.host}\n${tile.computer}`;
  if (!tile.browser) return tile.id;
  const alone = all.every((t) => t === tile || !t.browser || t.entry.host !== tile.entry.host || t.pane !== tile.pane);
  return alone ? `${tile.entry.host}\n${tile.pane}\nbrowser` : tile.id;
}

/**
 * He can take over this computer from its picture: the box's browser's page, the Windows VM while it has its window,
 * and a whole screen (its computer judges it). A Mac's or a PC's own window takes no input.
 */
export const canTakeOver = (tile: Pick<ComputerTile, "browser" | "computer" | "pictureOnly" | "vm" | "screen">): boolean =>
  !tile.pictureOnly && (tile.vm ? tile.vm.state !== "none" && tile.vm.state !== "setting-up" : tile.browser || tile.computer.startsWith("vm:") || !!tile.screen);

/** Whose keys a tile's picture takes (lib/video/videoInput.ts `drivenScreen`): a whole screen's by its computer's platform. */
export const tileScreen = (tile: Pick<ComputerTile, "computer" | "entry" | "screen"> | null | undefined): DrivenScreen =>
  drivenScreen(tile?.computer ?? "", tile?.screen ? platformOf(tile.entry.host) : undefined);

/** The name the host knows a tile's computer by for its wheel (computer/drive.ts): a browser tile's pane's page. */
export const driveName = (tile: ComputerTile): string => (tile.computer.startsWith("window:") ? `browser:${tile.pane}` : tile.computer);

/**
 * Take over a tile's computer: one call, and the host does the rest in order
 * (computer/drive.ts). He holds the wheel first, which refuses the agent every
 * further act and keeps the page listed; then every session that drove it is
 * stopped for its turn, wherever it runs.
 */
export async function takeOver(tile: ComputerTile): Promise<void> {
  const link = registry.link(tile.entry.host);
  if (!link) throw new Error("the host is not connected");
  // a VM that is not awake is woken first: one press whatever its state (the host does it too since it learned how)
  if (tile.vm) await link.request("work.winvm.wake", {});
  await link.request("computer.drive", { computer: driveName(tile), driver: "owner" });
  // a screen has no row to say he drives it: this window keeps it
  if (tile.screen) setScreenDriving(tile.entry.host, true);
}

export async function handBack(tile: ComputerTile): Promise<void> {
  const link = registry.link(tile.entry.host);
  if (!link) throw new Error("the host is not connected");
  if (tile.screen) setScreenDriving(tile.entry.host, false);
  await link.request("computer.drive", { computer: driveName(tile), driver: "agent" });
}

/** The rail row's mark: waiting while a session's card needs him, working while anything is driven (an idle page is not), else none. It carries no count. */
export function computersMark(byHost: Readonly<Record<string, readonly ComputerSessionRow[]>>): "waiting" | "working" | null {
  let any = false;
  for (const [host, rows] of Object.entries(byHost)) {
    for (const row of rows) {
      if (bridgedHere(host, row) || row.idle) continue;
      if (row.asking) return "waiting";
      any = true;
    }
  }
  return any ? "working" : null;
}

export function useComputersMark(): "waiting" | "working" | null {
  useEffect(startComputerSessions, []);
  return useStore(computerSessionsStore, (s) => computersMark(s.byHost));
}

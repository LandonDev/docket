import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { ComputerSessionRow } from "@server/shared/contract-computer";
import { SCREEN_EDGE, SCREEN_SHARP_EDGE, screenEnvOf, screenKey } from "@server/shared/video/screen";
import type { ComputerTile } from "./computers";
import { useHostLocked } from "./hostState";
import type { HostLink } from "@shared/hostState";

/**
 * The stage he picked in Screens (docs/agents/live-video.md "A whole screen"): one remembered pick, the row he last
 * put on the stage by its key (a computer's whole screen is `screenRowKey(env)`), and each computer's Sharper (2,560
 * in place of 1,920). Kept per window in `docket.computers.stage`; the old asked list (`docket.computers.screens`) is
 * read once and moved over: its newest computer becomes the pick, each Sharper moves, the old key goes. A screen has no
 * session row on any host, so its tile is made here (`screenTile`) for each computer Screens lists, as the Windows VM's
 * resting tile is from its state. Who
 * drives a screen is this window's own: his Take over answered, and his Hand back ends it.
 */

const KEY = "docket.computers.stage";
/** The asked list before the stage: read once by `read`, then removed. */
const OLD_KEY = "docket.computers.screens";
export const WHOLE_SCREEN = "Whole screen";
/** The plate of a screen at its lock screen. */
export const SCREEN_LOCKED = "Locked";

/** What a window keeps of its stage. */
export interface StageRecord {
  /** the row he last put on the stage, by its key; null: nothing picked, the stage says "Pick a computer" */
  pick: string | null;
  /** each computer whose screen he asked Sharper, by its environment id */
  sharp: Record<string, true>;
}

interface ScreensState extends StageRecord {
  /** each computer whose screen he drives from this window: never kept past the window's life */
  driving: Record<string, true>;
  /** each computer that refused his last Take over from this window, in its words for the bar (`screenDriveLine`) */
  refused: Record<string, string>;
}

/** A computer's whole screen as a row of the list and a tile of the stage: computers.ts `tileId`'s shape, the host then the key. */
export const screenRowKey = (env: string): string => `${env}\n${screenKey(env)}`;

/** The computer whose whole screen a row's key names; null for the VM's row and a driven thing's. */
export function screenOfRow(key: string | null): string | null {
  if (!key) return null;
  const cut = key.indexOf("\n");
  const env = cut > 0 ? key.slice(0, cut) : null;
  return env && key === screenRowKey(env) && screenEnvOf(key.slice(cut + 1)) === env ? env : null;
}

const EMPTY: StageRecord = { pick: null, sharp: {} };

function sharpOf(raw: unknown): Record<string, true> {
  const out: Record<string, true> = {};
  if (raw && typeof raw === "object") for (const [env, on] of Object.entries(raw)) if (on === true) out[env] = true;
  return out;
}

/** The asked list moved to a stage: its newest computer is the pick, each Sharper is kept. */
export function movedStage(raw: unknown): StageRecord {
  if (!raw || typeof raw !== "object") return EMPTY;
  let newest: { env: string; at: number } | null = null;
  const sharp: Record<string, true> = {};
  for (const [env, ask] of Object.entries(raw as Record<string, { at?: unknown; sharp?: unknown } | null>)) {
    if (typeof ask?.at !== "number") continue;
    if (!newest || ask.at > newest.at) newest = { env, at: ask.at };
    if (ask.sharp === true) sharp[env] = true;
  }
  return { pick: newest ? screenRowKey(newest.env) : null, sharp };
}

function parse(raw: string): StageRecord {
  const value = JSON.parse(raw) as Partial<StageRecord> | null;
  return { pick: typeof value?.pick === "string" ? value.pick : null, sharp: sharpOf(value?.sharp) };
}

function write(stage: StageRecord): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(stage));
  } catch {
    // a full or closed store keeps the stage for this window's life
  }
}

/** The window's stage: the new key, else the old asked list moved over once. */
export function readStage(): StageRecord {
  if (typeof localStorage === "undefined") return EMPTY;
  let stage = EMPTY;
  try {
    const kept = localStorage.getItem(KEY);
    if (kept !== null) return parse(kept);
    const old = localStorage.getItem(OLD_KEY);
    if (old === null) return EMPTY;
    stage = movedStage(JSON.parse(old));
  } catch {
    // an unreadable record: nothing picked
  }
  write(stage);
  try {
    localStorage.removeItem(OLD_KEY);
  } catch {
    // the old key is read again next time, to the same stage
  }
  return stage;
}

export const screensStore = createStore<ScreensState>(() => ({ ...readStage(), driving: {}, refused: {} }));

function save(next: Partial<StageRecord>): void {
  screensStore.setState(next);
  const { pick, sharp } = screensStore.getState();
  write({ pick, sharp });
}

/** He puts a row on the stage: it is remembered for the next time Screens opens in this window. */
export function pickRow(key: string): void {
  if (screensStore.getState().pick !== key) save({ pick: key });
}

/** He picks a computer's whole screen (the list's row, Overview's Show screen). */
export const pickScreen = (env: string): void => pickRow(screenRowKey(env));

/** Stop watching: nothing is picked, and the stage says "Pick a computer". */
export function clearPick(): void {
  if (screensStore.getState().pick !== null) save({ pick: null });
}

/** Sharper on a computer's screen, kept whether or not it has the stage. */
export function setScreenSharp(env: string, sharp: boolean): void {
  const was = screensStore.getState().sharp;
  if (!!was[env] === sharp) return;
  const { [env]: _was, ...rest } = was;
  save({ sharp: sharp ? { ...rest, [env]: true } : rest });
}

export function setScreenDriving(env: string, on: boolean): void {
  if (on) setScreenRefused(env, null);
  const { driving } = screensStore.getState();
  if (!!driving[env] === on) return;
  const { [env]: _was, ...rest } = driving;
  screensStore.setState({ driving: on ? { ...rest, [env]: true } : rest });
}

/** The bar's line when his Take over ended on that computer as its drive stream opened (his Stop there, its switch). */
export const SCREEN_DRIVE_ENDED = "The Take over ended there";
/** The bar's line when his Take over's own stream could not capture that screen: the plate below says why. */
export const SCREEN_DRIVE_FAILED = "The Take over did not start";

/** How long a refused Take over's words stay on the bar: the in-use rule's own two minutes, after which they may be untrue. */
export const SCREEN_REFUSED_MS = 120_000;
const refusedTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Why that computer refused his Take over, said on the stage's bar until his next press, a Take over that holds, or two
 * minutes (docs/DESIGN.md "Computers", the bar). Null takes the words away.
 */
export function setScreenRefused(env: string, words: string | null): void {
  clearTimeout(refusedTimers.get(env));
  refusedTimers.delete(env);
  const { refused } = screensStore.getState();
  const { [env]: was, ...rest } = refused;
  if (words) {
    refusedTimers.set(
      env,
      setTimeout(() => setScreenRefused(env, null), SCREEN_REFUSED_MS),
    );
    if (was !== words) screensStore.setState({ refused: { ...rest, [env]: words } });
  } else if (was !== undefined) screensStore.setState({ refused: rest });
}

/** The long edge a screen's stream is asked at: what the picture's room wants, up to 1,920, or 2,560 with Sharper. */
export function screenAskEdge(key: string, wanted: number): number {
  const env = screenEnvOf(key);
  if (!env) return wanted;
  return Math.min(wanted, screensStore.getState().sharp[env] ? SCREEN_SHARP_EDGE : SCREEN_EDGE);
}

/** A computer's whole screen as a tile: no thread holds it, so its row is made here. */
export function screenTile(env: string, name: string, state: Pick<ScreensState, "sharp" | "driving"> & Partial<Pick<ScreensState, "refused">>): ComputerTile {
  const key = screenKey(env);
  const driving = !!state.driving[env];
  const refused = driving ? undefined : state.refused?.[env];
  const row: ComputerSessionRow = {
    threadId: key,
    since: 0,
    lastCallAt: 0,
    apps: [{ name, bundleId: null, window: null }],
    running: null,
    tier: null,
    computer: key,
    ...(driving ? { driver: "owner" as const } : {}),
  };
  return {
    // computers.ts `tileId`'s shape: the host, then the key
    id: screenRowKey(env),
    // the lane relayed to that computer answers its stream and its Take over; the stream is asked by the screen's key
    entry: { host: env, row, previewable: true, previewHost: env, previewKey: key },
    title: name,
    doing: null,
    // the title names the computer; its line says it is the whole of it, not one window there
    where: WHOLE_SCREEN,
    driving,
    browser: false,
    pane: key,
    shownOn: null,
    computer: key,
    idle: false,
    screen: { sharp: !!state.sharp[env], ...(refused ? { refused } : {}) },
  };
}

/** A screen's computer cannot show it whatever is asked: offline, asleep, or it no longer lets this computer in. Its
 *  plate says which (ComputersView.tsx `screenAwayPlate`); no stream is asked and Take over is not offered. A link being
 *  tried again is not one: the bar holds its presses in place, with the link's words. */
export const screenCannotShow = (link: HostLink | undefined): boolean => link?.is === "offline" || link?.is === "asleep" || link?.is === "refused";

/** A screen's computer is at its lock screen: the picture is a "Locked" plate and Take over is not offered. */
export function useScreenLocked(env: string): boolean {
  return useHostLocked(env);
}

/** The remembered pick, for the stage. */
export function useStagePick(): string | null {
  return useStore(screensStore, (s) => s.pick);
}

export function useScreensState(): ScreensState {
  return useStore(screensStore);
}

/** For tests. */
export function resetScreens(stage: Partial<StageRecord> = {}): void {
  for (const env of [...refusedTimers.keys()]) setScreenRefused(env, null);
  screensStore.setState({ ...EMPTY, ...stage, driving: {}, refused: {} });
}

import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { ComputerSessionRow } from "@server/shared/contract-computer";
import { SCREEN_EDGE, SCREEN_SHARP_EDGE, screenEnvOf, screenKey } from "@server/shared/video/screen";
import type { ComputerTile } from "./computers";
import { useHostLocked } from "./hostState";

/**
 * The whole screens he asked to see (docs/agents/live-video.md "A whole screen"): a Mac of his by its environment id,
 * shown as a tile in the Computers place's Screens view until he closes it. A screen has no session row on any host,
 * so the tile is drawn from this list, as the Windows VM's resting tile is from its state. Kept per window in
 * `docket.computers.screens`; Sharper (2,560 in place of 1,920) is kept with it. Who drives a screen is this window's
 * own: his Take over answered, and his Hand back ends it.
 */

const KEY = "docket.computers.screens";
export const WHOLE_SCREEN = "Whole screen";
/** The plate of a screen at its lock screen. */
export const SCREEN_LOCKED = "Locked";

export interface AskedScreen {
  /** when he asked: the newest is the one that acted last, so the stage takes it when nothing else is picked */
  at: number;
  sharp: boolean;
}

interface ScreensState {
  asked: Record<string, AskedScreen>;
  driving: Record<string, true>;
}

function read(): Record<string, AskedScreen> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Partial<AskedScreen>>;
    const out: Record<string, AskedScreen> = {};
    for (const [env, s] of Object.entries(raw)) if (typeof s?.at === "number") out[env] = { at: s.at, sharp: s.sharp === true };
    return out;
  } catch {
    return {};
  }
}

export const screensStore = createStore<ScreensState>(() => ({ asked: typeof localStorage === "undefined" ? {} : read(), driving: {} }));

function save(asked: Record<string, AskedScreen>): void {
  screensStore.setState({ asked });
  try {
    localStorage.setItem(KEY, JSON.stringify(asked));
  } catch {
    // a full or closed store keeps the list for this window's life
  }
}

/** He asks to see a computer's screen: its tile comes, or comes forward. */
export function showScreen(env: string, now = Date.now()): void {
  const asked = screensStore.getState().asked;
  save({ ...asked, [env]: { at: now, sharp: asked[env]?.sharp ?? false } });
}

/** He closes a screen's tile. */
export function hideScreen(env: string): void {
  const { [env]: _gone, ...rest } = screensStore.getState().asked;
  save(rest);
  setScreenDriving(env, false);
}

export function setScreenSharp(env: string, sharp: boolean): void {
  const asked = screensStore.getState().asked;
  if (asked[env]) save({ ...asked, [env]: { ...asked[env], sharp } });
}

export function setScreenDriving(env: string, on: boolean): void {
  const { driving } = screensStore.getState();
  if (!!driving[env] === on) return;
  const { [env]: _was, ...rest } = driving;
  screensStore.setState({ driving: on ? { ...rest, [env]: true } : rest });
}

/** The long edge a screen's stream is asked at: what the picture's room wants, up to 1,920, or 2,560 with Sharper. */
export function screenAskEdge(key: string, wanted: number): number {
  const env = screenEnvOf(key);
  if (!env) return wanted;
  return Math.min(wanted, screensStore.getState().asked[env]?.sharp ? SCREEN_SHARP_EDGE : SCREEN_EDGE);
}

/** The screens' tiles, newest ask first. */
export function screenTiles(state: ScreensState, nameOf: (env: string) => string): ComputerTile[] {
  return Object.entries(state.asked)
    .sort(([, a], [, b]) => b.at - a.at)
    .map(([env, ask]) => {
      const key = screenKey(env);
      const name = nameOf(env);
      const driving = !!state.driving[env];
      const row: ComputerSessionRow = {
        threadId: key,
        since: ask.at,
        lastCallAt: ask.at,
        apps: [{ name, bundleId: null, window: null }],
        running: null,
        tier: null,
        computer: key,
        ...(driving ? { driver: "owner" as const } : {}),
      };
      return {
        // computers.ts `tileId`'s shape: the host, then the key
        id: `${env}\n${key}`,
        // the lane relayed to that computer answers its stream and its Take over
        entry: { host: env, row, previewable: false },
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
        screen: { sharp: ask.sharp },
      };
    });
}

/** A screen's computer is at its lock screen: the picture is a "Locked" plate and Take over is not offered. */
export function useScreenLocked(env: string): boolean {
  return useHostLocked(env);
}

export function useScreensState(): ScreensState {
  return useStore(screensStore);
}

/** For tests. */
export function resetScreens(asked: Record<string, AskedScreen> = {}): void {
  screensStore.setState({ asked, driving: {} });
}

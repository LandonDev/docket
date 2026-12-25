import { useSyncExternalStore } from "react";

/**
 * Which of the Servers page's terminal tabs are in windows of their own. Apart from what draws them
 * (surfaces/servers/ServerWindows.tsx, its own chunk), so a window that never opens one loads nothing.
 */

/** The start of the frame name main's open handler lets through (src/main/popOut.ts SERVER_FRAME). */
export const SERVER_FRAME = "tc-server-";

/** Whether a terminal can stand in a window of its own. Not yet: the windows land after the page. */
export const mayPopOut = (): boolean => false;

let open: readonly string[] = [];
const listeners = new Set<() => void>();
const raisers = new Set<(tabId: string) => void>();
const set = (next: readonly string[]): void => {
  open = next;
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export const serverWindows = {
  /** The tabs, by id (surfaces/servers/tabs.ts). */
  get: (): readonly string[] => open,
  add: (tabId: string): void => void (open.includes(tabId) || set([...open, tabId])),
  drop: (tabId: string): void => void (open.includes(tabId) && set(open.filter((id) => id !== tabId))),
  subscribe,
  /** Brings one to the front; its window hears it (ServerWindows.tsx). */
  raise(tabId: string): void {
    for (const fn of [...raisers]) fn(tabId);
  },
  onRaise(fn: (tabId: string) => void): () => void {
    raisers.add(fn);
    return () => void raisers.delete(fn);
  },
};
export const useServerWindows = (): readonly string[] => useSyncExternalStore(subscribe, serverWindows.get);
export const useServerWindowsOpen = (): boolean => useSyncExternalStore(subscribe, () => open.length > 0);

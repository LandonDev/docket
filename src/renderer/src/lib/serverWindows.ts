import { useSyncExternalStore } from "react";
import { isWebMode } from "./nativeWeb";

/**
 * Which of the Servers page's terminal tabs are in windows of their own. Apart from what draws them
 * (surfaces/servers/ServerWindows.tsx, its own chunk), so a window that never opens one loads nothing.
 */

/** The start of the frame name main's open handler lets through (src/main/serverWindow.ts). */
export const SERVER_FRAME = "tc-server-";

/** Whether a terminal can stand in a window of its own: in the app, not in a browser's page. */
export const mayPopOut = (): boolean => !isWebMode();

let open: readonly string[] = [];
const listeners = new Set<() => void>();
/** each one's window, from its opening to its close */
const held = new Map<string, Window>();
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
  hold(tabId: string, window: Window): () => void {
    held.set(tabId, window);
    return () => void (held.get(tabId) === window && held.delete(tabId));
  },
  /** Brings one to the front. */
  raise: (tabId: string): void => held.get(tabId)?.focus(),
  /** The one he is in now. */
  focused: (): string | null => [...held].find(([, w]) => w.document.hasFocus())?.[0] ?? null,
};
export const useServerWindows = (): readonly string[] => useSyncExternalStore(subscribe, serverWindows.get);
export const useServerWindowsOpen = (): boolean => useSyncExternalStore(subscribe, () => open.length > 0);

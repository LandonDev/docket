import type { AppCommand } from "./appCommands";

/**
 * The Servers page's own keys, and the way to one server on it. First-paint code: the port alone. While the page is on
 * screen its tabs and splits take the chords a thread's have (surfaces/servers/tabs.ts `takeCommand`), so ⌘W closes a
 * terminal's tab and never a thread's under it.
 */
type Take = (cmd: AppCommand) => boolean;
let take: Take | null = null;
let windows: Take | null = null;

export interface ServersAsk {
  serverId: string;
  /** one of its terminals; else the one he had, or a new one */
  terminalId?: string;
}
let asked: ServersAsk | null = null;
const listeners = new Set<() => void>();

export const serversPort = {
  set(handler: Take | null): void {
    take = handler;
  },
  /** The keys pressed in a terminal's own window (surfaces/servers/ServerWindows.tsx), the page on screen or not. */
  setWindows(handler: Take | null): void {
    windows = handler;
  },
  /** Whether a window or the page took the command. */
  run: (cmd: AppCommand): boolean => (windows?.(cmd) || take?.(cmd)) ?? false,
  /** A server to open once the page is up: ask, then `shell.openServers()`. */
  ask(what: ServersAsk): void {
    asked = what;
    for (const fn of [...listeners]) fn();
  },
  takeAsk(): ServersAsk | null {
    const what = asked;
    asked = null;
    return what;
  },
  onAsk(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

/**
 * A press on a master in the menu bar item (src/main/tray.ts,
 * docs/agents/menu-bar-masters.md), opened as a click on its row opens it.
 * The press may have opened this window, so the master's host may not have
 * listed its threads yet, and the launch mirror holds no row for a master
 * pinned while the window was closed, nor may the window have heard of the
 * host yet (its saved hosts load beside its first list). Then a provisional
 * entry on that host holds the tab, and the host's list fills it when it
 * lands (tcserver/store.ts `provisional`, `resolveProvisional`): the press
 * is never dropped for arriving first.
 */
export type TrayOpenDeps = {
  /** this window's first list of its own host */
  ready: () => Promise<void>;
  has: (sessionId: string) => boolean;
  /** this window's name for the host a main process calls `hostId`; undefined while it knows no such host */
  hostKey: (hostId: string) => string | undefined;
  provisional: (sessionId: string, hostKey: string) => void;
  open: (sessionId: string) => unknown;
};

export async function openFromTray(sessionId: string, hostId: string, deps: TrayOpenDeps): Promise<void> {
  await deps.ready();
  // A saved host joins this window under its own id, so a host the window has not heard of yet is named by it.
  if (!deps.has(sessionId) && hostId) deps.provisional(sessionId, deps.hostKey(hostId) ?? hostId);
  await deps.open(sessionId);
}

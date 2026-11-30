import type { MacBridgeThreadState } from "@server/shared/contract-macbridge";
import type { EditorNavigation, OpenFileFn } from "./search";
import { registry } from "./connection/registry";
import { loadThreadBridge, macBridgeStore } from "./macBridge";
import { underMacHome } from "./pathHost";

/**
 * The Mac a thread's bridge reaches, as this window names that host: this machine when it is this Mac, the saved
 * host when it is another, undefined when the bridge is off or the Mac is not one this window knows.
 */
export function bridgeMacOf(state: MacBridgeThreadState | null | undefined, localId: string | null): string | undefined {
  const mac = state?.macPeer;
  if (!mac) return undefined;
  if (mac === localId) return registry.primaryEnvironmentId;
  return registry.environment(mac) ? mac : undefined;
}

/**
 * Open a path a thread named. A Mac home's file (`/Users/<name>/…`) a thread on a host that is not a Mac named was
 * found on the Mac its bridge reaches, so the bridge is asked first (lib/pathHost.ts); every other path opens at once.
 */
export function openThreadFile(
  onOpenFile: OpenFileFn,
  href: { path: string; line?: number; column?: number },
  threadHost?: string,
  sessionId?: string,
): void {
  const navigation: EditorNavigation | undefined = href.line ? { line: href.line, column: href.column } : undefined;
  const open = (bridgeMac?: string): void =>
    onOpenFile(href.path, navigation, threadHost ? { environmentId: threadHost, ...(bridgeMac ? { bridgeMac } : {}) } : undefined);
  if (!threadHost || !sessionId || !underMacHome(href.path) || registry.environment(threadHost)?.platform === "darwin") return open();
  const known = macBridgeStore.getState().threads[sessionId];
  if (known) return open(bridgeMacOf(known, macBridgeStore.getState().localId));
  void loadThreadBridge(threadHost, sessionId).then((state) => open(bridgeMacOf(state, macBridgeStore.getState().localId)));
}

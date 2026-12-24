import type { MacBridgeThreadState } from "@server/shared/contract-macbridge";
import { registry } from "./connection/registry";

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

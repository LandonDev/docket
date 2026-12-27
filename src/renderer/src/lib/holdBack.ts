import { useStore } from "zustand";
import type { HostsState } from "@shared/hostOrder";
import { numbersOf } from "@shared/hostPressure";
import { entryOf, heldBack, hostFactsStore } from "./hostFacts";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";

/**
 * A computer he holds back from new starts (`hosts.held`, docs/agents/linux-workers.md "Taking one out"), kept with his
 * order of computers on the box.
 */

/** Whether the computer is held back; null while no computer has said, or the one that keeps his settings is older. */
export function useHeldBack(environmentId: string | null): boolean | null {
  return useStore(hostFactsStore, (s) => heldNow(s, environmentId));
}

function heldNow(s: ReturnType<typeof hostFactsStore.getState>, environmentId: string | null): boolean | null {
  const linked = Object.keys(s.orders).some((id) => id !== LOCAL_ENVIRONMENT_ID);
  // The box keeps the set: an older one drops it, so there is nothing to press.
  if (!environmentId || !Object.keys(s.held).some((id) => !linked || id !== LOCAL_ENVIRONMENT_ID)) return null;
  return heldBack(s.held).includes(environmentId);
}

/** `useHeldBack` once, for a menu as it opens; `linkId` is the window's id for the computer. */
export function heldBackNow(linkId: string): boolean | null {
  const s = hostFactsStore.getState();
  return heldNow(s, entryOf(s, linkId)?.environmentId ?? null);
}

/** Hold a computer back, or let new threads start there again. */
export async function setHeldBack(environmentId: string, held: boolean): Promise<void> {
  const link = registry.primary();
  const { settings } = await link.request<HostsState>("hosts.get", {});
  const rest = (settings.held ?? []).filter((id) => id !== environmentId);
  await link.request("hosts.set", { settings: { ...settings, held: held ? [...rest, environmentId] : rest } });
}

/** Free space on the disk of the computer's Docket, as it last said it: "812 GB free". */
export function diskWords(linkId: string, s = hostFactsStore.getState()): string | null {
  const free = numbersOf(entryOf(s, linkId)?.facts ?? {})?.diskFree;
  if (free === undefined) return null;
  return free >= 1e12 ? `${(free / 1e12).toFixed(1)} TB free` : `${Math.round(free / 1e9)} GB free`;
}

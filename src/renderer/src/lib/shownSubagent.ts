import { useSyncExternalStore } from "react";
import { subagentPort, type ShownSubagent } from "./subagentPort";

/** The subagent a Work root's pane shows in its chat's place (lib/subagentPort.ts), or null. */
export const useShownSubagent = (rootId: string | null): ShownSubagent | null =>
  useSyncExternalStore(subagentPort.subscribe, () => (rootId ? subagentPort.shownOf(rootId) : null));

/**
 * Where a composer's caret goes when its pane asks for it (the focus-composer key): a thread's field that sits under a
 * subagent's view (inert, in a seat marked `data-watching`) hands it to the shown subagent's composer, on screen in the
 * thread's place; any other field keeps it.
 */
export function composerOnScreen(field: HTMLElement | null): HTMLElement | null {
  if (!field?.closest("[inert]")) return field;
  return field.closest("[data-watching]")?.querySelector<HTMLElement>("[data-watch-column] [data-composer-input]") ?? field;
}

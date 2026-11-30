import { useSyncExternalStore } from "react";
import { subagentPort, type ShownSubagent } from "./subagentPort";

/** The subagent a Work root's pane shows in its chat's place (lib/subagentPort.ts), or null. */
export const useShownSubagent = (rootId: string | null): ShownSubagent | null =>
  useSyncExternalStore(subagentPort.subscribe, () => (rootId ? subagentPort.shownOf(rootId) : null));

import { useCallback } from "react";
import type { ServerActor } from "@shared/contract-servers";
import { threadPlace } from "@shared/servers/peer";
import { useSessionTitles, useWanted } from "../../lib/tcserver/store";

/** Threads by the name he reads, for ids as the service keeps them (`<env>:<id>` for another computer's). */
export function useThreadNames(ids: readonly string[]): (sessionId: string) => string {
  const own = [...new Set(ids)];
  useWanted(own);
  const titles = useSessionTitles(own.map((id) => threadPlace(id).id)).split("\u0000");
  const key = own.join("\u0000");
  const said = titles.join("\u0000");
  return useCallback((id) => said.split("\u0000")[key.split("\u0000").indexOf(id)] || "A thread no longer here", [key, said]);
}
export const threadOf = (by: ServerActor): string | null => (by.who === "agent" ? by.sessionId : null);

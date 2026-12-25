import { useEffect } from "react";
import { Plus } from "../../chrome/icons";
import { newTerminal } from "../../lib/serverBeside";
import type { CanvasBodyProps } from "../../work/canvas/kind";
import { ServerBody, ServerTools } from "./ThreadServer";

/** A server beside a job's thread, as an item of its canvas (docs/agents/servers.md "9. Terminals in threads"). */
export function Body({ item, source, shell }: CanvasBodyProps) {
  const rootId = item.sessionId;
  const serverId = source.at === "server" ? source.serverId : null;
  useEffect(() => {
    if (!serverId) return;
    shell.more?.([{ id: "new-terminal", label: "New terminal", icon: Plus, run: () => newTerminal(rootId, serverId) }]);
    return () => shell.more?.(null);
  }, [shell, rootId, serverId]);
  return serverId ? <ServerBody key={serverId} rootId={rootId} serverId={serverId} /> : null;
}

export function TabEnd({ item, source }: CanvasBodyProps) {
  return source.at === "server" ? <ServerTools rootId={item.sessionId} serverId={source.serverId} /> : null;
}

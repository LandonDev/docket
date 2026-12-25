import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { DragLabelLayer } from "../../../work/files/rowParts";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import type { ServersPartProps } from "../parts";
import { deskOf, type Computer } from "./desk";
import { endKey } from "./ends";
import { PaneView, type PlaceChoice } from "./PaneView";
import { RightsDialog } from "./RightsDialog";
import { useStore } from "./store";

/** Two folders side by side, on servers and on his computers (docs/agents/servers.md "8. Files screen"). */
export function FilesScreen({ state, call, serverId, seat, folder, onTerminal, computers }: ServersPartProps & { computers: readonly Computer[] }) {
  const [desk] = useState(() => deskOf(seat ?? `server:${serverId ?? ""}`, { serverId, folder, state, computers }));
  const { two, rights } = useStore(desk);
  const { servers, groups } = state;
  const shown = usePaneVisible();
  useLayoutEffect(() => {
    desk.use(call, state, computers);
    desk.start();
  }, [desk, call, state, computers]);
  // another program may have written there while he was elsewhere
  useEffect(() => {
    if (!shown) return;
    const back = (): void => desk.revisit();
    back();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [desk, shown]);
  const places = useMemo((): PlaceChoice[] => {
    const order = [...groups].sort((a, b) => a.position - b.position);
    const inOrder = (groupId: string | null) => servers.filter((s) => (order.some((g) => g.id === s.groupId) ? s.groupId : null) === groupId).sort((a, b) => a.position - b.position);
    return [
      ...computers.map((c) => ({ value: endKey(c.files.end), label: c.label, said: c.files.name, group: "Computers" })),
      ...[...order.map((g) => [g.id, g.name] as const), [null, "Servers"] as const].flatMap(([id, group]) => inOrder(id).map((s) => ({ value: endKey({ at: "server", serverId: s.id }), label: s.name, said: s.name, group }))),
    ];
  }, [servers, groups, computers]);
  const here = computers.find((c) => c.here);
  return (
    <div data-servers-files className="@container/files flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col divide-y divide-border @xl/files:flex-row @xl/files:divide-x @xl/files:divide-y-0">
        <PaneView desk={desk} side="left" places={places} here={here} onTerminal={onTerminal} />
        {two ? <PaneView desk={desk} side="right" places={places} here={here} onTerminal={onTerminal} /> : null}
      </div>
      <DragLabelLayer />
      {rights ? <RightsDialog desk={desk} pane={desk.pane(rights.side)} rows={rights.rows} onClose={() => desk.set({ rights: null })} /> : null}
    </div>
  );
}

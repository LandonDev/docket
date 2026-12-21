import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useSessionMetasWhere } from "../../../lib/tcserver/metaSelect";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { masterAsks } from "./houses";
import { useNewerResources } from "./mark";
import { heldPorts, subscribeHeld } from "./place";
import { Resources, ResourcesBones } from "./Resources";

/**
 * A master's Resources: the third face of its page (Work log, Answers, Resources), bound in by
 * `bindSideFace("resources", …)` (oneDocket/features/master/faces.ts). It fills the box the page gives it and draws
 * no head: the toggle is the page's. Its threads can live on several computers; each one that holds one is asked.
 */
export default function ResourcesFace({ masterId, environmentId }: { masterId: string; environmentId: string; onTold?: () => void }) {
  const metas = useSessionMetasWhere(useCallback((meta: SessionMeta) => meta.masterId === masterId, [masterId]));
  const hostKey = [...new Set(metas.map((meta) => meta.environmentId))].sort().join(",");
  // `hostKey` stands for `metas` here: a new thread on a known computer asks no computer again.
  const asks = useMemo(() => masterAsks(masterId, environmentId, hostKey ? hostKey.split(",").map((env) => ({ masterId, environmentId: env })) : []), [masterId, environmentId, hostKey]);
  // The Resources slot holds the frame's ports; until it does (at launch, or while Overview takes the slot away) the face waits in bones.
  const ports = useSyncExternalStore(subscribeHeld, heldPorts);
  // A resource made while he looks: the tab's mark learns of it and the list is read again, so it is before him.
  const again = useNewerResources(masterId, environmentId);
  if (!ports) return <ResourcesBones />;
  return <Resources ports={ports} asks={asks} viewKey={`master:${masterId}`} again={again} />;
}

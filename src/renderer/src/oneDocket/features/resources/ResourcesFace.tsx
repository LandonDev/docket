import { useMemo } from "react";
import { useSessionMetas } from "../../../lib/tcserver/store";
import { masterAsks } from "./houses";
import { heldPorts } from "./place";
import { Resources } from "./Resources";

/**
 * A master's Resources: the third face of its page (Work log, Answers, Resources), bound in by
 * `bindSideFace("resources", …)` (oneDocket/features/master/faces.ts). It fills the box the page gives it and draws
 * no head: the toggle is the page's. Its threads can live on several computers; each one that holds one is asked.
 */
export default function ResourcesFace({ masterId, environmentId }: { masterId: string; environmentId: string; onTold?: () => void }) {
  const metas = useSessionMetas();
  const hosts = metas.filter((meta) => meta.masterId === masterId).map((meta) => meta.environmentId);
  const hostKey = [...new Set(hosts)].sort().join(",");
  // `hostKey` stands for `metas` here: a new thread on a known computer asks no computer again.
  const asks = useMemo(() => masterAsks(masterId, environmentId, hostKey ? hostKey.split(",").map((env) => ({ masterId, environmentId: env })) : []), [masterId, environmentId, hostKey]);
  const ports = heldPorts();
  if (!ports) return null;
  return <Resources ports={ports} asks={asks} viewKey={`master:${masterId}`} />;
}

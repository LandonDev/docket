import type { CanvasBodyProps } from "../../work/canvas/kind";
import { EmptyState } from "../SurfaceSkeleton";

/** The canvas body of a server's terminal, until it is built (docs/agents/servers.md "9. Terminals in threads"): no terminal can be opened yet, so nothing makes one of these. */
export function Body(_props: CanvasBodyProps) {
  return <EmptyState title="Servers is not set up on this computer." />;
}

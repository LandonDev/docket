import type { ReactNode } from "react";
import { SurfaceSkeleton } from "../SurfaceSkeleton";
import { SERVERS_PARTS, type ServersPartId, type ServersPartProps } from "./parts";

/** One of the page's bodies in its place, its own bones while its code comes. */
const wait = (id: ServersPartId): ReactNode =>
  id === "keys" || id === "record" || id === "files" ? <SurfaceSkeleton kind="column" label="Loading" /> : id === "importing" || id === "webPorts" ? <SurfaceSkeleton kind="rows" label="Loading" count={3} /> : null;
const BODIES = Object.fromEntries((Object.keys(SERVERS_PARTS) as ServersPartId[]).map((id) => [id, SERVERS_PARTS[id].surface("Body", wait(id))])) as Record<ServersPartId, (props: ServersPartProps) => ReactNode>;

export function Seat({ id, ...props }: { id: ServersPartId } & ServersPartProps) {
  const Body = BODIES[id];
  return <Body {...props} />;
}

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { X } from "../../../chrome/icons";
import { IconButton } from "../../../chrome/TitleBar";
import { coverFrame } from "../../../lib/paneCover";
import { useSessionMetas } from "../../../lib/tcserver/store";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import type { FramePorts } from "../../ports";
import { houseKey, houseOfKey, placeAsks } from "./houses";
import { closeResources, holdPorts, placeNow, subscribePlace } from "./place";
import { Resources } from "./Resources";

/**
 * A tab's Resources (docs/agents/resources.md "Where it opens"), over the pane the way Overview covers the window:
 * the side column stays; Escape, its close or any move of the route takes it away. The slot also holds the frame's
 * ports for a master's face.
 */
export function ResourcesPage({ ports }: { ports: FramePorts }) {
  useEffect(() => {
    holdPorts(ports);
    return () => holdPorts(null);
  }, [ports]);
  const place = useSyncExternalStore(subscribePlace, placeNow);
  const route = JSON.stringify(ports.getRoute());
  const shown = place && place.owner === route ? place : null;
  useEffect(() => {
    if (place && !shown) closeResources();
  }, [place, shown]);
  useEffect(() => (shown ? coverFrame(closeResources) : undefined), [shown]);
  if (!shown) return null;
  return <Page ports={ports} place={shown} />;
}

function Page({ ports, place }: { ports: FramePorts; place: NonNullable<ReturnType<typeof placeNow>> }) {
  const metas = useSessionMetas();
  const { projects } = useWorkspaceCatalog();
  const asks = useMemo(() => placeAsks(ports.identity, place), [ports.identity, place]);
  // A push redraws no row unless a master's or a project's name changed: the key is a string, equal across pushes.
  const names = houseKey(metas, projects);
  const houseOf = useMemo(() => houseOfKey(names), [names]);
  const box = useRef<HTMLElement>(null);
  // He arrives in it: focus moves in on open, and Escape takes it away.
  useEffect(() => box.current?.focus(), []);
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-label="Resources"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          closeResources();
        }
      }}
      className="z-10 col-start-2 row-start-2 row-end-4 flex min-h-0 min-w-0 flex-col bg-background outline-none"
    >
      <Resources
        ports={ports}
        asks={asks}
        viewKey={`tab:${place.tab}`}
        houseOf={houseOf}
        lead={<h1 className="truncate text-[13px] font-medium">Resources</h1>}
        trail={
          <IconButton label="Close Resources" onClick={closeResources}>
            <X />
          </IconButton>
        }
      />
    </section>
  );
}

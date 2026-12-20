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
import { BoardCover } from "./board/Cover";
import { boardNow, closeBoard, subscribeBoard } from "./board/store";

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
  const board = useSyncExternalStore(subscribeBoard, boardNow);
  const boardShown = board && board.owner === route ? board : null;
  useEffect(() => {
    if (place && !shown) closeResources();
    if (board && !boardShown) closeBoard();
  }, [place, shown, board, boardShown]);
  // A board opened from a thread's row covers the pane alone; over Resources, a move of the route takes both away.
  useEffect(() => (shown ? coverFrame(() => (closeBoard(), closeResources())) : boardShown ? coverFrame(closeBoard) : undefined), [shown, boardShown]);
  return (
    <>
      {shown && <Page ports={ports} place={shown} />}
      {boardShown && <BoardCover board={boardShown} />}
    </>
  );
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

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { X } from "../../../chrome/icons";
import { IconButton } from "../../../chrome/TitleBar";
import { coverFrame } from "../../../lib/paneCover";
import { useSessionMetasNamed } from "../../../lib/tcserver/store";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import type { FramePorts } from "../../ports";
import { shownProject } from "../project/shown";
import { houseKey, houseOfKey, placeAsks } from "./houses";
import { closeResources, holdPorts, placeNow, subscribePlace } from "./place";
import { Resources } from "./Resources";
import { BoardCover } from "./board/Cover";
import { adoptBoard, atBoardThread, boardLayoutNow, boardNow, closeBoard, subscribeBoard } from "./board/store";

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
  const now = ports.getRoute();
  const route = JSON.stringify(now);
  const shown = place && place.owner === route ? place : null;
  const board = useSyncExternalStore(subscribeBoard, boardNow);
  const layout = useSyncExternalStore(subscribeBoard, boardLayoutNow);
  // A thread's board keeps to the move that reaches its thread, and from then on belongs to the thread's route.
  const boardShown = board && (board.owner === route || atBoardThread(board, now)) ? board : null;
  useEffect(() => {
    if (place && !shown) closeResources();
    if (board && !boardShown) closeBoard();
    if (boardShown && boardShown.owner !== route) adoptBoard(route);
  }, [place, shown, board, boardShown, route]);
  // Over Resources a move of the route takes both away. A board alone covers the pane; beside its thread, or with
  // the thread shown over it, the thread stays live and reads as seen.
  const alone = !!boardShown && !layout;
  useEffect(() => (shown ? coverFrame(() => (closeBoard(), closeResources())) : alone ? coverFrame(closeBoard) : undefined), [shown, alone]);
  return (
    <>
      {shown && <Page ports={ports} place={shown} />}
      {boardShown && <BoardCover key={`${boardShown.environmentId}:${boardShown.id}`} board={boardShown} atThread={atBoardThread(boardShown, now)} />}
    </>
  );
}

function Page({ ports, place }: { ports: FramePorts; place: NonNullable<ReturnType<typeof placeNow>> }) {
  const metas = useSessionMetasNamed();
  const { projects } = useWorkspaceCatalog();
  const asks = useMemo(() => placeAsks(ports.identity, place), [ports.identity, place]);
  // A push redraws no row unless a master's or a project's name changed: the key is a string, equal across pushes.
  const names = houseKey(metas, projects.map((each) => ({ ...each, name: shownProject(ports.identity, each) ?? each.name })));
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

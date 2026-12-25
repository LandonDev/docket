import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { defineChunk } from "../../lib/lazyChunk";
import { setSeat, useServerSeat, useThreadServers } from "../../lib/threadServers";
import { SurfaceSkeleton } from "../SurfaceSkeleton";
import { NARROW_FOLD } from "../threads/narrowFold";

export const threadServersChunk = defineChunk("threadServers", () => import("./ThreadSeatPane"));
const Pane = threadServersChunk.surface("ThreadSeatPane", <SurfaceSkeleton kind="pane" label="Loading the servers" />);

/**
 * The servers of a code thread or a chat beside it (docs/agents/servers.md "9. Terminals in threads"); a job's thread
 * holds them in its canvas. A thread that used none is drawn as it always was, inside two plain boxes that clip and
 * position nothing: which it is, its own row says. The first use of a server opens the pane at the left with the thread
 * where it stands, never under its 360px; in a row too narrow for both it opens only on his own press, and then takes
 * the thread's place until he goes back.
 */
export function ThreadSeat({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const used = useThreadServers(sessionId);
  const seat = useServerSeat(sessionId);
  const ids = useMemo(() => used.filter((id) => !seat.closed.includes(id)), [used, seat.closed]);
  const any = ids.length > 0;
  // null until measured, so a narrow row never shows the pane for a frame
  const [narrow, setNarrow] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !any) return;
    const read = (width: number): void => {
      if (width > 0) setNarrow(width < NARROW_FOLD);
    };
    read(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => read(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [any]);
  const shown = any && narrow !== null && (!narrow || seat.over);
  const parked = shown && narrow;
  // his press counts for the row as it is: one that narrows later never hides the thread
  const spent = seat.over && narrow === false;
  useEffect(() => {
    if (spent) setSeat(sessionId, { over: false });
  }, [spent, sessionId]);
  return (
    <div ref={root} className={`flex min-h-0 min-w-0 flex-1${shown ? " relative" : ""}`}>
      {shown ? <Pane rootId={sessionId} ids={ids} narrow={narrow} row={root} /> : null}
      <div
        data-server-thread
        inert={parked || undefined}
        className={parked ? "invisible absolute inset-y-0 right-0 flex w-90 flex-col" : shown ? "relative flex min-h-0 min-w-90 flex-1 flex-col overflow-hidden" : "flex min-h-0 min-w-0 flex-1 flex-col"}
      >
        {children}
      </div>
    </div>
  );
}

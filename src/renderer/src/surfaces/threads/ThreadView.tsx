import { browserPanePort } from "../../lib/browserPanePort";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { DUR } from "../../lib/ease";
import type { PanelMotion, RightPanelProps } from "../RightPanel";
import type { OpenFileFn } from "../../lib/search";
import { sameSessionChrome, type Session } from "../../lib/session";
import { useKept } from "../../lib/keptValue";
import { heldRowOf, type ChatSource } from "./chatSlots";
import { ChatView } from "./ChatView";
import { threadViewsChunk, workCanvasChunk, workWatchChunk } from "../chunks";
import { subagentPort } from "../../lib/subagentPort";
import { useShownSubagent } from "../../lib/shownSubagent";
import { SurfaceSkeleton } from "../SurfaceSkeleton";
import { isMasterThread } from "../../lib/masterThread";

// Every view but the chat rides the thread-views chunk (surfaces/chunks.ts),
// preloaded in the idle slot after the first thread opens (SessionPane).
const skeleton = <SurfaceSkeleton kind="pane" label="Loading thread" />;
const ImplementationView = threadViewsChunk.surface("ImplementationView", skeleton);
const MasterView = threadViewsChunk.surface("MasterView", skeleton);
const OrchestrationView = threadViewsChunk.surface("OrchestrationView", skeleton);
const PlanView = threadViewsChunk.surface("PlanView", skeleton);
const PrototypeView = threadViewsChunk.surface("PrototypeView", skeleton);
const ResearchView = threadViewsChunk.surface("ResearchView", skeleton);
// The view of a thread that carries a job sits in the canvas seat (work/canvas), which holds its open items beside it.
// Its chunk is asked for by such a thread alone, so any other loads nothing of Work.
const CanvasSeat = workCanvasChunk.surface("CanvasSeat", skeleton);
// A Work subagent shown in the thread's chat place (work/watch): its chunk is asked for when one shows.
const SubagentColumn = workWatchChunk.surface("SubagentColumn", <SurfaceSkeleton kind="transcript" label="Loading thread" />);
// The panel's place while it loads: its own frame at the width the row gives it (`--pane-width`, set on the row), so
// the thread keeps its column and nothing moves when the panel lands.
const panelLoading = (
  <aside aria-label="Thread panel" className="flex w-(--pane-width) shrink-0 flex-col border-l border-border bg-sidebar">
    <SurfaceSkeleton kind="pane" label="Loading panel" />
  </aside>
);
// The panel rides its own chunk and mounts only while open, so a closed panel costs nothing.
const RightPanel = rightPanelChunk.surface("RightPanel", panelLoading);
import { panelFit, rightPanel, THREAD_MIN, useRightPanel, useShownThread } from "../../lib/rightPanel";
import { rightPanelChunk } from "../chunks";
import { useSessionById } from "../../lib/threads/agents";
import { useSessionMetaValue } from "../../lib/tcserver/store";
import { isJobThread } from "../../lib/workRow";
import { ThreadSeat } from "../servers/ThreadSeat";
import { ServerDropLayer, useServerDrop } from "../servers/serverDrop";


export type { ChatOpts } from "./chatSlots";

export type ThreadViewProps = ChatSource & {
  session: Session;
  /** The board is hidden while a new pass is being composed. */
  composing: boolean;
  onArmNewPass: (armed: boolean) => void;
  onOpenFile: OpenFileFn;
  onOpenDiff: (path?: string) => void;
  onShowSourceControl?: () => void;
  onOpenSession?: (sessionId: string) => void;
  /** The view alone: a thread shown inside another pane (a master's open
   *  child), whose pane's panel follows it (`rightPanel.showThread`). */
  bare?: boolean;
  /** A Work thread's open items beside it (the canvas seat); false where its file is beside the chat already (the
   *  Files place's dock), so the items stay the thread's and the chat alone shows. */
  seat?: boolean;
  /** The pane's word in the chat's place while its host holds no rows or they are coming (SessionPane): a Work thread's
   *  items still show beside it. */
  quiet?: ReactNode;
};

/** The switch on a session's thread type; null and chat fall through to
 *  ChatView, and a master thread (CLAUDE.md "Master threads") to
 *  MasterView whatever its type. Every root thread carries the right
 *  panel at its edge (surfaces/RightPanel.tsx); a subagent has none. The
 *  panel yields to the thread: it shrinks so the thread keeps `THREAD_MIN`,
 *  and in a row too narrow for `PANEL_MIN` beside it, it is not drawn (its
 *  open state stays, so it returns when the row widens). A toggle in place
 *  moves it (`usePaneMotion`): the thread takes its new width at once and
 *  the pane slides in from the row's edge, or slides back out over the
 *  thread; a pane that mounts open (a tab switch, a launch) is just there.
 *  The panel draws the thread the pane SHOWS (`PaneRightPanel`): a master's
 *  open child or subagent, else the tab's; that thread's view is `bare`. */
export function ThreadView(props: ThreadViewProps) {
  const { session } = props;
  const master = isMasterThread(session);
  const panel = useRightPanel(session.id);
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  const rowWidth = useRowWidth(row);
  // Measured on the row, never the thread column, so the panel's width cannot feed its own measure.
  const fit = rowWidth === null ? panel.width : panelFit(rowWidth, panel.width);
  const root = !session.parentId && !props.bare;
  useEffect(() => {
    if (!root) return;
    rightPanel.setRoom(session.id, fit !== null);
  }, [fit, root, session.id]);
  useEffect(() => (root ? () => rightPanel.setRoom(session.id, true) : undefined), [root, session.id]);
  // This view draws the thread's panel: a press that opens it (the thread's line) can know one will show.
  useEffect(() => {
    if (!root) return;
    rightPanel.setOwner(session.id, true);
    return () => rightPanel.setOwner(session.id, false);
  }, [root, session.id]);
  const pane = usePaneMotion(session.id, panel.open, fit);
  const own = props.quiet ? <div className="flex min-h-0 min-w-0 flex-1 flex-col">{props.quiet}</div> : master ? <MasterView {...props} /> : typeView(props);
  // The row decides, never the Work switch: a thread that carries a job, in its folder or in a repo, shows the job's items beside it.
  const job = useSessionMetaValue(session.id, isJobThread) === true;
  // Its root's seat takes its subagents in the chat's place; the thread stays mounted under them, its panel its own.
  const seated = job && props.seat !== false && root;
  useEffect(() => (seated ? subagentPort.seat(session.id) : undefined), [seated, session.id]);
  const child = useShownSubagent(seated ? session.id : null);
  const view = job && props.seat !== false ? (
    <CanvasSeat
      session={session}
      held={heldRowOf(props, session)}
      watch={child ? { child, column: (back) => <SubagentColumn key={`${child.environmentId}:${child.id}`} child={child} onBack={back} onOpenFile={props.onOpenFile} onOpenDiff={props.onOpenDiff} onOpenSession={props.onOpenSession} /> } : undefined}
    >
      {own}
    </CanvasSeat>
  ) : root ? (
    <ThreadSeat sessionId={session.id}>{own}</ThreadSeat>
  ) : (
    own
  );
  const dropping = useServerDrop(root ? row : null, session.id);
  if (!root) return view;
  // A layout's browser pane (lib/browserPanePort.ts): One Docket seats the thread beside its pages; Classic has none.
  const Seat = browserPanePort.Seat;
  const seatedView = Seat ? <Seat session={session}>{view}</Seat> : view;
  return (
    // Clipped on x alone: the arriving pane never paints over a split's neighbour, and popovers still overflow up.
    <div
      ref={setRow}
      className="relative flex min-h-0 min-w-0 flex-1 overflow-x-clip"
      style={pane.drawn ? ({ "--pane-width": `${pane.width ?? panel.width}px` } as CSSProperties) : undefined}
    >
      {seatedView}
      {dropping ? <ServerDropLayer /> : null}
      {pane.drawn ? (
        <PaneRightPanel
          pane={session}
          width={pane.width ?? undefined}
          maxWidth={rowWidth === null ? undefined : rowWidth - THREAD_MIN}
          motion={pane.motion}
          onLeft={pane.onLeft}
          onOpenFile={props.onOpenFile}
          onOpenDiff={props.onOpenDiff}
          onOpenSession={props.onOpenSession}
        />
      ) : null}
    </div>
  );
}

/**
 * The pane's panel on the thread the pane shows: the tab's session, or the
 * child a master's board opened (`useShownThread`), read from the store on
 * the child's own host. Until that thread's session is in the store, or
 * while the store's thread of that id is another host's, the panel's place
 * holds its skeleton rather than draw the wrong thread.
 */
const sameChromeOrNone = (a: Session | undefined, b: Session | undefined): boolean => a === b || (!!a && !!b && sameSessionChrome(a, b));

function PaneRightPanel({ pane: streamed, ...props }: Omit<RightPanelProps, "session" | "paneId"> & { pane: Session }) {
  // The panel reads the thread's chrome alone (no block): a streamed frame
  // that moves only the transcript keeps the session it drew, so it skips it.
  const pane = useKept(streamed, sameSessionChrome);
  const shown = useShownThread(pane.id);
  const child = useKept(useSessionById(shown?.id ?? null), sameChromeOrNone);
  if (!shown) return <RightPanel session={pane} paneId={pane.id} {...props} />;
  if (!child || child.environmentId !== shown.environmentId) return panelLoading;
  return <RightPanel session={child} paneId={pane.id} {...props} />;
}

/**
 * Whether the pane is drawn and how it moves. It arrives only when the
 * thread's panel opens while this view shows that thread; once closed it
 * stays drawn, leaving, at the width it had, until its slide ends (or twice
 * the exit's time, for a pane that never paints it). A reopen mid-leave turns
 * the same element back. A row too narrow for it hides it at once.
 */
export function usePaneMotion(id: string, open: boolean, fit: number | null): { drawn: boolean; width: number | null; motion?: PanelMotion; onLeft: () => void } {
  const [was, setWas] = useState({ id, open });
  const [motion, setMotion] = useState<PanelMotion | undefined>(undefined);
  const [held, setHeld] = useState<number | null>(fit);
  if (was.id !== id || was.open !== open) {
    setWas({ id, open });
    setMotion(was.id !== id ? undefined : open ? "arrive" : "leave");
  }
  if (open && fit !== null && fit !== held) setHeld(fit);
  const leaving = !open && motion === "leave" && held !== null;
  const onLeft = (): void => setMotion(undefined);
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setMotion(undefined), DUR.fast * 2000);
    return () => clearTimeout(timer);
  }, [leaving]);
  const shown = open && fit !== null;
  return { drawn: shown || leaving, width: shown ? fit : held, motion: shown || leaving ? motion : undefined, onLeft };
}

/** The element's width, following its resizes; null until first measured. */
function useRowWidth(el: HTMLElement | null): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return width;
}

function typeView(props: ThreadViewProps) {
  switch (props.session.threadType) {
    case "planning":
    case "project-plan":
      return <PlanView {...props} />;
    case "implementation":
      return <ImplementationView {...props} />;
    case "research":
      return <ResearchView {...props} />;
    case "prototype":
      return <PrototypeView {...props} />;
    case "orchestration":
      return <OrchestrationView {...props} />;
    default:
      return <ChatView {...props} />;
  }
}

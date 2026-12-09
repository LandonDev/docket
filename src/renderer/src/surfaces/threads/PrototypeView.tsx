import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { unsentNotes, type Look, type LookPick } from "@shared/looks";
import { ArrowUp, Columns2, GalleryHorizontal } from "../../chrome/icons";
import { HeldTip } from "../../components/heldTip";
import { Tip } from "../../components/tip";
import { BusyLabel, Button } from "../../components/ui/button";
import { Toggle } from "../../components/ui/toggle";
import { useChatFold } from "../../lib/chatFold";
import { useHostHeld } from "../../lib/connection/degraded";
import { useLinkMay } from "../../lib/linkMayCore";
import { buildLook, sendLookNotes, useLooks } from "../../lib/looks";
import { useWorkspaceCatalog } from "../../lib/tcserver/workspaces";
import { actionFailed } from "../../lib/threadActionToast";
import { shell } from "../../stores/shell";
import { heldRowOf } from "./chatSlots";
import type { NotesTarget } from "./prototype/LookNotes";
import type { LookActions } from "./prototype/LookParts";
import { LookStage, type StageView } from "./prototype/LookStage";
import { boardLine, compareStart } from "./prototype/prototypeBoard";
import { RoundsGrid } from "./prototype/RoundsGrid";
import { GRID, liveMode, sendNotesWords, stepLook, type BoardMode } from "./prototype/stageModel";
import { takeLookStage, useLookStageRequests } from "./prototype/stageRequest";
import { HeaderTip } from "./headerTip";
import { NARROW_FOLD, SplitShell } from "./SplitShell";
import type { ThreadViewProps } from "./ThreadView";
import { cn } from "../../lib/cn";

/**
 * Prototype thread: the LOOKS are the view (docs/LAYOUT.md "Prototype",
 * docs/agents/prototype-threads.md). It opens as a chat; from the first
 * look the thread pins, the board takes the left: the looks side by side,
 * newest round first and open, the rounds before it folded under their own
 * line, each look with its letter, title, the one line on what sets it
 * apart, his notes on it and Build this, which starts the implementation
 * thread for that look (a second look built is a second build; each built
 * look keeps its edge and Open build).
 *
 * A press on a look puts it on the stage (prototype/LookStage.tsx): the
 * page itself where it runs live, at the design system's sizes and in its
 * themes, else its picture; ← and → step through the looks. Compare sets
 * two to four side by side at one size and theme, scrolling together. His
 * notes are kept with each look and reach the thread on Send notes, in the
 * header while any wait. The chat stays beside it.
 */

const NO_LOOKS: Look[] = [];
const NO_PICKS: LookPick[] = [];

export function PrototypeView(props: ThreadViewProps) {
  const { session, renderChat, onOpenSession } = props;
  const environmentId = session.environmentId;
  const doc = useLooks(environmentId, session.id);
  const looks = doc?.looks ?? NO_LOOKS;
  const hasBoard = looks.length > 0;
  const waiting = session.status === "waiting";
  // The chat stays open by default: his answers to the thread are written there.
  const [chatOpen, setChatOpen] = useChatFold(session.id, true, waiting);
  // A look asked for from the Prototypes place opens on the stage.
  const [asked, setAsked] = useState<BoardMode>(() => {
    const id = takeLookStage(session.id);
    return id ? { kind: "one", id } : GRID;
  });
  const shellRef = useRef<HTMLDivElement>(null);
  /**
   * A look or Compare he asked for is shown: in a view too narrow for both, the chat lies over the board
   * (SplitShell's `narrowFold`), so the chat folds and what he asked for is what he sees.
   */
  const showBoard = useCallback((): void => {
    const width = shellRef.current?.clientWidth ?? 0;
    if (width > 0 && width < NARROW_FOLD) setChatOpen(false);
  }, [setChatOpen]);
  useLookStageRequests(
    session.id,
    useCallback(
      (id: string) => {
        setAsked({ kind: "one", id });
        showBoard();
      },
      [showBoard],
    ),
  );
  // One asked for before this view was drawn (the initial state above) folds a chat that covers it, once it is drawn.
  const openedOnLook = useRef(asked.kind === "one");
  useEffect(() => {
    if (openedOnLook.current) showBoard();
    openedOnLook.current = false;
  }, [showBoard]);
  const mode = liveMode(asked, looks);
  // Back on the grid, focus goes to the look he was on, so a key carries on from there.
  const was = useRef<string | null>(null);
  useEffect(() => {
    const left = was.current;
    was.current = mode.kind === "one" ? mode.id : mode.kind === "compare" ? (mode.ids[0] ?? null) : null;
    if (mode.kind !== "grid" || !left) return;
    // A look of a folded round has no tile on the grid: its round's own line takes the focus.
    const round = looks.find((look) => look.id === left)?.round;
    const tile =
      shellRef.current?.querySelector<HTMLElement>(`li[data-look="${CSS.escape(left)}"] [data-look-frame] button`) ??
      (round === undefined ? null : shellRef.current?.querySelector<HTMLElement>(`section[aria-label="Round ${round}"] button`));
    tile?.focus({ preventScroll: true });
    // A new look arriving on the grid moves no focus: `was` is empty by then.
  }, [mode, looks]);
  const [view, setView] = useState<StageView>({ size: null, theme: null });
  const [building, setBuilding] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const mayBuild = useLinkMay(environmentId, "looks.build");
  const mayNote = useLinkMay(environmentId, "looks.note");
  const held = useHostHeld(environmentId);
  const catalog = useWorkspaceCatalog();
  const workspaceId = session.workspaceId ?? catalog.projects.find((project) => project.id === session.projectId)?.workspaceId;
  const designSystem = catalog.workspaces.find((workspace) => workspace.id === workspaceId)?.designSystem;

  const build = (look: Look): void => {
    if (building) return;
    setBuilding(look.id);
    void buildLook(environmentId, session.id, look)
      .catch((err: unknown) => actionFailed("start the build", look.title, err))
      .finally(() => setBuilding(null));
  };
  const actions: LookActions = { environmentId, sessionId: session.id, building, picks: doc?.picks ?? NO_PICKS, mayBuild, held, onBuild: build, onOpenBuild: onOpenSession };
  const target: NotesTarget = { environmentId, sessionId: session.id, may: mayNote, held };

  const unsent = unsentNotes(doc).length;
  const send = (): void => {
    if (sending) return;
    setSending(true);
    void sendLookNotes(environmentId, session.id)
      .catch((err: unknown) => actionFailed("send your notes to", session.title || "the thread", err))
      .finally(() => setSending(false));
  };

  const setMode = useCallback((next: BoardMode) => setAsked(next), []);
  const openLook = (look: Look): void => {
    setAsked({ kind: "one", id: look.id });
    showBoard();
  };
  /** Compare on: from the grid, the first two looks; from a look, that look and its neighbour. Off: back where it was opened from. */
  const toggleCompare = (on: boolean): void => {
    if (on) {
      setAsked({ kind: "compare", ids: compareFrom(), ...(mode.kind === "one" ? { from: mode.id } : {}) });
      showBoard();
    } else setAsked(mode.kind === "compare" && mode.from && looks.some((look) => look.id === mode.from) ? { kind: "one", id: mode.from } : GRID);
  };
  const onStage = mode.kind !== "grid" && hasBoard;
  const comparing = mode.kind === "compare" && hasBoard;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || !onStage || event.defaultPrevented) return;
    event.preventDefault();
    setAsked(GRID);
  };
  /** Compare from one look: that look and the one after it (the one before, at the end). */
  const compareFrom = (): string[] => {
    if (mode.kind !== "one") return compareStart(looks);
    const next = stepLook(looks, mode.id, 1);
    const beside = next === mode.id ? stepLook(looks, mode.id, -1) : next;
    return beside === mode.id ? [mode.id] : [mode.id, beside];
  };

  const board = onStage ? (
    <LookStage doc={doc} looks={looks} mode={mode} onMode={setMode} view={view} onView={setView} designSystem={designSystem} actions={actions} target={target} />
  ) : (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <RoundsGrid doc={doc} looks={looks} actions={actions} target={target} onOpenLook={openLook} className="px-6 pt-6 pb-12" />
    </div>
  );

  // Send notes is in the header: under 22rem the Prototypes shortcut gives its room up (the thread's menu has it too).
  const crowded = unsent > 0 && mayNote;
  const header = (
    <>
      {crowded ? (
        <HeldTip held={held}>
          {/* Under 22rem (the chat open beside a narrow board) the send glyph alone, in the controls' 28px square,
              named still and, there alone, on hover with its count: Compare, the one way into the comparison, keeps
              its place beside it while notes are saved look by look. While the notes go the glyph is the spinner.
              Held, the link's words are the one tooltip. */}
          <HeaderTip label={sending ? "Sending…" : sendNotesWords(unsent)} below={352} disabled={!!held}>
            <Button size="sm" className="@max-[22rem]/header:size-7 @max-[22rem]/header:px-0" disabled={!!held} aria-busy={sending || undefined} onClick={send}>
              <span data-send-glyph aria-hidden className="hidden @max-[22rem]/header:inline-flex">
                {sending ? <BusyLabel busy label="" /> : <ArrowUp />}
              </span>
              <span className="@max-[22rem]/header:sr-only">
                <BusyLabel busy={sending} label={sendNotesWords(unsent)} busyLabel="Sending…" />
              </span>
            </Button>
          </HeaderTip>
        </HeldTip>
      ) : null}
      {session.projectId ? (
        <Tip label="Every prototype in this project">
          <Button variant="ghost" size="icon-sm" aria-label="Prototypes" className={cn("text-muted-foreground hover:text-foreground", crowded && "@max-[22rem]/header:hidden")} onClick={() => shell.openPrototypes({ projectId: session.projectId!, environmentId })}>
            <GalleryHorizontal />
          </Button>
        </Tip>
      ) : null}
      {looks.length > 1 ? (
        // In a narrow header the toggle is its glyph alone, named on hover there, so the title keeps its words. It
        // never leaves: it is the one way into the comparison.
        <HeaderTip label="Compare" below={480}>
          <Toggle size="sm" aria-label="Compare" className="px-2 @max-[30rem]/header:px-1.5" pressed={comparing} onPressedChange={toggleCompare}>
            <Columns2 />
            <span className="@max-[30rem]/header:hidden">Compare</span>
          </Toggle>
        </HeaderTip>
      ) : null}
    </>
  );

  return (
    <div ref={shellRef} className="relative flex min-h-0 min-w-0 flex-1" onKeyDown={onKeyDown}>
      <SplitShell
        board={board}
        chat={renderChat()}
        hasBoard={hasBoard}
        collapsed={hasBoard && !chatOpen}
        onToggleChat={setChatOpen}
        title={session.title || "Prototype"}
        // Under the title at the header's whole width: it stays while notes wait to be sent, so nothing under the header moves for a note.
        detail={doc ? boardLine({ status: session.status ?? "idle", background: session.background }, doc) : null}
        actions={header}
        held={heldRowOf(props, session)}
        narrowFold
      />
    </div>
  );
}

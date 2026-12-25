import { navByKey } from "../lib/navByKey";
import type { OpenFileFn } from "../lib/search";
import { perfMark } from "../lib/perfMarks";
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  useLayoutEffect,
} from "react";
import { useEnvironmentBlock } from "../chrome/ConnectionLine";
import { noteActiveSession } from "../lib/appshots";
import { useFirstPaintReport } from "../lib/firstPaint";
import { motion } from "@renderer/motion/lite";
import { useReducedMotion } from "../lib/motion";
import { DUR, EASE_OUT } from "../lib/ease";
import { sessionStore, useSessionMetaValue } from "../lib/tcserver/store";
import { looksLikeProject, type RecentProject } from "../lib/recents";
import { sessionDisplayTitle, type LoadState, type Session } from "../lib/session";
import { rightPanel } from "../lib/rightPanel";
import { commandMenuChunk, dialogsChunk, diffChunk, draftTypeChunk, failureCardChunk, inboxChunk, messageQueueChunk, messageListChunk, talkChunk, notesChunk, pickersChunk, questionChunk, reviewChunk, rightPanelChunk, searchChunk, selectChunk, threadViewsChunk } from "./chunks";
import { masterFacesPort } from "../lib/threads/masterFacesPort";
import { tooltipChunk } from "../components/ui/tooltip";
import { preloadWhenIdle } from "../lib/lazyChunk";
import { BusyLabel, Button } from "../components/ui/button";
import { Facts } from "./settings/hosts/Facts";
import { EmptySession } from "./EmptySession";
import { NoRowsLine } from "./NoRowsLine";
import { PaneHeader } from "./paneChrome";
import { SurfaceSkeleton } from "./SurfaceSkeleton";
import { ThreadView } from "./threads/ThreadView";
import { useShownSubagent } from "../lib/shownSubagent";
import { useThreadServers } from "../lib/threadServers";
import { isJobThread } from "../lib/workRow";
import { ServerDrop } from "./servers/serverDrop";
import { ChatFooter, COLUMN_GUTTER_CLASS, columnClass } from "./threads/chatSlots";
import { isMasterThread } from "../lib/masterThread";
import { useOwnNeed } from "../lib/threads/agents";
import { useNeedAtTop } from "../lib/threads/needLinePort";
import { useSessionActions, useThreadChat } from "./threadChat";
import * as serverCommands from "../lib/tcserver/commands";
import { askPreconnect, idleForPreconnect } from "../lib/preconnect";
import { ADD_TO_CHAT_EVENT, type AddToChatRequest } from "../lib/quoteDraft";
import { useWorkView } from "../lib/workSwitch";
import { anyViewOpen, useShell } from "../stores/shell";

/** The pane switch: opacity alone, --dur-fast (DESIGN.md "Pane switch"). */
export const PANE_FADE = { duration: DUR.fast, ease: EASE_OUT } as const;

type Props = {
  session: Session;
  visible: boolean;
  focused: boolean;
  inSplit: boolean;
  composerFocused: boolean;
  recents: RecentProject[];
  onFocus: (sessionId: string) => void;
  onClose: (sessionId: string) => void;
  onOpenFile: OpenFileFn;
  onOpenDiff: (path?: string) => void;
  onShowSourceControl?: () => void;
  onOpenSession?: (sessionId: string) => void;
  onPaneDragStart?: (event: ReactPointerEvent<HTMLElement>) => void;
};

export const SessionPane = memo(function SessionPane({
  session,
  visible,
  focused,
  inSplit,
  composerFocused,
  recents,
  onFocus,
  onClose,
  onOpenFile,
  onOpenDiff,
  onShowSourceControl,
  onOpenSession,
  onPaneDragStart,
}: Props) {
  const reduceMotion = useReducedMotion();
  // Read once per session shown: the pane this keystroke brought in.
  const [switchedByKey, setSwitchedByKey] = useState(navByKey);
  const [shownId, setShownId] = useState(session.id);
  if (shownId !== session.id) {
    setShownId(session.id);
    setSwitchedByKey(navByKey());
  }
  const title = sessionDisplayTitle(session.title, session.harness);
  // App's handlers for every thread's chat, one route for the panes and
  // the views that mount a chat of their own (threadChat.tsx).
  const actions = useSessionActions();

  useLayoutEffect(() => {
    perfMark("pane-commit", session.id);
  }, [session.id]);

  // The first thread on screen warms, once the open has settled, the chunks
  // its chrome opens next: the changes pane and the other thread views.
  useEffect(() => {
    preloadWhenIdle(diffChunk);
    preloadWhenIdle(reviewChunk);
    preloadWhenIdle(questionChunk);
    preloadWhenIdle(failureCardChunk);
    preloadWhenIdle(messageQueueChunk);
    preloadWhenIdle(talkChunk);
    preloadWhenIdle(draftTypeChunk);
    preloadWhenIdle(threadViewsChunk);
    masterFacesPort.preloadIdle?.();
    preloadWhenIdle(rightPanelChunk);
    preloadWhenIdle(tooltipChunk);
    preloadWhenIdle(searchChunk);
    preloadWhenIdle(inboxChunk);
    preloadWhenIdle(notesChunk);
    preloadWhenIdle(selectChunk);
    preloadWhenIdle(pickersChunk);
    preloadWhenIdle(commandMenuChunk);
    preloadWhenIdle(dialogsChunk);
    preloadWhenIdle(messageListChunk);
  }, []);

  // A thread is empty only when its host answered with no rows (a draft has
  // none by definition); until then the rows area is a skeleton (and a line
  // when it is slow or failed). Rows that fold to no blocks (a master woken
  // only by reports) still open the thread's own view.
  // A master always opens on its board: the board is its own answer, and the
  // chat beside it fills in when its rows land.
  // Only a draft is a new chat: a thread its host holds with no rows (a
  // start whose brief never landed) keeps its own pane and says so.
  const loadPhase = session.load?.phase ?? "loaded";
  const master = isMasterThread(session);
  const draft = sessionStore.isDraft(session.id) && !sessionStore.isProvisional(session.id);
  const noRows = !master && session.blocks.length === 0 && loadPhase === "loaded" && session.load?.empty !== false;
  const isEmpty = noRows && draft;
  const hostEmpty = noRows && !draft;
  const waiting = !master && session.blocks.length === 0 && loadPhase !== "loaded";
  // The host refused the read outright (no retry scheduled): nothing is on its way, so no bones sweep. A Retry
  // starts a new read, whose phase brings them back while it is out.
  const refused = loadPhase === "failed" && session.load?.retryAt === undefined;
  // A Work thread's canvas never waits on its rows: an item opened before the first message shows beside them.
  const job = useSessionMetaValue(session.id, isJobThread) === true;
  // Nor do the servers beside a thread (servers/ThreadSeat.tsx): he may open one before he writes a word.
  const servers = useThreadServers(session.parentId ? null : session.id).length > 0;
  // First rows later than half a second after the pane opened: one stall
  // line. A draft is not timed: its rows arrive when the person sends.
  useFirstPaintReport(session.id, session.environmentId, session.blocks.length > 0, !sessionStore.isDraft(session.id));
  const retryLoad = useCallback(() => sessionStore.retryLoad(session.id), [session.id]);
  const showDeckProjectPicker = isEmpty && !looksLikeProject(session.cwd);
  const dockComposer = !isEmpty || inSplit;
  const rootRef = useRef<HTMLDivElement>(null);
  // The focused, visible pane is where an "automatic" appshot lands, and
  // the thread its host serves first (session.focus).
  // A Work view or any full view (Today and the pages above the jobs, the Outbox, the Inbox, Search, Settings…)
  // covers the threads, as the board's own inert rule reads it: the pane stays the appshot's and the panel's, but the
  // host is not told he looks at it, so nothing is marked read unseen.
  const workView = useWorkView();
  const viewOver = useShell((s) => anyViewOpen(s) || s.settingsOpen);
  const covered = workView !== null || viewOver;
  // A Work subagent shown in the chat's place is the thread he looks at: the read mark and `session.focus` are its.
  const looked = useShownSubagent(session.id) ?? session;
  useEffect(() => {
    if (!focused || !visible) return;
    noteActiveSession(session.id);
    if (!covered) serverCommands.focusSignal.pane(looked.environmentId, looked.id);
    // Among visible panes the focused one is the panel's thread.
    rightPanel.focus(session.id);
    return () => {
      noteActiveSession(null);
      if (!covered) serverCommands.focusSignal.left(looked.id);
    };
  }, [focused, session.id, looked.environmentId, looked.id, visible, covered]);
  // The right panel's toggle, ⌘⇧R, "show Changes" and "Debug this file" act
  // on the thread on screen, whether or not its panel is open (a closed panel
  // is not mounted) and while an editor or the dock holds the focus.
  useEffect(() => {
    if (!visible) return;
    rightPanel.visible(session.id, true);
    return () => rightPanel.visible(session.id, false);
  }, [session.id, visible]);

  // A click inside the pane that already owns focus and the composer asks
  // App for nothing; the action would be a no-op and the render a waste.
  const focusPane = useCallback(() => {
    if (focused && composerFocused) return;
    onFocus(session.id);
    // An idle thread whose composer is focused may get a turn: the host
    // opens its upstream socket now (held to one per account per minute
    // there; here one ask per thread per half minute keeps the chatter down).
    if (idleForPreconnect(session.status)) askPreconnect(session.id);
  }, [composerFocused, focused, onFocus, session.id, session.status]);
  // The thread's host, when it is not reachable: rows stay, sending waits.
  const block = useEnvironmentBlock(session.environmentId);
  const { composerOf, renderSlots, renderChat, newPassArmed, armNewPass, addSelectionToChat } = useThreadChat({
    session,
    actions,
    visible,
    focused,
    composerFocused,
    shell: !dockComposer,
    recents,
    hideProjectPicker: !showDeckProjectPicker,
    rootRef,
    onFocusPane: focusPane,
    onOpenFile,
    onOpenDiff,
    onOpenSession,
  });

  useEffect(() => {
    if (!focused) return;
    const onAdd = (event: Event) => {
      const detail = (event as CustomEvent<AddToChatRequest>).detail;
      if (!detail?.text) return;
      addSelectionToChat(detail.text, detail.mode);
    };
    window.addEventListener(ADD_TO_CHAT_EVENT, onAdd);
    return () => window.removeEventListener(ADD_TO_CHAT_EVENT, onAdd);
  }, [addSelectionToChat, focused]);

  // A footer of the focused, shown pane holds the toast stack (ChatSlots.anchor), rows or none.
  const anchor = focused && visible ? session.id : undefined;
  // The pane's word while the host holds no rows, or they are still coming.
  // Where rows say and clear a need (lib/threads/needLinePort.ts), a thread with no rows still says its own above
  // the composer, a failed start or a stop, with its Clear: a failure's reason stands there, so this pane's line
  // says it no second time. The old app draws no strip here, as before.
  const ownNeed = useOwnNeed(hostEmpty ? session.id : null);
  // While the top of the pane says the need, the strip keeps only a stop's Resume.
  const atTop = useNeedAtTop(hostEmpty ? session.id : null);
  const quiet = hostEmpty ? (
    <>
      <div className="relative flex min-h-0 flex-1 flex-col" data-transcript-empty>
        <NoRowsLine summary={ownNeed === "failed" ? undefined : session.failure?.summary} />
      </div>
      <ChatFooter slots={{ transcript: null, strip: ownNeed && (!atTop || ownNeed === "stopped") ? renderSlots().strip : null, composer: composerOf(), anchor }} />
    </>
  ) : waiting ? (
    <>
      <div className="relative flex min-h-0 flex-1 flex-col" data-transcript-loading={loadPhase}>
        {/* A host that is down already says so above the composer. */}
        {session.load && !block.degraded ? (
          <LoadLine name={block.name} load={session.load} onRetry={retryLoad} />
        ) : null}
        {refused ? null : (
          <div className="min-h-0 flex-1">
            <SurfaceSkeleton kind="transcript" label="Loading thread" />
          </div>
        )}
      </div>
      <ChatFooter slots={{ transcript: null, strip: null, composer: composerOf(), anchor }} />
    </>
  ) : null;

  // Keyed remount per session; a --dur-fast fade bridges the swap without
  // delaying it: no rise (a switch is navigation) and no exit animation. A
  // switch by the keyboard (⌃Tab, ⌘1–9) shows the pane at once.
  return (
    <motion.div
      key={session.id}
      ref={rootRef}
      data-session-drop={session.id}
      data-switch-by-key={switchedByKey || undefined}
      initial={reduceMotion || switchedByKey ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={PANE_FADE}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col"
      onMouseDown={focusPane}
    >
      {inSplit ? (
        <PaneHeader
          title={title}
          focused={focused}
          titleHint={!!session.parentId}
          onClose={() => onClose(session.id)}
          onDragStart={onPaneDragStart}
        />
      ) : null}
      {isEmpty ? (
        <>
          <div className="relative min-h-0 flex-1">
            <EmptySession composer={dockComposer ? undefined : composerOf()} />
          </div>
          {dockComposer ? (
            <ChatFooter slots={{ transcript: null, strip: null, composer: composerOf(), anchor }} />
          ) : null}
        </>
      ) : quiet && !job && !servers ? (
        <ServerDrop sessionId={session.parentId ? null : session.id}>{quiet}</ServerDrop>
      ) : (
        <ThreadView
          quiet={quiet ?? undefined}
          session={session}
          renderChat={renderChat}
          renderSlots={renderSlots}
          composing={newPassArmed}
          onArmNewPass={armNewPass}
          onOpenFile={onOpenFile}
          onOpenDiff={onOpenDiff}
          onShowSourceControl={onShowSourceControl}
          onOpenSession={onOpenSession}
        />
      )}
    </motion.div>
  );
});

/** The pane's one line while a transcript is slow or failed, as facts of one comma sentence
 *  ("Waiting for the box, 12s"); null otherwise. Seconds as the thought and the closing line write
 *  them. A host's raw error never shows: silence is "did not answer", a refusal "could not open
 *  this thread". */
export function loadLineText(name: string, load: LoadState, now: number): string[] | null {
  if (load.phase === "slow") return [`Waiting for ${name}`, `${Math.max(0, Math.floor((now - load.since) / 1000))}s`];
  if (load.phase !== "failed") return null;
  const host = `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  // No retry scheduled: the host answered with a refusal, not silence.
  if (load.retryAt === undefined) return [`${host} could not open this thread`];
  const wait = Math.ceil((load.retryAt - now) / 1000);
  return [`${host} did not answer`, wait > 0 ? `retrying in ${wait}s` : "retrying…"];
}

export function LoadLine({ name, load, onRetry }: { name: string; load: LoadState; onRetry: () => void }) {
  const ticking = load.phase === "slow" || load.phase === "failed";
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [ticking, load]);
  // A press spins until the store's read moves on (a new load), as the connection line's Retry does.
  const [pressed, setPressed] = useState<LoadState | null>(null);
  const retry = () => {
    setPressed(load);
    onRetry();
  };
  return <LoadLineView name={name} load={load} now={now} retrying={pressed === load} onRetry={retry} />;
}

export function LoadLineView({ name, load, now, retrying = false, onRetry }: { name: string; load: LoadState; now: number; retrying?: boolean; onRetry: () => void }) {
  const parts = loadLineText(name, load, now);
  if (!parts) return null;
  return (
    <div className={`${COLUMN_GUTTER_CLASS} mt-2 shrink-0`}>
      {/* One 24px line while it fits; in a narrow pane the reason wraps whole onto lines of its own (never cut),
          its words on 16px lines inset 4px so the first sits on Retry's centre, and Retry keeps the right edge. */}
      <div
        role="status"
        data-load-line={load.phase}
        className={`${columnClass()} flex min-h-6 items-start gap-2 text-xs text-muted-foreground`}
      >
        <Facts parts={parts} className="min-w-0 flex-1 items-center py-1 [&>span]:min-w-0 [&>span]:break-words" />
        <Button variant="ghost" size="xs" className="shrink-0" onClick={onRetry} disabled={retrying}>
          {/* "Now" only while a retry is scheduled: a refusal schedules none. */}
          <BusyLabel busy={retrying} label={load.phase === "failed" && load.retryAt !== undefined ? "Retry now" : "Retry"} align="end" />
        </Button>
      </div>
    </div>
  );
}

import { draftProgress, onDraftProgress } from "../lib/workspacePolicy";
import { AnimatePresence, motion } from "@renderer/motion/lite";
import { useReducedMotion } from "../lib/motion";
import { Button } from "../components/ui/button";
import { Tip } from "../components/tip";
import { UnreadMark } from "../components/ui/status";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { AppshotFlyIn } from "../chrome/AppshotFlyIn";
import { Composer, type ComposerExtra } from "../chrome/Composer";
import { ConnectionLine, useEnvironmentBlock } from "../chrome/ConnectionLine";
import { ChevronDown } from "../chrome/icons";

// The queue rides its own chunk (warmed in the idle slot), out of the first paint: it draws only while messages wait.
const MessageQueue = messageQueueChunk.surface("MessageQueue");
/** The items the queue shows: on a queued thread a stored item is already the transcript's user row (chrome/MessageQueue.tsx). */
const visibleQueue = <T extends { stored?: boolean }>(items: readonly T[], queued: boolean): T[] => (queued ? items.filter((m) => !m.stored) : [...items]);
/** The checkpoint strip: its own chunk, nothing in its place while it loads or if it cannot. */
const SessionReview = sessionReviewChunk.surface("SessionReview", null, () => null);
import type { ComposerIntent } from "../lib/composerAction";
import { DUR, EASE_OUT, FADE_OUT } from "../lib/ease";
import type { OutlinePlacement } from "./transcriptOutlineModel";
import type { ApprovalDecision } from "../lib/harness";
import { useMacBridgeRequests } from "../lib/macBridge";
import { createNote, noteTitle } from "../lib/notes";
import { acknowledgeQuoteRequest, type QuoteRequest } from "../lib/quoteDraft";
import type { RecentProject } from "../lib/recents";
import type { OpenFileFn } from "../lib/search";
import {
  sameComposerChrome,
  sameSessionChrome,
  sessionDisplayTitle,
  sessionWorkCwd,
  UNTITLED_THREAD,
  type Attachment,
  type Block,
  type HarnessId,
  type RuntimeMode,
  type Session,
} from "../lib/session";
import * as serverCommands from "../lib/tcserver/commands";
import { sessionStore, useQueue, useSessionMetaValue } from "../lib/tcserver/store";
import { useShownAccess } from "../lib/shownAccess";
import type { ThreadType } from "../lib/tcserver/types";
import type { DraftPlace } from "../lib/projectDrafts";
import { AgentTranscript, type JumpState } from "./AgentTranscript";
import { DeferredMount } from "./DeferredMount";
import { ChatColumn, type ChatOpts, type ChatSlots } from "./threads/chatSlots";
import { WorkingStrip } from "./threads/WorkingStrip";
import { rightPanel, usePanelReach } from "../lib/rightPanel";
import { activityPick, lineOpens } from "../lib/activity";
import { desktopOnly } from "../lib/nativeWeb";
import { askOnGesture } from "../lib/preconnect";
import { useKept } from "../lib/keptValue";
import { macBridgeChunk, messageQueueChunk, sessionReviewChunk } from "./chunks";
import { useWorkSession } from "../lib/workRow";
import { useWorkRepo } from "../lib/openedRepos";
import { useEveryType } from "../lib/workspacePolicy";
import { hasPendingQuestion } from "../lib/threadStripModel";
import type { SessionMeta } from "../lib/tcserver/types";

/** The thread waits on him (the Composer's `metaWaiting`): a stable read for the store hook. */
const metaWaiting = (meta: SessionMeta): boolean => meta.status === "waiting";

/** A box thread's waiting Mac bridge card, loaded once one waits. */
const MacBridgeThreadCards = macBridgeChunk.surface("MacBridgeThreadCards");

/** The jump button enters as a popover does (docs/DESIGN.md "Motion values"):
 *  fade and scale 0.95 to 1 over --dur-base, as one transform; it leaves on
 *  FADE_OUT. */
const JUMP_FROM = { opacity: 0, transform: "scale(0.95)" };
const JUMP_AT = { opacity: 1, transform: "scale(1)", transition: { duration: DUR.base, ease: EASE_OUT } };

/**
 * A thread's chat column, wherever it is drawn: the pane (SessionPane), a
 * master board's child pane and its New pass dialog. Every send, model
 * pick and approval goes through App's handlers, which act on the store by
 * session id and so reach the thread's own host; App hands them to every
 * chat through `SessionActionsContext`.
 */

/** What a thread's chat asks App to do, keyed by session id. */
export type SessionActions = {
  onSubmit: (
    sessionId: string,
    text: string,
    attachments: Attachment[],
    options?: { newPass?: boolean; intent?: ComposerIntent; alsoTo?: string[] },
  ) => boolean | string | void;
  /** Settles once the host has the Stop (or failed to), so the Stop control stops spinning. */
  onStop: (sessionId: string) => Promise<void> | void;
  /** Settles once the host has the decision, so the card can take it back on a failure. */
  onApproval: (sessionId: string, requestId: string | number, decision: ApprovalDecision) => void | Promise<void>;
  onCwdChange: (sessionId: string, cwd: string) => void;
  /** A Work draft's filing control: the unsent draft moves to another project or job, keeping what it holds. */
  onDraftFile?: (sessionId: string, to: DraftPlace) => void;
  /** The folder dialog for a draft's project picker; the pick goes to `onCwdChange`. */
  onChooseFolder?: (sessionId: string) => void;
  onBranchChange: (sessionId: string) => void;
  onModelChange: (sessionId: string, harness: HarnessId, model: string) => void;
  onModelSettingsChange: (sessionId: string, settings: Record<string, string>) => void;
  onRuntimeModeChange: (sessionId: string, mode: RuntimeMode) => void;
  onThreadTypeChange: (sessionId: string, type: ThreadType) => void;
  /** The thread menu's Close tab: the thread's pane in a split, else its tab; the thread stays. */
  onCloseTab?: (sessionId: string) => void;
  onNewTerminal: (sessionId: string) => void;
  onInboxCardDismiss?: (sessionId: string) => void;
  onNoteCardDismiss?: (sessionId: string) => void;
  onHandoffCardDismiss?: (sessionId: string) => void;
  onSecondOpinion?: (sessionId: string, harness: HarnessId, turn: Block[], model: string) => void;
  onHandoff?: (sessionId: string, harness: HarnessId, turn: Block[], model: string) => void;
  /** The right panel's file tree moved or deleted a path: open tabs follow it. */
  onFileMoved?: (from: string, to: string) => void;
  onFileDeleted?: (path: string) => void;
  /** What Send does with this text beyond sending (One Docket's "just go"); absent or null for a plain send. */
  sendWords?: (sessionId: string, text: string) => string | null;
  /** Sends that still wait for the host's answer, by thread: the Send button turns busy. */
  sendBusy?: { subscribe: (listener: () => void) => () => void; has: (sessionId: string) => boolean };
};

export const SessionActionsContext = createContext<SessionActions | null>(null);

/** App's handlers, for the panes and any view that mounts a thread's chat. */
export function useSessionActions(): SessionActions {
  const actions = useContext(SessionActionsContext);
  if (!actions) throw new Error("useSessionActions: no SessionActionsContext above this chat");
  return actions;
}

type ThreadComposerProps = {
  session: Session;
  actions: SessionActions;
  /** The composer's drop zone and hotkeys listen only while shown. */
  visible: boolean;
  /** Takes the caret when it turns true. */
  focused: boolean;
  /** The model picker's window shortcuts; one composer on screen owns them. */
  hotkeys: boolean;
  /** The empty session's centred shell rather than the docked bar. */
  shell?: boolean;
  recents?: RecentProject[];
  hideProjectPicker?: boolean;
  /** A draft's row of new-thread picks; false where the place decides them all (the Files dock). */
  draftRow?: boolean;
  quoteRequest?: QuoteRequest;
  onQuoteRequestConsumed?: (id: number) => void;
  topSlot?: ReactNode;
  /** Who hears what he types, said in the empty field (ChatOpts `hearer`). */
  hearer?: string;
  /** The next send opens a new round on the implementation board. */
  newPass?: boolean;
  onFocus: () => void;
  onOpenDiff: (path?: string) => void;
  /** After the composer handed a message (or a pause) to the thread. */
  onSent?: () => void;
};

/** The composer of one thread with everything that rides on it: the Mac
 *  bridge's cards, the message queue, the host's connection line and the
 *  review strip. Memoized: handed the session as `useThreadChat` keeps it
 *  (`sameComposerChrome`), it skips every streamed delta and every meta push
 *  that moves only what it does not draw. */

export const ThreadComposer = memo(function ThreadComposer({
  session,
  actions,
  visible,
  focused,
  hotkeys,
  shell = false,
  recents,
  hideProjectPicker = false,
  draftRow = true,
  quoteRequest,
  onQuoteRequestConsumed,
  topSlot,
  hearer,
  newPass = false,
  onFocus,
  onOpenDiff,
  onSent,
}: ThreadComposerProps) {
  const progress = useSyncExternalStore(onDraftProgress, () => draftProgress(session.id));
  const workCwd = sessionWorkCwd(session);
  const access = useShownAccess(session);
  const work = useWorkSession(session);
  const repo = useWorkRepo(session.id);
  // A job's own draft takes every thread type where the layout says so (lib/workspacePolicy.ts); Work Chats keep their two.
  const everyType = useEveryType(session) && work;
  const block = useEnvironmentBlock(session.environmentId);
  const macRequests = useMacBridgeRequests(session.environmentId, session.id);
  const paused = session.status === "paused";
  const queued = session.status === "queued";
  const queueItems = useQueue(session.id);
  // The thread waits on his answer to a question card, as the store has it now (the Composer's own read): the kept
  // session changes only with a field the composer draws, and a card's blocks are none.
  const waiting = useSessionMetaValue(session.id, metaWaiting) === true;
  const asking = useSyncExternalStore(sessionStore.subscribe, () => {
    const live = waiting ? sessionStore.get(session.id) : undefined;
    return !!live && hasPendingQuestion(live.blocks);
  });
  const queue = visibleQueue(queueItems, queued);
  const id = session.id;
  const queueStrip =
    queue.length > 0 ? (
      <MessageQueue
        items={queueItems}
        queued={queued}
        sessionId={id}
        paused={paused}
        // His answer to a question card is awaited: a board order waits behind it, read live from the store as the
        // Composer reads it (the kept session holds no blocks).
        asking={asking}
        onSteer={(item) => void serverCommands.queueSteer(id, item).catch(() => undefined)}
        onRemove={(item) => void serverCommands.queueRemove(id, item).catch(() => undefined)}
        onUpdate={(item, text) => void serverCommands.queueUpdate(id, item, text).catch(() => undefined)}
        onReorder={(order) => void serverCommands.queueReorder(id, order).catch(() => undefined)}
      />
    ) : null;
  const bound = useMemo(() => boundTo(actions, id), [actions, id]);
  const sendWords = useMemo(() => (actions.sendWords ? (text: string) => actions.sendWords!(id, text) : undefined), [actions, id]);
  const busySource = actions.sendBusy;
  const sendBusy = useSyncExternalStore(
    useCallback((listener: () => void) => busySource?.subscribe(listener) ?? (() => {}), [busySource]),
    () => busySource?.has(id) ?? false,
  );
  const submit = (text: string, attachments: Attachment[], intent: ComposerIntent, extra?: ComposerExtra) => {
    const taken = actions.onSubmit(id, text, attachments, { ...(newPass ? { newPass: true } : {}), intent, ...(extra?.alsoTo?.length ? { alsoTo: extra.alsoTo } : {}) });
    if (taken === false || typeof taken === "string") return taken;
    onSent?.();
  };
  return (
    <Composer
      sendWords={sendWords}
      sendBusy={sendBusy}
      enabled={visible}
      blocked={block.text}
      // The connection line over the box says why once; the field keeps its own words.
      blockedSaid={!!block.degraded}
      hearer={hearer}
      focused={focused}
      hotkeys={hotkeys}
      shell={shell}
      harness={session.harness}
      model={session.model}
      modelSettings={session.modelSettings}
      runtimeMode={access}
      cwd={session.cwd}
      executionCwd={workCwd}
      sessionId={id}
      projectId={session.projectId ?? null}
      recents={recents}
      hideProjectPicker={hideProjectPicker}
      draftRow={draftRow}
      work={work}
      everyType={everyType}
      context={session.context}
      quoteRequest={quoteRequest}
      initialDraft={session.inboxCard || session.noteCard || session.handoffCard ? undefined : session.composerSeed}
      inboxCard={session.inboxCard}
      noteCard={session.noteCard}
      handoffCard={session.handoffCard}
      onQuoteRequestConsumed={onQuoteRequestConsumed}
      onFocus={onFocus}
      onGesture={() => askOnGesture(session)}
      {...bound}
      threadType={session.parentId ? null : (session.threadType ?? "chat")}
      // Master is offered where a batch can run: a draft in a project (a batch's steps run on one), or a job's own
      // draft where it takes every type (a Work master's batch lands nothing, so it needs no project).
      master={sessionStore.isDraft(id) && (session.projectId || everyType) ? !!session.draftMaster : undefined}
      onMasterChange={(on) => setDraftMaster(id, on)}
      draftTitle={sessionStore.isDraft(id) ? (session.draftTitle ?? "") : undefined}
      onDraftTitleChange={(title) => setDraftTitle(id, title)}
      onSubmit={submit}
      busy={!!session.busy}
      paused={paused}
      topSlot={
        progress || topSlot || queueStrip || block.degraded || macRequests.length > 0 ? (
          <>
            {macRequests.length > 0 ? <MacBridgeThreadCards environmentId={session.environmentId} sessionId={id} /> : null}
            {topSlot}
            {queueStrip}
            {progress && <p role="status" className="px-3 py-1 text-[13px] text-muted-foreground">{progress}</p>}
            {block.degraded ? <ConnectionLine environmentId={session.environmentId} /> : null}
          </>
        ) : undefined
      }
    >
      {/* A job's files go back through their History, never a turn's diff; those of a repo its thread opened go back here. */}
      {work && !repo ? null : <SessionReview sessionId={id} cwd={repo?.cwd ?? workCwd} enabled={visible} busy={!!session.busy} onOpenDiff={onOpenDiff} />}
    </Composer>
  );
});

/** An unsent draft's Master pick; the project's draft record follows it. */
function setDraftMaster(id: string, on: boolean): void {
  sessionStore.mutate((prev) => prev.map((s) => (s.id === id ? { ...s, draftMaster: on } : s)));
}

/** An unsent draft's name; the project's draft record follows it. */
function setDraftTitle(id: string, title: string): void {
  sessionStore.mutate((prev) => prev.map((s) => (s.id === id ? { ...s, draftTitle: title } : s)));
}

/** App's handlers bound to one thread, under the composer's own names. */
function boundTo(actions: SessionActions, id: string) {
  return {
    onInboxCardDismiss: () => actions.onInboxCardDismiss?.(id),
    onNoteCardDismiss: () => actions.onNoteCardDismiss?.(id),
    onHandoffCardDismiss: () => actions.onHandoffCardDismiss?.(id),
    onCwdChange: (cwd: string) => actions.onCwdChange(id, cwd),
    onDraftFile: actions.onDraftFile ? (to: DraftPlace) => actions.onDraftFile?.(id, to) : undefined,
    onChooseFolder: actions.onChooseFolder ? () => actions.onChooseFolder?.(id) : undefined,
    onBranchChange: () => actions.onBranchChange(id),
    onNewTerminal: desktopOnly(() => actions.onNewTerminal(id)),
    onModelChange: (harness: HarnessId, model: string) => actions.onModelChange(id, harness, model),
    onModelSettingsChange: (settings: Record<string, string>) => actions.onModelSettingsChange(id, settings),
    onRuntimeModeChange: (mode: RuntimeMode) => actions.onRuntimeModeChange(id, mode),
    onThreadTypeChange: (type: ThreadType) => actions.onThreadTypeChange(id, type),
    onPause: () => void serverCommands.pause(id).catch(() => undefined),
  };
}

type ThreadChatArgs = {
  session: Session;
  actions: SessionActions;
  visible: boolean;
  /** The pane holds the window's focus. */
  focused: boolean;
  /** The pane's composer holds it. */
  composerFocused: boolean;
  /** The centred empty-session shell rather than the docked bar. */
  shell?: boolean;
  recents?: RecentProject[];
  hideProjectPicker?: boolean;
  /** A draft's row of new-thread picks; false where the place decides them all (the Files dock). */
  draftRow?: boolean;
  /** Where the composer's input is looked up when a new pass arms. */
  rootRef: RefObject<HTMLElement | null>;
  onFocusPane: () => void;
  onOpenFile: OpenFileFn;
  onOpenDiff: (path?: string) => void;
  onOpenSession?: (sessionId: string) => void;
};

export type ThreadChat = {
  composerOf: (opts?: ChatOpts) => ReactNode;
  renderSlots: (opts?: ChatOpts) => ChatSlots;
  renderChat: (opts?: ChatOpts) => ReactNode;
  /** "Start pass N+1" on the implementation board: the next send opens a new round. */
  newPassArmed: boolean;
  armNewPass: (armed: boolean) => void;
  /** A selection quoted into the composer ("Add to chat"). */
  addSelectionToChat: (text: string, mode?: QuoteRequest["mode"]) => void;
};

/** The transcript, the working strip and the composer of one thread, as
 *  the pane builds them; a view seats them through `renderSlots`. */
export function useThreadChat({
  session,
  actions,
  visible,
  focused,
  composerFocused,
  shell = false,
  recents,
  hideProjectPicker,
  draftRow,
  rootRef,
  onFocusPane,
  onOpenFile,
  onOpenDiff,
  onOpenSession,
}: ThreadChatArgs): ThreadChat {
  const reduceMotion = useReducedMotion();
  const sessionId = session.id;
  const { onApproval, onSecondOpinion, onHandoff, onStop } = actions;
  const approve = useCallback(
    (requestId: string | number, decision: ApprovalDecision) => onApproval(sessionId, requestId, decision),
    [onApproval, sessionId],
  );
  const jumpToBottomRef = useRef<(() => void) | null>(null);
  const quoteRequestId = useRef(0);
  const [jumpState, setJumpState] = useState<JumpState>("hidden");
  // The transcript's column placement, which the footer's column follows.
  const [placement, setPlacement] = useState<OutlinePlacement>("hidden");
  const [quoteRequest, setQuoteRequest] = useState<QuoteRequest>();
  const onJumpToBottomReady = useCallback((jump: () => void) => {
    jumpToBottomRef.current = jump;
  }, []);
  const addSelectionToChat = useCallback((text: string, mode?: QuoteRequest["mode"]) => {
    quoteRequestId.current += 1;
    setQuoteRequest({ id: quoteRequestId.current, text, mode });
  }, []);
  const acknowledgeQuote = useCallback((handledId: number) => {
    setQuoteRequest((current) => acknowledgeQuoteRequest(current, handledId));
  }, []);
  const saveNote = useCallback(
    (text: string) => {
      const sessionTitle = sessionDisplayTitle(session.title, session.harness);
      void createNote(session.environmentId, {
        title: sessionTitle && sessionTitle !== UNTITLED_THREAD ? sessionTitle : noteTitle(text),
        body: text,
        sourceSessionId: session.id,
        sourceCwd: session.cwd,
      });
    },
    [session.environmentId, session.cwd, session.harness, session.id, session.title],
  );
  const workCwd = sessionWorkCwd(session);
  // Stable per session so the transcript's memoised turn list holds across
  // pane re-renders (a tab switch, a composer keystroke).
  const onTurnSecondOpinion = useMemo(
    () =>
      onSecondOpinion
        ? (harness: HarnessId, turn: Block[], model: string) => onSecondOpinion(sessionId, harness, turn, model)
        : undefined,
    [onSecondOpinion, sessionId],
  );
  const onTurnHandoff = useMemo(
    () => (onHandoff ? (harness: HarnessId, turn: Block[], model: string) => onHandoff(sessionId, harness, turn, model) : undefined),
    [onHandoff, sessionId],
  );
  const [newPassArmed, setNewPassArmed] = useState(false);
  const armNewPass = useCallback(
    (armed: boolean) => {
      setNewPassArmed(armed);
      if (armed) {
        requestAnimationFrame(() => {
          rootRef.current?.querySelector<HTMLElement>("[data-composer-box] [data-composer-input]")?.focus();
        });
      }
    },
    [rootRef],
  );
  const resume = useCallback(() => serverCommands.resume(sessionId).catch(() => undefined), [sessionId]);
  const start = useCallback(() => serverCommands.startNow(sessionId).catch(() => undefined), [sessionId]);
  const stop = useCallback(() => onStop(sessionId), [onStop, sessionId]);
  const disarmNewPass = useCallback(() => setNewPassArmed(false), []);
  // The thread's line opens what it names: that command's output in Activity, else its subagents, else its
  // background work. False when the row has no room for the panel, so the line can open in place.
  const openActivity = useCallback((section?: unknown) => {
    // A wait on subagents names its section itself: the agents may be another host's, which this thread's own
    // list of live children does not hold.
    // (Only the word "agents" counts: a line that is a button hands its click event here.)
    const to = section === "agents" ? { section: "agents" as const } : lineOpens(sessionStore.metaOf(sessionId));
    if ("pick" in to && to.pick) activityPick.set(sessionId, to.pick);
    rightPanel.open(sessionId, to.section);
    return rightPanel.reaches(sessionId) && rightPanel.hasRoom(sessionId);
  }, [sessionId]);
  // A bare view (the Work dock's, a subagent's own tab) has no panel, and a narrow row no room for one: the thread's
  // line is then no press (the closing line is plain words, the working line opens its command under itself).
  const panelOpens = usePanelReach(sessionId);
  // The strip reads no streamed text: it keeps the session it drew until
  // something else in it changes. The composer keeps it until a field it
  // draws changes (a busy master's activity moves on every batch push).
  const chrome = useKept(session, sameSessionChrome);
  const blocks = session.blocks;
  const composerSession = useKept(session, sameComposerChrome);

  const composerOf = (opts?: ChatOpts) => (
    <>
      <AppshotFlyIn sessionId={sessionId} active={focused && visible} />
      <ThreadComposer
        session={composerSession}
        actions={actions}
        visible={visible}
        focused={focused && composerFocused}
        hotkeys={focused}
        shell={shell}
        recents={recents}
        hideProjectPicker={hideProjectPicker}
        draftRow={draftRow}
        quoteRequest={quoteRequest}
        onQuoteRequestConsumed={acknowledgeQuote}
        topSlot={opts?.topSlot}
        hearer={opts?.hearer}
        newPass={newPassArmed}
        onFocus={onFocusPane}
        onOpenDiff={onOpenDiff}
        onSent={disarmNewPass}
      />
    </>
  );
  const renderSlots = (opts?: ChatOpts): ChatSlots => ({
    transcript: (
      <div className="relative min-h-0 flex-1">
        {/* The header and composer commit with the click; the transcript,
            the heavy render, mounts in the deferred pass behind them. */}
        <DeferredMount key={sessionId} markId={sessionId}>
          <AgentTranscript
            sessionId={sessionId}
            turn={session}
            blocks={blocks}
            busy={!!session.busy}
            visible={visible}
            liveState={false}
            cwd={workCwd}
            harness={session.harness}
            onApproval={approve}
            onAddToChat={addSelectionToChat}
            onSaveNote={saveNote}
            onOpenFile={onOpenFile}
            onOpenDiff={onOpenDiff}
            onSelectSession={onOpenSession}
            onSecondOpinion={onTurnSecondOpinion}
            onHandoff={onTurnHandoff}
            onOpenActivity={panelOpens ? openActivity : undefined}
            onJumpToBottomChange={setJumpState}
            onPlacementChange={setPlacement}
            onJumpToBottomReady={onJumpToBottomReady}
          />
        </DeferredMount>
        <AnimatePresence>
          {jumpState !== "hidden" ? (
            <motion.div
              key="jump"
              className="pointer-events-none absolute inset-x-0 bottom-2 z-30 flex justify-center"
              initial={reduceMotion ? { opacity: 0 } : JUMP_FROM}
              animate={JUMP_AT}
              exit={FADE_OUT}
            >
              <JumpToLatest fresh={jumpState === "new"} onClick={() => jumpToBottomRef.current?.()} />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    ),
    // The slot above the composer holds every thread's timer and held rows,
    // an orchestration parent's included; the transcript closes settled
    // turns and says Watching.
    strip: (
      <WorkingStrip session={chrome} onStop={stop} onResume={resume} onStart={start} onOpenSession={onOpenSession} bare={blocks.length === 0} />
    ),
    composer: composerOf(opts),
    anchor: focused && visible ? sessionId : undefined,
    placement,
  });
  const renderChat = (opts?: ChatOpts) => <ChatColumn slots={renderSlots(opts)} />;
  return { composerOf, renderSlots, renderChat, newPassArmed, armNewPass, addSelectionToChat };
}

/** Floats above the transcript on an opaque fill. `fresh`: the running
 *  thread added rows below since the reader scrolled away, said by the one
 *  still dot (`UnreadMark`) inside the button's top corner. */
export function JumpToLatest({ onClick, fresh = false }: { onClick: () => void; fresh?: boolean }) {
  const label = fresh ? "Jump to latest: new activity" : "Jump to latest";
  return (
    <Tip label={label}>
      <Button
        variant="ghost"
        size="icon"
        rounded
        aria-label={label}
        data-jump-to-bottom
        onClick={onClick}
        className="relative pointer-events-auto border border-border bg-popover text-muted-foreground shadow-overlay hover:bg-muted hover:text-foreground active:bg-muted active:bg-linear-to-b active:from-foreground/12 active:to-foreground/12 data-pressed:bg-muted"
      >
        <ChevronDown className="size-4" />
        {fresh ? <UnreadMark className="absolute top-0 right-0" /> : null}
      </Button>
    </Tip>
  );
}

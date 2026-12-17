import { searchFileTab } from "./oneDocket/features/search/file";
import { openHostLink, projectPickerHost, unavailable as searchUnavailable } from "./oneDocket/features/search/bridge";
import { canOpenDraft, cardLanding, currentCopy, draftDestination, entryWorkspace, foreignWorkPane, localEditor, ownsPane, paneOwner, threadOwner } from "./oneDocket/switch/paneOwnership";
import { BesideFocus, besideTab, useSplit } from "./oneDocket/features/pages/beside";
import { changeChats, enterLooseChat, enterSavedView, enterWorkPage } from "./oneDocket/switch/places";
import { consumeCoveredCommand } from "./oneDocket/switch/cover";
import { EmptyWorkPane, FrameMount } from "./oneDocket/frame/Mount";
import { enabled as oneDocketEnabled, useOneDocket } from "./oneDocket/switch";
import { APP_NAME } from "@shared/appName";
import { NO_RELEASE_NOTES } from "./lib/releaseNotes";
import { markKeyNav } from "./lib/navByKey";
import { registry } from "./lib/connection";
import { notSentWords } from "./lib/dialogErrorWords";
import { environmentOfCwd } from "./lib/tcserver/projects";
import { restoreRefusedDraft } from "./oneDocket/switch/refusedDraft";
import { chipPort } from "./lib/contextChips";
import { DRAFT_OWNER_CHANGED, draftRefusal } from "./lib/tcserver/draftHost";
import { copiesOf, newThreadContext, preferredHost } from "./lib/projectHostChoice";
import {
  draftKeyOf,
  draftPicks,
  planProjectDraft,
  projectDrafts,
  sessionFromDraft,
  type DraftPlace,
  type DraftRetype,
} from "./lib/projectDrafts";
import { draftKeyForSource, type DraftSource } from "./lib/sourceDraft";
import { invoke, listen, getCurrentWindow, isWebMode, listenForReveal, message, tray } from "./lib/native";
import { openFromTray } from "./lib/trayOpen";
import { setHostThreadOpener } from "./lib/hostThreadOpen";
import { messageListFold } from "./lib/messageListFold";
import { TooltipHost } from "./components/ui/tooltip";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Sidebar } from "./chrome/Sidebar";
import { ADD_WORKSPACE } from "./chrome/ProjectRail";
import { confirmAction } from "./chrome/confirmQueue";
import { deleteThreadWords } from "./chrome/deleteThreadWords";
import { actionFailed } from "./lib/threadActionToast";
import { bringThreadForward, openWorkChild } from "./lib/openWorkChild";
import { HiddenApprovalToasts } from "./chrome/ApprovalToasts";
import { refreshToastAnchor } from "./lib/toastAnchor";
import { MoveToasts } from "./chrome/ThreadHostChip";
import { CopyToasts } from "./chrome/CopyThere";
import { requestThreadBatch, useBatchPending, type BatchScope } from "./lib/threadBatch";
import { selectionFor } from "./lib/threadBatchSelection";

/** The return from Away: its listener and toast load after the first paint (awayReturnChunk). */
const AwayReturn = awayReturnChunk.surface("AwayReturn");
/** A Work thread's own question under its shown subagent: its toast rides the banners' chunk, after the first paint. */
const HiddenQuestionToast = threadBannersChunk.surface("HiddenQuestionToast");

/** The View menu's fleet switches reach every host. */
const EVERYWHERE: BatchScope = { kind: "all" };
import { ThreadBatchToasts } from "./chrome/ThreadBatchToasts";
import { GoalDialogHost } from "./chrome/GoalDialog";
import { toggleAway } from "./lib/away";
import { FarAskToasts, MacBridgeToasts } from "./chrome/MacBridgeCards";
import { ComputerAskToasts } from "./chrome/ComputerAskToasts";
import { environment, environmentAt, environmentStore, stepEnvironment } from "./stores/environment";
import { subscribeEnvironmentSwitch, workspaceToLandOn } from "./lib/environmentSwitch";
import { markAllSeen } from "./lib/sessionSeen";
import { ShellTitleBar, type HeaderEvents } from "./chrome/ShellTitleBar";
import { MenuBar, menuBarPlace } from "./chrome/MenuBar";
import { closeLightbox, isLightboxOpen, stepLightbox } from "./chrome/lightboxStore";
import { fullWindowTarget, toggleFullScreen, useFullWindow } from "./lib/fullWindow";
import { requestStage, usePopOut } from "./lib/popOut";
import {
  closeHtmlRenderOverlay,
  HtmlRenderOverlay,
  isHtmlRenderOverlayOpen,
} from "./surfaces/HtmlRenderOverlay";
import { perfMark } from "./lib/perfMarks";
import { leaveParked } from "./lib/parked";
import { changePlace, placeKind } from "./lib/placeScheme";
import { openStamps } from "./lib/openStamps";
import { updateStore } from "./lib/updateStore";
import { displayAttachments, prepareAttachments } from "./lib/attachments";
import { basename, folderPickOn, notifyGitChanged, pickFolder, restoreSessionCheckout } from "./lib/fs";
import { desktopOnly } from "./lib/nativeWeb";
import { isGitSnapshotHeld } from "./lib/gitIndexStore";
import { nudgeReachesScreen } from "./lib/nudgeScope";
import {
  invalidateProjectFiles,
  rememberOpenedFile,
  resolveOpenablePath,
} from "./lib/fileIndex";
import {
  boardClass,
  closeLeaf,
  findSurfacePane,
  firstLeafId,
  focusedFileTab,
  isFilesystemTab,
  leaf,
  leafIds,
  movePane,
  neighborLeafId,
  newDebugFile,
  newFileTab,
  newTab,
  newTerminalFile,
  newTerminalWorkspaceTab,
  nextTerminalTitle,
  openDebugTab,
  openTerminalTab,
  removePane,
  siblingLeafId,
  splitPane,
  surfacePanes,
  updateTerminalTab,
  withSurfacePanes,
  type EditorPane,
  type FocusDir,
  type PaneEdge,
  type SplitDir,
  type WorkspaceTab,
} from "./lib/layout";
import { orderByIds } from "./lib/reorder";
import {
  applyDockGridStyle,
  closeTerminalInDock,
  shownDock,
  nextDockTerminalTitle,
  reorderDockTerminals,
  selectDockTerminal,
  withDockOpen,
  withDockSize,
} from "./lib/projectTerminal";
import { notifyTabGroupLabelsChanged, saveTabGroupLabel } from "./lib/tabGroups";
import {
  confirmCloseTerminal,
  confirmCloseTerminals,
} from "./lib/terminalClose";
import { type TerminalMetaPatch } from "./lib/terminalTab";
import {
  cancelHarnessTurn,
  forgetHarnessSession,
  isLiveHarness,
  registerBuiltinHarnesses,
  respondHarnessApproval,
  stopStreaming,
  type ApprovalDecision,
} from "./lib/harness";
import {
  appendPreparingHandoff,
  buildDeterministicHandoff,
  buildHandoffComposerCard,
  completeHandoff,
  consumeHandoff,
  HANDOFF_TITLE,
  handoffTurnCard,
  isPreparingHandoff,
  planComposerSwitch,
  sessionChildHarnesses,
  sessionThroughTurn,
  wrapHandoffPrompt,
} from "./lib/handoff";
import { isEditTool } from "./lib/harness/preview";
import type { ComposerIntent } from "./lib/composerAction";
import { COMPACT_COMMAND } from "@shared/compactCommand";
import { notifyDirsChanged } from "./lib/fileTree";
import { nudgeWatchedFiles } from "./lib/fileWatch";
import type { EditorNavigation, OpenFileFn, OpenFileOptions } from "./lib/search";
import { editorForPath } from "./surfaces/monaco/route";
import { flushEditor } from "./lib/editorFlush";
import { saveFocused } from "./lib/saveKey";
import { loadAutoSave } from "./lib/settings";
import { OPEN_DEBUG_EVENT, OPEN_SETTINGS_EVENT } from "./lib/monaco/debugTab";
import {
  preferredModelSettings,
  resolveModel,
  saveLastModelSettings,
} from "./lib/models";
import {
  isEqualOrInside,
  projectName,
  rebasePath,
  resolveWorkspacePath,
} from "./lib/paths";
import { removeProjectData } from "./lib/projectData";
import { landingOf, seenNow } from "./lib/projectLanding";
import {
  contextForCwd,
  contextOfSession,
  rebaseToWorkspace,
  resolveSessionContext,
  type ResolvedContext,
} from "./lib/projectContext";
import { deleteWorkspace, hostOfPath, projectForCwd } from "./lib/tcserver/projects";
import type { ProjectMeta, WorkspaceMeta } from "./lib/tcserver/types";
import {
  useWorkspaceCatalog,
  workspaceByPath,
  workspaceStore,
  WORK_CHATS,
} from "./lib/tcserver/workspaces";
import type { ThreadType } from "./lib/tcserver/types";
import { historyStore } from "./lib/historyStore";
import {
  currentActivePane,
  currentDockCwd,
  currentGitCwd,
  fileDestination,
  fileWorkDraft,
  registerDraftFolder,
  parkForeignWorkPane,
  gitCwdOf,
  project,
  projectStore,
  visitWorkspace,
  draftTarget,
  planEditorClose,
  type DraftScope,
  selectedProjectOf,
  sidebarCwdOf,
  useProject,
  useRailRecents,
} from "./stores/project";
import { anyViewOpen, shell, shellStore, useShell } from "./stores/shell";
import { placeVisitsModule } from "./stores/placeSteps";
import {
  activeSessionOf,
  selectedTab,
  currentActiveTab,
  currentDeckLayout,
  useWorkspaceTabs,
  workspace,
  workspaceTabsStore,
} from "./stores/workspace";
import { openSessionIds, tabShowsProject, workspaceActions } from "./stores/workspaceActions";
import { keepDraftPane, refreshHistory, skipForgetSessionIds } from "./stores/subscriptions";
import { editors, useEditors } from "./stores/editors";
import { headerStore, tabProjectOf } from "./stores/header";
import { currentDock, currentDocks, terminals, useTerminals } from "./stores/terminals";
import { focus, useFocus } from "./stores/focus";
import { applyZoom, loadZoom, zoomIn, zoomOut, zoomReset } from "./lib/zoom";
import {
  archiveProject,
  forgetProject,
  looksLikeProject,
  normalizeProjectPath,
  rememberProject,
  sameProjectPath,
} from "./lib/recents";
import {
  filterTabsForProject,
  filterTabsForWorkspace,
  planCloseFocused,
  tabProjectKey,
  workspaceTabCwd,
} from "./lib/workspaceTabGroups";
import {
  HARNESS_LABEL,
  withNewThreadModel,
  canReplaceSessionTitle,
  formatSessionTitle,
  newDefaultSession,
  newSession,
  sessionDisplayTitle,
  sessionWorkCwd,
  titleFromPrompt,
  UNTITLED_THREAD,
  type Attachment,
  type Block,
  type HarnessId,
  type RuntimeMode,
  type SecondOpinionMeta,
  type Session,
} from "./lib/session";
import { dropContextWindow } from "./lib/contextUsage";
import {
  deleteSession,
  openableSession,
  setSessionArchived,
} from "./lib/sessionStore";
import {
  sessionFromMeta,
  sessionStore,
  useSessionShells,
} from "./lib/tcserver/store";
import { rightPanel } from "./lib/rightPanel";
import { archiveNeighbour, slotTarget } from "./lib/threadHeaderModel";
import { deleteNeighbour, planThreadDelete } from "./lib/threadDelete";
import type { ThreadRules } from "@server/shared/rules";
import * as serverCommands from "./lib/tcserver/commands";
import { requestTranscriptJump } from "./lib/transcriptJump";
import { installAppFacade } from "./lib/appFacade";
import { setDocketOpen } from "./lib/docketOpen";
import {
  setTabSplitRatio,
} from "./lib/workspaceFocus";
import { tallyRender } from "./lib/devRenders";
import { playCue } from "./lib/sounds";
import {
  APP_COMMANDS,
  createKeyResolver,
  editorAnswers,
  editorKeys,
  pageOwnsKey,
  dialogOpen,
  isAppCommandId,
  menuCommandAllowed,
  workCommands,
  filesOverlay,
  type AppCommand,
  type AppCommandId,
} from "./lib/appCommands";
import { filesPort } from "./lib/filesKeys";
import { canvasClosePort } from "./lib/canvasClosePort";
import { preparePrompt } from "./lib/promptPreparation";
import { deriveMentionAttachments } from "./lib/mentionAttachments";
import {
  ADD_NOTE_TO_CHAT_EVENT,
  composeNoteMessage,
  noteCardMeta,
  type NoteComposerCard,
} from "./lib/notes";
import {
  SECOND_OPINION_TITLE,
  buildSecondOpinionCard,
  buildSecondOpinionPrompt,
  harnessForTurn,
  turnEditedFiles,
  turnReport,
  turnUserRequest,
} from "./lib/secondOpinion";
import { PaneTree } from "./surfaces/PaneTree";
import { SessionActionsContext, type SessionActions } from "./surfaces/threadChat";
import { ProjectTerminalDock } from "./surfaces/ProjectTerminalDock";
import { aliaxChunk, awayReturnChunk, computersChunk, mastersChunk, prototypesChunk, dialogsChunk, fullWindowChunk, popOutChunk, inboxChunk, notesChunk, pickersChunk, releaseNotesChunk, searchChunk, settingsChunk, setupHostChunk, terminalChunk, threadBannersChunk, workDigestChunk, workOutboxChunk, workSearchChunk, besideChunk, workPlacesChunk, workShellChunk, workClashChunk, talkChunk } from "./surfaces/chunks";
import { beginRevealNavigation, cancelRevealReads, prepareRevealReads } from "./lib/revealRead";
import { OnceOnSlot } from "./chrome/OnceOnSlot";
import { planSuccessorDraft, successorDraftKey, successorDraftPort, successorPlace } from "./lib/successorDraft";
import { type WorkEntry, choose, openWorkView, stillChosen, useKeptFrames, useWorkOn, useWorkView, workDockPort, workHome, workEnterPort, workFilePort, workOpenPort, workStartPort, workSwitch, workViewNow } from "./lib/workSwitch";
import { warmWorkPlacesAtIdle, workPlaceLabel } from "./lib/workPlaces";
import { returnFor, returnOf } from "./lib/workReturn";
import { isBareSeed, onWorkSearch, openWorkSearch, type WorkSearchSeed } from "./lib/workSearchPort";
import { onSendToThread, type SendToThreadAsk } from "./lib/sendToThreadPort";
import { onBesidePicker, openBesidePicker, type BesideAsk } from "./lib/besidePort";
import { devPane, devPaneStore, useDevPane } from "./lib/devPane";
import { codeCommandRefused, useNativeMenuState } from "./lib/nativeMenuState";
import { SurfaceSkeleton } from "./surfaces/SurfaceSkeleton";
import { AliaxPagesFallback } from "./surfaces/AliaxPagesFallback";
// Lazy surfaces (surfaces/chunks.ts): none of these is on the first-paint path.
const DevServersPane = terminalChunk.surface("DevServersPane", <SurfaceSkeleton kind="terminal" label="Loading dev servers" />);
const SettingsView = settingsChunk.surface("SettingsView", <SurfaceSkeleton kind="column" label="Loading settings" />);
const AliaxPagesView = aliaxChunk.surface("AliaxPagesView", <AliaxPagesFallback />);
// The full-body views ride their own chunks: none is in the first paint.
const SearchView = searchChunk.surface("SearchView", <SurfaceSkeleton kind="search" count={0} label="Loading search" />);
// The action-opened dialogs, mounted only while open (chrome/dialogs.ts).
const ThreadBatchDialog = dialogsChunk.surface("ThreadBatchDialog");
const FilePicker = pickersChunk.surface("FilePicker");
const SymbolPicker = pickersChunk.surface("SymbolPicker");
const WorkSearch = workSearchChunk.surface("WorkSearch");
const SendToThread = talkChunk.surface("SendToThread");
const BesidePicker = besideChunk.surface("BesidePicker");
const WhatsNewDialog = dialogsChunk.surface("WhatsNewDialog");
const NewWorkspaceDialog = dialogsChunk.surface("NewWorkspaceDialog");
const RemoteFolderDialog = dialogsChunk.surface("RemoteFolderDialog");
/** The Inbox's source tabs, known before its chunk: its fallback draws them by name. */
const INBOX_TABS = ["GitHub", "Linear"] as const;
const InboxView = inboxChunk.surface("InboxView", <SurfaceSkeleton kind="page" tabs={INBOX_TABS} label="Loading inbox" />);
const NotesView = notesChunk.surface("NotesView", <SurfaceSkeleton kind="page" lines={3} label="Loading notes" />);
const OutboxView = workOutboxChunk.surface("OutboxView", <SurfaceSkeleton kind="page" label="Loading the Outbox" />);
const WorkPlacePage = workPlacesChunk.surface("WorkPlacePage", <SurfaceSkeleton kind="column" label="Loading the page" />);
const SetupHost = setupHostChunk.surface("SetupHost");
const ThreadBanners = threadBannersChunk.surface("ThreadBanners");
const ComputersPlace = computersChunk.surface("ComputersPlace", <SurfaceSkeleton kind="page" label="Loading Computers" />);
const MastersView = mastersChunk.surface("MastersView", <SurfaceSkeleton kind="page" label="Loading Masters" />);
const PrototypesView = prototypesChunk.surface("PrototypesView", <SurfaceSkeleton kind="page" label="Loading Prototypes" />);
const FullWindow = fullWindowChunk.surface("FullWindow");
const PopOut = popOutChunk.surface("PopOut");
const WorkViewSurface = workShellChunk.surface("WorkViewSurface", <SurfaceSkeleton kind="page" label="Loading" />);
const WorkRailHost = workShellChunk.surface("WorkRailHost");
const WorkClashHost = workClashChunk.surface("ClashHost");
import { inboxComposerCard, type InboxItem } from "./lib/githubTasks";
import { threadPane, titleThread, windowTitle } from "./lib/windowTitle";
import {
  linearIssueDetails,
  peekLinearIssueDetails,
} from "./lib/linear";
import {
  isSettingsSectionId,
} from "./lib/settings";
import {
  handleEditorFindKey,
  openFindInActiveEditor,
} from "./surfaces/editorFind";

import {
  mergeHistorySummary,
  summaryFromSession,
} from "./lib/sessionHistory";
import {
  CONTINUE_PROMPT,
  canAutoContinue,
} from "./lib/inFlight";
import {
  hasInFlightSessions,
  hideCurrentWindow,
  persistAndCloseWindow,
  isAppQuitting,
  persistQuitState,
  reapWindowRuntime,
  setQuitWorkspace,
} from "./lib/appLifecycle";

function userTurnCards(
  noteCard: NoteComposerCard | undefined,
  secondOpinion?: SecondOpinionMeta,
) {
  if (!noteCard && !secondOpinion) return undefined;
  return {
    ...(secondOpinion ? { secondOpinion } : {}),
    ...(noteCard ? { noteCard: noteCardMeta(noteCard) } : {}),
  };
}

function withHarnessChoice(
  session: Session,
  harness: HarnessId,
  model: string,
  modelSettings: Record<string, string>,
): Session {
  return {
    ...session,
    harness,
    model,
    modelSettings,
    title:
      session.blocks.length === 0
        ? HARNESS_LABEL[harness]
        : formatSessionTitle(
            harness,
            sessionDisplayTitle(session.title, session.harness),
          ),
    ...(session.model === model
      ? {}
      : { context: dropContextWindow(session.context) }),
    ...(session.harness === harness ? {} : { providerSessionId: undefined }),
  };
}


/** A draft retyped by New thread… of another type; research runs on claude. */
function retypedDraft(session: Session, retype: DraftRetype): Session {
  const next = { ...session, threadType: retype.threadType, threadRules: retype.threadRules };
  // A model he did not pick follows the type's defaults (research's included).
  if (!next.modelPicked) return withNewThreadModel(next);
  if (retype.threadType !== "research" || session.harness === "claude") return next;
  const resolved = resolveModel("claude");
  return withHarnessChoice(next, "claude", resolved.id, preferredModelSettings(resolved, session.modelSettings));
}

function draftUnavailable() {
  void import("./components/ui/toaster").then(({ loadToast }) => loadToast()).then(toast =>
    toast.error("This chat couldn’t open on the selected computer."));
}

/** The host a file tab reads from: decided once at open when a thread named the path (lib/pathHost.ts). */
function fileHost(path: string, options?: OpenFileOptions): string | undefined {
  return options?.environmentId ? hostOfPath(path, options.environmentId, options.bridgeMac) : undefined;
}

function selectFileSurface(paneId: string, fileId: string) {
  workspace.setTabs((prev) =>
    prev.map((tab) => {
      const found = findSurfacePane(tab, paneId);
      if (!found) return tab;
      return withSurfacePanes(
        { ...tab, focusedId: paneId },
        found.kind,
        surfacePanes(tab, found.kind).map((pane) =>
          pane.id === paneId ? { ...pane, activeFileId: fileId } : pane,
        ),
      );
    }),
  );
  focus.composer(false);
}

/** File links, search splits and diffs share the same destination, even
 * when a Work page had no thread underneath it. */
async function openWindowFile(
  path: string,
  navigation: EditorNavigation | undefined,
  options: OpenFileOptions | undefined,
  mode: "open" | "beside" | "diff",
) {
  const destination = fileDestination();
  const { parked, job, cwd: folder } = destination;
  const mine = parked || oneDocketEnabled() ? choose() : undefined;
  const before = workViewNow();
  if (!destination.current()) return;
  const searchHost = oneDocketEnabled() && options?.searchHost;
  const resolved = searchHost ? path : (await resolveOpenablePath(parked ? folder : currentGitCwd(), path)) ?? path;
  if (!destination.current()) return;
  if (mine !== undefined) {
    if (!stillChosen(mine, before, job?.id ?? "")) return;
    if (parked) openWorkView(null);
  }
  if (searchHost) {
    if (registry.statusOf(searchHost).transport !== "open") return searchUnavailable();
    shell.closeSearchView();
    openWorkView(null);
  }
  rememberOpenedFile(folder, resolved);
  const editor = (mode === "diff" ? undefined : options?.editor) ?? editorForPath(resolved);
  const file = {
    ...newFileTab(resolved, folder, mode === "diff", editor === "monaco" ? "monaco" : undefined, searchHost || (fileHost(resolved, options) ?? (parked ? job?.environmentId : undefined))),
    ...(oneDocketEnabled() && { visit: job
      ? { id: job.id, environmentId: job.environmentId, path: job.path }
      : { path: projectStore.getState().projectCwd } }),
    ...(options?.readOnly ? { readOnly: true as const } : {}),
    ...(options?.note ? { note: options.note } : {}),
  };
  const match = searchHost ? searchFileTab(currentActiveTab()?.editorPanes ?? [], file, p => hostOfPath(p, undefined)) : undefined;
  if (match?.existing) selectFileSurface(match.existing.paneId, match.existing.fileId);
  else workspaceActions.openFile(file, mode === "beside" || !!match?.split);
  if (navigation) editors.navigateTo({ path: resolved, ...navigation, ...(searchHost && { fileId: match?.existing?.fileId ?? file.id }) });
  if (mode === "diff") rightPanel.show("changes");
  focus.composer(false);
}

function environmentForContext(ctx: ResolvedContext): string {
  // A Work Chat goes to a host with Work on: the box by default (lib/workSwitch.ts workHome).
  if (ctx.scope === "work") return workHome(registry.environments(), registry.primaryEnvironmentId) ?? registry.primary().environmentId;
  const project = workspaceStore.project(ctx.projectId);
  const workspace = workspaceStore.workspace(ctx.workspaceId);
  // A loose chat outside the catalog belongs to this window's machine.
  return project?.environmentId ?? workspace?.environmentId ?? environmentOfCwd(ctx.cwd) ?? registry.primary().environmentId;
}

/** How long a click on a thread waits for its last turns before the tab
 *  opens on the skeleton: a local thread's tail lands well inside it. */
const OPEN_WAIT_MS = 300;

/** The kind of place a thread opens in, for its one picture; null while the catalog cannot say. */
function kindOfSession(session: Pick<Session, "cwd" | "projectId" | "workspaceId" | "scope">) {
  const place = project.placeOfSession(session);
  return place === null ? null : placeKind(place, workspaceStore.getSnapshot());
}

export default function App() {
  tallyRender("app");
  const oneDocket = useOneDocket();
  const [overview, parkBoard] = useState(false);
  const [navigationOpen, showNavigation] = useState(false);
  const frameRail = useRef<((workspace: WorkspaceMeta, after?: () => void) => void) | null>(null);
  const frameBack = useRef<(() => boolean) | null>(null);
  const projectCwd = useProject((s) => s.projectCwd);
  const selectedProjectId = useProject((s) => s.selectedProjectId);
  const catalog = useWorkspaceCatalog();
  const { projects } = catalog;
  const selectedProject = selectedProjectOf({ selectedProjectId }, projects);
  /** Where a project terminal opens and which dock it lands in: the
   *  selected project's checkout (its worktree), else the workspace root.
   *  Callbacks read `currentDockCwd()`. */
  const dockCwd = selectedProject?.cwd ?? projectCwd;
  const railRecents = useRailRecents();
  /** The open sessions' shells: layout-relevant fields only, so a streamed
   *  turn or a busy flip never re-renders App. Callbacks read the full
   *  sessions from `sessionStore.getSnapshot()`. */
  const sessions = useSessionShells();
  const setSessions = sessionStore.mutate;
  const tabs = useWorkspaceTabs((s) => s.tabs);
  const setTabs = workspace.setTabs;
  const projectTerminals = useTerminals((s) => s.docks);
  const projectTerminalFocused = useFocus((s) => s.projectTerminalFocused);
  const setProjectTerminalFocused = focus.projectTerminal;
  const activeTabId = useWorkspaceTabs((s) => s.activeTabId);
  const setActiveTabId = workspace.setActiveTabId;
  const setComposerFocused = focus.composer;
  const projectOfTab = tabProjectOf;
  const projectRailOpen = useShell((s) => s.projectRailOpen);
  // The Dev servers pane takes the dock's place while it is open; the terminal dock keeps its own open flag.
  const devPaneOpen = useDevPane((s) => s.open);
  const devPaneSize = useDevPane((s) => s.size);
  const visibleDock = shownDock(projectTerminals, dockCwd, devPaneOpen);
  const dockVisible = visibleDock != null;
  useNativeMenuState({ dockOpen: dockVisible, dockUsable: looksLikeProject(dockCwd) });
  const searchViewOpen = useShell((s) => s.searchViewOpen);
  const searchViewFocusToken = useShell((s) => s.searchViewFocusToken);
  const searchSeed = useShell((s) => s.searchSeed);
  const inboxViewOpen = useShell((s) => s.inboxViewOpen);
  const outboxViewOpen = useShell((s) => s.outboxViewOpen);
  const computersViewOpen = useShell((s) => s.computersViewOpen);
  const mastersViewOpen = useShell((s) => s.mastersViewOpen);
  const prototypesView = useShell((s) => s.prototypesView);
  const fullWindowOpen = useFullWindow() !== null;
  const popOutOpen = usePopOut() !== null;
  const workView = useWorkView();
  const workViewShown = workView !== null;
  const pageSplit = useSplit();
  // A Work view frame kept hidden (lib/keptPlaces.ts) keeps its surface mounted with no view shown.
  const workViewKept = useKeptFrames();
  const workOn = useWorkOn();
  // Work search (lib/workSearchPort.ts): the key, the menu row, the rail's mark and any screen open it here. The
  // key pressed again while it is open is the picker's own to hear: it flips its scope.
  const [workSearch, setWorkSearch] = useState<{ seed: WorkSearchSeed; opened: number } | null>(null);
  useEffect(() => onWorkSearch((seed) => {
    if (oneDocketEnabled()) choose();
    setWorkSearch((open) => (open && isBareSeed(seed) ? open : { seed, opened: (open?.opened ?? 0) + 1 }));
  }), []);
  const closeWorkSearch = useCallback(() => setWorkSearch(null), []);
  // Open beside chat… (lib/besidePort.ts): the File menu's row and its key, the canvas pane's ⋯ and the composer's + open it here, for one thread.
  const [beside, setBeside] = useState<{ ask: BesideAsk; opened: number } | null>(null);
  useEffect(() => onBesidePicker((ask) => {
    if (oneDocketEnabled()) choose();
    setBeside((open) => ({ ask, opened: (open?.opened ?? 0) + 1 }));
  }), []);
  const closeBeside = useCallback(() => setBeside(null), []);
  // Send to thread… and Report to Docket (lib/sendToThreadPort.ts): a message's menu, a closing line and Settings open the one picker here.
  const [sendAsk, setSendAsk] = useState<{ ask: SendToThreadAsk; opened: number } | null>(null);
  useEffect(() => onSendToThread((ask) => {
    if (oneDocketEnabled()) choose();
    setSendAsk((open) => ({ ask, opened: (open?.opened ?? 0) + 1 }));
  }), []);
  const closeSendAsk = useCallback(() => setSendAsk(null), []);
  // Work turned off under it: it closes, and does not come back when Work is turned on again.
  useEffect(() => {
    if (!workOn) setWorkSearch(null);
    if (!workOn) setBeside(null);
  }, [workOn]);
  // Work turned off on every host: its Outbox page goes with it.
  useEffect(() => {
    if (!workOn && outboxViewOpen) shell.closeOutbox();
  }, [workOn, outboxViewOpen]);
  // A page above the Work workspaces (Today: work/places) goes with it too; while Work is on its chunks warm at idle.
  const workPlace = useShell((s) => s.workPlace);
  useEffect(() => {
    if (!workOn && workPlace) shell.openWorkPlace(null);
  }, [workOn, workPlace]);
  // The Clash dialog's host is warm before Work can go off under an open one (chrome/OnceOnSlot.tsx).
  useEffect(() => {
    if (!workOn) return;
    warmWorkPlacesAtIdle();
    workClashChunk.preload();
  }, [workOn]);
  const closeWorkPlace = useCallback(() => shell.openWorkPlace(null), []);
  const notesViewOpen = useShell((s) => s.notesViewOpen);
  const accountsPage = useShell((s) => s.accountsPage);
  const settingsOpen = useShell((s) => s.settingsOpen);
  const whatsNew = useShell((s) => s.whatsNew);
  const batchPending = useBatchPending();
  const filePickerOpen = useShell((s) => s.filePickerOpen);
  const symbolPickerOpen = useShell((s) => s.symbolPickerOpen);
  const dirtyFiles = useEditors((s) => s.dirtyFiles);

  // An unsent draft he picked no model on follows his Thread defaults as they load or change.
  useEffect(() => workspaceStore.subscribe(sessionStore.reseedDrafts), []);

  const turnGen = useRef(new Map<string, number>());
  const noteSystem = useCallback((sessionId: string, text: string) => {
    sessionStore.mutate((prev) =>
      prev.map((s) =>
        s.id === sessionId
          ? {
              ...s,
              busy: false,
              blocks: [...s.blocks, { id: crypto.randomUUID(), role: "system" as const, text }],
            }
          : s,
      ),
    );
  }, []);

  useEffect(() => {
    registerBuiltinHarnesses();
    const reap = () => {
      if (isAppQuitting()) return;
      void persistQuitState(
        sessionStore.getSnapshot(),
        workspaceTabsStore.getState().tabs,
        workspaceTabsStore.getState().activeTabId,
        projectStore.getState().projectCwd,
        currentDocks(),
      ).finally(() => {
        void reapWindowRuntime(workspaceTabsStore.getState().tabs, currentDocks());
      });
    };
    window.addEventListener("pagehide", reap);
    window.addEventListener("beforeunload", reap);
    return () => {
      window.removeEventListener("pagehide", reap);
      window.removeEventListener("beforeunload", reap);
    };
  }, []);

  // Tool results refresh open editors, as the local adapters' tool.updated
  // events did. Checkpoints follow the server's turn events instead.
  useEffect(
    () =>
      sessionStore.onEvent((_sessionId, row, session) => {
        if (row.event.type !== "tool-result") return;
        const callId = row.event.callId;
        const block = session.blocks.find((b) => b.tool?.callId === callId);
        if (!block) return;
        const cwd = sessionWorkCwd(session);
        nudgeOpenEditors(block, cwd, onScreen(session.id, cwd));
      }),
    [],
  );

  const selectedPane = activeSessionOf(tabs, activeTabId, sessions);
  const selectedWorkspace = useProject(s => s.selectedWorkspace);
  const visit = visitWorkspace(projectCwd, selectedWorkspace, catalog);
  // Keep a restored tab parked in place while its computer is still
  // loading. A conflicting catalog row must not clear that selection.
  const awaitingOwner = oneDocket && visit === null && selectedWorkspace &&
    (selectedPane.active?.environmentId === selectedWorkspace.environmentId ||
      (selectedPane.activeTab && focusedFileTab(selectedPane.activeTab)?.environmentId === selectedWorkspace.environmentId));
  const emptyJob = !activeTabId || (oneDocket && foreignWorkPane(projectCwd, selectedPane.active, catalog, selectedWorkspace));
  // Opting in can find an already open legacy Work page over a foreign
  // pane. Apply the same rule as an ordinary workspace change.
  useLayoutEffect(() => {
    if (oneDocket && !awaitingOwner && (emptyJob || !selectedPane.active) && activeTabId) {
      parkForeignWorkPane(projectStore.getState().projectCwd);
    }
  }, [oneDocket, awaitingOwner, emptyJob, activeTabId, selectedPane.active, projectCwd]);
  const activeTab = emptyJob ? undefined : selectedPane.activeTab;
  const active = emptyJob ? undefined : selectedPane.active;
  // The window's title: the page that covers it, else the focused pane and its project.
  const titleFile = activeTab ? focusedFileTab(activeTab) : undefined;
  // The project terminal dock, focused, names the window as a terminal of the selected project.
  const titleDock = dockVisible && projectTerminalFocused;
  const titleSession = titleThread(activeTab, sessions, (id) => {
    const meta = sessionStore.metaOf(id);
    return meta ? sessionFromMeta(meta) : null;
  });
  const titleProjectId = titleSession && !titleDock ? titleSession.projectId : selectedProjectId;
  const titleProject = (titleProjectId && projects.find((project) => project.id === titleProjectId)?.name) || null;
  const titleText = windowTitle({
    page: settingsOpen ? "settings" : accountsPage ?? (notesViewOpen ? "notes" : inboxViewOpen ? "inbox" : outboxViewOpen ? "outbox" : computersViewOpen ? "computers" : mastersViewOpen ? "masters" : prototypesView ? "prototypes" : searchViewOpen ? "search" : null),
    place: workPlace && workOn ? workPlaceLabel(workPlace) : null,
    pane:
      titleDock || titleFile?.terminal
        ? { kind: "terminal" }
        : titleFile
          ? { kind: "file", path: titleFile.path }
          : titleSession
            ? threadPane(titleSession)
            : null,
    project: titleProject,
  });
  useEffect(() => {
    document.title = titleText;
  }, [titleText]);
  // The window's environment: the thread on screen's, else the workspace's, else this machine.
  const activeEnvironmentId =
    active?.environmentId ?? (oneDocket ? selectedWorkspace?.environmentId : undefined) ?? (projectCwd !== "~" ? environmentOfCwd(projectCwd) : undefined) ?? registry.primaryEnvironmentId;
  useEffect(() => {
    const here = projectCwd !== "~" && (environmentOfCwd(projectCwd) ?? registry.primaryEnvironmentId) === activeEnvironmentId;
    environment.follow(activeEnvironmentId, here ? projectCwd : null);
  }, [activeEnvironmentId, projectCwd]);
  // The strip, sidebar, pane header and composer all move on the click;
  // only the transcript body, the heavy render, follows in a deferred pass
  // (SessionPane's DeferredMount), so the click paints at once.
  const shownTabId = emptyJob ? null : activeTabId;
  const besidePage = oneDocket && !!active && besideTab(pageSplit, workView, activeTab);
  const parkForPage = workViewShown && !besidePage;
  const sessionDefaults = active ?? sessions[0];
  /** Ids and cwd for a new session: the given (else selected) project, else a loose chat here. */
  const sessionContext = useCallback(
    (projectId?: string | null) =>
      resolveSessionContext({
        ...workspaceStore.getSnapshot(),
        projectId:
          projectId === undefined ? projectStore.getState().selectedProjectId : projectId,
        workspacePath: projectStore.getState().projectCwd,
      }),
    [],
  );
  const cwdContext = useCallback(
    (cwd: string) =>
      contextForCwd({
        ...workspaceStore.getSnapshot(),
        cwd,
        preferProjectId: projectStore.getState().selectedProjectId,
      }),
    [],
  );
  /** A draft for a resolved context on his thread defaults for it, the
   *  built-in until they load (lib/session.ts `withNewThreadModel`). */
  const seededSession = useCallback(
    (ctx: ResolvedContext, cwd: string, threadType: ThreadType = "chat", threadRules: ThreadRules | null = null) =>
      newDefaultSession(environmentForContext(ctx), cwd, { ...ctx, threadType, threadRules }),
    [],
  );
  const sidebarCwd = sidebarCwdOf({ projectCwd, selectedProjectId }, projects, active, activeTab);
  const gitCwd = gitCwdOf(active, sidebarCwd);

  useEffect(() => {
    let cancelled = false;
    let unlistenClose: (() => void) | undefined;
    const releaseQuit = setQuitWorkspace(
      () => sessionStore.getSnapshot(),
      () => workspaceTabsStore.getState().tabs,
      () => workspaceTabsStore.getState().activeTabId,
      () => projectStore.getState().projectCwd,
      currentDocks,
    );
    void getCurrentWindow()
      .onCloseRequested((event) => {
        // Listening here makes close our job. Letting the default path run
        // calls JS `window.destroy`, which Tauri denies without a permission.
        event.preventDefault();
        if (hasInFlightSessions(sessionStore.getSnapshot())) {
          void hideCurrentWindow();
          return;
        }
        void persistAndCloseWindow(
          sessionStore.getSnapshot(),
          workspaceTabsStore.getState().tabs,
          workspaceTabsStore.getState().activeTabId,
          projectStore.getState().projectCwd,
          currentDocks(),
        );
      })
      .then((fn) => {
        // The subscription resolves after the effect may already have been
        // torn down (StrictMode remounts); a listener left behind would close
        // the window twice and persist a snapshot main has already dropped.
        if (cancelled) fn();
        else unlistenClose = fn;
      });
    return () => {
      cancelled = true;
      releaseQuit();
      unlistenClose?.();
    };
  }, []);

  // The warm set (stores/workspace) plus the active tab: the store's set
  // catches up with a click a microtask later.
  const warmTabIds = useWorkspaceTabs((s) => s.mountedTabIds);
  const mountedTabIds = useMemo(
    () => new Set([...warmTabIds, activeTabId]),
    [warmTabIds, activeTabId],
  );
  // The store keeps only the mounted panes' transcripts loaded (and
  // replays only those on a reconnect); the rest unload after a pause.
  useEffect(() => {
    const ids: string[] = [];
    for (const tab of tabs) if (mountedTabIds.has(tab.id)) ids.push(...leafIds(tab.layout));
    sessionStore.setMounted(ids);
  }, [mountedTabIds, tabs]);

  /** `behind`: the app switches the pane under what is on screen (after an archive or a delete): a Work view stays up. */
  const activateTab = useCallback((id: string, o: { behind?: boolean } = {}) => {
    perfMark("tab-switch", id);
    if (!o.behind) openStamps.press(workspaceTabsStore.getState().tabs.find((entry) => entry.id === id)?.focusedId ?? id);
    // A thread picked leaves a Work view and any page over the threads (Today, the Outbox…), in the same tick as the
    // tab switch, so the thread that was under them is never shown, and so marked read, on the way.
    if (!o.behind) {
      openWorkView(null);
      shell.closeOverlays();
    }
    workspaceActions.activateTab(id);
    const tab = workspaceTabsStore.getState().tabs.find((entry) => entry.id === id);
    const shown = tab ? sessionStore.get(tab.focusedId) : undefined;
    if (shown) {
      // The window follows the thread it shows: one outside every workspace
      // takes it to the home, so the next New chat never drafts in the last folder.
      project.followSession(shown);
    } else if (tab && !project.followEditor(tab)) {
      const cwd = workspaceTabCwd(
        tab,
        rebaseToWorkspace(sessionStore.getSnapshot(), workspaceStore.getSnapshot()),
      );
      // The frame follows a file tab to its own computer.
      if (cwd && looksLikeProject(cwd)) {
        const owner = oneDocketEnabled() ? paneOwner(cwd, undefined, tab, workspaceStore.getSnapshot()) : undefined;
        project.followWorkspace(normalizeProjectPath(cwd), owner);
      }
    }
    setComposerFocused(
      !!tab &&
        sessionStore.getSnapshot().some((session) => session.id === tab.focusedId),
    );
  }, []);


  /** `cwd` scopes group inheritance: a tab from another project starts alone. */
  const appendTab = useCallback(
    (tab: WorkspaceTab, cwd?: string) => {
      workspaceActions.appendTab(tab, (id) =>
        id === tab.id ? (cwd ? projectName(cwd) : undefined) : projectOfTab(id),
      );
    },
    [projectOfTab],
  );

  const onOpenWhatsNew = useCallback((version: string, markdown?: string) => {
    if (markdown) {
      shell.showWhatsNew({ version, markdown });
      return;
    }
    void releaseNotesChunk.load().then(({ releaseNotesForVersion }) => {
      const document = releaseNotesForVersion(version);
      if (!document) {
        void message(NO_RELEASE_NOTES, { title: APP_NAME });
        return;
      }
      shell.showWhatsNew({ version: document.source.version });
    });
  }, []);

  /**
   * A project's draft (lib/projectDrafts.ts), decided by `planProjectDraft`:
   * `focus` when a pane shows it, else its session rebuilt from the record
   * or seeded and remembered, retyped when a type is asked for. `scope` is a
   * project (undefined: the selected one) or a folder. Nothing is placed.
   */
  const resolveProjectDraft = useCallback(
    (
      scope: DraftScope,
      opts: { threadType?: ThreadType; threadRules?: ThreadRules | null; source?: DraftSource; exactCopy?: boolean } = {},
    ): { kind: "focus"; id: string } | { kind: "session"; session: Session } | null => {
      const catalog = workspaceStore.getSnapshot();
      const pinned = draftTarget(scope, catalog);
      if (pinned === null) return null;
      const base: ResolvedContext = pinned ?? ("cwd" in scope ? cwdContext(scope.cwd) : sessionContext(scope.projectId));
      const ctx = pinned || opts.exactCopy ? base : newThreadContext(base, workspaceStore.projects, currentActivePane().active);
      const scopeKey = draftKeyOf(
        { projectId: ctx.projectId, environmentId: pinned?.environmentId ?? environmentForContext(ctx), workspaceId: ctx.workspaceId, scope: ctx.scope },
        catalog,
      );
      // A start about a thing never takes another start's unsent words: it opens a draft of its own (lib/sourceDraft.ts).
      const key = opts.source
        ? draftKeyForSource({ scopeKey, ...opts.source, record: (k) => projectDrafts.get(k), sent: (id) => !!sessionStore.metaOf(id) })
        : scopeKey;
      if (pinned && !canOpenDraft(pinned, catalog, key)) return null;
      const linkId = ctx.projectId ? catalog.projects.find((p) => p.id === ctx.projectId)?.linkId : null;
      const copies = pinned ? [] : copiesOf(catalog.projects, linkId);
      const plan = planProjectDraft({
        record: projectDrafts.get(key),
        inPane: (id) => openSessionIds(workspaceTabsStore.getState().tabs).has(id),
        hasMeta: (id) => !!sessionStore.metaOf(id),
        copies,
        connected: (id) => registry.statusOf(id).transport === "open",
        preferred: preferredHost(copies),
        threadType: opts.threadType,
        threadRules: opts.threadRules,
      });
      if (plan.kind === "focus") {
        const { retype } = plan;
        if (retype) setSessions((prev) => prev.map((s) => (s.id === plan.id ? retypedDraft(s, retype) : s)));
        return { kind: "focus", id: plan.id };
      }
      let session =
        plan.kind === "rebuild"
          ? sessionFromDraft(plan.record, pinned ?? plan.place)
          : pinned
            ? newDefaultSession(pinned.environmentId, pinned.cwd, { ...pinned, threadType: opts.threadType ?? "chat", threadRules: opts.threadRules ?? null })
            : seededSession(ctx, ctx.cwd, opts.threadType, opts.threadRules ?? null);
      if (plan.kind === "rebuild" && plan.retype) session = retypedDraft(session, plan.retype);
      projectDrafts.put(
        key,
        plan.kind === "seed" ? { ...draftPicks(session), segments: [], attachments: [] } : draftPicks(session),
      );
      return { kind: "session", session };
    },
    [cwdContext, seededSession, sessionContext],
  );

  /**
   * The one way to open a project's draft: focus it where a pane shows it,
   * else place its session. `tab` opens it in a tab of its own, `beside`
   * splits the focused pane, and `replace` only puts the session in the
   * store for the caller to lay out (`placed` is false when it was focused
   * elsewhere instead).
   */
  const openProjectDraft = useCallback(
    (
      scope: DraftScope,
      opts: {
        placement: "tab" | "beside" | "replace";
        takePane?: boolean;
        exactCopy?: boolean;
        focus?: boolean;
        dir?: SplitDir;
        threadType?: ThreadType;
        threadRules?: ThreadRules | null;
        source?: DraftSource;
      },
    ): { id: string; placed: boolean } => {
      const draft = resolveProjectDraft(scope, opts);
      if (!draft) {
        if (opts.placement !== "replace") draftUnavailable();
        return { id: "", placed: false };
      }
      if (opts.takePane) {
        openWorkView(null);
        shell.closeViews();
        const session = draft.kind === "session" ? draft.session : sessionStore.get(draft.id);
        if (session) project.selectProject(session.projectId ?? null);
      }
      if (draft.kind === "focus") {
        const tabId = workspaceActions.focusSession(draft.id);
        if (tabId) activateTab(tabId);
        if (opts.focus) setComposerFocused(true);
        return { id: draft.id, placed: false };
      }
      const { session } = draft;
      setSessions((prev) => [...prev.filter((s) => s.id !== session.id), session]);
      const tab = currentActiveTab();
      if (opts.placement === "beside" && tab) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tab.id
              ? { ...t, layout: splitPane(t.layout, t.focusedId, opts.dir ?? "right", session.id), focusedId: session.id }
              : t,
          ),
        );
      } else if (opts.placement !== "replace") {
        const next = newTab(session.id);
        appendTab(next, session.cwd);
        setActiveTabId(next.id);
      }
      if (opts.focus) setComposerFocused(true);
      return { id: session.id, placed: true };
    },
    [activateTab, appendTab, resolveProjectDraft],
  );

  const draftWorkspace = oneDocket ? visit : undefined;
  const onNew = useCallback(() => {
    choose();
    return openProjectDraft({}, { placement: "tab", focus: true, takePane: true }).id;
  }, [openProjectDraft]);

  /** Sidebar: a chat in the given project (null = loose chat in this workspace). */
  const onNewChat = useCallback(
    (projectId: string | null, exactCopy = false) => {
      choose();
      openProjectDraft({ projectId }, { placement: "tab", focus: true, takePane: true, exactCopy });
    },
    [openProjectDraft],
  );

  const onSelectHistorySessionRef = useRef<
    ((sessionId: string, seq?: number, o?: { behind?: boolean; frameChoice?: number; owner?: WorkspaceMeta }) => Promise<void>) | null
  >(null);
  /** Card click: select the project and bring its latest open tab forward. */
  const onSelectProjectCard = useCallback(
    (projectId: string | null) => {
      const choice = oneDocketEnabled() ? choose() : undefined;
      perfMark("project-select", projectId ?? undefined);
      const tabs = workspaceTabsStore.getState();
      const shown = tabs.tabs.find(tab => tab.id === tabs.activeTabId)?.focusedId;
      if (choice !== undefined && projectId) {
        const state = projectStore.getState();
        const row = visitWorkspace(state.projectCwd, state.selectedWorkspace, workspaceStore.getSnapshot());
        const landing = row && cardLanding(projectId, row, shown);
        if (landing) {
          void onSelectHistorySessionRef.current?.(landing.id, undefined, { owner: landing.owner, frameChoice: choice })
            .catch(() => draftUnavailable());
        } else {
          openProjectDraft({ projectId }, { placement: "tab", takePane: true });
        }
        return;
      }
      project.selectProject(projectId);
      if (!projectId) return;
      shell.closeViews();
      if (tabShowsProject(tabs, sessionStore.getSnapshot(), projectId)) return;
      const landing = landingOf({ projectId }, sessionStore.metas(), workspaceStore.getSnapshot(), seenNow(), shown)?.id;
      if (landing) void onSelectHistorySessionRef.current?.(landing);
      else openProjectDraft({ projectId }, { placement: "tab" });
    },
    [openProjectDraft],
  );

  const onProjectCreated = useCallback(
    (created: ProjectMeta) => {
      // A worktree gets its own tab group; label it with the project name
      // so the tab bar shows "Auth rewrite", not the worktree slug.
      if (created.mode === "worktree") {
        saveTabGroupLabel(projectName(created.cwd), created.name);
        notifyTabGroupLabelsChanged();
      }
      onNewChat(created.id);
    },
    [onNewChat],
  );

  const onStartInboxItem = useCallback(
    async (item: InboxItem, body?: string) => {
      const start = (description?: string) => {
        shell.closeViews();
        const ctx = item.projectPath
          ? cwdContext(item.projectPath)
          : sessionContext();
        const cwd = ctx.cwd;
        const ref =
          item.provider === "linear"
            ? item.identifier?.trim() || `#${item.number}`
            : `#${item.number}`;
        const session = {
          ...newDefaultSession(environmentForContext(ctx), cwd, ctx),
          title: `${ref} ${item.title}`,
          inboxCard: inboxComposerCard(item, description),
        };
        const tab = newTab(session.id);
        setSessions((prev) => [...prev, session]);
        appendTab(tab, cwd);
        setActiveTabId(tab.id);
        setComposerFocused(true);
      };

      if (item.provider !== "linear") {
        start();
        return;
      }
      if (!item.id) {
        throw new Error("Missing Linear issue");
      }
      if (body !== undefined) {
        start(body);
        return;
      }
      const cached = peekLinearIssueDetails(item.environmentId ?? environmentForContext(cwdContext(item.projectPath)), item.id);
      if (cached) {
        start(cached.body);
        return;
      }
      const ctx = item.projectPath ? cwdContext(item.projectPath) : sessionContext();
      const details = await linearIssueDetails(environmentForContext(ctx), item.id);
      start(details.body);
    },
    [
      active?.cwd,
      appendTab,
      sessionDefaults?.cwd,
      projectCwd,
    ],
  );

  const onAddNoteToChat = useCallback(
    (card: NoteComposerCard) => {
      if (!card.id) return;
      shell.closeViews();
      const ctx =
        card.sourceCwd && looksLikeProject(card.sourceCwd)
          ? cwdContext(card.sourceCwd)
          : sessionContext();
      const cwd = ctx.cwd;
      const title = card.title.trim();
      const session = {
        ...newDefaultSession(environmentForContext(ctx), cwd, ctx),
        ...(title ? { title } : {}),
        noteCard: card,
      };
      const tab = newTab(session.id);
      setSessions((prev) => [...prev, session]);
      appendTab(tab, cwd);
      setActiveTabId(tab.id);
      setComposerFocused(true);
    },
    [
      active?.cwd,
      appendTab,
      sessionDefaults?.cwd,
      projectCwd,
    ],
  );

  useEffect(() => {
    const onAdd = (event: Event) => {
      const card = (event as CustomEvent<NoteComposerCard>).detail;
      if (!card?.id) return;
      onAddNoteToChat(card);
    };
    window.addEventListener(ADD_NOTE_TO_CHAT_EVENT, onAdd);
    return () => window.removeEventListener(ADD_NOTE_TO_CHAT_EVENT, onAdd);
  }, [onAddNoteToChat]);

  const onInboxCardDismiss = useCallback((sessionId: string) => {
    setSessions((prev) =>
      prev.map((session) =>
        session.id === sessionId && session.inboxCard
          ? { ...session, inboxCard: undefined }
          : session,
      ),
    );
  }, []);

  const onNoteCardDismiss = useCallback((sessionId: string) => {
    setSessions((prev) =>
      prev.map((session) =>
        session.id === sessionId && session.noteCard
          ? { ...session, noteCard: undefined }
          : session,
      ),
    );
  }, []);

  const onHandoffCardDismiss = useCallback((sessionId: string) => {
    setSessions((prev) =>
      prev.map((session) =>
        session.id === sessionId && session.handoffCard
          ? { ...session, handoffCard: undefined }
          : session,
      ),
    );
  }, []);

  const onSplit = useCallback(
    (dir: SplitDir) => {
      if (!activeTab) return;
      if (oneDocketEnabled()) choose();
      openProjectDraft({}, { placement: "beside", dir, focus: true });
    },
    [activeTab, openProjectDraft],
  );

  // Showing the terminal puts the Dev servers pane away: they share the dock.
  const focusProjectTerminal = useCallback(() => {
    devPane.close();
    focus.enterProjectTerminal();
  }, []);

  const openProjectTerminal = useCallback(
    (cwd: string) => {
      const workdir = cwd || currentDockCwd();
      const projectPath = currentDockCwd();
      if (!looksLikeProject(projectPath)) return false;
      const existing = currentDock(projectPath);
      terminals.openTerminal(
        projectPath,
        newTerminalFile(workdir, existing ? nextDockTerminalTitle(existing, workdir) : undefined),
      );
      focusProjectTerminal();
      return true;
    },
    [focusProjectTerminal],
  );

  const onOpenTerminal = useCallback(
    (cwd: string, asWorkspaceTab = false, occupySessionId?: string) => {
      const workdir = cwd || active?.cwd || dockCwd;
      if (openProjectTerminal(workdir)) return;

      if (asWorkspaceTab || !activeTab) {
        const file = newTerminalFile(workdir);
        const tab = newTerminalWorkspaceTab(file);
        appendTab(tab, workdir);
        setActiveTabId(tab.id);
        setComposerFocused(false);
        return;
      }

      const occupying = sessionStore.getSnapshot().find(
        (session) => session.id === (occupySessionId ?? activeTab.focusedId),
      );
      const occupyPaneId =
        occupying && isBlankSession(occupying) ? occupying.id : undefined;
      if (occupyPaneId && occupying) {
        void forgetHarnessSession(occupying.harness, occupyPaneId);
        setSessions((prev) =>
          prev.filter((session) => session.id !== occupyPaneId),
        );
      }

      const file = newTerminalFile(
        workdir,
        nextTerminalTitle(activeTab, workdir),
      );
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === activeTab.id
            ? openTerminalTab(tab, file, occupyPaneId)
            : tab,
        ),
      );
      setComposerFocused(false);
    },
    [
      active?.cwd,
      activeTab,
      appendTab,
      openProjectTerminal,
      dockCwd,
    ],
  );

  const onNewTerminal = useCallback(() => {
    onOpenTerminal(active?.cwd ?? dockCwd);
  }, [active?.cwd, onOpenTerminal, dockCwd]);

  const onShowProjectTerminal = useCallback(() => {
    const dock = currentDock(dockCwd);
    if (dock && dock.pane.files.length > 0) {
      if (!dock.open) terminals.updateDock(dockCwd, (entry) => withDockOpen(entry, true));
      focusProjectTerminal();
      return;
    }
    onOpenTerminal(active?.cwd ?? dockCwd);
  }, [
    active?.cwd,
    focusProjectTerminal,
    onOpenTerminal,
    dockCwd,
  ]);

  const onNewTerminalInSession = useCallback(
    (sessionId: string) => {
      const session = sessionStore.getSnapshot().find(
        (entry) => entry.id === sessionId,
      );
      onOpenTerminal(
        session ? sessionWorkCwd(session) : dockCwd,
        false,
        sessionId,
      );
    },
    [onOpenTerminal, dockCwd],
  );

  const onToggleProjectTerminal = useCallback(() => {
    if (!looksLikeProject(dockCwd)) return;
    const dock = currentDock(dockCwd);
    if (devPaneStore.getState().open && dock) {
      terminals.updateDock(dockCwd, (entry) => withDockOpen(entry, true));
      focusProjectTerminal();
      return;
    }
    if (!dock) {
      openProjectTerminal(active?.cwd ?? dockCwd);
      return;
    }
    const nextOpen = !dock.open;
    terminals.updateDock(dockCwd, (entry) => withDockOpen(entry, nextOpen));
    if (nextOpen) focusProjectTerminal();
    else setProjectTerminalFocused(false);
  }, [
    active?.cwd,
    focusProjectTerminal,
    openProjectTerminal,
    dockCwd,
  ]);

  const onHideProjectTerminal = useCallback(() => {
    terminals.updateDock(currentDockCwd(), (dock) => withDockOpen(dock, false));
    setProjectTerminalFocused(false);
  }, []);

  const onProjectTerminalSize = useCallback((size: number) => {
    terminals.updateDock(currentDockCwd(), (dock) =>
      withDockSize(dock, size, { width: window.innerWidth, height: window.innerHeight }),
    );
  }, []);

  const onSelectProjectTerminal = useCallback((fileId: string) => {
    terminals.updateDock(currentDockCwd(), (dock) => selectDockTerminal(dock, fileId));
    focusProjectTerminal();
  }, [focusProjectTerminal]);

  const onReorderProjectTerminals = useCallback((ids: string[]) => {
    terminals.updateDock(currentDockCwd(), (dock) =>
      reorderDockTerminals(dock, orderByIds(dock.pane.files, ids)),
    );
  }, []);

  const onCloseProjectTerminal = useCallback((fileId: string) => {
    const dock = currentDock(currentDockCwd());
    const file = dock?.pane.files.find((entry) => entry.id === fileId);
    if (!file) return;
    const finishClose = () => {
      terminals.updateDock(currentDockCwd(), (entry) => closeTerminalInDock(entry, fileId));
    };
    void confirmCloseTerminal(file).then((ok) => ok && finishClose());
  }, []);

  const onTerminalMetaChange = useCallback(
    (fileId: string, patch: TerminalMetaPatch) => {
      terminals.patchTerminal(fileId, patch);
      setTabs((prev) =>
        prev.map((tab) => updateTerminalTab(tab, fileId, patch)),
      );
    },
    [],
  );

  const onNewTerminalTab = useCallback(() => {
    onOpenTerminal(active?.cwd ?? projectCwd, true);
  }, [active?.cwd, onOpenTerminal, projectCwd]);

  const onCloseTab = useCallback(
    async (id: string, opts?: { confirmedTerminalIds?: string[] }) => {
      const current = workspaceTabsStore.getState().tabs;
      const index = current.findIndex((t) => t.id === id);
      if (index < 0) return;
      const closePlan = planEditorClose(id);
      const closing = current[index];
      // A thread chip never closes; archive hides it instead.
      if (tabProjectKey(closing, sessionStore.getSnapshot()) !== null) {
        return;
      }
      if (closePlan.action === "keep") return;
      const closingFiles = [
        ...closing.editorPanes.flatMap((pane) => pane.files),
        ...(closing.terminalPanes ?? []).flatMap((pane) => pane.files),
      ];
      const unsaved = closingFiles.filter(
        (file) => isFilesystemTab(file) && dirtyFiles.has(file.id),
      );
      if (
        unsaved.length > 0 &&
        !(await confirmAction({ title: "Close this tab?", body: "Its unsaved files lose their changes.", action: "Close", danger: true }))
      ) {
        return;
      }

      const finishClose = () => {
        const nextActiveTabId =
          closePlan.action === "close" ? closePlan.nextActiveTabId : undefined;
        editors.forgetFiles(closingFiles.map((file) => file.id));
        workspaceActions.closeTab(id, closePlan.action === "park");
        if (id === workspaceTabsStore.getState().activeTabId && nextActiveTabId) {
          activateTab(nextActiveTabId);
        }
        void refreshHistory(sidebarCwd);
      };

      const confirmed = new Set(opts?.confirmedTerminalIds ?? []);
      const terminals = closingFiles.filter(
        (file) => file.terminal && !confirmed.has(file.id),
      );
      if (terminals.length > 0) {
        void confirmCloseTerminals(terminals).then((ok) => ok && finishClose());
        return;
      }
      finishClose();
    },
    [dirtyFiles, activateTab, sidebarCwd],
  );

  const onCloseFile = useCallback(
    (paneId: string, fileId: string) => {
      const tab = workspaceTabsStore.getState().tabs.find((entry) =>
        findSurfacePane(entry, paneId),
      );
      if (!tab) return;
      const found = findSurfacePane(tab, paneId);
      if (!found) return;
      const { kind, pane } = found;
      const index = pane.files.findIndex((file) => file.id === fileId);
      if (index < 0) return;
      const file = pane.files[index];
      const confirmDiscard = () =>
        confirmAction({ title: `Close ${basename(file.path)} without saving?`, body: "Its changes will be lost.", action: "Close", danger: true });

      const finishClose = () => {
        const files = pane.files.filter((entry) => entry.id !== fileId);
        let nextFocus = tab.focusedId;
        let nextLayout = tab.layout;
        let nextPanes = surfacePanes(tab, kind);
        if (files.length > 0) {
          nextFocus = paneId;
          const activeFileId =
            pane.activeFileId === fileId
              ? files[Math.min(index, files.length - 1)].id
              : pane.activeFileId;
          nextPanes = nextPanes.map((entry) =>
            entry.id === paneId ? { ...entry, files, activeFileId } : entry,
          );
        } else {
          const sibling = siblingLeafId(tab.layout, paneId);
          const withoutPane = removePane(tab.layout, paneId);
          if (!withoutPane) {
            editors.forgetFiles([fileId]);
            const closePlan = planEditorClose(tab.id);
            if (closePlan.action === "park") {
              workspaceActions.closeTab(tab.id, true);
              return;
            }
            if (closePlan.action === "close") {
              onCloseTab(
                tab.id,
                file.terminal ? { confirmedTerminalIds: [fileId] } : undefined,
              );
              return;
            }
            // The project's own draft takes the tab's place; when another
            // pane already shows it, that pane comes forward and this tab goes.
            const draft = openProjectDraft({ cwd: file.cwd || projectCwd }, { placement: "replace" });
            if (!draft.id) {
              // The close was confirmed. Do not leave a discarded buffer
              // on screen or activate a tab in another workspace.
              workspaceActions.closeTab(tab.id, true);
              return;
            }
            if (!draft.placed) {
              onCloseTab(tab.id, file.terminal ? { confirmedTerminalIds: [fileId] } : undefined);
              return;
            }
            setTabs((prev) =>
              prev.map((entry) =>
                entry.id === tab.id
                  ? {
                      ...entry,
                      layout: leaf(draft.id),
                      focusedId: draft.id,
                      editorPanes: [],
                      terminalPanes: [],
                    }
                  : entry,
              ),
            );
            setComposerFocused(true);
            return;
          }
          nextLayout = withoutPane;
          nextFocus =
            tab.focusedId === paneId
              ? (sibling ?? firstLeafId(withoutPane))
              : tab.focusedId;
          nextPanes = nextPanes.filter((entry) => entry.id !== paneId);
        }

        setTabs((prev) =>
          prev.map((entry) =>
            entry.id === tab.id
              ? withSurfacePanes(
                  {
                    ...entry,
                    layout: nextLayout,
                    focusedId: nextFocus,
                  },
                  kind,
                  nextPanes,
                )
              : entry,
          ),
        );
        editors.forgetFiles([fileId]);
        if (tab.id === activeTabId && files.length === 0) {
          setComposerFocused(
            sessionStore.getSnapshot().some((session) => session.id === nextFocus),
          );
        }
      };

      if (file.terminal) {
        void confirmCloseTerminal(file).then((ok) => ok && finishClose());
        return;
      }
      if (isFilesystemTab(file) && dirtyFiles.has(fileId)) {
        // Autosave on: write now and close quietly; only a failed write asks.
        void (loadAutoSave() ? flushEditor(file.path) : Promise.resolve(false)).then(
          async (saved) => {
            if (saved || (await confirmDiscard())) finishClose();
          },
        );
        return;
      }
      finishClose();
    },
    [activeTabId, dirtyFiles, onCloseTab, openProjectDraft, projectCwd],
  );

  /** Close a thread's tab with `next` brought forward; the thread stays (a live one keeps its chip). */
  const closeThreadTab = useCallback(
    (tabId: string, next: string) => {
      if (workspaceTabsStore.getState().activeTabId === tabId) activateTab(next);
      workspaceActions.closeTab(tabId);
      void refreshHistory(sidebarCwd);
    },
    [activateTab, sidebarCwd],
  );

  /** The thread menu's Close tab: its pane in a split, else its tab (planCloseFocused). */
  const onCloseThreadTab = useCallback(
    (sessionId: string) => {
      const tab = workspaceTabsStore.getState().tabs.find((t) => leafIds(t.layout).includes(sessionId));
      if (!tab) return;
      const plan = planCloseFocused(tab, headerStore.getState().stripTabs);
      if (plan.kind === "tab") closeThreadTab(tab.id, plan.next);
      else if (plan.kind === "pane") {
        const next = closeLeaf(tab, sessionId);
        if (next) setTabs((prev) => prev.map((t) => (t.id === tab.id ? { ...t, layout: next.layout, focusedId: next.focusedId } : t)));
      }
    },
    [closeThreadTab],
  );

  const onClosePane = useCallback(
    (sessionId?: string) => {
      if (oneDocketEnabled()) choose();
      // Focus on the item side of a Work thread's pane: the item shown closes, never the thread.
      if (sessionId === undefined && canvasClosePort.run(document.activeElement)) return;
      if (sessionId === undefined && projectTerminalFocused) {
        const dock = currentDock(currentDockCwd());
        if (dock) {
          onCloseProjectTerminal(dock.pane.activeFileId);
          return;
        }
      }
      if (!activeTab) return;
      const focusedSurface = findSurfacePane(activeTab, activeTab.focusedId);
      if (sessionId === undefined && focusedSurface) {
        onCloseFile(focusedSurface.pane.id, focusedSurface.pane.activeFileId);
        return;
      }
      const closingId = sessionId ?? activeTab.focusedId;
      const ids = leafIds(activeTab.layout);
      const sessionIds = ids.filter((paneId) =>
        sessionStore.getSnapshot().some((session) => session.id === paneId),
      );
      if (!sessionIds.includes(closingId)) return;
      const nextTab = closeLeaf(activeTab, closingId);
      // A thread alone in its tab: close the tab, never the thread (planCloseFocused).
      if (!nextTab) {
        const plan = planCloseFocused(activeTab, headerStore.getState().stripTabs);
        if (plan.kind === "tab") closeThreadTab(activeTab.id, plan.next);
        return;
      }
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? { ...t, layout: nextTab.layout, focusedId: nextTab.focusedId }
            : t,
        ),
      );
      if (closingId === activeTab.focusedId) {
        setComposerFocused(
          nextTab &&
            sessionStore.getSnapshot().some(
              (session) => session.id === nextTab.focusedId,
            ),
        );
      }
      void refreshHistory(sidebarCwd);
    },
    [
      activeTab,
      closeThreadTab,
      onCloseFile,
      onCloseProjectTerminal,
      projectTerminalFocused,
      sidebarCwd,
    ],
  );

  /** Tabs in strip order: the live row, then the dormant shelf. */
  const cycleScope = useCallback(() => {
    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    return headerStore
      .getState()
      .stripTabs.map((id) => byId.get(id))
      .filter((tab): tab is WorkspaceTab => tab != null);
  }, [tabs]);

  const onNext = useCallback(() => {
    if (oneDocketEnabled()) choose();
    const scope = cycleScope();
    const index = scope.findIndex((t) => t.id === activeTabId);
    if (index >= 0) activateTab(scope[(index + 1) % scope.length].id);
  }, [activateTab, activeTabId, cycleScope]);

  const onPrev = useCallback(() => {
    if (oneDocketEnabled()) choose();
    const scope = cycleScope();
    const index = scope.findIndex((t) => t.id === activeTabId);
    if (index >= 0) {
      activateTab(scope[(index - 1 + scope.length) % scope.length].id);
    }
  }, [activateTab, activeTabId, cycleScope]);

  // Back and Forward walk the places he saw, the rail's, the title bar's and the menu's alike (stores/placeVisits.ts).
  // The trail loads off the first paint (stores/placeSteps.ts); it is in hand long before a first Back.
  const nativeBack = useCallback(() => void placeVisitsModule().then((m) => m.goBack((place) => m.restorePlace(place, activateTab))), [activateTab]);
  const onVisitBack = useCallback(() => {
    if (!frameBack.current?.()) nativeBack();
  }, [nativeBack]);
  const onVisitForward = useCallback(() => void placeVisitsModule().then((m) => m.goForward((place) => m.restorePlace(place, activateTab))), [activateTab]);

  /** ⌘1–9: the nth chip as drawn (⌘9 the last), selected as a click on it is. */
  const onActivate = useCallback((slot: number) => {
    const id = slotTarget(headerStore.getState().model, slot);
    if (id) void onSelectHistorySessionRef.current?.(id);
  }, []);

  const onFocusPane = useCallback(
    (paneId: string) => {
      if (oneDocketEnabled() && currentActiveTab()?.focusedId !== paneId) choose();
      setProjectTerminalFocused(false);
      workspaceActions.focusPane(paneId);
      if (oneDocketEnabled()) {
        const session = sessionStore.get(paneId);
        if (session && currentActiveTab()?.focusedId === paneId) project.followSession(session);
      }
      setComposerFocused(
        sessionStore.getSnapshot().some((session) => session.id === paneId),
      );
    },
    [],
  );

  const onOpenDiff = useCallback(
    (path?: string, navigation?: EditorNavigation, options?: OpenFileOptions) => {
      if (path) return void openWindowFile(path, navigation, options, "diff");
      rightPanel.show("changes");
      setComposerFocused(false);
    },
    [],
  );

  // Changes lives in the thread panel's section, in both layouts.
  const onShowSourceControl = useCallback(() => {
    rightPanel.show("changes");
    setComposerFocused(false);
  }, []);
  const onToggleChanges = onShowSourceControl;

  const onReorderFiles = useCallback((paneId: string, ids: string[]) => {
    setTabs((prev) =>
      prev.map((tab) => {
        const found = findSurfacePane(tab, paneId);
        if (!found) return tab;
        return withSurfacePanes(
          tab,
          found.kind,
          surfacePanes(tab, found.kind).map((pane) =>
            pane.id === paneId
              ? { ...pane, files: orderByIds(pane.files, ids) }
              : pane,
          ),
        );
      }),
    );
  }, []);

  const onMovePane = useCallback(
    (fromId: string, toId: string, edge: PaneEdge) => {
      setTabs((prev) =>
        prev.map((tab) => {
          return leafIds(tab.layout).includes(fromId)
            ? {
                ...tab,
                layout: movePane(tab.layout, fromId, toId, edge),
                focusedId: fromId,
              }
            : tab;
        }),
      );
    },
    [],
  );

  const focusOpenSession = useCallback((sessionId: string, o: { behind?: boolean } = {}) => {
    const tabId = workspaceActions.focusSession(sessionId);
    if (!tabId) return false;
    // activateTab brings the tab's workspace forward too (deck filter).
    activateTab(tabId, o);
    if (!o.behind) showNavigation(false);
    setComposerFocused(true);
    return true;
  }, [activateTab]);

  const replaceBlankPaneWithSession = useCallback((session: Session) => {
    const { tabs, activeTabId } = workspaceTabsStore.getState();
    const tab = selectedTab(tabs, activeTabId);
    if (!tab) return false;

    const paneId = isBlankSession(
      sessionStore.getSnapshot().find((entry) => entry.id === tab.focusedId),
    )
      ? tab.focusedId
      : leafIds(tab.layout).find((id) =>
          isBlankSession(sessionStore.getSnapshot().find((entry) => entry.id === id)),
        );
    if (!paneId || paneId === session.id || (oneDocket && keepDraftPane(paneId))) return false;

    {
      const blank = sessionStore.getSnapshot().find((entry) => entry.id === paneId);
      if (blank) void forgetHarnessSession(blank.harness, paneId);
    }
    setSessions((prev) => {
      const next = prev.filter((entry) => entry.id !== paneId);
      return next.some((entry) => entry.id === session.id)
        ? next
        : [...next, session];
    });
    workspaceActions.replacePane(tab.id, paneId, session.id);
    setComposerFocused(true);
    return true;
  }, [oneDocket]);

  /** A thread open already, or one whose meta the rail holds, opened in this task with no wait on its host: its
   *  rows load under the pane's own bones (PaneTree). Null for a thread only a host can name. */
  const heldSession = useCallback((sessionId: string): Session | null => {
    const open = sessionStore.getSnapshot().find((session) => session.id === sessionId);
    if (open) return open;
    const held = sessionStore.get(sessionId);
    if (!held || sessionStore.isProvisional(sessionId) || sessionStore.isDraft(sessionId)) return null;
    const restored = restoreSessionCheckout(held);
    // Shielded from the hidden-session sweep until the caller's tab lands, as below.
    skipForgetSessionIds.add(restored.id);
    setTimeout(() => skipForgetSessionIds.delete(restored.id), 0);
    setSessions([...sessionStore.getSnapshot(), restored]);
    return restored;
  }, []);

  const ensureOpenSession = useCallback(
    async (sessionId: string): Promise<Session | null> => {
      const held = heldSession(sessionId);
      if (held) return held;

      // The last turns are enough to open on; the rest of the log folds
      // behind. A host slow to answer opens on the skeleton instead of
      // holding the click until its rows arrive, and a thread whose meta is
      // still being asked for opens where the window already is.
      const { projectCwd, selectedProjectId } = projectStore.getState();
      const loaded = await openableSession(sessionId, OPEN_WAIT_MS, {
        here: { cwd: projectCwd, projectId: selectedProjectId, workspaceId: null },
      }).catch(() => null);
      if (!loaded) {
        void refreshHistory(sidebarCwd);
        return null;
      }
      const restored = await restoreSessionCheckout(loaded);
      if (!sessionStore.getSnapshot().some((session) => session.id === restored.id)) {
        // The store update re-renders before the caller's tab lands, and the
        // hidden-session sweep would drop the session in that gap. Shield it
        // until the caller's synchronous continuation has run.
        skipForgetSessionIds.add(restored.id);
        setTimeout(() => skipForgetSessionIds.delete(restored.id), 0);
        setSessions([...sessionStore.getSnapshot(), restored]);
      }
      return restored;
    },
    [heldSession, sidebarCwd],
  );

  /** A view's jump to another thread (the plan's handoff chip). */
  const onOpenSessionById = useCallback(
    (sessionId: string) => {
      void onSelectHistorySession(sessionId);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const openSessionBesideRef = useRef<
    | ((
        sourceId: string,
        session: Session,
        cwd: string,
        focusComposer?: boolean,
      ) => void)
    | null
  >(null);
  // A thread from another workspace (a search hit, a server-created thread)
  // brings its workspace forward, or the deck filter would hide the tab we
  // are about to open and the rail and sessions list would disagree.
  const selectWorkspaceOfSession = useCallback(
    (session: Pick<Session, "cwd" | "projectId" | "workspaceId">) => project.followSession(session),
    [],
  );

  const onSelectHistorySession = useCallback(
    /**
     * `behind`: the app fills the pane under what is on screen (a neighbour after an archive or a delete): not his
     * choice, so no older door is cancelled and a Work view over the pane stays up.
     */
    async (sessionId: string, seq?: number, o: { behind?: boolean; frameChoice?: number; owner?: WorkspaceMeta } = {}) => {
      // A search hit's row: the transcript picks the request up once its
      // history holds that seq (lib/transcriptJump.ts), whether the thread is
      // already on screen or opens below.
      perfMark("open-click", sessionId);
      openStamps.press(sessionId);
      // A thread he picks (the column, the rail, a list) is his latest choice, as a Work view is (lib/workSwitch.ts);
      // one that waits on its transcript opens only if nothing was chosen meanwhile.
      const mine = o.behind ? null : (o.frameChoice ?? choose());
      const owner = o.frameChoice === undefined ? undefined : threadOwner(sessionId, o.owner);
      let before = mine !== null && oneDocketEnabled() ? workViewNow() : null;
      const current = () => {
        if (mine !== null && !stillChosen(mine, null, "")) return false;
        if (before && !workViewNow()) return false;
        if (owner && !owner()) throw new Error("Thread owner changed");
        return true;
      };
      // The frame keeps its cover until the actual commit, including a
      // delayed theme change. Report a lost owner through the same promise.
      const commit = (target: Session, show: () => void) => {
        const run = () => {
          if (!current()) return;
          // A different computer can have the same path. Select the exact copy
          // only once it can take the pane, never while a thread is loading.
          if (o.owner) project.enterWorkspace(normalizeProjectPath(o.owner.path));
          show();
        };
        if (!owner) return changePlace(kindOfSession(target), run);
        return new Promise<void>((resolve, reject) => {
          changePlace(kindOfSession(target), () => {
            try {
              run();
              resolve();
            } catch (error) {
              reject(error);
            }
          });
        });
      };
      if (!current()) return;
      if (seq !== undefined) requestTranscriptJump(sessionId, seq);
      // A thread in a place of the other kind: its tab, its place and their theme in one picture (lib/placeScheme.ts).
      const held = sessionStore.getSnapshot().find((entry) => entry.id === sessionId);
      if (held && workspaceTabsStore.getState().tabs.some((tab) => leafIds(tab.layout).includes(sessionId))) {
        return commit(held, () => focusOpenSession(sessionId, o));
      }
      // A Work subagent opens in its thread's chat place: the thread's pane, then the subagent in it. One already in a
      // pane of its own (an older split) was focused above. Skip the async microtask for non-Work-child clicks.
      const targetMeta = sessionStore.metaOf(sessionId);
      if (targetMeta?.scope === "work" && targetMeta.parentId) {
        const guard = o.frameChoice !== undefined || (oneDocketEnabled() && mine !== null);
        if (await openWorkChild(
          sessionId,
          async (root) => {
            await onSelectHistorySessionRef.current?.(root, undefined, guard ? { ...o, frameChoice: mine! } : o);
            // A successful root open closes its own page. Only a dismissal
            // before that commit should cancel the child that follows it.
            if (currentActiveTab()?.focusedId === root) before = null;
          },
          guard ? current : undefined,
        )) return;
        if (!current()) return;
      }
      // On screen from the click: start fetching synchronously before React mounts the pane so the network RTT
      // overlaps with tab creation and pane render.
      sessionStore.pressOnScreen(sessionId);
      if (targetMeta) void sessionStore.ensureLoaded(sessionId, "press").catch(() => undefined);
      const session = heldSession(sessionId) ?? (await ensureOpenSession(sessionId));
      if (!session && o.frameChoice !== undefined) throw new Error("Thread unavailable");
      if (!session || !current()) return;
      perfMark("open-ready", sessionId);
      // A tab may have landed during the await (a background open racing an
      // explicit ask for the same thread): show that one, never a second.
      if (!owner && focusOpenSession(sessionId, o)) return;
      // The thread takes the pane: a Work view over it (Tasks, Projects) leaves, as it does for a thread already open
      // (activateTab), so a press on a thread whose tab was closed never opens it under the view.
      // The page goes when the thread takes the pane, not at the press: the thread under it is never uncovered while
      // this one loads.
      const takePane = (): void => {
        before = null;
        if (!o.behind) {
          showNavigation(false);
          openWorkView(null);
          shell.closeOverlays();
        }
        selectWorkspaceOfSession(session);
      };
      // A subagent splits beside its parent and never gets a tab of its own.
      if (session.parentId) {
        if (o.frameChoice === undefined) takePane();
        const parentId = session.parentId;
        const { tabs } = workspaceTabsStore.getState();
        if (!tabs.some((tab) => leafIds(tab.layout).includes(parentId))) {
          const parent = await ensureOpenSession(parentId);
          if (!parent && o.frameChoice !== undefined) throw new Error("Parent unavailable");
          if (!parent || !current()) return;
          const tab = newTab(parent.id);
          appendTab(tab, parent.cwd);
          setActiveTabId(tab.id);
        }
        if (o.frameChoice !== undefined) {
          if (o.owner) project.enterWorkspace(normalizeProjectPath(o.owner.path));
          takePane();
        }
        openSessionBesideRef.current?.(parentId, session, session.cwd, true);
        return;
      }
      return commit(session, () => {
        if (focusOpenSession(sessionId, o)) return;
        takePane();
        if (replaceBlankPaneWithSession(session)) return;
        const tab = newTab(session.id);
        appendTab(tab, session.cwd);
        setActiveTabId(tab.id);
        setComposerFocused(true);
      });
    },
    [
      appendTab,
      ensureOpenSession,
      focusOpenSession,
      heldSession,
      replaceBlankPaneWithSession,
      selectWorkspaceOfSession,
    ],
  );

  /** ⌘↩ on a search hit: the thread split beside the focused pane; a
   *  window with no pane to split opens it the ordinary way. */
  const onOpenSessionBeside = useCallback(
    async (sessionId: string, seq?: number, searchHost?: string) => {
      openStamps.press(sessionId);
      if (!searchHost && seq !== undefined) requestTranscriptJump(sessionId, seq);
      const mine = oneDocketEnabled() ? choose() : undefined;
      const sourceId = currentActiveTab()?.focusedId;
      const session = await ensureOpenSession(sessionId);
      if (mine !== undefined && !stillChosen(mine, null, "")) return;
      if (!session) return searchHost ? searchUnavailable() : undefined;
      if (searchHost) {
        if (session.environmentId !== searchHost || registry.statusOf(searchHost).transport !== "open") return searchUnavailable();
        if (seq !== undefined) requestTranscriptJump(sessionId, seq);
      }
      // A Work subagent never splits: it opens in its thread's chat place.
      if (!sourceId || !openSessionBesideRef.current || (session.parentId && sessionStore.metaOf(sessionId)?.scope === "work")) {
        await onSelectHistorySession(sessionId, seq);
        return;
      }
      if (searchHost) shell.closeSearchView();
      openSessionBesideRef.current(sourceId, session, session.cwd, true);
    },
    [ensureOpenSession, onSelectHistorySession],
  );

  /** A note found by search: shown on its own host when the notes view opens. */
  const onOpenNoteFromSearch = useCallback((environmentId: string, noteId: string) => {
    void notesChunk.load().then((m) => m.focusNote(environmentId, noteId));
    shell.openNotes();
  }, []);

  onSelectHistorySessionRef.current = onSelectHistorySession;

  /** A thread the server made on its own joins the workspace behind the
   *  user's work: no tab, pane or composer focus moves. */
  const openSessionInBackground = useCallback(
    async (sessionId: string) => {
      const { tabs } = workspaceTabsStore.getState();
      if (tabs.some((tab) => leafIds(tab.layout).includes(sessionId))) return;
      const session = await ensureOpenSession(sessionId);
      if (!session) return;
      // Functional updates compose with a tab the user is adding right now;
      // `applyBackgroundOpen` is a no-op once the thread has a pane.
      setSessions((prev) =>
        prev.some((entry) => entry.id === session.id) ? prev : [...prev, session],
      );
      workspaceActions.openInBackground(session, projectName(session.cwd), projectOfTab);
    },
    [ensureOpenSession, projectOfTab],
  );

  /** Land a workspace on the thread it was last on. A tab that is only a
   *  blank chat takes the thread in place; any other tab still belongs to
   *  the workspace being left, so the thread gets a tab of its own. */
  const openLanding = useCallback(
    async (sessionId: string, cwd: string, choice?: number, behind = false) => {
      const copy = choice !== undefined && workspaceByPath(workspaceStore.getSnapshot().workspaces, cwd);
      const owner = copy && threadOwner(sessionId, copy);
      const current = () => choice === undefined || (stillChosen(choice, null, "") && (!owner || owner()));
      if (!current()) return;
      if (focusOpenSession(sessionId, { behind })) return;
      // The first frame never waits: a thread the rail knows takes its tab in this task (the door's own commit).
      const held = heldSession(sessionId);
      const session = held ?? (await ensureOpenSession(sessionId));
      if (!session) return;
      // An answer that comes after he went elsewhere takes nothing: the later place wins.
      if (!current()) return;
      if (!held && normalizeProjectPath(projectStore.getState().projectCwd) !== normalizeProjectPath(cwd)) return;
      if (focusOpenSession(sessionId, { behind })) return;
      const tab = currentActiveTab();
      const lone =
        !!tab &&
        leafIds(tab.layout).length === 1 &&
        tab.editorPanes.length === 0 &&
        tab.terminalPanes.length === 0;
      if (!behind && lone && replaceBlankPaneWithSession(session)) return;
      const next = newTab(session.id);
      appendTab(next, cwd);
      setActiveTabId(next.id);
      setComposerFocused(true);
    },
    [appendTab, ensureOpenSession, focusOpenSession, heldSession, replaceBlankPaneWithSession],
  );

  // A thread the server created whole after boot — a plan's Start button or
  // a model's app_start_thread — gets a tab in its project's group without
  // taking the screen; an explicit ask (an appshot's target) comes forward.
  useEffect(
    () =>
      sessionStore.onSessionAdded((meta) => {
        void openSessionInBackground(meta.id);
      }),
    [openSessionInBackground],
  );
  useEffect(
    () =>
      sessionStore.onOpenRequested((meta) => {
        void onSelectHistorySession(meta.id);
      }),
    [onSelectHistorySession],
  );
  // A thread named by the id its host's main process knows it under, opened as a click on its row opens it (lib/trayOpen.ts):
  // a press on a master in the menu bar item (src/main/tray.ts), and a press on the Masters page.
  const onOpenHostThread = useCallback(
    (sessionId: string, hostId: string) => {
      if (oneDocketEnabled() && openHostLink(sessionId, hostId)) return;
      void openFromTray(sessionId, hostId, {
        ready: () => sessionStore.ready(),
        has: (id) => !!sessionStore.get(id),
        hostKey: (id) => sessionStore.attachedEnvironmentFor(id),
        provisional: (id, key) => void sessionStore.provisional(id, key),
        open: (id) => {
          if (oneDocketEnabled() && openHostLink(id, hostId)) return;
          return onSelectHistorySessionRef.current?.(id);
        },
      });
    },
    [],
  );
  useEffect(() => tray.onOpen(onOpenHostThread), [onOpenHostThread]);
  // A computer's Load section in Settings opens its rows' threads the same way (lib/hostThreadOpen.ts).
  useEffect(() => {
    setHostThreadOpener(onOpenHostThread);
    return () => setHostThreadOpener(null);
  }, [onOpenHostThread]);

  const onRenameHistorySession = useCallback(
    async (sessionId: string, displayTitle: string) => {
      const trimmed = displayTitle.trim();
      if (!trimmed) return;

      const open = sessionStore.getSnapshot().find(
        (session) => session.id === sessionId,
      );
      if (open) {
        setSessions((prev) =>
          prev.map((session) =>
            session.id === sessionId ? { ...session, title: trimmed } : session,
          ),
        );
      }
      await serverCommands.rename(sessionId, trimmed).catch(() => undefined);
      void refreshHistory(sidebarCwd);
    },
    [sidebarCwd],
  );

  const onArchiveHistorySession = useCallback(
    async (sessionId: string, archived: boolean) => {
      const open = sessionStore.getSnapshot().find(
        (session) => session.id === sessionId,
      );
      if (open) {
        setSessions((prev) =>
          prev.map((session) =>
            session.id === sessionId ? { ...session, archived } : session,
          ),
        );
      }
      if (archived) {
        // The chip leaves the strip; its neighbour takes selection as a click
        // on it would, so a neighbour sharing a split takes the pane's focus.
        const next = archiveNeighbour(headerStore.getState().model, sessionId);
        if (next) void onSelectHistorySession(next.id, undefined, { behind: true });
      }
      try {
        await setSessionArchived(sessionId, archived);
      } catch (err) {
        if (open) setSessions((prev) => prev.map((session) => (session.id === sessionId ? { ...session, archived: !archived } : session)));
        actionFailed(archived ? "archive it" : "restore it", sessionDisplayTitle(open?.title ?? sessionStore.metaOf(sessionId)?.title ?? "", open?.harness ?? "claude"), err);
        return;
      }
      historyStore.set((current) => {
        const existing = current.find((entry) => entry.id === sessionId);
        if (existing) {
          return current.map((entry) =>
            entry.id === sessionId ? { ...entry, archived } : entry,
          );
        }
        if (!open) return current;
        return mergeHistorySummary(current, {
          ...summaryFromSession(open),
          archived,
        });
      });
    },
    [onSelectHistorySession],
  );

  const onRestoreThread = useCallback(
    async (sessionId: string) => {
      await onArchiveHistorySession(sessionId, false);
      void onSelectHistorySession(sessionId);
    },
    [onArchiveHistorySession, onSelectHistorySession],
  );

  const onDeleteHistorySession = useCallback(
    async (sessionId: string, options?: { confirmed?: boolean }) => {
      const open = sessionStore.getSnapshot().find(
        (session) => session.id === sessionId,
      );
      const summary =
        historyStore.get().find((entry) => entry.id === sessionId) ?? open ?? null;
      const label = summary
        ? sessionDisplayTitle(summary.title, summary.harness)
        : "this session";

      if (!options?.confirmed && !(await confirmAction({ ...deleteThreadWords(label, open?.status), danger: true }))) return;
      // Everything the next screen depends on, read before the delete: the
      // host's session-removed push lands ahead of its answer, after which
      // the deleted thread's project could no longer be known.
      const before = {
        tabs: workspaceTabsStore.getState().tabs,
        sessions: sessionStore.getSnapshot(),
        activeTabId: workspaceTabsStore.getState().activeTabId,
      };
      const projectKey = open?.projectId ?? projectStore.getState().selectedProjectId ?? null;
      const neighbourId = deleteNeighbour(headerStore.getState().model, sessionId);

      if (open?.busy) {
        turnGen.current.set(
          sessionId,
          (turnGen.current.get(sessionId) ?? 0) + 1,
        );
        for (const id of sessionChildHarnesses(open)) {
          void cancelHarnessTurn(id, sessionId);
        }
      }

      const harness = open?.harness ?? summary?.harness ?? "cursor";
      if (open) {
        for (const id of sessionChildHarnesses(open)) {
          void forgetHarnessSession(id, sessionId);
        }
      } else {
        void forgetHarnessSession(harness, sessionId);
      }
      // A refusal says why and leaves everything where it was: the row the
      // person picked stays, rather than vanishing here and coming back.
      try {
        await deleteSession(sessionId);
      } catch (err) {
        actionFailed("delete it", label, err);
        return;
      }

      if (!before.tabs.some((tab) => leafIds(tab.layout).includes(sessionId))) {
        setSessions((prev) =>
          prev.filter((session) => session.id !== sessionId),
        );
        void refreshHistory(sidebarCwd);
        return;
      }

      const onScreen = before.tabs.find((tab) => tab.id === before.activeTabId);
      const plan = planThreadDelete({
        ...before,
        sessionId,
        projectKey,
        neighbourId: onScreen && leafIds(onScreen.layout).includes(sessionId) ? neighbourId : null,
        // The tab becomes the project's own remembered draft, text kept.
        createReplacement: (seed) => {
          const context = seed
            ? contextOfSession(seed, workspaceStore.getSnapshot())
            : cwdContext(summary?.cwd ?? sidebarCwd);
          const draft = resolveProjectDraft({ projectId: context.projectId ?? projectKey });
          if (!draft) return null;
          return draft.kind === "session" ? draft.session : sessionStore.get(draft.id)!;
        },
      });

      // The open sessions now, less the deleted one, plus a replacement the
      // plan made: a push that landed meanwhile keeps its view.
      const added = plan.sessions.filter((session) => !before.sessions.some((prev) => prev.id === session.id));
      setSessions((prev) => [...prev.filter((session) => session.id !== sessionId), ...added]);
      setTabs(plan.tabs);
      if (plan.activeTabId !== workspaceTabsStore.getState().activeTabId) {
        activateTab(plan.activeTabId, { behind: true });
      }
      if (plan.select) void onSelectHistorySession(plan.select, undefined, { behind: true });
      else {
        const tab = plan.tabs.find((entry) => entry.id === plan.activeTabId);
        setComposerFocused(!!tab && plan.sessions.some((session) => session.id === tab.focusedId));
      }
      void refreshHistory(sidebarCwd);
    },
    [activateTab, onSelectHistorySession, resolveProjectDraft, sidebarCwd],
  );

  const onFocusDir = useCallback(
    (dir: FocusDir) => {
      if (!activeTab) return;
      const next = neighborLeafId(activeTab.layout, activeTab.focusedId, dir);
      if (next) onFocusPane(next);
    },
    [activeTab, onFocusPane],
  );

  const onRatio = useCallback(
    (tabId: string, splitId: string, index: number, ratio: number) => {
      setTabs((prev) => setTabSplitRatio(prev, tabId, splitId, index, ratio));
    },
    [],
  );

  const onCwdChange = useCallback(
    (sessionId: string, cwd: string, computer?: string) => {
      const framed = oneDocketEnabled();
      const mine = framed ? choose() : undefined;
      const normalized = normalizeProjectPath(cwd);
      const current = sessionStore.getSnapshot().find((s) => s.id === sessionId);
      const previous = current?.cwd;
      const moved = cwdContext(normalized);
      if (mine !== undefined) {
        if (!moved.workspaceId && !moved.projectId && current && isBlankSession(current) && sessionStore.isDraft(sessionId)) {
          void registerDraftFolder(sessionId, normalized, computer, mine).then(moved => {
            if (moved === false) draftUnavailable();
            if (moved) workspaceActions.leaveGroupIfMoved(sessionId, projectName(normalized), projectOfTab);
          });
          return;
        }
        const catalog = workspaceStore.getSnapshot();
        const row = workspaceByPath(catalog.workspaces, normalized);
        const host = environmentForContext(moved);
        const wrongComputer = (computer && computer !== host) || (row && (row.environmentId !== host || !currentCopy(row, catalog)));
        if (wrongComputer || (current && !isBlankSession(current) && host !== current.environmentId && !looksLikeProject(current.cwd))) {
          void import("./components/ui/toaster").then(({ loadToast }) => loadToast()).then(toast =>
            toast.error("This folder couldn’t open on the selected computer."));
          return;
        }
      }
      // Threads stay bound to their project. Switching from the composer opens a
      // new tab instead of retargeting the conversation.
      if (
        current &&
        previous &&
        looksLikeProject(previous) &&
        !sameProjectPath(previous, normalized) &&
        !isBlankSession(current)
      ) {
        project.enterWorkspace(normalized);
        // A new thread there: his defaults for it, not this thread's model.
        const session = newDefaultSession(environmentForContext(cwdContext(normalized)), normalized, cwdContext(normalized));
        const tab = newTab(session.id);
        setSessions((prev) => [...prev, session]);
        appendTab(tab, normalized);
        setActiveTabId(tab.id);
        setComposerFocused(true);
        return;
      }
      if (framed && current && sessionStore.isDraft(sessionId) && isBlankSession(current)) {
        const to = { ...moved, environmentId: environmentForContext(moved) };
        if (!to.workspaceId || !fileWorkDraft(sessionId, to)) return draftUnavailable();
        workspaceActions.leaveGroupIfMoved(sessionId, projectName(normalized), projectOfTab);
        return;
      }
      // A blank draft moving between workspaces takes the new one's defaults.
      const fresh = current && isBlankSession(current) ? seededSession(moved, normalized) : null;
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                ...(fresh
                  ? {
                      environmentId: fresh.environmentId,
                      // His own picks move with the draft; what was only seeded takes the new workspace's defaults.
                      ...(s.modelPicked ? {} : { harness: fresh.harness, model: fresh.model, modelSettings: fresh.modelSettings }),
                      ...(s.accessPicked ? {} : { runtimeMode: fresh.runtimeMode }),
                    }
                  : {}),
                cwd: normalized,
                projectId: moved.projectId,
                workspaceId: moved.workspaceId,
                branch: undefined,
                worktreeCwd: undefined,
              }
            : s,
        ),
      );
      project.enterWorkspace(normalized);
      // The session's project just moved in place; a group only holds tabs that
      // share one project, so drop this tab out if it no longer matches.
      workspaceActions.leaveGroupIfMoved(sessionId, projectName(normalized), projectOfTab);
    },
    [appendTab, cwdContext, projectOfTab, seededSession],
  );

  /**
   * A Work draft filed elsewhere by its filing control (a project, No project, Another job): the unsent draft moves
   * whole, keeping its id, so its words, attachments and chips go with it, and its record takes the new scope's key
   * (`movedDraftKey`, lib/projectDrafts.ts). Another job's folder becomes the window's.
   */
  const onDraftFile = useCallback(
    (sessionId: string, to: DraftPlace) => {
      if (!fileWorkDraft(sessionId, to)) {
        if (oneDocketEnabled()) void import("./components/ui/toaster").then(({ loadToast }) => loadToast()).then(toast =>
          toast.error("This draft couldn’t move to the selected computer."));
        return;
      }
      workspaceActions.leaveGroupIfMoved(sessionId, projectName(to.cwd), projectOfTab);
    },
    [projectOfTab],
  );

  const onBranchChange = useCallback(
    (sessionId: string) => {
      notifyGitChanged();
      const current = sessionStore.getSnapshot().find((s) => s.id === sessionId);
      if (!current || (!current.branch && !current.worktreeCwd)) return;
      if (current.worktreeCwd && current.providerSessionId) {
        void forgetHarnessSession(current.harness, sessionId);
      }
      const next = {
        ...current,
        branch: undefined,
        worktreeCwd: undefined,
        ...(current.worktreeCwd ? { providerSessionId: undefined } : {}),
      };
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? next : s)),
      );
    },
    [],
  );

  /** A workspace row's writes: the views close, the workspace, its landing thread or draft, its saved view. */
  const enterProject = useCallback(
    (path: string, choice?: number) => {
      if (choice !== undefined) shell.closeOverlays();
      else shell.closeViews();
      const normalized = normalizeProjectPath(path);
      if (!looksLikeProject(normalized)) return;

      const activeWorkspace = workspaceTabsStore.getState().tabs.find(
        (entry) => entry.id === workspaceTabsStore.getState().activeTabId,
      );
      const current = activeWorkspace
        ? sessionStore.getSnapshot().find(
            (session) => session.id === activeWorkspace.focusedId,
          )
        : undefined;
      const currentCwd =
        current?.cwd ??
        (activeWorkspace ? focusedFileTab(activeWorkspace)?.cwd : undefined);
      const catalog = workspaceStore.getSnapshot();
      const work = workspaceByPath(catalog.workspaces, normalized);
      const pinned = choice !== undefined && work;
      const here = !pinned || (current ? ownsPane(pinned, current, catalog) : activeWorkspace && localEditor(activeWorkspace, pinned, catalog));
      if (here && project.alreadyIn(currentCwd, normalized)) return;

      // A Work workspace comes back where he left it (lib/workReturn.ts): its thread, if still there, wins the landing rule.
      const spot = work?.kind !== "work" ? {} : pinned ? returnFor(pinned) : returnOf(work.id);
      // The one landing rule, else the workspace's own draft.
      const candidates = pinned ? sessionStore.metas().filter(s => ownsPane(pinned, s, catalog)) : sessionStore.metas();
      const landing = landingOf({ workspacePath: normalized }, candidates, catalog, seenNow(), spot.thread);
      if (pinned && enterSavedView(normalized, pinned, spot, landing, openLanding)) return;
      const destination = pinned && !landing ? draftDestination(pinned, catalog) : null;
      if (destination && !canOpenDraft(destination, catalog)) return;
      project.enterWorkspace(normalized);
      if (landing) void openLanding(landing.id, normalized, choice);
      else openProjectDraft(destination ?? { cwd: normalized }, { placement: "tab" });
      // After the landing: opening its tab leaves any view.
      if (work && spot.view) openWorkView({ workspaceId: work.id, view: spot.view, ...(spot.event ? { event: spot.event } : {}) });
    },
    [openLanding, openProjectDraft],
  );

  const onSelectProject = useCallback(
    (path: string, after?: () => void, owner?: WorkEntry) => {
      // Entering a job is his latest choice, claimed at the press: an older door's wait no longer takes the window.
      const mine = choose();
      // One picture: where the place's theme differs, its whole commit lands inside the dissolve (lib/placeScheme.ts),
      // and `after` (a page's own view, workEnterPort) with it, so nothing the entry writes can land over it.
      const catalog = workspaceStore.getSnapshot();
      const selected = oneDocket && entryWorkspace(catalog, path, owner);
      if (oneDocket && owner && !selected) return;
      // The top row and rail share one commit and one exact-host Retry.
      // Keep the native path for a new folder or while the frame loads.
      if (selected && frameRail.current) return frameRail.current(selected, after);
      changePlace(placeKind(normalizeProjectPath(path), catalog), () => {
        if (oneDocket && !stillChosen(mine, null, "")) return;
        if (selected && !currentCopy(selected, workspaceStore.getSnapshot())) return;
        if (selected && registry.statusOf(selected.environmentId).transport !== "open") return;
        if (oneDocket && after) return enterWorkPage(path, after, openLanding);
        enterProject(path, oneDocket ? mine : undefined);
        after?.();
      });
    },
    [enterProject, oneDocket, openLanding],
  );

  /** Rail: the home, the chats outside every workspace. Its open tab stays
   *  put; else the one landing rule, else the home's draft. */
  const onOpenChats = useCallback(() => changeChats(oneDocket, "code", (choice) => {
    project.setProjectCwd("~");
    const state = workspaceTabsStore.getState();
    const catalog = workspaceStore.getSnapshot();
    const open = filterTabsForWorkspace(state.tabs, sessionStore.getSnapshot(), catalog, null, oneDocket);
    if (open.some((tab) => tab.id === state.activeTabId)) return;
    const landing = landingOf({ workspacePath: "~" }, sessionStore.metas(), catalog, seenNow())?.id;
    if (landing) {
      void openLanding(landing, "~", choice);
      return;
    }
    project.selectProject(null);
    openProjectDraft({ projectId: null }, { placement: "tab" });
  }), [oneDocket, openLanding, openProjectDraft]);

  /** Rail: the Work Chats, the Work threads outside every workspace (WORK_CHATS): the Chats' twin. */
  const onOpenWorkChats = useCallback(() => changeChats(oneDocket, "work", (choice) => {
    project.setProjectCwd(WORK_CHATS);
    const state = workspaceTabsStore.getState();
    const catalog = workspaceStore.getSnapshot();
    const open = filterTabsForWorkspace(state.tabs, sessionStore.getSnapshot(), catalog, WORK_CHATS, oneDocket);
    if (open.some((tab) => tab.id === state.activeTabId)) return;
    const landing = landingOf({ workspacePath: WORK_CHATS }, sessionStore.metas(), catalog, seenNow())?.id;
    if (landing) {
      void openLanding(landing, WORK_CHATS, choice);
      return;
    }
    project.selectProject(null);
    openProjectDraft({ projectId: null }, { placement: "tab" });
  }), [oneDocket, openLanding, openProjectDraft]);

  // Work's views start a thread here: a new thread's draft in the window's workspace, or in the code workspace a task's code thread names, focused (work/shell/WorkColumn.tsx).
  useEffect(() => {
    workStartPort.set((projectId, cwd, source) => {
      if (oneDocketEnabled()) choose();
      if (cwd && !sameProjectPath(cwd, projectStore.getState().projectCwd)) project.enterWorkspace(normalizeProjectPath(cwd));
      // By project, never by folder: a folder's draft would land in a local project whose cwd is the workspace's.
      return openProjectDraft({ projectId }, { placement: "tab", focus: true, takePane: true, ...(source ? { source } : {}) }).id;
    });
    return () => workStartPort.set(null);
  }, [openProjectDraft]);
  // New master from this… opens a master draft of its own (lib/successorDraft.ts) on the old master's host and in its
  // project (a Work Chats master's: its workspace and folder), titled and carrying the pick, its composer focused for his
  // kickoff line.
  useEffect(() => {
    successorDraftPort.set((draft) => {
      if (oneDocketEnabled()) choose();
      const { environmentId, projectId, scope, title, pick } = draft;
      const catalog = workspaceStore.getSnapshot();
      // A Work master in Work Chats has no project: the draft sits in its workspace and folder, as the host starts it (R1-S9).
      const where = successorPlace(draft, catalog.projects);
      if (!where) return;
      shell.closeViews();
      if (projectId) project.selectProject(projectId);
      const key = successorDraftKey(draftKeyOf({ projectId, environmentId, workspaceId: where.workspaceId ?? null, ...(scope ? { scope } : {}) }, catalog), pick.fromId);
      const record = projectDrafts.get(key);
      const marks = { draftMaster: true, draftTitle: title, draftSuccessor: pick, draftSuccessorHost: environmentId } as const;
      const plan = planSuccessorDraft({ recordId: record?.id, sent: (id) => !!sessionStore.metaOf(id), inPane: (id) => openSessionIds(workspaceTabsStore.getState().tabs).has(id) });
      if (plan === "focus") {
        setSessions((prev) => prev.map((s) => (s.id === record!.id ? { ...s, ...marks } : s)));
        const tabId = workspaceActions.focusSession(record!.id);
        if (tabId) activateTab(tabId);
        setComposerFocused(true);
        return;
      }
      const base = plan === "rebuild" ? sessionFromDraft(record!, null) : newDefaultSession(environmentId, where.cwd, { projectId, workspaceId: where.workspaceId ?? null, threadType: "chat", threadRules: null, ...(scope ? { scope } : {}) });
      const session: Session = { ...base, threadType: "chat", ...marks };
      projectDrafts.put(key, plan === "seed" ? { ...draftPicks(session), segments: [], attachments: [] } : draftPicks(session));
      setSessions((prev) => [...prev.filter((s) => s.id !== session.id), session]);
      const next = newTab(session.id);
      appendTab(next, session.cwd);
      setActiveTabId(next.id);
      setComposerFocused(true);
    });
    return () => successorDraftPort.set(null);
  }, [activateTab, appendTab]);
  // A page of Work's enters a workspace here, as a press on its rail row does (work/today/open.ts `goTo`).
  useEffect(() => {
    workEnterPort.set(onSelectProject);
    return () => workEnterPort.set(null);
  }, [onSelectProject]);
  // Work's views open a thread here: a routine's run, the thread that set a watch (work/routines).
  const openWorkThread = useCallback((sessionId: string, failed?: () => void) => {
    // The history opener claims his choice at the press (a pending Files open yields to it) and clears a Work view or
    // a page over the threads only when the thread takes the pane, so the thread under them is never uncovered, and
    // marked read, while this one loads.
    const open = onSelectHistorySessionRef.current;
    if (oneDocketEnabled() && open) {
      const choice = choose();
      const before = workViewNow();
      const current = () => stillChosen(choice, before, before?.workspaceId ?? "");
      const owner = sessionStore.metaOf(sessionId) || sessionStore.get(sessionId) ? threadOwner(sessionId) : null;
      const refuse = () => {
        if (!current()) return;
        failed?.();
        void import("./components/ui/toaster").then(({ loadToast }) => loadToast()).then(toast =>
          toast.error("This thread couldn’t open on the selected computer."));
      };
      return import("./oneDocket/switch/workPane").then(({ openWorkLink }) => {
        if (owner && !owner()) return refuse();
        return openWorkLink(sessionId, open, refuse, choice, current);
      }, refuse);
    }
    return open?.(sessionId) ?? Promise.resolve();
  }, []);
  useEffect(() => {
    workOpenPort.set(openWorkThread);
    return () => workOpenPort.set(null);
  }, [openWorkThread]);

  useEffect(() => listenForReveal(
    (token) => prepareRevealReads(window, token),
    (token, navigation) => {
      const finish = beginRevealNavigation(window, token);
      void import("./lib/revealPort")
        .then(({ revealInWindow }) => revealInWindow(navigation, openWorkThread))
        .then(() => finish(), (err: unknown) => {
          finish(false);
          return Promise.all([import("./components/ui/toaster").then(({ loadToast }) => loadToast()), import("./lib/threadActionFailure")]).then(([toast, { failureReason }]) => {
            toast.error("Couldn't open it", { description: failureReason(err) || undefined });
          });
        })
        .catch((err: unknown) => console.warn("[reveal]", err));
    },
    cancelRevealReads,
  ), [openWorkThread]);

  const newWorkspacePath = useShell((s) => s.newWorkspacePath);
  const newWorkspaceEnvironmentId = useShell((s) => s.newWorkspaceEnvironmentId);
  /** Another host's folders, being browsed for a workspace there. */
  /** A folder browsed on another host (or at /ui), and where the pick goes. */
  const [remoteFolderPick, setRemoteFolderPick] = useState<{ environmentId: string; title?: string; onPick: (path: string) => void } | null>(null);
  const adoptFolder = useCallback(
    (path: string, environmentId: string) => {
      // A folder the catalog knows just comes forward; a new one gets the
      // New Workspace dialog (turn pass) before it joins.
      const known = workspaceStore.workspaces.find((w) => w.environmentId === environmentId && sameProjectPath(w.path, path));
      if (known && oneDocketEnabled() && frameRail.current) return frameRail.current(known);
      if (known) onSelectProject(known.path);
      else shell.setNewWorkspacePath(path, environmentId === registry.primaryEnvironmentId ? null : environmentId);
    },
    [onSelectProject],
  );
  /** The folder dialog: this machine's native one, else another machine's
   *  (or, at /ui, the page's own host's) folders browsed over its link. */
  const chooseFolder = useCallback(
    async (environmentId: string | undefined, onPick: (path: string, environmentId: string) => void, title?: string) => {
      const remote = folderPickOn(environmentId, registry.primaryEnvironmentId, isWebMode());
      if (remote) {
        setRemoteFolderPick({ environmentId: remote, title, onPick: (path) => onPick(path, remote) });
        return;
      }
      const path = await pickFolder(title);
      if (path) onPick(path, registry.primaryEnvironmentId);
    },
    [],
  );
  /** Open Project's picker, or Add workspace's under that title. */
  const pickProject = useCallback(
    (environmentId?: string, title?: string) => {
      const mine = oneDocketEnabled() ? choose() : undefined;
      const host = projectPickerHost(environmentId, activeEnvironmentId, mine !== undefined);
      void chooseFolder(host, (path, computer) => {
        if (mine !== undefined && !stillChosen(mine, null, "")) return;
        if (mine !== undefined && registry.statusOf(computer).transport !== "open")
          return searchUnavailable("This computer disconnected. Reconnect and choose the folder again.");
        adoptFolder(path, computer);
      }, title);
    },
    [activeEnvironmentId, adoptFolder, chooseFolder],
  );
  /** Add workspace here… on a computer's menu in the Computers place: the rail's own "Add workspace" on that computer. */
  const onAddWorkspaceOn = useCallback((environmentId: string) => pickProject(environmentId, ADD_WORKSPACE), [pickProject]);
  /** A draft's "Choose folder…": the picked folder becomes its project, as a recent one would. */
  const onChooseFolder = useCallback(
    (sessionId: string) => {
      const mine = oneDocketEnabled() ? choose() : undefined;
      void chooseFolder(sessionStore.environmentOf(sessionId), (path, computer) => {
        if (mine === undefined || stillChosen(mine, null, "")) onCwdChange(sessionId, path, computer);
      }, "Choose folder");
    },
    [chooseFolder, onCwdChange],
  );
  const onChooseProjectFolder = useCallback(
    () => {
      const mine = oneDocketEnabled() ? choose() : undefined;
      void chooseFolder(undefined, (path, computer) => {
        if (mine !== undefined) {
          if (!stillChosen(mine, null, "")) return;
          const selected = workspaceByPath(workspaceStore.workspaces, path);
          if (selected && selected.environmentId !== computer) return;
        }
        onSelectProject(path);
      }, "Choose folder");
    },
    [chooseFolder, onSelectProject],
  );

  const removeLocally = useCallback(
    (normalized: string, options: { purgeData: boolean }) => {
      const wasCurrent = sameProjectPath(projectStore.getState().projectCwd, normalized);
      const remaining = options.purgeData
        ? forgetProject(normalized)
        : archiveProject(normalized);
      project.setRecents(remaining);

      const tabs = workspaceTabsStore.getState().tabs;
      const sessions = sessionStore.getSnapshot();
      const rebased = rebaseToWorkspace(sessions, workspaceStore.getSnapshot());
      const projectTabs = filterTabsForProject(tabs, rebased, normalized);
      const projectTabIds = new Set(projectTabs.map((tab) => tab.id));
      const projectSessions = sessions.filter((_, index) =>
        sameProjectPath(rebased[index].cwd, normalized),
      );
      const projectSessionIds = new Set(
        projectSessions.map((session) => session.id),
      );

      if (options.purgeData) {
        for (const session of projectSessions) {
          if (session.busy) {
            turnGen.current.set(
              session.id,
              (turnGen.current.get(session.id) ?? 0) + 1,
            );
            for (const id of sessionChildHarnesses(session)) {
              void cancelHarnessTurn(id, session.id);
            }
          }
          for (const id of sessionChildHarnesses(session)) {
            void forgetHarnessSession(id, session.id);
          }
        }
        void removeProjectData(normalized);
      } else {
        for (const session of projectSessions) {
          if (session.busy) continue;
          for (const id of sessionChildHarnesses(session)) {
            void forgetHarnessSession(id, session.id);
          }
        }
      }

      let nextTabs = tabs.filter((tab) => !projectTabIds.has(tab.id));
      let nextSessions = sessions.filter((session) => {
        if (!projectSessionIds.has(session.id)) return true;
        return !options.purgeData && session.busy;
      });
      let nextActiveTabId = workspaceTabsStore.getState().activeTabId;

      if (nextTabs.length === 0) {
        // The empty window opens a loose chat on this machine.
        const session = newDefaultSession(registry.primary().environmentId, "~");
        const tab = newTab(session.id);
        nextSessions = [...nextSessions, session];
        nextTabs = [tab];
        nextActiveTabId = tab.id;
      } else if (projectTabIds.has(nextActiveTabId)) {
        nextActiveTabId = nextTabs[0]?.id ?? nextActiveTabId;
      }

      setSessions(nextSessions);
      setTabs(nextTabs);
      if (nextActiveTabId !== activeTabId) {
        setActiveTabId(nextActiveTabId);
      }
      editors.forgetFiles(
        projectTabs.flatMap((tab) =>
          [...tab.editorPanes, ...(tab.terminalPanes ?? [])].flatMap((pane) =>
            pane.files.map((file) => file.id),
          ),
        ),
      );
      terminals.removeProject(normalized);

      if (wasCurrent) {
        const next = remaining.find((item) => looksLikeProject(item.path));
        if (next) {
          onSelectProject(next.path);
          // It stays put when the focused thread already sits there.
          project.setProjectCwd(next.path);
        } else {
          project.setProjectCwd("~");
          setComposerFocused(true);
        }
      }
    },
    [activeTabId, onSelectProject],
  );

  const onRemoveProject = useCallback(
    (path: string, options: { purgeData: boolean }): Promise<void> | void => {
      const normalized = normalizeProjectPath(path);
      // Removing asks the host first: its refusal is the confirm's red line, and nothing here is gone yet.
      const removed = options.purgeData ? workspaceByPath(workspaceStore.getSnapshot().workspaces, normalized) : undefined;
      if (removed) return deleteWorkspace(removed.id).then(() => removeLocally(normalized, options));
      removeLocally(normalized, options);
    },
    [removeLocally],
  );

  const onRestoreProject = useCallback(
    (path: string) => {
      project.setRecents(rememberProject(path));
      onSelectProject(path);
    },
    [onSelectProject],
  );

  const onFileMoved = useCallback((from: string, to: string) => {
    invalidateProjectFiles();
    setTabs((prev) =>
      prev.map((tab) => {
        return {
          ...tab,
          editorPanes: tab.editorPanes.map((pane) => ({
            ...pane,
            files: pane.files.map((file) =>
              isFilesystemTab(file)
                ? { ...file, path: rebasePath(file.path, from, to) }
                : file,
            ),
          })),
        };
      }),
    );
  }, []);

  const onFileDeleted = useCallback((path: string) => {
    invalidateProjectFiles();
    const dropped = new Set<string>();
    for (const tab of workspaceTabsStore.getState().tabs) {
      for (const pane of tab.editorPanes) {
        for (const file of pane.files) {
          if (isFilesystemTab(file) && isEqualOrInside(file.path, path)) {
            dropped.add(file.id);
          }
        }
      }
    }
    setTabs((prev) =>
      prev.map((tab) =>
        dropOpenFiles(tab, (filePath) => isEqualOrInside(filePath, path)),
      ),
    );
    if (dropped.size === 0) return;
    editors.forgetFiles(dropped);
  }, []);

  const onOpenFile = useCallback<OpenFileFn>(
    (path, navigation, options) => void openWindowFile(path, navigation, options, "open"),
    [],
  );

  // A copy another of his computers asked this one to open (`ui.open`, lane N6): a file of this computer, in the app's own viewer.
  useEffect(
    () => tray.onOpenFile((path) => onOpenFile(path, undefined, { environmentId: registry.primaryEnvironmentId })),
    [onOpenFile],
  );

  /** ⌘↩ on a search hit: the file in a new editor pane beside the focused one. */
  const onOpenFileBeside = useCallback<OpenFileFn>(
    (path, navigation, options) => void openWindowFile(path, navigation, options, "beside"),
    [],
  );
  // A chat docked beside a file in Files: a draft of the workspace, placed nowhere and recorded nowhere (work/files/dockThread.ts).
  useEffect(() => {
    workDockPort.set({
      draft: (workspace, id) => ({ ...seededSession({ projectId: null, workspaceId: workspace.id, cwd: workspace.path }, workspace.path), environmentId: workspace.environmentId, ...(id ? { id } : {}) }),
      // With no pane selected, keep Files up until the editor takes its place.
      openFile: (...args) => {
        if (workspaceTabsStore.getState().activeTabId) openWorkView(null);
        onOpenFile(...args);
      },
      openDiff: (path) => {
        if (!path || workspaceTabsStore.getState().activeTabId) openWorkView(null);
        onOpenDiff(path);
      },
    });
    return () => workDockPort.set(null);
  }, [seededSession, onOpenFile, onOpenDiff]);

  const onFileDirtyChange = editors.setFileDirty;

  const onFileErrorCountChange = editors.setFileErrorCount;

  const onModelChange = useCallback(
    (sessionId: string, harness: HarnessId, model: string) => {
      const current = sessionStore.getSnapshot().find((s) => s.id === sessionId);
      if (!current) return;
      if (isPreparingHandoff(current)) return;
      const resolved = resolveModel(harness, model);
      if (current.modelSettings) {
        saveLastModelSettings(current.modelSettings, "fill");
      }
      const modelSettings = preferredModelSettings(
        resolved,
        current.modelSettings,
      );
      const plan = planComposerSwitch(current, harness);
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          // On an unsent draft it is his pick, which the first send carries (commands.ts `modelParams`).
          const next = { ...withHarnessChoice(s, harness, resolved.id, modelSettings), modelPicked: true as const };
          if (plan.kind === "arm") {
            return { ...next, pendingSwitch: plan.pending };
          }
          if (plan.kind === "revert") {
            return {
              ...next,
              pendingSwitch: undefined,
              ...(plan.restoreProviderSessionId
                ? { providerSessionId: plan.restoreProviderSessionId }
                : { providerSessionId: undefined }),
            };
          }
          if (plan.kind === "empty") {
            return { ...next, pendingSwitch: undefined };
          }
          return next;
        }),
      );
    },
    [],
  );

  const onModelSettingsChange = useCallback(
    (sessionId: string, modelSettings: Record<string, string>) => {
      saveLastModelSettings(modelSettings);
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, modelSettings, modelPicked: true } : s)),
      );
    },
    [],
  );

  const onRuntimeModeChange = useCallback(
    (sessionId: string, runtimeMode: RuntimeMode) => {
      setSessions((prev) =>
        // On an unsent draft it is his pick, which the first send carries (lib/session.ts `accessParams`).
        prev.map((s) => (s.id === sessionId ? { ...s, runtimeMode, accessPicked: true } : s)),
      );
      void serverCommands.permission(sessionId, runtimeMode).catch(() => undefined);
    },
    [],
  );

  /** The empty session's type picker. A draft becomes a real thread of that
   *  type at once, so its rules and tune have somewhere to live. */
  const onThreadTypeChange = useCallback((sessionId: string, threadType: ThreadType) => {
    const session = sessionStore.getSnapshot().find((s) => s.id === sessionId);
    if (!session) {
      // A thread with no open pane (the header's thread menu): the host retypes it.
      if (sessionStore.metaOf(sessionId)) void serverCommands.retype(sessionId, threadType).catch(() => undefined);
      return;
    }
    // An untouched draft switched to research moves to claude, where
    // research runs (the next send carries the provider to the server).
    const resolved =
      threadType === "research" && session.harness !== "claude" && session.blocks.length === 0
        ? resolveModel("claude")
        : null;
    const patch = (s: Session): Session => {
      // A draft's per-run options are its type's: they do not follow it to another type (a research draft's rules never ride a chat).
      const next = { ...s, threadType, ...(sessionStore.metaOf(sessionId) || !s.threadRules || s.threadType === threadType ? {} : { threadRules: null }) };
      return resolved
        ? withHarnessChoice(next, "claude", resolved.id, preferredModelSettings(resolved, s.modelSettings))
        : next;
    };
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? patch(s) : s)));
    // A draft keeps its type locally: the first send's create carries it.
    if (sessionStore.metaOf(sessionId)) void serverCommands.retype(sessionId, threadType).catch(() => undefined);
  }, []);

  const onSubmit = useCallback(
    (
      sessionId: string,
      text: string,
      attachments: Attachment[] = [],
      options?: {
        secondOpinion?: SecondOpinionMeta;
        newPass?: boolean;
        intent?: ComposerIntent;
        /** A master's Also send to: the other masters these words also go to. */
        alsoTo?: string[];
      },
    ) => {
      // A reason tells the composer nothing took the message, so it keeps his words and says why.
      const current = sessionStore.openForSend(sessionId);
      if (!current) return "this chat is closed in this window";
      if (options?.intent === "pause") {
        void serverCommands.pause(sessionId).catch(() => undefined);
        return;
      }
      const noteCard = current.noteCard;
      const handoffCard = current.handoffCard;
      if (
        !text.trim() &&
        attachments.length === 0 &&
        !noteCard &&
        !handoffCard
      ) {
        return;
      }
      if (isPreparingHandoff(current)) return;
      // Return a reason before the composer or its native record is cleared.
      const first = oneDocketEnabled() && sessionStore.isDraft(sessionId);
      if (first) {
        const reason = draftRefusal(current, workspaceStore.getSnapshot());
        if (reason) {
          chipPort.get()?.settleSend?.(sessionId, false);
          return reason;
        }
      }
      // A master's Also send to: the same words to each picked master, as his own message there (lib/alsoSend.ts).
      if (options?.alsoTo?.length) {
        const { alsoTo } = options;
        void talkChunk.load().then((talk) => talk.alsoSendTold(alsoTo, text), () => undefined);
      }
      const draftKey = projectDrafts.keyOfDraft(sessionId);
      if (first && draftKey) {
        projectDrafts.holdSend(draftKey, chipPort.get()?.submittedText?.(sessionId) ?? text, attachments);
      } else if (draftKey) projectDrafts.clear(draftKey);
      let stopWaiting: (() => void) | undefined;
      const settleFirst = () => {
        if (!stopWaiting) return;
        stopWaiting();
        stopWaiting = undefined;
        const created = !!sessionStore.metaOf(sessionId);
        const refused = projectDrafts.settleSend(sessionId, created);
        chipPort.get()?.settleSend?.(sessionId, created);
        if (refused) restoreRefusedDraft(sessionId, refused);
      };
      // The turn can keep streaming long after the host has accepted the draft.
      if (first) stopWaiting = sessionStore.onMetaChange(() => {
        if (sessionStore.metaOf(sessionId)) settleFirst();
      });
      const workCwd = sessionWorkCwd(current);
      const harnessText = composeNoteMessage(noteCard, text);

      const pendingSwitch =
        current.pendingSwitch && current.pendingSwitch.from !== current.harness
          ? current.pendingSwitch
          : null;

      // Mid-turn (or paused): the composer said whether this waits its turn
      // or goes into the running one; an answer to his open card goes in as a
      // steer (the host answers the card with it). Programmatic callers steer, as before.
      const paused = current.status === "paused";
      const midTurn = (current.busy || paused) && !pendingSwitch;
      // Compact, then send (⌥⏎): the command and then his message, both
      // through the queue (the host starts the command on a settled thread),
      // so the message is always the turn after the compaction. A pending
      // harness switch takes the plain send path.
      const compactFirst = options?.intent === "compact" && !pendingSwitch;
      if ((midTurn && (options?.intent === "queue" || paused)) || compactFirst) {
        void (async () => {
          try {
            const prepared = await prepareAttachments(current.environmentId, attachments);
            const prompt = await preparePrompt(current.environmentId, harnessText);
            const derived = await deriveMentionAttachments(text, workCwd);
            if (compactFirst) await serverCommands.queueAdd(sessionId, COMPACT_COMMAND, [], serverCommands.runSettingsFor(current));
            await serverCommands.queueAdd(
              sessionId,
              prompt,
              [...(await serverCommands.toServerAttachments(current.environmentId, prepared, sessionId)), ...derived],
              serverCommands.runSettingsFor(current),
            );
          } catch (error: unknown) {
            noteSystem(sessionId, notSentWords(error, registry.environment(current.environmentId)?.name));
          } finally { settleFirst(); }
        })();
        return;
      }
      if (midTurn) {
        const visible = displayAttachments(attachments);
        const cards = userTurnCards(noteCard);
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  inboxCard: undefined,
                  noteCard: undefined,
                  handoffCard: undefined,
                }
              : s,
          ),
        );
        void (async () => {
          try {
            const prepared = await prepareAttachments(current.environmentId, attachments);
            const prompt = await preparePrompt(current.environmentId, harnessText);
            const derived = await deriveMentionAttachments(text, workCwd);
            await serverCommands.steer(
              sessionStore.get(sessionId) ?? current,
              prompt,
              prepared,
              { ...cards, attachments: derived },
              { text, attachments: visible },
            );
          } catch (error: unknown) {
            noteSystem(sessionId, notSentWords(error, registry.environment(current.environmentId)?.name));
          } finally { settleFirst(); }
        })();
        return;
      }

      const gen = (turnGen.current.get(sessionId) ?? 0) + 1;
      turnGen.current.set(sessionId, gen);
      const isFirstTurn = current.blocks.length === 0;
      const placeholderTitle = canReplaceSessionTitle(
        current.title,
        current.harness,
        HARNESS_LABEL[current.harness],
      );
      const titleSeed =
        isFirstTurn && !current.inboxCard && !current.noteCard && placeholderTitle
          ? titleFromPrompt(text, current.harness, attachments)
          : current.title;
      const visible = displayAttachments(attachments);
      const card =
        options?.secondOpinion ??
        (handoffCard ? handoffTurnCard(handoffCard) : undefined);
      const visibleText =
        card?.kind === "handoff" ? text : card ? SECOND_OPINION_TITLE : text;
      const cards = options?.newPass
        ? { ...userTurnCards(noteCard, card), newPass: true }
        : userTurnCards(noteCard, card);
      const live = isLiveHarness(current.harness);

      if (pendingSwitch && current.busy) {
        void cancelHarnessTurn(pendingSwitch.from, sessionId);
      }

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          const titled = isFirstTurn ? titleSeed : s.title;
          const next = {
            ...s,
            inboxCard: undefined,
            noteCard: undefined,
            handoffCard: undefined,
          };
          if (!live) {
            return {
              ...next,
              title: titled,
              pendingSwitch: undefined,
              busy: false,
              blocks: [
                ...next.blocks,
                {
                  id: crypto.randomUUID(),
                  role: "user",
                  text: visibleText,
                  ...(visible.length > 0 ? { attachments: visible } : {}),
                  ...cards,
                },
                {
                  id: crypto.randomUUID(),
                  role: "system",
                  text: `${next.harness} is not connected yet — install and sign in to that provider, then retry.`,
                },
              ],
            };
          }
          if (pendingSwitch) {
            const sealed = stopStreaming({
              ...next,
              title: titled,
              pendingSwitch: undefined,
            });
            return appendPreparingHandoff(sealed, pendingSwitch.from, next.harness);
          }
          return { ...next, title: titled };
        }),
      );

      if (!live) return settleFirst();

      void (async () => {
        // A split-pane handoff brings its brief along; a harness switch is
        // the server's own transcript handoff — the send carries the new
        // provider and only the divider shows here.
        const wrap = handoffCard
          ? { from: handoffCard.from, text: handoffCard.brief }
          : null;
        if (pendingSwitch) {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sessionId && isPreparingHandoff(s)
                ? completeHandoff(s, buildDeterministicHandoff(s, text))
                : s,
            ),
          );
        }

        try {
          const prepared = await prepareAttachments(current.environmentId, attachments);
          const prompt = await preparePrompt(current.environmentId, harnessText);
          const derived = await deriveMentionAttachments(text, workCwd);
          const ready = sessionStore.get(sessionId) ?? current;
          if (first && (ready.environmentId !== current.environmentId || ready.workspaceId !== current.workspaceId ||
              ready.projectId !== current.projectId)) throw new Error(DRAFT_OWNER_CHANGED);
          await serverCommands.send(
            ready,
            wrap
              ? wrapHandoffPrompt(wrap.text, wrap.from, prompt.trim() || CONTINUE_PROMPT)
              : prompt,
            prepared,
            { ...cards, attachments: derived },
            { text: visibleText, attachments: visible },
            first,
          );
          if (turnGen.current.get(sessionId) !== gen) return;
          if (wrap) {
            setSessions((prev) =>
              prev.map((s) => (s.id === sessionId ? consumeHandoff(s) : s)),
            );
          }
        } catch (error: unknown) {
          if (turnGen.current.get(sessionId) !== gen) return;
          noteSystem(sessionId, notSentWords(error, registry.environment(current.environmentId)?.name));
        } finally {
          settleFirst();
          if (turnGen.current.get(sessionId) !== gen) return;
          setSessions((prev) =>
            prev.map((s) => (s.id === sessionId ? stopStreaming(s) : s)),
          );
          playCue("turnFinished");
          if (onScreen(sessionId, workCwd)) {
            notifyGitChanged(workCwd);
            nudgeWorkspace(workCwd);
          }
          nudgeWatchedFiles();
          window.setTimeout(() => nudgeWatchedFiles(), 150);
        }
      })();
    },
    [noteSystem],
  );

  const openSessionBeside = useCallback(
    (sourceId: string, session: Session, cwd: string, focusComposer = false) => {
      const current = sessionStore.getSnapshot();
      if (!current.some((entry) => entry.id === session.id)) {
        setSessions([...current, session]);
      }

      if (!workspaceActions.splitBeside(sourceId, session.id)) {
        const nextTab = newTab(session.id);
        appendTab(nextTab, cwd);
        setActiveTabId(nextTab.id);
      }

      if (oneDocketEnabled()) project.followSession(session);
      setProjectTerminalFocused(false);
      setComposerFocused(focusComposer);
    },
    [appendTab],
  );
  openSessionBesideRef.current = openSessionBeside;

  const onSecondOpinion = useCallback(
    (sourceId: string, harness: HarnessId, turn: Block[], model: string) => {
      const source = sessionStore.getSnapshot().find(
        (session) => session.id === sourceId,
      );
      if (!source) return;
      const cwd = sessionWorkCwd(source);
      const from = harnessForTurn(source.blocks, turn, source.harness);
      const userRequest = turnUserRequest(turn);
      const files = turnEditedFiles(turn, cwd);
      const prompt = buildSecondOpinionPrompt({
        from,
        userRequest,
        report: turnReport(turn),
        files,
      });
      const session = {
        ...newSession(
          source.environmentId,
          harness,
          cwd,
          model,
          undefined,
          contextOfSession(source, workspaceStore.getSnapshot()),
        ),
        title: formatSessionTitle(harness, SECOND_OPINION_TITLE),
        // The harness and model he chose for it.
        modelPicked: true as const,
      };
      openSessionBeside(sourceId, session, cwd);
      onSubmit(session.id, prompt, [], {
        secondOpinion: buildSecondOpinionCard({
          from,
          to: harness,
          userRequest,
          files,
        }),
      });
    },
    [onSubmit, openSessionBeside],
  );

  const onHandoff = useCallback(
    (sourceId: string, harness: HarnessId, turn: Block[], model: string) => {
      const source = sessionStore.getSnapshot().find(
        (session) => session.id === sourceId,
      );
      if (!source) return;
      const cwd = sessionWorkCwd(source);
      const from = harnessForTurn(source.blocks, turn, source.harness);
      const sliced = sessionThroughTurn(source, turn);
      const userRequest = turnUserRequest(turn);
      const files = turnEditedFiles(sliced.blocks, cwd);
      const display = sessionDisplayTitle(source.title, source.harness);
      const session = {
        ...newSession(
          source.environmentId,
          harness,
          cwd,
          model,
          undefined,
          contextOfSession(source, workspaceStore.getSnapshot()),
        ),
        title: formatSessionTitle(
          harness,
          display === UNTITLED_THREAD ? HANDOFF_TITLE : display,
        ),
        // The harness and model he chose for it.
        modelPicked: true as const,
        handoffCard: buildHandoffComposerCard({
          from,
          to: harness,
          brief: buildDeterministicHandoff(sliced),
          userRequest,
          files,
        }),
      };
      openSessionBeside(sourceId, session, cwd, true);
    },
    [openSessionBeside],
  );

  // Sessions whose last turn was interrupted resume on their own once the
  // harness is back. Keyed off the store so App does not render per push.
  useEffect(() => {
    let lastKey = "";
    let timer: number | undefined;
    const check = () => {
      const key = sessionStore
        .getSnapshot()
        .filter((session) => canAutoContinue(session) && isLiveHarness(session.harness))
        .map((session) => session.id)
        .join("\n");
      if (key === lastKey) return;
      lastKey = key;
      window.clearTimeout(timer);
      if (!key) return;
      const ids = key.split("\n");
      // Delay past React StrictMode's dev remount so Continue is not claimed
      // against a discarded tree (sessionStorage also survives Vite reloads).
      timer = window.setTimeout(() => {
        for (const id of ids) {
          const session = sessionStore.get(id);
          if (!session || !canAutoContinue(session) || !isLiveHarness(session.harness)) continue;
          onSubmit(id, CONTINUE_PROMPT);
        }
      }, 0);
    };
    check();
    const off = sessionStore.subscribe(check);
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [onSubmit]);

  const onStop = useCallback(
    (sessionId: string) => {
      // By id, not among the open tabs: a Work subagent in its thread's chat place has no tab of its own.
      const session = sessionStore.get(sessionId);
      turnGen.current.set(sessionId, (turnGen.current.get(sessionId) ?? 0) + 1);
      // The requests settle what the Stop control shows: it spins until they do.
      const cancels = session ? sessionChildHarnesses(session).map((id) => cancelHarnessTurn(id, sessionId)) : [];
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          const stopped = stopStreaming(s);
          return isPreparingHandoff(stopped)
            ? completeHandoff(stopped, buildDeterministicHandoff(stopped))
            : stopped;
        }),
      );
      if (session) {
        const cwd = sessionWorkCwd(session);
        if (onScreen(session.id, cwd)) {
          nudgeWorkspace(cwd);
          notifyGitChanged(cwd);
        }
        nudgeWatchedFiles();
        window.setTimeout(() => nudgeWatchedFiles(), 150);
      }
      return Promise.allSettled(cancels).then(() => undefined);
    },
    [],
  );

  const onApproval = useCallback(
    (sessionId: string, requestId: string | number, decision: ApprovalDecision) => {
      // By id: a subagent's card in its thread's chat place answers for a thread with no tab.
      const session = sessionStore.get(sessionId);
      if (!session) return;
      return respondHarnessApproval(session.harness, sessionId, requestId, decision);
    },
    [],
  );

  const onOpenApprovalSession = useCallback(
    (sessionId: string) => {
      choose();
      bringThreadForward(sessionId);
      if (!focusOpenSession(sessionId)) {
        void onSelectHistorySession(sessionId);
      }
    },
    [focusOpenSession, onSelectHistorySession],
  );

  const onSelectLiveAgent = useCallback(
    (sessionId: string) => {
      shell.closeViews();
      onOpenApprovalSession(sessionId);
    },
    [onOpenApprovalSession],
  );

  const onHeaderNew = useCallback(() => {
    if (draftWorkspace !== undefined) { onNew(); return; }
    if (oneDocketEnabled()) choose();
    shell.closeViews();
    // The project's one draft, at once: a chat when new, and as he left it
    // when he had set it (its type, its Master pick, its options). He picks
    // a type in the draft itself. Nothing reaches the host before the first
    // send, whose create carries the type.
    openProjectDraft({}, { placement: "tab", focus: true });
  }, [openProjectDraft, draftWorkspace, onNew]);
  const onHeaderSetRules = useCallback((sessionId: string, threadRules: ThreadRules | null) => {
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, threadRules } : s)));
    void serverCommands.setThreadRules(sessionId, threadRules).catch(() => undefined);
  }, []);
  const onHeaderDelete = useCallback(
    (sessionId: string) => void onDeleteHistorySession(sessionId, { confirmed: true }),
    [onDeleteHistorySession],
  );
  // A draft has nothing on the server to keep: archiving it discards the tab.
  const onHeaderArchive = useCallback(
    (sessionId: string) => {
      const draft = headerStore.getState().chipThreads.find((t) => t.id === sessionId)?.draft;
      if (draft) onHeaderDelete(sessionId);
      else void onArchiveHistorySession(sessionId, true);
    },
    [onArchiveHistorySession, onHeaderDelete],
  );
  const headerEvents = useMemo<HeaderEvents>(
    () => ({
      onSelect: onSelectHistorySession,
      onRename: onRenameHistorySession,
      onArchive: onHeaderArchive,
      onDelete: onHeaderDelete,
      onSetRules: onHeaderSetRules,
      onRestore: onRestoreThread,
      onNew: onHeaderNew,
      onPauseAll: serverCommands.pauseAllWhereMay,
      onToggleRail: () => {
        const id = rightPanel.focused();
        if (id) rightPanel.toggle(id);
      },
      onSetType: onThreadTypeChange,
    }),
    [
      onThreadTypeChange,
      onSelectHistorySession,
      onRenameHistorySession,
      onHeaderArchive,
      onHeaderDelete,
      onHeaderSetRules,
      onRestoreThread,
      onHeaderNew,
    ],
  );
  const onToggleSidebar = shell.toggleProjectRail;
  const onGoToFile = shell.openFilePicker;
  const onGoToSymbol = shell.openSymbolPicker;

  // ⌘T: the type hierarchy at the caret of a focused Monaco editor; with no
  // editor focused it falls back to the symbol picker.
  const onShowHierarchy = useCallback(() => {
    if (!document.activeElement?.closest(".monaco-editor")) {
      onGoToSymbol();
      return;
    }
    void (async () => {
      const { focusedEditor } = await import("./surfaces/monaco/keys");
      const editor = focusedEditor();
      if (!editor) return onGoToSymbol();
      const { showHierarchy } = await import("./surfaces/monaco/lsp/providers");
      await showHierarchy(editor, "types");
    })();
  }, [onGoToSymbol]);

  // ⌘S saves what holds the focus alone: a code editor's buffer, or a Work file's edits (lib/saveKey.ts).
  const onSaveAll = useCallback(() => {
    void saveFocused();
  }, []);

  const onFindInProject = shell.openFilesSearch;
  const onOpenSearch = shell.openSearchView;
  const onLeaveSearch = shell.closeSearchView;
  const onOpenInbox = shell.openInbox;
  const onLeaveInbox = shell.closeInbox;
  const onOpenOutbox = shell.openOutbox;
  const onOpenNotes = shell.openNotes;
  const onLeaveNotes = shell.closeNotes;
  // The Aliax pages read window.aliax, which only the desktop window has.
  const onOpenAccountsPage = isWebMode() ? undefined : shell.openAccountsPage;
  const onLeaveAccountsPage = shell.closeAccountsPage;
  const onOpenSettings = useCallback(() => shell.openSettings(), []);

  // The editor chunk asks for a docked debug pane (⌃D) and for the
  // Settings Editor section (the EULA gate) through window events.
  useEffect(() => {
    const onDebug = (event: Event) => {
      const { cwd, path } = (event as CustomEvent<{ cwd: string; path: string }>).detail;
      const tabId = workspaceTabsStore.getState().activeTabId;
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === tabId ? openDebugTab(tab, newDebugFile(cwd, path)) : tab,
        ),
      );
    };
    const onSettings = (event: Event) => {
      const section = (event as CustomEvent<string>).detail;
      shell.openSettings(isSettingsSectionId(section) ? section : undefined);
    };
    window.addEventListener(OPEN_DEBUG_EVENT, onDebug);
    window.addEventListener(OPEN_SETTINGS_EVENT, onSettings);
    return () => {
      window.removeEventListener(OPEN_DEBUG_EVENT, onDebug);
      window.removeEventListener(OPEN_SETTINGS_EVENT, onSettings);
    };
  }, []);

  const onOpenArchivedSession = useCallback(
    (sessionId: string) => {
      shell.closeSettings();
      void onSelectHistorySession(sessionId);
    },
    [onSelectHistorySession],
  );

  const onRailBack = onVisitBack;
  const onRailForward = onVisitForward;

  const openFilePaths = useMemo(() => {
    const paths: string[] = [];
    const seen = new Set<string>();
    for (const tab of tabs) {
      for (const pane of tab.editorPanes) {
        for (const file of pane.files) {
          if (!isFilesystemTab(file) || seen.has(file.path)) continue;
          seen.add(file.path);
          paths.push(file.path);
        }
      }
    }
    return paths;
  }, [tabs]);

  useEffect(() => {
    void invoke("set_traffic_lights_visible", { visible: true }).catch(
      (err) => console.error("[window] traffic lights:", err),
    );
  }, []);

  /** Move the window to another environment: the same project there, else
   *  the workspace it was last on there, else its first workspace, else a
   *  loose chat on that machine. */
  const switchToEnvironment = useCallback(
    (id: string) => {
      if (!registry.has(id)) return;
      if (oneDocket) choose();
      if (id === environmentStore.getState().currentId) return;
      const { workspaces } = workspaceStore.getSnapshot();
      const remembered = environmentStore.getState().lastWorkspace[id];
      // The window is keyed by folder, and the catalog's path policy hands a
      // folder two hosts share to the first of them; so prefer a workspace
      // whose path answers to this host alone, else any of its workspaces.
      const own = workspaces.filter((w) => w.environmentId === id);
      const unshared = own.filter((w) => environmentOfCwd(w.path) === id);
      const pool = unshared.length > 0 ? unshared : own;
      const from = workspaceByPath(workspaces, projectStore.getState().projectCwd);
      const target = workspaceToLandOn(pool, from, remembered, sameProjectPath);
      if (oneDocket && target) {
        // The rail validates this exact row again at commit. Only the
        // resulting pane or workspace may change the current computer.
        if (frameRail.current) return frameRail.current(target);
        if (!currentCopy(target, workspaceStore.getSnapshot())) return;
        return onSelectProject(target.path);
      }
      console.info(`[docket:environment] switch to ${id}${target ? ` at ${target.path}` : " (no workspace there: a loose chat)"}`);
      if (target) {
        environment.follow(id, target.path);
        return onSelectProject(target.path);
      }
      const create = () => {
        environment.follow(id, null);
        shell.closeViews();
        const session = newDefaultSession(id, "~");
        const tab = newTab(session.id);
        setSessions((prev) => [...prev, session]);
        appendTab(tab, session.cwd);
        setActiveTabId(tab.id);
        setComposerFocused(true);
      };
      if (oneDocket) enterLooseChat(create);
      else create();
    },
    [appendTab, onSelectProject, oneDocket, setActiveTabId, setSessions],
  );
  useEffect(() => subscribeEnvironmentSwitch(switchToEnvironment), [switchToEnvironment]);
  const onStepEnvironment = useCallback(
    (delta: number) => {
      const ids = registry.environments().map((e) => e.id);
      switchToEnvironment(stepEnvironment(ids, environmentStore.getState().currentId, delta));
    },
    [switchToEnvironment],
  );
  const onActivateEnvironment = useCallback(
    (index: number) => {
      const id = environmentAt(registry.environments().map((e) => e.id), index);
      if (id) switchToEnvironment(id);
    },
    [switchToEnvironment],
  );

  const actions = useRef({
    onNew,
    onClosePane,
    onNext,
    onPrev,
    onVisitBack,
    onVisitForward,
    onActivate,
    onSplit,
    onFocusDir,
    onToggleSidebar,
    onGoToFile,
    onGoToSymbol,
    onShowHierarchy,
    onSaveAll,
    onFindInProject,
    onOpenSearch,
    onOpenInbox,
    onOpenNotes,
    pickProject,
    onNewTerminal,
    onNewTerminalTab,
    onToggleProjectTerminal,
    onStepEnvironment,
    onActivateEnvironment,
    openSettings: shell.openSettings,
  });
  actions.current = {
    onNew,
    onClosePane,
    onNext,
    onPrev,
    onVisitBack,
    onVisitForward,
    onActivate,
    onSplit,
    onFocusDir,
    onToggleSidebar,
    onGoToFile,
    onGoToSymbol,
    onShowHierarchy,
    onSaveAll,
    onFindInProject,
    onOpenSearch,
    onOpenInbox,
    onOpenNotes,
    pickProject,
    onNewTerminal,
    onNewTerminalTab,
    onToggleProjectTerminal,
    onStepEnvironment,
    onActivateEnvironment,
    openSettings: shell.openSettings,
  };

  const debounce = useRef({ name: "", at: 0 });
  const run = useCallback((name: string, fn: () => void) => {
    const now = performance.now();
    if (name === debounce.current.name && now - debounce.current.at < 80)
      return;
    debounce.current = { name, at: now };
    fn();
  }, []);

  // Both routes into the command map (lib/appCommands.ts) end here.
  const execute = useCallback(
    (cmd: AppCommand) => {
      const a = actions.current;
      // A code command's keys with a Work thread in front do nothing (lib/nativeMenuState.ts).
      if (codeCommandRefused(cmd.id) || consumeCoveredCommand(cmd.id)) return;
      if (emptyJob && (cmd.id === "close_tab" || cmd.id === "split_right" || cmd.id === "split_down")) return;
      const go = (fn: () => void) =>
        run(cmd.index !== undefined ? `${cmd.id}_${cmd.index}` : cmd.id, fn);
      switch (cmd.id) {
        case "new_tab": return go(a.onNew);
        case "close_tab": return go(a.onClosePane);
        case "next_tab": return go(a.onNext);
        case "prev_tab": return go(a.onPrev);
        case "back_tab": return go(a.onVisitBack);
        case "forward_tab": return go(a.onVisitForward);
        case "activate_tab": return go(() => a.onActivate(cmd.index ?? 0));
        case "split_right": return go(() => a.onSplit("right"));
        case "split_down": return go(() => a.onSplit("down"));
        case "new_terminal": return go(desktopOnly(a.onNewTerminal) ?? (() => undefined));
        case "new_terminal_tab": return go(desktopOnly(a.onNewTerminalTab) ?? (() => undefined));
        case "toggle_terminal": return go(desktopOnly(a.onToggleProjectTerminal) ?? (() => undefined));
        case "focus_left": return go(() => a.onFocusDir("left"));
        case "focus_right": return go(() => a.onFocusDir("right"));
        case "focus_up": return go(() => a.onFocusDir("up"));
        case "focus_down": return go(() => a.onFocusDir("down"));
        case "toggle_sidebar": return go(a.onToggleSidebar);
        case "toggle_panel":
          return go(() => {
            const id = rightPanel.focused();
            if (id) rightPanel.toggle(id);
          });
        case "toggle_message_list": return go(messageListFold.toggle);
        case "open_project": return go(() => void a.pickProject());
        case "open_file": return go(() => workFilePort.get()?.open());
        case "go_to_file": return go(a.onGoToFile);
        case "go_to_symbol": return go(a.onGoToSymbol);
        case "show_hierarchy": return go(a.onShowHierarchy);
        case "save_all": return go(a.onSaveAll);
        case "open_search": return go(a.onOpenSearch);
        // Nothing while no host has Work on: there is nothing to search.
        case "search_work": return go(() => (workSwitch.anyOn() ? openWorkSearch() : undefined));
        // The Work thread in front: its pane takes what he picks. Greyed with none (lib/nativeMenuState.ts).
        case "open_beside": return go(() => {
          const focused = rightPanel.focused();
          if (focused && workSwitch.anyOn()) openBesidePicker(focused);
        });
        case "open_inbox": return go(a.onOpenInbox);
        // Go → Computers opens Overview; Go → Screens (⌘⇧L) the driven screens (docs/DESIGN.md "Computers").
        case "open_computers": return go(() => shell.openComputers("overview"));
        case "open_screens": return go(() => shell.openComputers("screens"));
        // The Load page went into the Computers place (plan-CX-KHTVYn5-u J1b): its command opens Overview.
        case "open_load": return go(() => shell.openComputers("overview"));
        // The key opens the page and closes it when it is the page on screen: it is pressed many times a day.
        case "open_masters": return go(() => void (isWebMode() || shell.toggleMasters()));
        // Today (work/today): Work's page, so the key and the menu row do nothing while Work is off.
        case "open_today": return go(() => void (workSwitch.anyOn() && shell.toggleWorkPlace("today")));
        case "mark_all_read": return go(() => markAllSeen(sessionStore.metas().map((m) => m.id)));
        case "pause_all_threads": return go(() => void requestThreadBatch("pause", EVERYWHERE, () => selectionFor(EVERYWHERE)));
        case "resume_all_threads": return go(() => void requestThreadBatch("resume", EVERYWHERE, () => selectionFor(EVERYWHERE)));
        case "stop_all_threads": return go(() => void requestThreadBatch("stop", EVERYWHERE, () => selectionFor(EVERYWHERE)));
        case "archive_done_threads": return go(() => void requestThreadBatch("archiveDone", EVERYWHERE, () => selectionFor(EVERYWHERE)));
        case "away_code": return go(() => toggleAway("code"));
        case "away_work": return go(() => toggleAway("work"));
        case "open_notes": return go(a.onOpenNotes);
        // Work's digest, the list of all it told him (work/digest): with Work off there is none.
        case "open_digest": return go(() => void (workSwitch.anyOn() ? workDigestChunk.load().then((m) => m.openDigestSheet()) : null));
        case "open_settings": return go(() => a.openSettings());
        case "check_for_updates": return go(() => void updateStore.check(true));
        // The running build's notes, as Settings → General's Updates row opens them.
        case "whats_new":
          return go(() => void import("./lib/bundledRelease").then(({ BUNDLED_RELEASE }) => onOpenWhatsNew(BUNDLED_RELEASE.version, BUNDLED_RELEASE.notes)));
        case "find_in_project": return go(a.onFindInProject);
        case "new_window": return go(() => void invoke("open_new_window").catch(() => {}));
        case "find": return go(() => void ((editorAnswers(document.activeElement, "find") && workCommands.run("find")) || openFindInActiveEditor()));
        // Print… and Export… are the Work editor's on screen (work/formats/command.ts hears the event).
        case "print":
        case "export":
        case "save_word":
        case "share": return go(() => void workCommands.run(cmd.id as "print" | "export" | "save_word" | "share"));
        case "open_model_picker":
          return go(() => window.dispatchEvent(new Event("open_model_picker")));
        // Main already sends menu commands to the focused window only (or
        // the CDP debug target), so no focus check here: it kept menu zoom
        // from working under CDP.
        case "zoom_in": return go(() => void zoomIn().catch(() => {}));
        case "zoom_out": return go(() => void zoomOut().catch(() => {}));
        case "zoom_reset": return go(() => void zoomReset().catch(() => {}));
        case "full_screen": return go(toggleFullScreen);
        case "lightbox_close":
          return go(() => {
            closeLightbox();
            closeHtmlRenderOverlay();
          });
        case "lightbox_prev": return go(() => stepLightbox(-1));
        case "lightbox_next": return go(() => stepLightbox(1));
        case "next_environment": return go(() => a.onStepEnvironment(1));
        case "prev_environment": return go(() => a.onStepEnvironment(-1));
        case "activate_environment": return go(() => a.onActivateEnvironment(cmd.index ?? 0));
        case "files_command": return go(() => (cmd.files ? filesPort.run(cmd.files) : false));
      }
    },
    [run, onOpenWhatsNew, emptyJob],
  );

  // Dev-only `window.__app` (lib/appFacade.ts): CDP scripts drive the app
  // through the same command map and actions the UI uses.
  useEffect(() => {
    installAppFacade({
      execute,
      newSession: () => actions.current.onNew(),
      openSession: (id, seq) => onSelectHistorySession(id, seq),
      send: (id, text) => onSubmit(id, text),
    });
  }, [execute, onSelectHistorySession, onSubmit]);

  // `window.__docket.open` (lib/docketOpen.ts): every build's way for a
  // measurement script to open a thread, through the same handlers a click uses.
  useEffect(() => {
    setDocketOpen({
      open: (id) => onSelectHistorySession(id),
      ensure: ensureOpenSession,
      beside: (sourceId, session) => openSessionBesideRef.current?.(sourceId, session, session.cwd),
    });
    return () => setDocketOpen(null);
  }, [ensureOpenSession, onSelectHistorySession]);

  useEffect(() => {
    const keyCommand = createKeyResolver();
    const onKey = (e: KeyboardEvent) => {
      // a live picture he drives holds the keyboard: the key is the page's, the editor's find and the app's commands leave it
      if (pageOwnsKey(e)) return;
      const lightboxOpen = isLightboxOpen() || isHtmlRenderOverlayOpen();
      if (
        !lightboxOpen &&
        !anyViewOpen(shellStore.getState()) &&
        // a Work editor holding the caret keeps its own find keys (lib/appCommands.ts, guard 6)
        editorKeys(e.target) === null &&
        handleEditorFindKey(e)
      ) {
        e.stopPropagation();
        return;
      }
      const cmd = keyCommand(e, { lightboxOpen, terminalToggle: currentDeckLayout() });
      if (!cmd) return;
      e.preventDefault();
      e.stopPropagation();
      markKeyNav();
      execute(cmd);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [execute]);

  // A menu pick, from the native menu or the in-app bar: the overlay guard,
  // then the Files place's overlay (focus inside it turns Close Tab and its
  // neighbours into the Files commands).
  const executeMenu = useCallback(
    (id: AppCommandId) => {
      if (
        !menuCommandAllowed(id, {
          dialogOpen: dialogOpen(),
          lightboxOpen: isLightboxOpen() || isHtmlRenderOverlayOpen(),
          workSearchOpen: !!document.querySelector("[data-work-search]"),
          fullScreenOpen: fullWindowTarget() !== null,
        })
      ) {
        return;
      }
      execute(filesOverlay(id, filesPort.owns(document.activeElement), filesPort.idle(document.activeElement)));
    },
    [execute],
  );

  useEffect(() => {
    const unlisten = APP_COMMANDS.map((id) => listen(id, () => executeMenu(id)));
    return () => {
      void Promise.all(unlisten).then((fns) => fns.forEach((fn) => fn()));
    };
  }, [executeMenu]);

  // Every window applies the saved zoom level on boot.
  useEffect(() => {
    const level = loadZoom();
    if (level !== 1) void applyZoom(level).catch(() => {});
  }, []);

  const dockGridRef = useRef<HTMLDivElement>(null);
  const dockDragSize = useRef<number | null>(null);
  const paintDockSize = useCallback((size: number) => {
    const dock = currentDock(currentDockCwd());
    const el = dockGridRef.current;
    if (!dock || !el) return;
    dockDragSize.current = size;
    applyDockGridStyle(el, size);
  }, []);
  const paintDevPaneSize = useCallback((size: number) => {
    const el = dockGridRef.current;
    if (!el) return;
    dockDragSize.current = size;
    applyDockGridStyle(el, size);
  }, []);
  const commitDockSize = useCallback((size: number) => {
    dockDragSize.current = null;
    onProjectTerminalSize(size);
  }, [onProjectTerminalSize]);
  useLayoutEffect(() => {
    if (dockDragSize.current != null) return;
    const el = dockGridRef.current;
    if (!el) return;
    if (devPaneOpen) applyDockGridStyle(el, devPaneSize);
    else applyDockGridStyle(el, visibleDock ? visibleDock.size : null);
  }, [visibleDock, devPaneOpen, devPaneSize]);
  // A page over the board parks it, as a tab behind another or under a Work view is parked (lib/parked.ts): focus
  // inside what was just parked lets go, in the commit that parked it.
  const boardParked = searchViewOpen || settingsOpen || inboxViewOpen || outboxViewOpen || computersViewOpen || mastersViewOpen || !!prototypesView || !!workPlace || notesViewOpen || !!accountsPage;
  useLayoutEffect(leaveParked, [boardParked, shownTabId, parkForPage]);
  // A page over the board (or a Work view over the panes) parks the focused footer: the toast stack asks again
  // and takes the window's corner, and finds the footer once the page closes (lib/toastAnchor.ts).
  useLayoutEffect(refreshToastAnchor, [boardParked, parkForPage]);

  const sessionActions = useMemo<SessionActions>(
    () => ({
      onSubmit,
      onStop,
      onApproval,
      onCwdChange,
      onDraftFile,
      onChooseFolder,
      onBranchChange,
      onModelChange,
      onModelSettingsChange,
      onRuntimeModeChange,
      onThreadTypeChange,
      onCloseTab: onCloseThreadTab,
      onNewTerminal: onNewTerminalInSession,
      onInboxCardDismiss,
      onNoteCardDismiss,
      onHandoffCardDismiss,
      onSecondOpinion,
      onHandoff,
      onFileMoved,
      onFileDeleted,
    }),
    [
      onSubmit,
      onStop,
      onApproval,
      onCwdChange,
      onDraftFile,
      onChooseFolder,
      onBranchChange,
      onModelChange,
      onModelSettingsChange,
      onRuntimeModeChange,
      onThreadTypeChange,
      onCloseThreadTab,
      onNewTerminalInSession,
      onInboxCardDismiss,
      onNoteCardDismiss,
      onHandoffCardDismiss,
      onSecondOpinion,
      onHandoff,
      onFileMoved,
      onFileDeleted,
    ],
  );

  // A thread's chat mounted outside a pane (a master board's child pane and
  // its New pass dialog) reaches the same handlers through the context.
  // The in-app menu bar: at /ui off macOS, and in a Windows window, whose native bar is hidden.
  const menuPlace = menuBarPlace();
  return (
    <SessionActionsContext.Provider value={sessionActions}>
    <div className={oneDocket ? "one-window grid h-full min-h-0 grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] bg-background text-foreground" : "contents"}>
      <TooltipHost />
      {oneDocket ? (
        <FrameMount
          actions={{
            restore: openLanding,
            thread: (id, seq, frameChoice, owner) => onSelectHistorySession(id, seq, { frameChoice, owner }),
            draft: place => {
              choose();
              openProjectDraft(place, { placement: "tab", focus: true, takePane: true });
            },
            chats: onOpenChats,
            workChats: onOpenWorkChats, back: nativeBack, newThread: onNew, activateTab,
          }}
          nativeOverlay={!!(accountsPage || prototypesView || filePickerOpen || symbolPickerOpen || workSearch)}
          railRef={frameRail}
          backRef={frameBack}
          park={parkBoard}
          navigationOpen={navigationOpen}
          showNavigation={showNavigation}
        />
      ) : null}
    <div
      data-overview={oneDocket && overview || undefined}
      data-navigation={oneDocket && navigationOpen || undefined}
      className={`app-shell flex h-full bg-background text-foreground${oneDocket ? " relative col-start-2 row-start-2 min-h-0 min-w-0" : ""}`}>
      <Sidebar
        onOpenFilesSearch={onFindInProject}
        onSelectSession={onSelectHistorySession}
        onRenameSession={onRenameHistorySession}
        onDeleteSession={onDeleteHistorySession}
        onOpenFile={onOpenFile}
        onOpenTerminal={desktopOnly((cwd: string) => onOpenTerminal(cwd))}
        onFileMoved={onFileMoved}
        onFileDeleted={onFileDeleted}
        onGoBack={onRailBack}
        onGoForward={onRailForward}
        onOpenDiff={onOpenDiff}
        onShowSourceControl={onToggleChanges}
        onSelectProjectCard={onSelectProjectCard}
        onNewChat={onNewChat}
        onProjectCreated={onProjectCreated}
        onSelectAgent={onSelectLiveAgent}
        onSelectProject={onSelectProject}
        onOpenProject={pickProject}
        onRemoveProject={onRemoveProject}
        onNew={onNew}
        onNewTerminal={desktopOnly(onNewTerminal)}
        onSearch={onOpenSearch}
        onOpenInbox={onOpenInbox}
        onOpenOutbox={onOpenOutbox}
        onOpenNotes={onOpenNotes}
        onOpenAccountsPage={onOpenAccountsPage}
        onOpenChats={onOpenChats}
        onOpenWorkChats={onOpenWorkChats}
        onGoToFile={onGoToFile}
        onOpenWhatsNew={onOpenWhatsNew}
      />

      <div
        data-parked={oneDocket && overview || undefined}
        className={`body-glass relative flex min-h-0 min-w-0 flex-1 flex-col${oneDocket && overview ? " tab-parked" : ""}`}>
        <div
          className={boardClass(boardParked)}
          data-parked={boardParked || undefined}
        >
        {menuPlace ? (
          <MenuBar
            place={menuPlace}
            onCommand={(id) => {
              if (isAppCommandId(id)) executeMenu(id);
            }}
          />
        ) : null}
        <ShellTitleBar
          headerEvents={headerEvents}
          onToggleSidebar={onToggleSidebar}
          onGoBack={onRailBack}
          onGoForward={onRailForward}
          onNew={onNew}
          onNewTerminal={desktopOnly(onNewTerminal)}
          onShowTerminal={desktopOnly(onShowProjectTerminal)}
          onOpenSettings={onOpenSettings}
          onOpenInbox={onOpenInbox}
          onOpenNotes={onOpenNotes}
          onGoToFile={onGoToFile}
          onSelectProject={onSelectProject}
          onChooseFolder={onChooseProjectFolder}
        />
        <ThreadBanners
          projectId={selectedProjectId}
          activeSessionId={activeTab?.focusedId}
          onOpen={onOpenApprovalSession}
        />

        <main className="relative min-h-0 min-w-0 flex-1">
          <div
            ref={dockGridRef}
            className="absolute inset-0 grid h-full min-h-0 min-w-0"
          >
            {projectTerminals.map((dock) => {
              const show = dock === visibleDock;
              return (
                <div
                  key={dock.projectPath}
                  className={
                    show
                      ? "h-full min-h-0 min-w-0 w-full overflow-hidden"
                      : "hidden"
                  }
                  style={show ? { gridArea: "dock" } : undefined}
                  aria-hidden={!show}
                  inert={!show || undefined}
                >
                  <ProjectTerminalDock
                    dock={dock}
                    focused={show && projectTerminalFocused}
                    onFocus={focusProjectTerminal}
                    onHide={onHideProjectTerminal}
                    onSizePaint={paintDockSize}
                    onSizeCommit={commitDockSize}
                    onAddTerminal={() =>
                      onOpenTerminal(active?.cwd ?? projectCwd)
                    }
                    onSelectTerminal={onSelectProjectTerminal}
                    onCloseTerminal={onCloseProjectTerminal}
                    onReorderTerminals={onReorderProjectTerminals}
                    onTerminalMetaChange={onTerminalMetaChange}
                  />
                </div>
              );
            })}
            {devPaneOpen ? (
              <div
                className="h-full min-h-0 min-w-0 w-full overflow-hidden"
                style={{ gridArea: "dock" }}
              >
                <DevServersPane
                  onSizePaint={paintDevPaneSize}
                  onSizeCommit={(size: number) => {
                    dockDragSize.current = null;
                    devPane.size(size);
                  }}
                  onShowTerminal={desktopOnly(onShowProjectTerminal)}
                />
              </div>
            ) : null}
            <div
              className="relative flex min-h-0 min-w-0 flex-row [contain:layout_style]"
              style={{ gridArea: "main" }}
            >
                <div className="relative min-h-0 min-w-0 flex-1" data-page-space={oneDocket ? (besidePage ? "split" : "full") : undefined}>
              {/* A Work workspace's view (Mail, Tasks, Agenda, Docs) over the panes, the strip still above it. */}
              {workViewShown || workViewKept ? <WorkViewSurface /> : null}
              {besidePage && active && <BesideFocus thread={active} />}
              {emptyJob && !workViewShown && (
                <EmptyWorkPane name={(draftWorkspace === undefined ? workspaceByPath(catalog.workspaces, projectCwd) : draftWorkspace)?.name} unavailable={draftWorkspace === null} open={() => onNewChat(null, true)} />
              )}
              {tabs.map((tab) => mountedTabIds.has(tab.id) && (
                <div
                  key={tab.id}
                  // A tab behind the shown one, or the shown one under a Work view, is parked: kept mounted, out of
                  // reach and undrawn, with no attribute that restyles it whole (lib/parked.ts).
                  data-beside-page={besidePage && tab.id === shownTabId || undefined}
                  data-parked={tab.id !== shownTabId || parkForPage || undefined}
                  className={`${tab.id !== shownTabId || parkForPage ? "tab-parked " : ""}absolute inset-0 flex h-full min-h-0 flex-col`}
                >
                  <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
                    <PaneTree
                      tabId={tab.id}
                      // Live under a Work view too, parked by CSS alone: hidden panes freeze, and the way back would
                      // re-render everything they missed.
                      visible={tab.id === shownTabId}
                      onFocus={onFocusPane}
                      onClose={onClosePane}
                      onSelectFile={selectFileSurface}
                      onCloseFile={onCloseFile}
                      onReorderFiles={onReorderFiles}
                      onFileDirtyChange={onFileDirtyChange}
                      onFileErrorCountChange={onFileErrorCountChange}
                      onRatio={onRatio}
                      onOpenFile={onOpenFile}
                      onOpenDiff={onOpenDiff}
                      onShowSourceControl={onToggleChanges}
                      onOpenSession={onOpenSessionById}
                      onMovePane={onMovePane}
                      onTerminalMetaChange={onTerminalMetaChange}
                    />
                  </div>
                </div>
              ))}
                </div>
            </div>
          </div>
        </main>
        </div>
        {searchViewOpen ? (
          <SearchView
            location={oneDocket ? {
              environmentId: visit?.environmentId ?? activeEnvironmentId,
              workspaceId: visit?.id,
              projectId: active ? active.projectId : selectedProjectId,
            } : undefined}
            open
            cwd={sidebarCwd}
            recents={railRecents}
            focusToken={searchViewFocusToken}
            seed={searchSeed}
            besideRail={projectRailOpen}
            onClose={onLeaveSearch}
            onToggleSidebar={onToggleSidebar}
            onOpenFile={onOpenFile}
            onOpenFileBeside={onOpenFileBeside}
            onOpenSession={onSelectHistorySession}
            onOpenSessionBeside={onOpenSessionBeside}
            onOpenProject={onSelectProject}
            onOpenNote={onOpenNoteFromSearch}
          />
        ) : null}
        {inboxViewOpen ? (
          <InboxView
            cwd={sidebarCwd}
            besideRail={projectRailOpen}
            onClose={onLeaveInbox}
            onToggleSidebar={onToggleSidebar}
            onStart={onStartInboxItem}
          />
        ) : null}
        {outboxViewOpen && workOn ? (
          <OutboxView besideRail={projectRailOpen} onClose={shell.closeOutbox} onToggleSidebar={onToggleSidebar} onOpenSession={onOpenApprovalSession} />
        ) : null}
        {workPlace && workOn ? (
          <WorkPlacePage place={workPlace} besideRail={projectRailOpen} onClose={closeWorkPlace} onToggleSidebar={onToggleSidebar} />
        ) : null}
        {computersViewOpen ? (
          <ComputersPlace besideRail={projectRailOpen} onClose={shell.closeComputers} onToggleSidebar={onToggleSidebar} onOpenSession={onOpenApprovalSession} onAddWorkspace={onAddWorkspaceOn} />
        ) : null}
        {mastersViewOpen ? <MastersView besideRail={projectRailOpen} onClose={shell.closeMasters} onToggleSidebar={onToggleSidebar} onOpenThread={onOpenHostThread} /> : null}
        {prototypesView ? <PrototypesView place={prototypesView} besideRail={projectRailOpen} onClose={shell.closePrototypes} onToggleSidebar={onToggleSidebar} onOpenSession={onOpenApprovalSession} /> : null}
        {fullWindowOpen ? <FullWindow onOpenSession={onOpenApprovalSession} /> : null}
        {popOutOpen ? (
          <PopOut
            onBack={(computer) => {
              // back to the page with that computer on its stage, this window in front
              requestStage(computer);
              shell.openComputers("screens");
              window.focus();
            }}
          />
        ) : null}
        {notesViewOpen ? (
          <NotesView
            besideRail={projectRailOpen}
            cwd={projectCwd}
            onClose={onLeaveNotes}
            onToggleSidebar={onToggleSidebar}
          />
        ) : null}
        {accountsPage ? (
          <AliaxPagesView
            page={accountsPage}
            besideRail={projectRailOpen}
            onClose={onLeaveAccountsPage}
            onToggleSidebar={onToggleSidebar}
          />
        ) : null}
        {/* Work's half of the rail: the + menu's rows and the dialog it opens (work/shell/WorkRailHost.tsx); an open clash stays once Work goes off. */}
        <OnceOnSlot on={workOn} kept={<WorkClashHost />}>
          <WorkRailHost onOpenWorkspace={onSelectProject} />
        </OnceOnSlot>
        {settingsOpen ? (
          <SettingsView
            cwd={sidebarCwd}
            onOpenSession={onOpenArchivedSession}
            onArchiveSession={onArchiveHistorySession}
            onDeleteSession={onDeleteHistorySession}
            onRestoreProject={onRestoreProject}
            onDeleteProject={(path) =>
              onRemoveProject(path, { purgeData: true })
            }
            onOpenWhatsNew={onOpenWhatsNew}
          />
        ) : null}
      </div>

      {filePickerOpen ? (
        <FilePicker
          open
          cwd={gitCwd}
          openPaths={openFilePaths}
          onOpenFile={onOpenFile}
          onClose={shell.closeFilePicker}
        />
      ) : null}

      {workSearch && workOn ? (
        <WorkSearch key={workSearch.opened} seed={workSearch.seed} onClose={closeWorkSearch} />
      ) : null}

      {beside && workOn ? <BesidePicker key={beside.opened} ask={beside.ask} onClose={closeBeside} /> : null}

      {sendAsk ? <SendToThread key={sendAsk.opened} ask={sendAsk.ask} onClose={closeSendAsk} /> : null}

      {symbolPickerOpen ? (
        <SymbolPicker
          projectId={projectForCwd(gitCwd, projects)?.id ?? selectedProjectId ?? null}
          onOpen={(path, navigation) => onOpenFile(path, navigation, { editor: "monaco" })}
          onClose={shell.closeSymbolPicker}
        />
      ) : null}

      <MoveToasts />
      <CopyToasts />
      <ThreadBatchToasts onOpen={onOpenApprovalSession} />
      <AwayReturn onOpen={onOpenApprovalSession} />
      <GoalDialogHost />
      {batchPending ? <ThreadBatchDialog /> : null}
      <HiddenApprovalToasts
        onFocusSession={onOpenApprovalSession}
        onApproval={onApproval}
      />
      <HiddenQuestionToast activeSessionId={activeTab?.focusedId} onOpen={onOpenApprovalSession} />
      <MacBridgeToasts />
      <FarAskToasts />
      <ComputerAskToasts />
      {/* The setup link's Allow notice and first screen: local methods, so the desktop alone. */}
      {isWebMode() ? null : <SetupHost />}
      <HtmlRenderOverlay />
      {whatsNew ? (
        <WhatsNewDialog
          version={whatsNew.version}
          markdown={whatsNew.markdown}
          onClose={shell.dismissWhatsNew}
        />
      ) : null}
      {remoteFolderPick ? (
        <RemoteFolderDialog
          environmentId={remoteFolderPick.environmentId}
          title={remoteFolderPick.title}
          onClose={() => setRemoteFolderPick(null)}
          onPick={(path) => {
            setRemoteFolderPick(null);
            remoteFolderPick.onPick(path);
          }}
        />
      ) : null}
      {newWorkspacePath ? (
        <NewWorkspaceDialog
          path={newWorkspacePath}
          environmentId={newWorkspaceEnvironmentId}
          onClose={() => shell.setNewWorkspacePath(null)}
          onCreated={(created) => {
            shell.setNewWorkspacePath(null);
            onSelectProject(created.path);
          }}
        />
      ) : null}
    </div>
    </div>
    </SessionActionsContext.Provider>
  );
}



function isBlankSession(session: Session | undefined): boolean {
  if (!session || session.busy) return false;
  // A server session whose transcript has not been fetched yet is unknown,
  // not blank: a restored heavy tab must not be reused as a fresh one.
  if (!session.loaded && !sessionStore.isDraft(session.id)) return false;
  return !session.blocks.some((block) => block.role === "user");
}

function dropOpenFiles(
  tab: WorkspaceTab,
  shouldDrop: (path: string) => boolean,
): WorkspaceTab {
  let layout = tab.layout;
  let focusedId = tab.focusedId;
  const editorPanes: EditorPane[] = [];
  for (const pane of tab.editorPanes) {
    const files = pane.files.filter(
      (file) => !isFilesystemTab(file) || !shouldDrop(file.path),
    );
    if (files.length === 0) {
      const sibling = siblingLeafId(layout, pane.id);
      const withoutPane = removePane(layout, pane.id);
      if (withoutPane) {
        layout = withoutPane;
        if (focusedId === pane.id)
          focusedId = sibling ?? firstLeafId(withoutPane);
      }
      continue;
    }
    editorPanes.push({
      ...pane,
      files,
      activeFileId: files.some((file) => file.id === pane.activeFileId)
        ? pane.activeFileId
        : files[0].id,
    });
  }
  return { ...tab, layout, focusedId, editorPanes };
}

function nudgeWorkspace(cwd?: string) {
  invalidateProjectFiles(cwd);
  notifyDirsChanged();
}

/** Can a refresh for this session's checkout change anything on screen? */
function onScreen(sessionId: string, workCwd: string): boolean {
  return nudgeReachesScreen({
    sessionId,
    workCwd,
    activeTab: currentActiveTab(),
    projectCwd: projectStore.getState().projectCwd,
    heldCheckout: isGitSnapshotHeld,
  });
}

/** Open editors re-stat after any tool result; the git and file-tree
 *  refreshes only when the result's checkout is on screen (`screen`). */
function nudgeOpenEditors(block: Block, cwd: string, screen: boolean) {
  const event = block.tool;
  if (!event) return;
  const completed = event.status === "completed" || event.status === "success";

  const kind = event.kind?.trim().toLowerCase();
  if (kind === "execute" || event.preview?.kind === "shell") {
    if (!completed) return;
    nudgeWatchedFiles();
    window.setTimeout(() => nudgeWatchedFiles(), 150);
    if (!screen) return;
    notifyGitChanged(cwd);
    nudgeWorkspace(cwd);
    window.setTimeout(() => nudgeWorkspace(cwd), 150);
    return;
  }

  if (!isEditTool(event.kind, event.title, event.preview)) return;
  const raw = event.preview?.path;
  const resolved = raw ? (resolveWorkspacePath(raw, cwd) ?? raw) : undefined;
  if (resolved) {
    nudgeWatchedFiles([resolved]);
  } else if (completed) {
    nudgeWatchedFiles();
  }
  if (completed) {
    window.setTimeout(() => nudgeWatchedFiles(), 150);
    if (!screen) return;
    notifyGitChanged(cwd);
    nudgeWorkspace(cwd);
  }
}


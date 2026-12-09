import { keyHint } from "../lib/keys";
import { MoreHorizontal, Plus } from "./icons";
import {
  memo,
  useCallback,
  useEffect,
  useState,
} from "react";
import { warmProjectForCwd } from "../lib/monaco/focusBoot";
import { AnimatePresence } from "motion/react";
import { motion } from "@renderer/motion/lite";
import { DUR, EASE_OUT } from "../lib/ease";
import { basename } from "../lib/fs";
import { projectName } from "../lib/paths";
import { resolveTabGroupLabel } from "../lib/tabGroups";
import { useTabGroupLabels } from "../hooks/useTabGroupLabels";
import type { ProjectMeta } from "../lib/tcserver/types";
import {
  useWorkspaceCatalog,
  useWorkspaces,
  workspaceIdOf,
  workspaceLabelKey,
  workspaceStore,
} from "../lib/tcserver/workspaces";
import { sessionStore } from "../lib/tcserver/store";
import { loadLastSeen, seenFloor } from "../lib/sessionSeen";
import { archiveDormantThreads } from "../lib/archiveDormantThreads";
import { batchHome, dormantByType, dormantThreads, focusedTree, railMasters } from "../lib/threadStripModel";
import { scopeTest } from "../lib/workspaceSessions";
import { openWorkspaceSettings } from "../lib/settings";
import { useVisitNav } from "../hooks/useVisitNav";
import { requestProjectRailAction } from "../lib/projectRailActions";
import WorkspaceSessions from "./WorkspaceSessions";
import { sidebarVisible as asideVisible } from "./sidebarVisibility";
import { WorkspaceMenu } from "./WorkspaceMenu";
import { openOrchestrationSettings } from "../lib/tcserver/rules";
import { useBootResumeToasts } from "./HostRows";
import { useProjectSignals } from "../hooks/useProjectSignals";
import { useDragResize } from "../hooks/useDragResize";
import { useSashKeys } from "../hooks/useSashKeys";
import { useLockOverscroll } from "../hooks/useLockOverscroll";
import { looksLikeProject } from "../lib/recents";
import { ADD_WORKSPACE, ProjectRail, RailFoot } from "./ProjectRail";
import {
  useProject,
  useProjectCwds,
  useRailRecents,
  useSelectedWorkspaceId,
  useSelectedWorkspaceIds,
} from "../stores/project";
import { useShell, type AliaxPageId } from "../stores/shell";
import { TrafficLightSpacer } from "./TitleBar";
import { Button } from "../components/ui/button";
import { Kbd } from "../components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import type { OpenFileFn } from "../lib/search";
import { dialogsChunk, workShellChunk } from "../surfaces/chunks";
import { WORK_CHATS } from "../lib/tcserver/workspaces";
import { useWorkOn } from "../lib/workSwitch";
import { useRailFold } from "../lib/railFold";
import { Bone, Bones } from "../components/bones";

// Opened from the workspace menu; mounted only while open (chrome/dialogs.ts).
const NewProjectDialog = dialogsChunk.surface("NewProjectDialog");
const ThreadDefaultsDialog = dialogsChunk.surface("ThreadDefaultsDialog");
const PreambleDialog = dialogsChunk.surface("PreambleDialog");
// A Work workspace's rows over its projects (work/shell/WorkColumn.tsx): its four daily views and More. While the
// chunk lands they are drawn in bones, each in a rail row's box: 28px, its 16px glyph, 13px words.
const WorkColumnHead = workShellChunk.surface(
  "WorkColumnHead",
  <div aria-hidden className="flex flex-col gap-1 px-2 pt-2 pb-2">
    <Bones label="">
      <div className="flex flex-col gap-1">
        {["Mail", "Tasks", "Agenda", "Messages", "More"].map((label) => (
          <div key={label} className="flex h-7 items-center gap-2 px-3 text-[13px]">
            <Bone className="size-4 rounded-sm" />
            <span className="min-w-0 truncate">{label}</span>
          </div>
        ))}
      </div>
    </Bones>
  </div>,
);

/** The column while the catalog names its workspace: its thread rows in bones, each in a rail row's box (28px, its 16px
 *  glyph, 13px words), from sample titles, never a spinner (R1-O3). */
function ColumnBones() {
  return (
    <div data-column-bones className="flex flex-col gap-1 px-2 pt-2 pb-2">
      <Bones label="Loading the threads">
        <div className="flex flex-col gap-1">
          {["Fix the release gate", "Notes panel follow-ups", "Box deploy drift", "Rail spacing pass"].map((title) => (
            <div key={title} className="flex h-7 items-center gap-2 px-3 text-[13px]">
              <Bone className="size-4 rounded-sm" />
              <span className="min-w-0 truncate">{title}</span>
            </div>
          ))}
        </div>
      </Bones>
    </div>
  );
}

const MIN_WIDTH = 260;
const MAX_WIDTH = 560;
const DEFAULT_WIDTH = 260;

let rememberedWidth = DEFAULT_WIDTH;

type Props = {
  onSelectSession: (sessionId: string) => void;
  onRenameSession?: (sessionId: string, title: string) => void;
  onDeleteSession?: (sessionId: string, options?: { confirmed?: boolean }) => void;
  onOpenFile: OpenFileFn;
  onOpenTerminal?: (cwd: string) => void;
  onFileMoved?: (from: string, to: string) => void;
  onFileDeleted?: (path: string) => void;
  onOpenFilesSearch?: () => void;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onOpenDiff?: (path: string) => void;
  onShowSourceControl?: () => void;
  onSelectAgent?: (sessionId: string) => void;
  onSelectProject?: (path: string) => void;
  onOpenProject?: (environmentId?: string, title?: string) => void;
  onRemoveProject?: (path: string, options: { purgeData: boolean }) => Promise<void> | void;
  onNew?: () => string | void;
  onNewTerminal?: () => void;
  onSearch?: () => void;
  onOpenInbox?: () => void;
  onOpenNotes?: () => void;
  onOpenAccountsPage?: (page: AliaxPageId) => void;
  onOpenChats?: () => void;
  onOpenWorkChats?: () => void;
  onOpenOutbox?: () => void;
  onGoToFile?: () => void;
  onSelectProjectCard?: (projectId: string | null) => void;
  onNewChat?: (projectId: string | null) => void;
  onProjectCreated?: (project: ProjectMeta) => void;
  onOpenWhatsNew?: (version: string, markdown?: string) => void;
};

function SidebarComponent({
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onGoBack,
  onGoForward,
  onSelectAgent,
  onSelectProject,
  onOpenProject,
  onRemoveProject,
  onNew,
  onSearch,
  onOpenInbox,
  onOpenNotes,
  onOpenAccountsPage,
  onOpenChats,
  onOpenWorkChats,
  onOpenOutbox,
  onSelectProjectCard,
  onNewChat,
  onProjectCreated,
  onOpenWhatsNew,
}: Props) {
  // The folder, the focused session and the visit trail come off the stores:
  // App passes handlers only, so a tab switch re-renders this, not App's tree.
  const { active, sidebarCwd: cwd, gitCwd } = useProjectCwds();
  const activeSessionId = active?.id;
  const { canGoBack, canGoForward } = useVisitNav();
  const recents = useRailRecents();
  const selectedProjectId = useProject((s) => s.selectedProjectId);
  /** The workspace folder the app is in: the rail highlights this row, not
   *  the focused thread's project folder. */
  const workspaceCwd = useProject((s) => s.projectCwd);
  /** Server workspace shown in the Sessions tab (null before the catalog loads). */
  const workspaceId = useSelectedWorkspaceId();
  /** With the workspace linked across hosts, every copy (the leader first). */
  const workspaceIds = useSelectedWorkspaceIds();
  const { busy: busyProjectPaths, needsYou: needsYouProjectPaths } =
    useProjectSignals();
  useBootResumeToasts();
  const gitRoot = gitCwd || cwd;
  // Focus boot: start the JVM engine for a build-file project as soon as
  // it is selected, so the first Java tab opens warm.
  const inProject = looksLikeProject(cwd);
  useEffect(() => {
    if (inProject) void warmProjectForCwd(gitRoot);
  }, [gitRoot, inProject]);
  const resize = useDragResize({
    min: MIN_WIDTH,
    max: () => Math.min(MAX_WIDTH, Math.floor(window.innerWidth * 0.5)),
    defaultWidth: DEFAULT_WIDTH,
    initial: rememberedWidth,
    onCommit: (next) => {
      rememberedWidth = next;
    },
  });
  // Taken apart at once: the pane's ref callback goes to a `ref` prop, which
  // would make the React Compiler read the whole object as a ref.
  const { attachPane, dragging, onPointerDown, reset, resizeTo, width } = resize;
  const sashKeys = useSashKeys({
    label: "Resize sidebar",
    orientation: "vertical",
    value: width,
    min: MIN_WIDTH,
    max: Math.min(MAX_WIDTH, Math.floor(window.innerWidth * 0.5)),
    getSpan: (handle) => handle.closest(".app-shell")?.getBoundingClientRect().width || window.innerWidth,
    direction: 1,
    onChange: resizeTo,
    onReset: reset,
  });
  const sessionsLock = useLockOverscroll<HTMLDivElement>();
  // The element that scrolls the column, as state: the list attaches to it
  // the render it arrives, also when Back mounts the column again.
  const [sessionsScroller, setSessionsScroller] = useState<HTMLDivElement | null>(null);
  const sessionsScrollRef = useCallback(
    (el: HTMLDivElement | null) => {
      sessionsLock(el);
      setSessionsScroller(el);
    },
    [sessionsLock],
  );
  /** The home: no workspace folder, the chats outside every workspace. */
  const atHome = workspaceCwd === "~";
  /** The Work Chats: the Work threads outside every workspace. */
  const atWorkChats = workspaceCwd === WORK_CHATS;
  const workOn = useWorkOn();
  const searchActive = useShell((s) => s.searchViewOpen);
  const inboxActive = useShell((s) => s.inboxViewOpen);
  const notesActive = useShell((s) => s.notesViewOpen);
  const accountsPage = useShell((s) => s.accountsPage);
  const projectRailOpen = useShell((s) => s.projectRailOpen);
  const settingsOpen = useShell((s) => s.settingsOpen);
  const showProjectRail = Boolean(onSelectProject && onOpenProject);
  // Settings live in the rail slot, so they keep it visible even when the
  // project rail itself is collapsed.
  const railVisible = showProjectRail && (projectRailOpen || settingsOpen);
  const workspace = useWorkspaces().find((w) => w.id === workspaceId);
  const workspacePath = workspace?.path ?? cwd;
  // The header names the workspace as the rail does: its label, else its name.
  const groupLabels = useTabGroupLabels();
  const workspaces = useWorkspaces();
  const catalogLoaded = useWorkspaceCatalog().loaded;
  const title = atHome
    ? "Chats"
    : atWorkChats
      ? "Work Chats"
      : resolveTabGroupLabel(
        workspaceLabelKey(workspaces, workspacePath, projectName(workspacePath)),
        groupLabels,
        workspace?.name ?? basename(workspacePath),
      );
  /** What the Sessions list shows: a workspace, the home (null), or nothing. */
  const sessionsScope: string | null | undefined = workspaceId ?? (atHome ? null : atWorkChats ? WORK_CHATS : undefined);
  /** A Work workspace: LifeOS's projects, no code verbs; its four rows show while Work is on. */
  const isWork = workspace?.kind === "work";
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [threadDefaultsOpen, setThreadDefaultsOpen] = useState(false);
  const [preambleOpen, setPreambleOpen] = useState(false);
  // The workspace menu's "Archive dormant threads": every settled, seen,
  // unpinned root the Sessions list shows for this workspace, project
  // threads and loose chats alike, never one housed in a batch (archiving
  // a master takes its settled batch with it), sparing the focused tree.
  // Read from the stores when the menu opens or acts, never subscribed: the
  // list changes with every meta push, and subscribing re-rendered the rail.
  const dormantNow = () => {
    if (sessionsScope === undefined) return [];
    const metas = sessionStore.metas();
    const { projects, workspaces } = workspaceStore.getSnapshot();
    const inScope = scopeTest(workspaceIds && workspaceIds.length > 1 ? workspaceIds : sessionsScope);
    const masters = railMasters(metas);
    const roots = metas.filter(
      (m) => !m.parentId && !m.archived && !batchHome(m, masters) && inScope(workspaceIdOf(m, projects, workspaces)),
    );
    return dormantThreads(roots, loadLastSeen(), seenFloor(), focusedTree(metas, activeSessionId));
  };
  const workspaceSessions =
    sessionsScope !== undefined && onSelectProjectCard && onNewChat ? (
      <WorkspaceSessions
        // One column per scope: a switch mounts the new scope's own memory.
        key={sessionsScope ?? "home"}
        workspaceId={sessionsScope}
        workspaceIds={workspaceIds}
        selectedProjectId={selectedProjectId}
        activeSessionId={activeSessionId}
        onSelectProject={onSelectProjectCard}
        onOpenSession={(id) => onSelectSession?.(id)}
        onNewChat={onNewChat}
        onNewProject={() => setNewProjectOpen(true)}
        onRenameSession={(id, title) => onRenameSession?.(id, title)}
        onDeleteSession={(id) => onDeleteSession?.(id, { confirmed: true })}
        scroller={sessionsScroller}
      />
    ) : null;
  const showSidebarFooter = !projectRailOpen;
  const sidebarVisible = asideVisible({
    inProject,
    atHome: atHome || atWorkChats,
    searchActive,
    inboxActive,
    notesActive,
    accountsPage: accountsPage !== null,
    settingsOpen,
  });
  // At the least width the rail folds, unsaved, so the thread keeps its floor (lib/railFold.ts).
  useRailFold(width, sidebarVisible);
  const sidebarContent = (
    <aside
      ref={attachPane}
      className="sidebar-glass relative flex h-full min-h-0 shrink-0 flex-col border-r border-border"
    >
      {/* A 40px content box with the hairline under it, as the title bar's rows:
          its controls share the strip's y 6 line, its hairline the title bar's.
          With the rail collapsed it is the window's top row, so it leaves the
          traffic lights their room; Back, Forward and the rail toggle move to
          the title bar's live row (TitleBar's `railNav`). */}
      <div
        className="box-content flex h-10 shrink-0 select-none items-center gap-0.5 border-b border-border pr-1.5 pl-3"
        data-tauri-drag-region="deep"
      >
        {railVisible ? null : <TrafficLightSpacer />}
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{title}</h2>
        <div className="flex shrink-0 items-center gap-0.5" data-tauri-drag-region="false">
          {onNew ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="New thread"
                    onClick={() => void onNew()}
                    className="text-muted-foreground hover:text-foreground"
                  />
                }
              >
                <Plus className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent side="bottom">
                New thread <Kbd>{keyHint("mod+N")}</Kbd>
              </TooltipContent>
            </Tooltip>
          ) : null}
          {workspaceSessions ? (
            <WorkspaceMenu
              trigger={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={atWorkChats ? "Work Chats options" : "Workspace options"}
                  {...dialogsChunk.intent}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <MoreHorizontal className="size-3.5" />
                </Button>
              }
              canNewProject={!!workspace && !isWork}
              onNewProject={isWork ? undefined : () => setNewProjectOpen(true)}
              onNewChat={() => onNewChat?.(null)}
              dormant={() => {
                const all = dormantNow();
                return { count: all.length, groups: dormantByType(all) };
              }}
              onArchiveDormant={() => archiveDormantThreads(dormantNow(), activeSessionId)}
              onArchiveDormantType={(type) =>
                archiveDormantThreads(dormantByType(dormantNow()).find((g) => g.type === type)?.threads ?? [], activeSessionId)
              }
              onThreadDefaults={workspace ? () => setThreadDefaultsOpen(true) : undefined}
              onOrchestration={workspace && !isWork ? () => openOrchestrationSettings(workspace.id) : undefined}
              onPreamble={workspace ? () => setPreambleOpen(true) : undefined}
              onWorkspaceSettings={workspace ? () => openWorkspaceSettings(workspace.id) : undefined}
              onRemoveWorkspace={railVisible && !atHome && !atWorkChats ? () => requestProjectRailAction({ kind: "remove", path: workspacePath }) : undefined}
            />
          ) : null}
        </div>
      </div>
      <div
        ref={sessionsScrollRef}
        // Three rows' pitch at least: under a folded rail the foot sits below, and in a short window it scrolls
        // inside itself before it takes the threads' last room (RailFoot).
        data-column-list
        className="min-h-24 flex-1 overflow-x-hidden overflow-y-auto overscroll-none"
      >
        {isWork && workOn && workspace?.sector ? <WorkColumnHead key={`work-head:${workspace.id}`} workspace={workspace} /> : null}
        {/* Until the catalog names the workspace, the column waits; only then is a folder outside every workspace said. */}
        {workspaceSessions ??
          (catalogLoaded ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              No project folder
            </p>
          ) : (
            <ColumnBones />
          ))}
      </div>
      {showSidebarFooter && onOpenProject ? (
        <RailFoot
          activeSessionId={activeSessionId}
          onOpenWhatsNew={onOpenWhatsNew}
          onAddWorkspace={(environmentId) => onOpenProject(environmentId, ADD_WORKSPACE)}
        />
      ) : null}
      {preambleOpen && workspace ? (
        <PreambleDialog scope={{ kind: "workspace", workspace }} onClose={() => setPreambleOpen(false)} />
      ) : null}
      {threadDefaultsOpen && workspace ? (
        <ThreadDefaultsDialog
          workspace={workspace}
          onClose={() => setThreadDefaultsOpen(false)}
        />
      ) : null}
      {newProjectOpen && workspace ? (
        <NewProjectDialog
          workspace={workspace}
          onClose={() => setNewProjectOpen(false)}
          onCreated={(project) => {
            setNewProjectOpen(false);
            onProjectCreated?.(project);
          }}
        />
      ) : null}
      <div
        {...sashKeys}
        className={`absolute inset-y-0 -right-px z-10 w-1.5 cursor-col-resize touch-none outline-none focus-visible:bg-accent ${
          dragging ? "bg-foreground/12" : "hover:bg-foreground/7"
        }`}
        onPointerDown={onPointerDown}
      />
    </aside>
  );

  return (
    <div
      className={`flex h-full shrink-0 ${
        railVisible || sidebarVisible ? "" : "hidden"
      }`}
    >
      {railVisible && onSelectProject && onOpenProject ? (
        <ProjectRail
          cwd={workspaceCwd}
          recents={recents}
          busyPaths={busyProjectPaths}
          needsYouPaths={needsYouProjectPaths}
          activeSessionId={activeSessionId}
          onSelectAgent={onSelectAgent}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          onGoBack={onGoBack}
          onGoForward={onGoForward}
          onSearch={onSearch}
          onOpenInbox={onOpenInbox}
          onOpenNotes={onOpenNotes}
          onOpenAccountsPage={onOpenAccountsPage}
          onOpenChats={onOpenChats}
          onOpenWorkChats={onOpenWorkChats}
          onOpenOutbox={onOpenOutbox}
          onSelectProject={onSelectProject}
          onOpenProject={onOpenProject}
          onRemoveProject={onRemoveProject}
          onOpenWhatsNew={onOpenWhatsNew}
        />
      ) : null}
      <AnimatePresence initial={false}>
        {sidebarVisible ? (
          <motion.div
            key="sidebar"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            // A fade, never a move, so reduced motion keeps it (DESIGN.md: Right panel, rail).
            transition={{ duration: DUR.fast, ease: EASE_OUT }}
            className="flex h-full shrink-0"
          >
            {sidebarContent}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export const Sidebar = memo(SidebarComponent);

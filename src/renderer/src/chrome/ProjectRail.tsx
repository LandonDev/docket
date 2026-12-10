import { keyHint } from "../lib/keys";
import { registry, useEnvironments } from "../lib/connection";
import { linkMay } from "../lib/linkMayCore";
import { environmentOfCwd, renameWorkspace } from "../lib/tcserver/projects";
import { aliasKeys, mergeRailSections, splitWorkRows, type RailItem } from "../lib/linkedRail";
import { HostsRow } from "./HostRows";
import { AwayRow } from "./AwayRow";
import { heldRows, hostsHeld, useHostsOffline } from "./hostOffline";
import {
  Archive,
  ArrowDownLong,
  ArrowUpLong,
  FolderOpen,
  FolderPlus,
  ChartBar,
  Inbox,
  ListChecks,
  MessageMultiple,
  MessageSquare,
  MoreHorizontal,
  Outbox,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Users,
  Settings,
  Star,
  StickyNote,
  Trash2,
  Desktop,
  Activity,
} from "./icons";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useDragResize } from "../hooks/useDragResize";
import { useSashKeys } from "../hooks/useSashKeys";
import { useInboxUnseen } from "../hooks/useInboxUnseen";
import { useLockOverscroll } from "../hooks/useLockOverscroll";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../hooks/useOverflowEdges";
import { useSortable } from "../hooks/useSortable";
import { useTabGroupLogos } from "../hooks/useTabGroupLogos";
import {
  loadProjectRailWidth,
  PROJECT_RAIL_WIDTH_DEFAULT,
  PROJECT_RAIL_WIDTH_MAX,
  PROJECT_RAIL_WIDTH_MIN,
  saveProjectRailWidth,
} from "../lib/appearance";
import { basename, revealPath } from "../lib/fs";
import { isWebMode } from "../lib/nativeWeb";
import { IS_MAC } from "../lib/platform";
import { projectName } from "../lib/paths";
import {
  collectRailProjects,
  loadPinnedProjects,
  loadProjectRailOrder,
  projectRailSections,
  sameProjectPath,
  savePinnedProjects,
  saveProjectRailOrder,
  syncProjectRailOrder,
  type RecentProject,
} from "../lib/recents";
import {
  loadTabGroupColors,
  loadTabGroupCustomColors,
  loadTabGroupLabels,
  TAB_GROUP_LABELS_CHANGED,
  loadTabGroupMascots,
  resolveTabGroupColor,
  resolveTabGroupColorIndex,
  resolveTabGroupCustomColor,
  resolveTabGroupLabel,
  resolveTabGroupLogo,
  resolveTabGroupMascot,
  saveTabGroupColor,
  saveTabGroupCustomColor,
  saveTabGroupLabel,
  saveTabGroupMascot,
} from "../lib/tabGroups";
import { threadsToMarkRead } from "../lib/markRead";
import { batchActionOfMenuId, batchCounts, batchMenuRows, type BatchCounts } from "../lib/threadBatchMenu";
import { requestThreadBatch, type BatchScope } from "../lib/threadBatch";
import { selectionFor } from "../lib/threadBatchSelection";
import { loadLastSeen, seenFloor } from "../lib/sessionSeen";
import { markAllSeen, markSessionsSeen } from "../lib/sessionSeen";
import { sessionStore } from "../lib/tcserver/store";
import { WORK_CHATS, workspaceStore } from "../lib/tcserver/workspaces";
import { subscribeProjectRailActions } from "../lib/projectRailActions";
import {
  useWorkspaces,
  workspaceByPath,
  workspaceLabelKey,
} from "../lib/tcserver/workspaces";
import { RailHeading, RailRow } from "./RailRow";
import { SectorDot, WorkspaceGlyph, workspaceLook } from "./WorkspaceGlyph";
import { isWorkMenuAction, useOutboxFailed, useOutboxWaiting, useWorkOn, WORK_ADD_MENU, workRailPort } from "../lib/workSwitch";
import { warmWorkPlace, workPlaceRows } from "../lib/workPlaces";
import { diffWords, useWorkspaceMarks, WorkspaceMarkTrigger } from "./WorkspaceRowMarks";
import type { WorkspaceMark } from "../lib/sidebarRows";
import { DevModeSlot, TabVisitNav } from "./TitleBar";
import { UpdateRow, useUpdateRowState } from "./UpdateRow";
import { SignInRow, useSignInTarget } from "./SignInRow";
import { WatchedLine } from "./WatchedLine";
import { useVideoWatchers } from "../lib/videoWatchers";
import { UsageMeter } from "./UsageMeter";
import { RailWorking } from "./RailWorking";
import { useGitDiffStats } from "../lib/gitIndexStore";
import type { GitDiffStats } from "../lib/fs";
import { shell, shellStore, useShell, type AliaxPageId } from "../stores/shell";
import { useComputersMark } from "../lib/computers";
import { computersRailLabel, computersRailMark, railComputersView } from "../lib/computersPlace";
import { useDownBox } from "../lib/hostState";
import { useMastersMark } from "../lib/masters";
import { CUSTOMIZE, groupMenuRows } from "./TabGroupMenu";
import { RowsContextMenu, tidy, type MenuOpen, type MenuRow } from "./menuRows";
import { aliaxChunk, computersChunk, dialogsChunk, inboxChunk, loadChunk, mastersChunk, notesChunk, searchChunk, settingsChunk, customizeChunk, workOutboxChunk, workSearchChunk, workShellChunk } from "../surfaces/chunks";
import { openWorkSearch } from "../lib/workSearchPort";
import { shortcutFor } from "../lib/settings";

/** The Customize dialog loads with the click (its menu warms it). */
const CustomizeGroupDialog = customizeChunk.surface("CustomizeGroupDialog");
/** A workspace's Rename… and Remove… open their dialogs from the dialogs chunk. */
const RenameWorkspaceDialog = dialogsChunk.surface("RenameWorkspaceDialog");
const RemoveProjectDialog = dialogsChunk.surface("RemoveProjectDialog");
// The settings list rides the settings chunk with the pages it opens: it draws only while Settings is open. While the
// chunk lands its rows are drawn in bones, each in a rail row's box: 28px, its 16px glyph, 13px words.
const SettingsNav = settingsChunk.surface(
  "SettingsNav",
  <RailRowBones aria-hidden className="flex min-h-0 flex-1 flex-col gap-1 px-2 pt-7" names={["General", "Appearance", "New threads", "Accounts", "Notifications"]} />,
);
import { Kbd } from "../components/ui/kbd";
import { RailRowBones } from "./railBones";
import { StatusMark, UnreadMark } from "../components/ui/status";
import { isWorkWorkspace } from "../lib/workRow";

/** The workspace rows' warm on intent, off the first paint: asked for on the first hover, focus or press. */
const placeIntent = () => import("../lib/placeIntent");

/** Whether a rail row asks git for its change counts: only the selected one, never the home, and never a Work
 *  workspace, whose folder is a job's even when it sits inside a repo. */
export function railRowAsksGit(selectedPath: string | null, workspace: { kind?: string | null } | null | undefined): boolean {
  return selectedPath !== null && selectedPath !== "~" && !isWorkWorkspace(workspace);
}

/** The folder picker's title when it adds a workspace (⌘O's says "Open project"). */
export const ADD_WORKSPACE = "Add workspace";
/** The row menu's Rename…: the workspace's name, not its folder's. */
const RENAME = "rename";
/** The workspace menu's rows that never reach its host: they stay live while the host is away. */
const KEEP_WHEN_AWAY: ReadonlySet<string> = new Set(["pin", "unpin", "reveal", "move-up", "move-down"]);

const REVEAL_LABEL = IS_MAC
  ? "Reveal in Finder"
  : typeof navigator !== "undefined" && /Win/.test(navigator.platform)
    ? "Reveal in File Explorer"
    : "Open containing folder";

/** The project menu's rows after the label, colour and mascot: pin, reveal
 *  (in the desktop app only: a browser has no file manager), Mark all read,
 *  the fleet switches, then archive and remove (the folder stays; its
 *  threads go). */
export function projectMenuExtraItems(
  pinned: boolean,
  canRemove: boolean,
  counts: BatchCounts | null,
  desktop = !isWebMode(),
  move: MenuRow[] = [],
): MenuRow[] {
  const items: MenuRow[] = [
    pinned
      ? { kind: "item", id: "unpin", label: "Unpin workspace", icon: PinOff }
      : { kind: "item", id: "pin", label: "Pin workspace", icon: Pin },
    ...move,
    ...(desktop ? [{ kind: "item", id: "reveal", label: REVEAL_LABEL, icon: FolderOpen } as const] : []),
    { kind: "sep" },
    { kind: "item", id: "read", label: "Mark all read", icon: ListChecks },
    ...batchMenuRows(counts),
  ];
  if (canRemove) {
    items.push(
      { kind: "sep" },
      { kind: "item", id: "archive", label: "Archive", icon: Archive },
      { kind: "item", id: "delete", label: "Remove…", icon: Trash2, danger: true },
    );
  }
  return items;
}

/** The order with `id` moved one place up (-1) or down (1) in it; null at its end or when it is not there. */
export function moveInOrder(ids: readonly string[], id: string, step: -1 | 1): string[] | null {
  const at = ids.indexOf(id);
  const to = at + step;
  if (at < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}

/** Move up and Move down, the keyboard's way to reorder a workspace a drag moves: each disabled at its list's end. */
export function moveMenuRows(ids: readonly string[], id: string): MenuRow[] {
  if (!ids.includes(id) || ids.length < 2) return [];
  return [
    { kind: "item", id: "move-up", label: "Move up", icon: ArrowUpLong, disabled: moveInOrder(ids, id, -1) === null },
    { kind: "item", id: "move-down", label: "Move down", icon: ArrowDownLong, disabled: moveInOrder(ids, id, 1) === null },
  ];
}

type Props = {
  cwd: string;
  recents: RecentProject[];
  busyPaths?: Iterable<string>;
  /** Folders holding a thread blocked on the user. Outranks `busyPaths`. */
  needsYouPaths?: Iterable<string>;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onSearch?: () => void;
  onOpenInbox?: () => void;
  onOpenNotes?: () => void;
  /** The Accounts and Stats rows: the embedded Aliax pages. */
  onOpenAccountsPage?: (page: AliaxPageId) => void;
  /** The home: the chats outside every workspace. */
  onOpenChats?: () => void;
  /** The Work Chats: the Work threads outside every workspace (WORK_CHATS). */
  onOpenWorkChats?: () => void;
  /** The Outbox (Work's held items; its page is milestone 14's). */
  onOpenOutbox?: () => void;
  onSelectProject: (path: string) => void;
  /** Add a workspace: this machine's folder dialog, or a host's folders when `environmentId` is another machine. */
  /** The folder picker; Add workspace passes its own title. */
  onOpenProject: (environmentId?: string, title?: string) => void;
  onRemoveProject?: (path: string, options: { purgeData: boolean }) => Promise<void> | void;
  activeSessionId?: string;
  onSelectAgent?: (sessionId: string) => void;
  onOpenWhatsNew?: (version: string, markdown?: string) => void;
};

/** No port to hear: the + menu is shut. */
const noPort = (): (() => void) => () => undefined;
/** Work's rows as they change, while the + menu is open. */
const hearPort = (listener: () => void): (() => void) => workRailPort.get()?.subscribe?.(listener) ?? (() => undefined);

export function ProjectRail({
  cwd,
  recents,
  busyPaths,
  needsYouPaths,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  onSearch,
  onOpenInbox,
  onOpenNotes,
  onOpenAccountsPage,
  onOpenChats,
  onOpenWorkChats,
  onOpenOutbox,
  onSelectProject,
  onOpenProject,
  onRemoveProject,
  activeSessionId,
  onSelectAgent,
  onOpenWhatsNew,
}: Props) {
  const searchActive = useShell((s) => s.searchViewOpen);
  const inboxActive = useShell((s) => s.inboxViewOpen);
  const outboxActive = useShell((s) => s.outboxViewOpen);
  const computersActive = useShell((s) => s.computersViewOpen);
  const loadActive = useShell((s) => s.loadViewOpen);
  const mastersActive = useShell((s) => s.mastersViewOpen);
  /** The page above the Work workspaces that is open (lib/workPlaces.ts): its row is the selected one. */
  const workPlace = useShell((s) => s.workPlace);
  const notesActive = useShell((s) => s.notesViewOpen);
  const accountsPage = useShell((s) => s.accountsPage);
  const settingsOpen = useShell((s) => s.settingsOpen);
  const settingsSection = useShell((s) => s.settingsSection);
  /** A full-window view covers the list: no workspace row is selected. */
  const overlayOpen = searchActive || inboxActive || outboxActive || computersActive || mastersActive || loadActive || !!workPlace || notesActive || !!accountsPage;
  const resize = useDragResize({
    min: PROJECT_RAIL_WIDTH_MIN,
    max: () =>
      Math.min(PROJECT_RAIL_WIDTH_MAX, Math.floor(window.innerWidth * 0.35)),
    defaultWidth: PROJECT_RAIL_WIDTH_DEFAULT,
    initial: loadProjectRailWidth(),
    onCommit: saveProjectRailWidth,
  });
  // Taken apart at once: the pane's ref callback goes to a `ref` prop, which
  // would make the React Compiler read the whole object as a ref.
  const { attachPane, dragging, onPointerDown, reset, resizeTo, width } = resize;
  const sashKeys = useSashKeys({
    label: "Resize workspace rail",
    orientation: "vertical",
    value: width,
    min: PROJECT_RAIL_WIDTH_MIN,
    max: Math.min(PROJECT_RAIL_WIDTH_MAX, Math.floor(window.innerWidth * 0.35)),
    getSpan: (handle) => handle.closest(".app-shell")?.getBoundingClientRect().width || window.innerWidth,
    direction: 1,
    onChange: resizeTo,
    onReset: reset,
  });
  const [railOrder, setRailOrder] = useState(loadProjectRailOrder);
  const [pinnedPaths, setPinnedPaths] = useState(loadPinnedProjects);
  // Labels, colours and mascots key by workspace id so two folders that
  // share a basename stay apart.
  const workspaces = useWorkspaces();
  const labelKey = (path: string) => workspaceLabelKey(workspaces, path, projectName(path));
  /** A row's name: a label of this window's own, else the workspace's (workspace.rename), else its folder's. */
  const nameOf = (path: string, projectKey = labelKey(path)) =>
    resolveTabGroupLabel(projectKey, groupLabels, workspaceByPath(workspaces, path)?.name ?? basename(path));
  const [groupLabels, setGroupLabels] = useState(loadTabGroupLabels);
  useEffect(() => {
    const refresh = () => setGroupLabels(loadTabGroupLabels());
    window.addEventListener(TAB_GROUP_LABELS_CHANGED, refresh);
    return () => window.removeEventListener(TAB_GROUP_LABELS_CHANGED, refresh);
  }, []);
  const [groupColors, setGroupColors] = useState(loadTabGroupColors);
  const [groupMascots, setGroupMascots] = useState(loadTabGroupMascots);
  const [groupCustomColors, setGroupCustomColors] = useState(
    loadTabGroupCustomColors,
  );
  // The project whose menu is open (its ⋯ reads expanded) and whose Customize dialog is.
  const [menuPath, setMenuPath] = useState<string | null>(null);
  // While Work's + menu is open its rows follow Work's state (a Retry's answer replaces the row in place).
  const addOpen = menuPath === WORK_ADD_MENU;
  const openPort = useSyncExternalStore(addOpen ? hearPort : noPort, () => (addOpen ? workRailPort.get() : null));
  const [customizing, setCustomizing] = useState<{ path: string; projectKey: string } | null>(null);
  const [renaming, setRenaming] = useState<{ workspaceId: string; name: string; projectKey: string } | null>(null);
  const projectMenu = useRef<((at: MenuOpen) => void) | null>(null);
  const [removing, setRemoving] = useState<{
    path: string;
    name: string;
  } | null>(null);
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  // The list's cut edge over the foot fades over 24px (DESIGN "Shadow"): one hook on the list, none on a row; the
  // list's box is watched too, so a section that opens or a workspace added sets the edge without a scroll.
  const listEdges = useOverflowEdges<HTMLDivElement>("y", { content: true });
  const attachList = useCallback(
    (el: HTMLDivElement | null) => {
      lockOverscroll(el);
      scrollRef.current = el;
      listEdges(el);
    },
    [lockOverscroll, listEdges],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const groupLogos = useTabGroupLogos();
  const groupLooks = useMemo(
    () => ({ logos: groupLogos, mascots: groupMascots, colors: groupColors, customColors: groupCustomColors }),
    [groupLogos, groupMascots, groupColors, groupCustomColors],
  );
  // Workspaces only: a thread's project folder never earns a row of its own.
  const allProjects = useMemo(() => collectRailProjects(recents, null), [recents]);
  const sections = useMemo(
    () => projectRailSections(recents, null, railOrder, pinnedPaths),
    [pinnedPaths, railOrder, recents],
  );
  // One list for every host: a workspace linked across hosts is one row
  // with every copy's threads (lib/linkedRail.ts); each host's status sits
  // in its own row at the foot (HostRows).
  // A Work workspace lists under the Work heading, and only while Work is on.
  const workOn = useWorkOn();
  const allRows = useMemo(() => mergeRailSections(sections, workspaces), [sections, workspaces]);
  const { work: workRows, ...rows } = useMemo(() => splitWorkRows(allRows, workspaces, workOn), [allRows, workspaces, workOn]);
  // Work's menus and pages ride their own chunk: asked for only once a host has Work on.
  useEffect(() => {
    if (workOn) workShellChunk.preload();
  }, [workOn]);
  /** The rail row a workspace folder sits in (its own, or its link's). */
  const rowOf = (path: string): RailItem | undefined =>
    [...rows.pinned, ...rows.projects, ...workRows].find((row) => row.paths.some((p) => sameProjectPath(p, path)));
  /** The status map's key for a row: its link's leader path. */
  const statusKey = useMemo(() => aliasKeys(workspaces).path, [workspaces]);
  const busy = useMemo(() => {
    const set = new Set<string>();
    for (const path of busyPaths ?? []) set.add(path);
    return set;
  }, [busyPaths]);
  const needsYou = useMemo(() => {
    const set = new Set<string>();
    for (const path of needsYouPaths ?? []) set.add(path);
    return set;
  }, [needsYouPaths]);
  const railStatuses = useWorkspaceMarks();
  // "Mark all read": every thread on one workspace and its copies, or on
  // every host (the latter raises the seen floor too, as the View menu's
  // item does). It and the project menu's counts read the stores when they
  // run: subscribing here re-rendered every rail row on every meta push.
  const markRead = (path: string | null): void => {
    const { ids, at } = threadsToMarkRead(sessionStore.metas(), workspaceStore.getSnapshot(), path === null ? null : (rowOf(path)?.paths ?? path));
    if (path === null) markAllSeen(ids, at);
    else markSessionsSeen(ids, at);
  };
  /** The fleet switches' scope for a row: every copy's folder. */
  const projectScope = (path: string, projectKey: string): BatchScope => ({
    kind: "project",
    path,
    paths: rowOf(path)?.paths ?? [path],
    name: nameOf(path, projectKey),
  });

  useEffect(() => {
    setRailOrder((prev) => {
      const synced = syncProjectRailOrder(prev, allProjects);
      if (synced.join("\0") === prev.join("\0")) return prev;
      saveProjectRailOrder(synced);
      return synced;
    });
  }, [allProjects]);

  useEffect(() => {
    setPinnedPaths((prev) => {
      const next = prev.filter((path) => allProjects.has(path));
      if (next.length === prev.length) return prev;
      savePinnedProjects(next);
      return next;
    });
  }, [allProjects]);


  const openProjectMenu = (path: string, x: number, y: number) => projectMenu.current?.({ x, y, id: path });

  /** A project's menu: Rename… and Customize… (the look), then pin, reveal, the fleet switches, archive and delete. */
  const projectMenuRows = (path: string | null): MenuRow[] | null => {
    if (!path) return null;
    if (path === WORK_ADD_MENU) return (openPort ?? workRailPort.get())?.addRows() ?? null;
    const projectKey = labelKey(path);
    // With Work on, a code workspace links to a LifeOS sector from its own menu; a Work workspace's is set when it is made.
    const sector = workOn && !workRows.some((row) => row.paths.some((p) => sameProjectPath(p, path))) ? (workRailPort.get()?.sectorRows(path) ?? []) : [];
    // With Work on, a code workspace and a job link to each other from their own menus (docs/agents/workspace-links.md).
    const linkTo = workOn ? (workRailPort.get()?.linkRows?.(path) ?? []) : [];
    // With the row's host away its verbs are held, the host's state their reason; the look and the order stay his.
    const held = hostsHeld(rowOf(path)?.hosts ?? []);
    // A key that may only read (D5): the host verbs are not drawn at all, the window's own rows stay.
    const hosts = (rowOf(path)?.hosts ?? []).filter((id): id is string => !!id);
    const mayWrite = hosts.length === 0 || hosts.some((id) => linkMay(id, "session.archive"));
    const keyRows = (rows: MenuRow[]): MenuRow[] => (mayWrite ? rows : tidy(rows.filter((row) => row.kind !== "item" || KEEP_WHEN_AWAY.has(row.id))));
    const rows = groupMenuRows({
      actions: false,
      extra: sector.concat(linkTo, heldRows(keyRows(projectMenuExtraItems(
        pinnedPaths.some((pinned) => (rowOf(path)?.paths ?? [path]).some((p) => sameProjectPath(pinned, p))),
        Boolean(onRemoveProject),
        batchCounts(sessionStore.metas(), { catalog: workspaceStore.getSnapshot(), lastSeen: loadLastSeen(), floor: seenFloor(), scope: projectScope(path, projectKey) }),
        undefined,
        moveMenuRows(pinnedIds.includes(path) ? pinnedIds : projectIds, path),
      )), held, KEEP_WHEN_AWAY)),
    });
    // A folder the catalog has not listed yet has no workspace to rename.
    return workspaceByPath(workspaces, path) && mayWrite ? [...heldRows([{ kind: "item", id: RENAME, label: "Rename…", icon: Pencil }], held), ...rows] : rows;
  };

  const onProjectRename = (projectKey: string, label: string) => {
    saveTabGroupLabel(projectKey, label);
    setGroupLabels(loadTabGroupLabels());
  };

  const onProjectColorChange = (
    projectKey: string,
    colorIndex: number | null,
  ) => {
    saveTabGroupColor(projectKey, colorIndex);
    setGroupColors(loadTabGroupColors());
    setGroupCustomColors(loadTabGroupCustomColors());
  };

  const onProjectMascotChange = (projectKey: string, name: string | null) => {
    saveTabGroupMascot(projectKey, name);
    setGroupMascots(loadTabGroupMascots());
  };

  const onProjectCustomColorChange = (projectKey: string, color: string) => {
    saveTabGroupCustomColor(projectKey, color);
    setGroupColors(loadTabGroupColors());
    setGroupCustomColors(loadTabGroupCustomColors());
  };

  const reorderSubset = (
    fullOrder: string[],
    subsetOrder: string[],
    subsetPaths: Set<string>,
  ) => {
    const next: string[] = [];
    let subsetIndex = 0;
    for (const path of fullOrder) {
      if (!subsetPaths.has(path)) {
        next.push(path);
        continue;
      }
      if (subsetIndex < subsetOrder.length) {
        next.push(subsetOrder[subsetIndex++]);
      }
    }
    return next;
  };

  const onReorderPinned = (ids: string[]) => {
    const subset = new Set(pinnedIds);
    const next = reorderSubset(railOrder, ids, subset);
    setRailOrder(next);
    saveProjectRailOrder(next);
  };

  const onReorderProjects = (ids: string[]) => {
    const subset = new Set(projectIds);
    const next = reorderSubset(railOrder, ids, subset);
    setRailOrder(next);
    saveProjectRailOrder(next);
  };

  const onTogglePin = (path: string) => {
    // A linked row pins and unpins as one: every copy's folder.
    const paths = rowOf(path)?.paths ?? [path];
    const isPinned = pinnedPaths.some((pinned) => paths.some((p) => sameProjectPath(pinned, p)));
    const next = isPinned
      ? pinnedPaths.filter((pinned) => !paths.some((p) => sameProjectPath(pinned, p)))
      : [...pinnedPaths, path];
    setPinnedPaths(next);
    savePinnedProjects(next);
  };

  const onProjectMenuPick = (action: string, path: string | null) => {
    if (!path) return;
    if (isWorkMenuAction(action)) {
      workRailPort.get()?.pick(action, path === WORK_ADD_MENU ? null : path);
      return;
    }
    const projectKey = labelKey(path);
    const workspace = workspaceByPath(workspaces, path);
    if (action === RENAME && workspace) setRenaming({ workspaceId: workspace.id, name: nameOf(path, projectKey), projectKey });
    else if (action === CUSTOMIZE) setCustomizing({ path, projectKey });
    else if (action === "pin" || action === "unpin") onTogglePin(path);
    else if (action === "move-up" || action === "move-down") {
      const pinnedRow = pinnedIds.includes(path);
      const next = moveInOrder(pinnedRow ? pinnedIds : projectIds, path, action === "move-up" ? -1 : 1);
      if (next) (pinnedRow ? onReorderPinned : onReorderProjects)(next);
    }
    else if (action === "reveal") void revealPath(path);
    else if (action === "read") markRead(path);
    else if (batchActionOfMenuId(action)) {
      const scope = projectScope(path, projectKey);
      void requestThreadBatch(batchActionOfMenuId(action)!, scope, () => selectionFor(scope));
    } else if (action === "archive") {
      onRemoveProject?.(path, { purgeData: false });
    } else if (action === "delete") {
      setRemoving({
        path,
        name: nameOf(path, projectKey),
      });
    }
  };

  // The sidebar's workspace menu opens these through the rail.
  useEffect(
    () =>
      subscribeProjectRailActions((action) => {
        if (action.kind === "menu") {
          openProjectMenu(action.path, action.x, action.y);
        } else {
          setRemoving({ path: action.path, name: nameOf(action.path) });
        }
      }),
    [groupLabels, workspaces],
  );

  // The host's work, so the verb waits and a refusal stays in the confirm.
  const onConfirmDelete = () => (removing ? onRemoveProject?.(removing.path, { purgeData: true }) : undefined);

  // The draggable rows: a linked row moves as one, by its lead folder.
  const pinnedIds = rows.pinned.map((item) => item.path);
  // With nothing in the list, its own row adds the first workspace and the
  // heading drops its +, so the action is on screen once.
  const noWorkspaces = rows.pinned.length === 0 && rows.projects.length === 0;
  const projectIds = rows.projects.map((item) => item.path);
  const pinnedSortable = useSortable(pinnedIds, onReorderPinned, {
    axis: "y",
    onActivate: onSelectProject,
  });
  const projectSortable = useSortable(projectIds, onReorderProjects, {
    axis: "y",
    onActivate: onSelectProject,
  });
  const workIds = workRows.map((item) => item.path);
  const onReorderWork = (ids: string[]) => {
    const next = reorderSubset(railOrder, ids, new Set(workIds));
    setRailOrder(next);
    saveProjectRailOrder(next);
  };
  const workSortable = useSortable(workIds, onReorderWork, { axis: "y", onActivate: onSelectProject });
  // The Work heading's + lists the sectors with no workspace yet (work/shell/WorkRailHost.tsx).
  // The control that asked (the + or the Add workspace row) gets focus back when the menu closes.
  const openWorkAdd = (event: { currentTarget: HTMLElement }) => {
    const opener = event.currentTarget;
    const box = opener.getBoundingClientRect();
    void workShellChunk
      .load()
      .then(() => workRailPort.ready())
      .then(() => projectMenu.current?.({ x: box.left, y: box.bottom + 4, id: WORK_ADD_MENU, opener }));
  };
  const outboxWaiting = useOutboxWaiting();
  const outboxFailed = useOutboxFailed();
  const inboxUnseen = useInboxUnseen();
  const computersBox = useDownBox();
  const computersMark = computersRailMark(useComputersMark(), !!computersBox);
  const topIds = railTopRows({
    chats: onOpenChats !== undefined,
    notes: onOpenNotes !== undefined,
    aliax: onOpenAccountsPage !== undefined,
    // Work Chats sits under the Work heading (`workChatsRow`), never in this group.
    workChats: false,
    // Always while Work is on: Sent and the grants are reached from it with nothing waiting.
    outbox: workOn && onOpenOutbox !== undefined,
    // The desktop app's alone: the page reads the main process's own links (lib/masters.ts).
    masters: !isWebMode(),
  });
  // A chats row's end: the unread dot, then needs you or working.
  const chatsTrailing = (key: string) => {
    const state = needsYou.has(key) ? "waiting" : busy.has(key) ? "working" : null;
    const unread = !!railStatuses.get(key)?.unread;
    if (!state && !unread) return null;
    return (
      <>
        {unread ? <UnreadMark /> : null}
        {state ? <StatusMark state={state} word={false} /> : null}
      </>
    );
  };
  // Work Chats: under the Work heading, after the pages above the workspaces (Today, Projects, Review), before the jobs.
  const workChatsRow = () => (
    <RailRow
      key="workChats"
      icon={MessageMultiple}
      label="Work Chats"
      ariaLabel={chatsAriaLabel(busy.has(WORK_CHATS), needsYou.has(WORK_CHATS), "Work Chats", !!railStatuses.get(WORK_CHATS)?.unread)}
      onClick={onOpenWorkChats}
      actOnPress
      selected={!overlayOpen && cwd === WORK_CHATS}
      trailing={chatsTrailing(WORK_CHATS)}
    />
  );
  const topRow = (id: RailTopRowId) => {
    switch (id) {
      case "search":
        return (
          <RailRow
            key={id}
            icon={Search}
            label="Search"
            selected={searchActive}
            onClick={onSearch}
            intent={searchChunk.intent}
            tooltip={<Kbd>{keyHint("mod+K")}</Kbd>}
          />
        );
      case "inbox":
        return (
          <RailRow
            key={id}
            icon={Inbox}
            label="Inbox"
            ariaLabel={inboxUnseen ? "Inbox, new items" : "Inbox"}
            emphasis={inboxUnseen}
            selected={inboxActive}
            onClick={onOpenInbox}
            intent={inboxChunk.intent}
          />
        );
      case "outbox":
        // Plain muted count: held is not "needs you" (docs/DESIGN.md "Held is not Needs you"); a failed send takes the failed mark in its place.
        return <RailRow key={id} icon={Outbox} label="Outbox" trailing={outboxFailed > 0 ? <StatusMark state="failed" word={false} /> : outboxWaiting || null} selected={outboxActive} onClick={onOpenOutbox} intent={workOutboxChunk.intent} />;
      case "masters":
        return <MastersRailRow key={id} selected={mastersActive} />;
      case "computers":
        // No count: amber while a driven screen needs him or the box is down, the still working dot while anything is
        // driven; it opens the view its mark is about, else the one he last used (docs/DESIGN.md "Computers").
        return (
          <RailRow
            key={id}
            icon={Desktop}
            label="Computers"
            ariaLabel={computersRailLabel(computersMark, computersBox)}
            trailing={computersMark ? <StatusMark state={computersMark.state} word={false} /> : null}
            selected={computersActive}
            onClick={() => shell.openComputers(railComputersView(computersMark, shellStore.getState().computersView))}
            intent={computersChunk.intent}
          />
        );
      case "load":
        // Each computer's CPU and memory and Docket's part (docs/agents/host-load.md): no mark, the page says what is tight.
        return <RailRow key={id} icon={Activity} label="Load" selected={loadActive} onClick={shell.openLoad} intent={loadChunk.intent} />;
      case "workChats":
        return workChatsRow();
      case "read":
        return <RailRow key={id} icon={ListChecks} label="Mark all read" onClick={() => markRead(null)} />;
      case "notes":
        return <RailRow key={id} icon={StickyNote} label="Notes" selected={notesActive} onClick={onOpenNotes} intent={notesChunk.intent} />;
      case "chats":
        return (
          <RailRow
            key={id}
            icon={MessageSquare}
            label="Chats"
            ariaLabel={chatsAriaLabel(busy.has("~"), needsYou.has("~"), "Chats", !!railStatuses.get("~")?.unread)}
            onClick={onOpenChats}
            actOnPress
            selected={!overlayOpen && cwd === "~"}
            trailing={chatsTrailing("~")}
          />
        );
      case "accounts":
      case "stats":
        return (
          <RailRow
            key={id}
            icon={id === "accounts" ? Users : ChartBar}
            label={id === "accounts" ? "Accounts" : "Stats"}
            selected={accountsPage === id}
            onClick={() => onOpenAccountsPage?.(id)}
            intent={aliaxChunk.intent}
          />
        );
    }
  };
  return (
    <nav
      ref={attachPane}
      aria-label="Main"
      className="sidebar-glass relative flex shrink-0 flex-col border-r border-border"
    >
      <div
        className="flex h-10 shrink-0 select-none items-center pr-1.5"
        data-tauri-drag-region="deep"
      >
        {IS_MAC ? <div className="w-[78px] shrink-0" /> : null}
        <DevModeSlot />
        <TabVisitNav
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          onGoBack={onGoBack}
          onGoForward={onGoForward}
          onTogglePanel={settingsOpen ? undefined : shell.toggleProjectRail}
          panelActive
        />
      </div>

      {settingsOpen ? (
        <SettingsNav
          section={settingsSection}
          onSelect={shell.selectSettingsSection}
          onClose={shell.closeSettings}
        />
      ) : (
        <>
          <div
            ref={attachList}
            data-rail-list
            // Three whole rows' pitch (28px and the 4px between) at least: a short window's foot scrolls before it
            // takes the workspaces' last room (RailFoot).
            className={`flex min-h-24 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-none pb-2 ${OVERFLOW_FADE_Y_EDGE}`}
          >
            <RowsContextMenu
              label="Workspace actions"
              lazyMount
              rowsFor={projectMenuRows}
              onPick={onProjectMenuPick}
              onOpenChange={(open, path) => {
                setMenuPath(open ? path : null);
                if (open) customizeChunk.preload();
              }}
              openRef={projectMenu}
            >
            <div className="flex shrink-0 flex-col">
            <div className="shrink-0 px-2">{topIds.map(topRow)}</div>
            {rows.pinned.length > 0 ? (
              <ProjectSection
                label="Pinned"
                items={rows.pinned}
                statusKey={statusKey}
                cwd={cwd}
                busy={busy}
                needsYou={needsYou}
                railStatuses={railStatuses}
                activeSessionId={activeSessionId ?? null}
                onSelectAgent={onSelectAgent}
                sortable={pinnedSortable}
                searchActive={overlayOpen}
                onSelect={onSelectProject}
                onOpenMenu={openProjectMenu}
                pinned
                onTogglePin={onTogglePin}
                menuPath={menuPath}
                groupLabels={groupLabels}
                groupLooks={groupLooks}
              />
            ) : null}

            <ProjectSection
              label="Workspaces"
              items={rows.projects}
              statusKey={statusKey}
              onAdd={noWorkspaces ? undefined : () => onOpenProject(undefined, ADD_WORKSPACE)}
              emptyRow={
                noWorkspaces ? <RailRow icon={FolderPlus} label="Add workspace…" onClick={() => onOpenProject(undefined, ADD_WORKSPACE)} /> : null
              }
              cwd={cwd}
              busy={busy}
              needsYou={needsYou}
              railStatuses={railStatuses}
              activeSessionId={activeSessionId ?? null}
              onSelectAgent={onSelectAgent}
              sortable={projectSortable}
              searchActive={overlayOpen}
              onSelect={onSelectProject}
              onOpenMenu={openProjectMenu}
              pinned={false}
              onTogglePin={onTogglePin}
              menuPath={menuPath}
              groupLabels={groupLabels}
              groupLooks={groupLooks}
            />
            {workOn ? (
              <ProjectSection
                label="Work"
                addLabel="Add Work workspace"
                headingBefore={workSearchMark()}
                items={workRows}
                statusKey={statusKey}
                onAdd={workRows.length === 0 ? undefined : openWorkAdd}
                addExpanded={menuPath === WORK_ADD_MENU}
                // The pages above the workspaces (Today, Projects, Review), each selected while its page is open, then Work Chats.
                lead={[...workPlaceRows().map((place) => {
                  const warm = () => warmWorkPlace(place.id, "intent");
                  const shortcut = shortcutFor("Work", place.label);
                  const selected = workPlace === place.id;
                  return (
                    <RailRow
                      key={place.id}
                      icon={place.icon}
                      label={place.label}
                      selected={selected}
                      onClick={() => shell.openWorkPlace(place.id)}
                      actOnPress
                      intent={{ onPointerEnter: warm, onFocus: warm }}
                      tooltip={shortcut ? <Kbd>{shortcut}</Kbd> : undefined}
                    />
                  );
                }), ...(onOpenWorkChats ? [workChatsRow()] : [])]}
                emptyRow={
                  workRows.length === 0 ? (
                    <RailRow icon={Plus} label="Add workspace…" ariaLabel="Add Work workspace…" onClick={(event) => openWorkAdd(event)} />
                  ) : null
                }
                cwd={cwd}
                busy={busy}
                needsYou={needsYou}
                railStatuses={railStatuses}
                activeSessionId={activeSessionId ?? null}
                onSelectAgent={onSelectAgent}
                sortable={workSortable}
                searchActive={overlayOpen}
                onSelect={onSelectProject}
                onOpenMenu={openProjectMenu}
                pinned={false}
                pinnable={false}
                onTogglePin={onTogglePin}
                menuPath={menuPath}
                groupLabels={groupLabels}
                groupLooks={groupLooks}
              />
            ) : null}
            </div>
            </RowsContextMenu>
          </div>
          <RailFoot
            activeSessionId={activeSessionId}
            working
            openPath={cwd}
            onSelectThread={onSelectAgent}
            onOpenWhatsNew={onOpenWhatsNew}
            onAddWorkspace={(environmentId) => onOpenProject(environmentId, ADD_WORKSPACE)}
          />
        </>
      )}
      {customizing ? (
        <CustomizeGroupDialog
          environmentId={environmentOfCwd(customizing.path) ?? registry.primary().environmentId}
          groupId={customizing.projectKey}
          label={nameOf(customizing.path, customizing.projectKey)}
          colorIndex={resolveTabGroupColorIndex(customizing.projectKey, groupColors, groupCustomColors)}
          customColor={resolveTabGroupCustomColor(customizing.projectKey, groupCustomColors)}
          currentColor={resolveTabGroupColor(customizing.projectKey, groupColors, groupCustomColors, customizing.projectKey)}
          logoPath={resolveTabGroupLogo(customizing.projectKey, groupLogos)}
          logoProject={customizing.projectKey}
          mascotName={resolveTabGroupMascot(customizing.projectKey, groupMascots)}
          mascotProject={customizing.projectKey}
          onSave={async (look) => {
            // A workspace's name is its own (workspace.rename), one for every window; a folder not listed yet keeps a label.
            const workspace = workspaceByPath(workspaces, customizing.path);
            if (!workspace) onProjectRename(customizing.projectKey, look.name);
            else {
              if (look.name && look.name !== workspace.name) await renameWorkspace(workspace.id, look.name);
              onProjectRename(customizing.projectKey, "");
            }
            if (look.customColor) onProjectCustomColorChange(customizing.projectKey, look.customColor);
            else onProjectColorChange(customizing.projectKey, look.colorIndex);
            onProjectMascotChange(customizing.projectKey, look.mascot);
          }}
          onClose={() => setCustomizing(null)}
        />
      ) : null}
      {renaming ? (
        <RenameWorkspaceDialog
          workspaceId={renaming.workspaceId}
          name={renaming.name}
          // A label of this window's own would hide the new name.
          onRenamed={() => onProjectRename(renaming.projectKey, "")}
          onClose={() => setRenaming(null)}
        />
      ) : null}
      {removing ? (
        <RemoveProjectDialog
          name={removing.name}
          path={removing.path}
          onConfirm={onConfirmDelete}
          onCancel={() => setRemoving(null)}
          onDone={() => setRemoving(null)}
        />
      ) : null}
      <div
        {...sashKeys}
        className={`absolute inset-y-0 -right-px z-10 w-1.5 cursor-col-resize touch-none outline-none focus-visible:bg-accent ${
          dragging ? "bg-foreground/12" : "hover:bg-foreground/7"
        }`}
        onPointerDown={onPointerDown}
      />
    </nav>
  );
}

type SortableHandle = ReturnType<typeof useSortable>;
/** The saved logos, mascots and colours every row's glyph reads. */
type GroupLooks = Parameters<typeof workspaceLook>[1];

/** The Work heading's search mark: Work search (lib/workSearchPort.ts), its key in the tip, its chunk warmed by a hover or focus. */
const workSearchMark = () => ({ label: "Search Work", icon: Search, onClick: () => openWorkSearch(), shortcut: shortcutFor("Work", "Search Work"), intent: workSearchChunk.intent });

/** Whether a slot holds anything to draw: an empty list of rows draws no wrapper. */
function hasRows(node: ReactNode): boolean {
  return Array.isArray(node) ? node.some(hasRows) : node !== null && node !== undefined && node !== false;
}

function ProjectSection({
  label,
  addLabel = "Add workspace",
  addExpanded,
  headingBefore,
  pinnable = true,
  items,
  statusKey,
  indexOf,
  lead,
  emptyRow,
  onAdd,
  cwd,
  busy,
  needsYou,
  railStatuses,
  activeSessionId,
  onSelectAgent,
  sortable,
  searchActive,
  onSelect,
  onOpenMenu,
  pinned,
  onTogglePin,
  menuPath,
  groupLabels,
  groupLooks,
}: {
  label: string;
  /** The heading's + (Add workspace; Add Work workspace, which opens a menu). */
  addLabel?: string;
  /** The + opens a menu that is open now. */
  addExpanded?: boolean;
  /** A second verb on the heading, before its + (Work's search). */
  headingBefore?: Parameters<typeof RailHeading>[0]["before"];
  /** The rows offer Pin (a Work workspace's do not: it has its own heading). */
  pinnable?: boolean;
  items: RailItem[];
  /** The status map's key for a row's folder (its link's leader path). */
  statusKey: (path: string) => string;
  /** The row's place in the sortable's whole list; defaults to its place in `items`. */
  indexOf?: (item: RailItem) => number;
  /** Rows over the list that are not workspaces (Work's pages above them: Today). */
  lead?: ReactNode;
  /** The row that stands in for an empty list (Add workspace…). */
  emptyRow?: ReactNode;
  onAdd?: (event: { currentTarget: HTMLElement }) => void;
  cwd: string;
  busy: Set<string>;
  needsYou: Set<string>;
  railStatuses: Map<string, WorkspaceMark>;
  activeSessionId: string | null;
  onSelectAgent?: (sessionId: string) => void;
  sortable: SortableHandle;
  searchActive: boolean;
  onSelect: (path: string) => void;
  onOpenMenu: (path: string, x: number, y: number) => void;
  /** The section's rows are pinned: their glyph action unpins. */
  pinned: boolean;
  onTogglePin: (path: string) => void;
  /** The folder whose menu is open: its ⋯ stays shown. */
  menuPath: string | null;
  groupLabels: Record<string, string>;
  groupLooks: GroupLooks;
}) {
  return (
    <div className="shrink-0 px-2 pt-4">
      <RailHeading before={headingBefore} action={onAdd ? { label: addLabel, icon: Plus, onClick: onAdd, menu: addExpanded !== undefined, expanded: addExpanded } : undefined}>
        {label}
      </RailHeading>
      <div className="flex flex-col gap-1">
        {/* The rows before the cards (Work's pages) are plain rail rows: 28px apart in a column of their own, 4px over the cards, so pages and jobs read as two lists. */}
        {hasRows(lead) ? (
          <div data-rail-lead className="flex flex-col">
            {lead}
          </div>
        ) : null}
        {emptyRow}
        {items.map((item, index) => (
          <WorkspaceRow
            key={item.path}
            item={item}
            selectedPath={searchActive ? null : (item.paths.find((p) => sameProjectPath(p, cwd)) ?? null)}
            busy={item.paths.some((p) => pathIn(p, busy))}
            needsYou={item.paths.some((p) => pathIn(p, needsYou))}
            railStatus={railStatuses.get(statusKey(item.path))}
            activeSessionId={activeSessionId}
            onSelectAgent={onSelectAgent}
            sortable={sortable}
            index={indexOf ? indexOf(item) : index}
            onSelect={onSelect}
            onOpenMenu={onOpenMenu}
            pinned={pinned}
            pinnable={pinnable}
            onTogglePin={onTogglePin}
            menuOpen={menuPath !== null && item.paths.some((p) => sameProjectPath(p, menuPath))}
            groupLabels={groupLabels}
            groupLooks={groupLooks}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * One workspace, a container on the sidebar-group fill: its glyph (the
 * logo, else the repo icon, else the mascot: WorkspaceGlyph, the leader
 * copy's look), its alias-resolved name, the selected row's uncommitted
 * lines muted, the unread dot while a thread in it is unread, and the
 * state's one glyph as its trailing marks, and Pin or Unpin then ⋯ (the
 * same menu as a right-click) as its hover actions; drag reorders it.
 */
function WorkspaceRow({
  item,
  selectedPath,
  busy,
  needsYou,
  railStatus,
  activeSessionId,
  onSelectAgent,
  sortable,
  index,
  onSelect,
  onOpenMenu,
  pinned,
  pinnable,
  onTogglePin,
  menuOpen,
  groupLabels,
  groupLooks,
}: {
  item: RailItem;
  /** The copy of this row's workspace on screen, when the row is selected:
   *  its diff is that copy's, on that copy's host. */
  selectedPath: string | null;
  busy: boolean;
  needsYou: boolean;
  railStatus: WorkspaceMark | undefined;
  activeSessionId: string | null;
  onSelectAgent?: (sessionId: string) => void;
  sortable: SortableHandle;
  index: number;
  onSelect: (path: string) => void;
  onOpenMenu: (path: string, x: number, y: number) => void;
  pinned: boolean;
  pinnable: boolean;
  onTogglePin: (path: string) => void;
  menuOpen: boolean;
  groupLabels: Record<string, string>;
  groupLooks: GroupLooks;
}) {
  const workspaces = useWorkspaces();
  const workspace = workspaceByPath(workspaces, item.path);
  const workspaceId = workspace?.id ?? null;
  const offline = useHostsOffline(item.hosts);
  // Labels, colours and mascots key by the link's leader (lib/linkedRail.ts).
  const projectKey = workspaceLabelKey(workspaces, item.path, projectName(item.path));
  const name = resolveTabGroupLabel(projectKey, groupLabels, workspace?.name ?? basename(item.path));
  const look = workspaceLook(projectKey, groupLooks);
  const dragging = sortable.draggingId === item.path;
  const dropping = sortable.draggingId && sortable.toIndex === index && sortable.fromIndex !== null;
  const showStart = dropping && sortable.toIndex! < sortable.fromIndex!;
  const showEnd = dropping && sortable.toIndex! > sortable.fromIndex!;
  // Only the selected row asks git, on the bulk lane; the rest say nothing.
  const selected = selectedPath !== null;
  const stats = useGitDiffStats(selectedPath, railRowAsksGit(selectedPath, workspace));
  const changed = !!stats && (stats.additions > 0 || stats.deletions > 0);

  return (
      <RailRow
        rowRef={(el) => sortable.setItemRef(item.path, el)}
        data-host-offline={offline || undefined}
        data-rail-path={item.path}
        className={`@container/railrow touch-none ${dragging ? "relative z-10" : ""} ${offline ? "opacity-50" : ""}`}
        surface="group"
        glyph={
          // A Work workspace leads with its sector's dot where a code workspace has its glyph.
          workspace?.kind === "work" ? (
            <SectorDot sector={workspace.sector} />
          ) : (
            <WorkspaceGlyph
              logoPath={look.logoPath}
              mascotName={look.mascotName}
              color={look.color}
              projectKey={projectKey}
              workspaceId={workspaceId}
            />
          )
        }
        label={name}
        ariaLabel={workspaceRowAriaLabel(name, busy, needsYou, stats, !!railStatus?.unread)}
        selected={selected}
        trailingInteractive
        trailing={
          railStatus?.mark && workspaceId ? (
            <WorkspaceMarkTrigger
              mark={railStatus.mark}
              workspaceIds={item.workspaceIds.length > 0 ? item.workspaceIds : [workspaceId]}
              activeSessionId={activeSessionId}
              onSelectThread={onSelectAgent}
            />
          ) : null
        }
        trailingYield={
          changed || railStatus?.unread ? (
            <span className="flex items-center">
              {changed ? (
                // Muted: the colours belong to the Changes section. It shares the
                // hover actions' slot and fades as they show, and leaves for the
                // name in a rail under 15rem; the button's name still says it.
                <span data-workspace-diff className="pointer-events-none block pr-1 whitespace-nowrap @max-[15rem]/railrow:hidden">
                  {diffWords(stats.additions, stats.deletions)}
                </span>
              ) : null}
              {/* 20px wide: alone at the row's end its dot stands on the state glyph's column. */}
              {railStatus?.unread ? <UnreadMark className="w-5" /> : null}
            </span>
          ) : null
        }
        hoverActions={[
          ...(pinnable
            ? [
                {
                  label: pinned ? "Unpin workspace" : "Pin workspace",
                  icon: pinned ? PinOff : Pin,
                  onClick: () => onTogglePin(item.path),
                },
              ]
            : []),
          {
            label: "Workspace options",
            icon: MoreHorizontal,
            menu: true,
            expanded: menuOpen,
            onClick: (event) => onOpenMenu(item.path, event.clientX, event.clientY),
          },
        ]}
        // The row acts on release (it drags): its rest, focus and press warm the place (lib/placeIntent.ts).
        onPointerEnter={() => void placeIntent().then((m) => m.hoverPlace(item.path), () => {})}
        onPointerLeave={() => void placeIntent().then((m) => m.leavePlace(item.path), () => {})}
        onFocus={() => void placeIntent().then((m) => m.focusPlace(item.path), () => {})}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          if ((event.target as HTMLElement | null)?.closest("[data-no-drag]")) return;
          void placeIntent().then((m) => m.pressPlace(item.path), () => {});
          sortable.onItemPointerDown(item.path, event);
        }}
        // The sortable captures the pointer on this wrapper, so a mouse click
        // lands here, not on the row's button; a keyboard click bubbles here.
        onClickCapture={(event) => {
          if ((event.target as HTMLElement | null)?.closest("[data-no-drag]")) return;
          if (sortable.consumeClick()) return;
          onSelect(item.path);
        }}
        data-menu-id={item.path}
      >
        {showStart ? (
          <div className="pointer-events-none absolute inset-x-2 top-0 z-20 h-0.5 rounded-full bg-accent" />
        ) : null}
        {showEnd ? (
          <div className="pointer-events-none absolute inset-x-2 bottom-0 z-20 h-0.5 rounded-full bg-accent" />
        ) : null}
      </RailRow>
  );
}

function pathIn(path: string, paths: Set<string>): boolean {
  for (const other of paths) {
    if (sameProjectPath(path, other)) return true;
  }
  return false;
}

/** The rail's Chats entry: loose chats signal like a workspace card does. */
export function chatsAriaLabel(busy: boolean, needsYou: boolean, name = "Chats", unread = false): string {
  const parts = [name];
  if (needsYou) parts.push("needs you");
  else if (busy) parts.push("working");
  if (unread) parts.push("unread");
  return parts.join(", ");
}

/** A workspace row's name for assistive tech: the name, the one state that
 *  matters (needs you outranks working), then the selected row's
 *  uncommitted changes ("3 files changed, +12, -4"). */
export function workspaceRowAriaLabel(
  name: string,
  busy: boolean,
  needsYou = false,
  stats?: Pick<GitDiffStats, "files" | "additions" | "deletions"> | null,
  unread = false,
): string {
  const parts = [name];
  if (needsYou) parts.push("needs you");
  else if (busy) parts.push("working");
  if (unread) parts.push("unread");
  if (stats && (stats.files > 0 || stats.additions > 0 || stats.deletions > 0))
    parts.push(`${stats.files} ${stats.files === 1 ? "file" : "files"} changed`, `+${stats.additions}`, `-${stats.deletions}`);
  return parts.join(", ");
}

/**
 * The rail's Masters row (docs/LAYOUT.md "Masters"): the amber mark while a master needs him and nothing while
 * masters only work, which is most of the day; never a count. A part of its own, so the minute its rows are read
 * again by draws this row and not the rail.
 */
function MastersRailRow({ selected }: { selected: boolean }) {
  const mark = useMastersMark();
  return (
    <RailRow
      icon={Star}
      label="Masters"
      ariaLabel={mark ? "Masters, one needs you" : "Masters"}
      trailing={mark ? <StatusMark state={mark} word={false} /> : null}
      selected={selected}
      onClick={shell.openMasters}
      intent={mastersChunk.intent}
      tooltip={<Kbd>{keyHint("mod+shift+B")}</Kbd>}
    />
  );
}

export type RailTopRowId = "search" | "inbox" | "outbox" | "masters" | "computers" | "load" | "read" | "notes" | "chats" | "workChats" | "accounts" | "stats";

/** The rail's one navigation group, first in its list and with no heading:
 *  Search, Inbox, Mark all read, Notes (where the view can open), Chats
 *  (where the home is), then Accounts and Stats (where their pages open,
 *  never at /ui). */
export function railTopRows(facts: { chats: boolean; notes: boolean; aliax: boolean; workChats?: boolean; outbox?: boolean; masters?: boolean }): RailTopRowId[] {
  const rows: RailTopRowId[] = ["search", "inbox"];
  // Work's twins sit beside their code ones: the Outbox (whenever Work is on: Sent and the grants are reached from it with nothing waiting) after Inbox, Work Chats after Chats.
  if (facts.outbox) rows.push("outbox");
  // Masters, where its page can open (the desktop app): what needs him comes before what he may watch.
  if (facts.masters) rows.push("masters");
  // Computers is app-wide and always there: whatever an agent drives is reached from any workspace.
  rows.push("computers");
  // Load, beside the computers it measures: every host's CPU and memory, from any workspace.
  rows.push("load");
  rows.push("read");
  if (facts.notes) rows.push("notes");
  if (facts.chats) rows.push("chats");
  if (facts.workChats) rows.push("workChats");
  if (facts.aliax) rows.push("accounts", "stats");
  return rows;
}

export type RailFootRowId = "watched" | "signIn" | "update" | "hosts" | "away" | "settings";

/** The foot's rows, in order: the sign-in while this machine has no account,
 *  the update when there is one to act on, the hosts with two or more, the
 *  Away switch, then Settings. */
export function railFootRows(facts: { watched?: boolean; signIn: boolean; update: boolean; hosts: number }): RailFootRowId[] {
  const rows: RailFootRowId[] = [];
  // the sign that this computer is watched from elsewhere leads, with his Stop (WatchedLine.tsx)
  if (facts.watched) rows.push("watched");
  if (facts.signIn) rows.push("signIn");
  if (facts.update) rows.push("update");
  if (facts.hosts >= 2) rows.push("hosts");
  rows.push("away", "settings");
  return rows;
}

/**
 * The rail's foot under one hairline: the Working section (the rail's own),
 * its rows 16px under it, then the usage meter. The same foot, without
 * Working, sits under the workspace column while the rail is collapsed:
 * that column already lists the threads.
 */
export function RailFoot({
  activeSessionId,
  working = false,
  openPath,
  onSelectThread,
  onOpenWhatsNew,
  onAddWorkspace,
}: {
  activeSessionId?: string;
  /** Draw the Working section above the rows. */
  working?: boolean;
  /** The workspace open beside the rail: a Work one's threads leave Working, its column lists them. */
  openPath?: string;
  onSelectThread?: (sessionId: string) => void;
  onOpenWhatsNew?: (version: string, markdown?: string) => void;
  onAddWorkspace: (environmentId: string) => void;
}) {
  const environments = useEnvironments();
  const update = useUpdateRowState();
  const signIn = useSignInTarget();
  // Its cut edges fade over 24px once it scrolls (DESIGN "Shadow"): on a Mac the scrollbar hides, and the fade is
  // the one sign that Resume or Settings lies past the edge. Its content box is watched, so a strip that lands or
  // Working that opens sets the edge with no scroll.
  const footEdges = useOverflowEdges<HTMLDivElement>("y", { content: true });
  const watched = useVideoWatchers().length > 0;
  const ids = railFootRows({
    watched,
    signIn: signIn !== null,
    update: update !== null,
    hosts: environments.length,
  });
  const row = (id: RailFootRowId) => {
    switch (id) {
      case "watched":
        return <WatchedLine key={id} />;
      case "signIn":
        return signIn ? <SignInRow key={id} provider={signIn} /> : null;
      case "update":
        return <UpdateRow key={id} state={update} onOpenWhatsNew={onOpenWhatsNew} />;
      case "hosts":
        return <HostsRow key={id} onAddWorkspace={onAddWorkspace} />;
      case "away":
        return <AwayRow key={id} />;
      case "settings":
        return (
          <RailRow
            key={id}
            icon={Settings}
            label="Settings"
            onClick={() => shell.openSettings()}
            intent={settingsChunk.intent}
            tooltip={<Kbd>{keyHint("mod+,")}</Kbd>}
          />
        );
    }
  };
  // At its own height while the window has room; in a short window it gives way to the list's three rows and
  // scrolls inside itself, so Working, the rows, the usage and the limits strip's Resume all stay in reach.
  return (
    <div
      ref={footEdges}
      data-rail-foot
      className={`flex min-h-0 shrink flex-col overflow-x-hidden overflow-y-auto overscroll-none border-t border-border ${OVERFLOW_FADE_Y_EDGE}`}
    >
      <div className="flex shrink-0 flex-col">
        {working ? <RailWorking activeSessionId={activeSessionId} openPath={openPath} onSelect={onSelectThread} /> : null}
        <div className="flex flex-col p-2">{ids.map(row)}</div>
        <UsageMeter sessionId={activeSessionId} />
      </div>
    </div>
  );
}

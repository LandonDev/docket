import { failureReason } from "../lib/threadActionFailure";
import { useHostsOffline } from "./hostOffline";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { restoreScrollTop } from "../lib/scrollActivity";
import { bareKey } from "../lib/keys";
import { RowsContextMenu, RowsMenu, tidy, type MenuRow } from "./menuRows";
import { useThreadMenu } from "./useThreadMenu";
import { HostGlyph } from "./HostGlyph";
import { ONE_HOST, rowHosts, spansHosts } from "../lib/hostSpan";
import {
  Archive,
  Briefcase,
  ArchiveRestore,
  ChevronRight,
  FileText,
  GitBranch,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings,
  Trash2,
} from "./icons";
import { agentSummaryParts, leadStripped, modelLabel, type AgentSummary } from "../lib/threads/agents";
import { AGENT_GLYPHS, THREAD_MENU_ICONS } from "../surfaces/threads/threadTypes";
import { TypeGlyph } from "../surfaces/threads/TypeGlyph";
import { STATUS_ON_TIP, STATUS_WORD, StatusMark, UnreadMark, statusText, type ThreadState } from "../components/ui/status";
import { reveal, yields } from "../components/ui/reveal";
import { Button } from "../components/ui/button";
import { ItemButton } from "../components/ui/item";
import { ROW_OPEN, ROW_SHOWS } from "../components/ui/press";
import { Input } from "../components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { Tip, useTruncated } from "../components/tip";
import { cn } from "../lib/cn";
import { Collapsible, CollapsibleContent } from "../components/ui/collapsible";
import { DISCLOSURE_CHEVRON } from "../components/ui/disclosure";
import {
  cardTasks,
  pausedElapsed,
  projectCardStatus,
  runningElapsed,
} from "../lib/projectCardModel";
import { SESSION_LIST_PAGE } from "../lib/sessionListWindow";
import { useLastSeen, useSeenFloor } from "../lib/sessionSeen";
import {
  projectCardCounts,
  cardLines,
  nextPage,
  projectCardAriaLabel,
  rowState,
  type CardCount,
  type CardLine,
  type GroupMark,
  type MasterBlock,
  sessionItemIndex,
  sidebarItems,
  windowRows,
  type SidebarItem,
} from "../lib/sidebarRows";
import { duration } from "../lib/duration";
import { timeAgo } from "../lib/format";
import { useClock, useSlowClock } from "../lib/turnClock";
import { tallyRender } from "../lib/devRenders";
import { batchActionOfMenuId, batchCounts, batchMenuId, batchMenuRows } from "../lib/threadBatchMenu";
import { requestThreadBatch, type BatchScope } from "../lib/threadBatch";
import { selectionFor } from "../lib/threadBatchSelection";
import { sessionStore } from "../lib/tcserver/store";
import { archiveDormantThreads } from "../lib/archiveDormantThreads";
import { dormantByType, dormantThreads, focusedTree, marksAtRest, threadStatus } from "../lib/threadStripModel";
import { sameSet, useKept } from "../lib/keptValue";
import { archiveLinked, projectHomeNow, renameLinked } from "../lib/projectHome";
import { sessionPrefetch } from "../lib/sessionPrefetch";
import { useSessionMetasWhere } from "../lib/tcserver/metaSelect";
import { useOnScreen } from "../lib/onScreen";
import { useDocumentVisible } from "../hooks/paneVisibility";
import { usePlanReady } from "../hooks/usePlanReady";
import type { ProjectMeta, SessionMeta, WorkspaceMeta } from "../lib/tcserver/types";
import { useWorkspaceCatalog, useWorkspaces, WORK_CHATS, workspaceIdOf } from "../lib/tcserver/workspaces";
import { isWorkThread, isWorkWorkspace } from "../lib/workRow";
import { ProviderLead, TrailingType, markWords } from "./RowMarks";
import { LIFEOS_CARD, openWorkView, useLifeosProjects, useWorkHosts, workColumnPort } from "../lib/workSwitch";
import { loadToast } from "../components/ui/toaster";
import { actionFailed } from "../lib/threadActionToast";
import { subagentRows, subagentRowsOpen, useSubagentRows } from "../stores/subagentRows";
import { threadsCovered, useShell } from "../stores/shell";
import {
  cardThreads,
  groupWorkspaceSessions,
  threadRow,
  withLifeosCards,
  keepRowCaches,
  rowCacheFor,
  scopeTest,
  type ProjectGroup,
  type ThreadRow,
} from "../lib/workspaceSessions";
import { cameFrom, linkedGroups } from "../lib/linkedThreads";
import type { WorkColumnKind } from "../lib/sidebarRows";
import { dialogsChunk, workShellChunk } from "../surfaces/chunks";
import type { WorkProjectRow } from "../work/shell/columnModel";
import { Bone, Bones } from "../components/bones";
import { EmptyState } from "../surfaces/SurfaceSkeleton";
import { RAIL_SCROLL_MARGIN_PX, RailRows } from "./railRows";

// A Work job's projects and threads, and Work Chats' archived row (work/shell/WorkColumnRows.tsx): Work's chunk,
// never the first paint's; the projects wait as bones, the rest as nothing: the section's heading, then each project
// in a rail row's box (28px, the lead's dot, 13px words) holding a sample name.
const WorkProjectsSection = workShellChunk.surface(
  "WorkProjectsSection",
  <div aria-hidden className="flex flex-col gap-1">
    <Bones label="">
      <div className="flex flex-col gap-1">
        <p className="flex h-7 w-full items-center px-3 text-xs font-medium text-muted-foreground">
          Projects
        </p>
        {["Spring league schedule", "Site refresh"].map((name) => (
          <div key={name} className="flex h-7 items-center gap-2 px-3 text-[13px]">
            <span className="grid size-4 shrink-0 place-items-center">
              <Bone className="size-3 rounded-full" />
            </span>
            <span className="min-w-0 truncate">{name}</span>
          </div>
        ))}
      </div>
    </Bones>
  </div>,
);
const WorkThreadsSection = workShellChunk.surface("WorkThreadsSection");
const WorkArchivedRow = workShellChunk.surface("ArchivedRow");
const LinkedThreadsSection = workShellChunk.surface("LinkedThreadsSection");

// Opened from a project's menu; mounted only while open (chrome/dialogs.ts).
const ProjectSettingsDialog = dialogsChunk.surface("ProjectSettingsDialog");
const PreambleDialog = dialogsChunk.surface("PreambleDialog");
const ProjectTeardownDialog = dialogsChunk.surface("ProjectTeardownDialog");

type Props = {
  /** Null: the home, the chats outside every workspace. */
  workspaceId: string | null;
  /** The workspace's copies on other hosts with it, the leader's first
   *  (lib/linkedRail.ts): their threads interleave as one list. */
  workspaceIds?: readonly string[] | null;
  selectedProjectId: string | null;
  activeSessionId?: string;
  onSelectProject: (projectId: string | null) => void;
  onOpenSession: (sessionId: string) => void;
  onNewChat: (projectId: string | null) => void;
  onNewProject: () => void;
  onRenameSession: (sessionId: string, title: string) => void;
  onDeleteSession: (sessionId: string) => void;
  /** The element that scrolls the column (the sidebar's), as state: the
   *  list attaches to it the render it arrives. */
  scroller: HTMLElement | null;
};

type Dialog =
  | { kind: "settings"; project: ProjectMeta }
  | { kind: "preamble"; project: ProjectMeta }
  | { kind: "teardown"; project: ProjectMeta; action: "archive" | "delete" };

// --- clocks ---------------------------------------------------------------

// --- small parts -----------------------------------------------------------

/** Where a "N more" row sits: on its list's own columns. In a project card
 *  it is a 28px row laid 4px in from the card's sides, under its lines, its
 *  label on the card's titles (12px inset, the 12px mark and the 12px glyph
 *  8px apart: 52px from the card's edge); in a thread list it is one of the
 *  list's 32px rows, its label on their titles (12px inset, the 16px glyph,
 *  8px: 36px). */
const MORE_PLACE = { card: "h-7 pl-12", list: "h-8 pl-9" } as const;

/** The row behind which a windowed list keeps the rest: a row of 13px words
 *  on its list's title column (`MORE_PLACE`), the /5 hover fill at once (as
 *  the Working section's "N more"). */
export function MoreRow({ hidden, onMore, place }: { hidden: number; onMore: () => void; place: keyof typeof MORE_PLACE }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onMore}
      data-more-row={place}
      className={cn(
        "w-full justify-start gap-2 text-[13px] font-normal text-muted-foreground tabular-nums transition-none hover:bg-chrome-hover hover:text-foreground",
        MORE_PLACE[place],
      )}
    >
      {hidden} more
    </Button>
  );
}

const MORE_REVEAL = `${reveal("row", { row: true, overlay: true })} data-popup-open:pointer-events-auto data-popup-open:opacity-100 data-popup-open:delay-(--dur-instant)`;

/** A row's one hover action: ⋯, the same menu a right-click opens, as the
 *  menu's trigger. It takes the trailing slot's place by opacity, as the
 *  rail's rows do: hover waits, so a pointer crossing the column flashes
 *  nothing; keyboard focus and an open menu show it at once, and a mouse
 *  click does not hold it. */
function moreTrigger(className?: string) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label="More"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      className={cn(
        "text-muted-foreground hover:text-foreground",
        // The one reveal (reveal.ts) on the trigger itself, which a menu renders
        // as its own: its own open state holds it.
        MORE_REVEAL,
        className,
      )}
    >
      <MoreHorizontal className="size-3.5" />
    </Button>
  );
}


/** The trailing slot fades while the row's hover action shows, and stays
 *  away while its menu is open (the pointer has gone into the menu), so the
 *  two never draw over each other. */
const YIELDS = yields("row");

export function InlineRename({
  value,
  className,
  onCommit,
  onCancel,
}: {
  value: string;
  className: string;
  onCommit: (title: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const done = useRef(false);
  // Ended from the keyboard, focus goes to the row's More, which mounts
  // again in the same commit that removes the field; a blur leaves focus
  // where the person put it.
  const field = useRef<HTMLInputElement>(null);
  const byKey = useRef(false);
  useLayoutEffect(() => {
    const row = field.current?.closest<HTMLElement>("[data-thread-row], [data-project-row]") ?? null;
    return () => {
      if (!byKey.current || !row) return;
      queueMicrotask(() => row.querySelector<HTMLElement>('[aria-label="More"]')?.focus());
    };
  }, []);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    const next = draft.trim();
    if (next && next !== value) onCommit(next);
    else onCancel();
  };
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      byKey.current = !done.current;
      commit();
    }
    if (e.key === "Escape") {
      byKey.current = !done.current;
      done.current = true;
      onCancel();
    }
  };
  return (
    <Input
      ref={field}
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={onKey}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.currentTarget.select()}
      className={cn("h-auto rounded-md bg-background px-1.5 py-px leading-snug text-foreground", className)}
    />
  );
}

// --- rows ------------------------------------------------------------------

export type RowActions = {
  /** The open thread, for rows outside the column's `ActiveRowContext` (the
   *  Work column's, a test's); the column's rows ask `useActive`. */
  activeSessionId?: string;
  /** The focused session's root and children: "Archive dormant" spares them. */
  focusedTree: ReadonlySet<string>;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  /** The thread rows' one menu (chrome/useThreadMenu.tsx). */
  menu: RailThreadMenu;
  /** The row whose title is being renamed in place. */
  renamingId: string | null;
  onStartRename: (id: string | null) => void;
};

/** The thread menu as the rail's rows use it: stable across renders. */
export type RailThreadMenu = {
  rowsFor: (id: string) => readonly MenuRow[];
  onPick: (id: string, pick: string) => void;
  onOpenChange: (id: string, open: boolean) => void;
};

/** The column's open thread, held outside the rows' props: each row asks
 *  what it reads of it (`useActive`), so a switch renders the row it leaves
 *  and the row it reaches, never every card. */
type ActiveRow = {
  get(): string | undefined;
  /** The row drawn lit: none while a page (Today, Review, the Outbox, Settings) covers the threads (`threadsCovered`). */
  lit(): string | undefined;
  subscribe(listener: () => void): () => void;
  set(id: string | undefined, covered: boolean): void;
};

function createActiveRow(initial: string | undefined, initialCovered: boolean): ActiveRow {
  let id = initial;
  let covered = initialCovered;
  const listeners = new Set<() => void>();
  return {
    get: () => id,
    lit: () => (covered ? undefined : id),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next, nextCovered) {
      if (next === id && nextCovered === covered) return;
      id = next;
      covered = nextCovered;
      for (const listener of listeners) listener();
    },
  };
}

const ActiveRowContext = createContext<ActiveRow | null>(null);
const NO_STORE = () => () => undefined;

/** What a row reads of the open thread; `pick` answers a primitive, so a
 *  switch that does not touch the row renders nothing. */
function useActive<T extends string | boolean | null | undefined>(actions: RowActions, pick: (id: string | undefined) => T): T {
  const store = useContext(ActiveRowContext);
  return useSyncExternalStore(store?.subscribe ?? NO_STORE, () => pick(store ? store.get() : actions.activeSessionId));
}

/** Whether a thread row draws lit: the open thread, unless a page covers the threads. */
function useLit(actions: RowActions, threadId: string): boolean {
  const store = useContext(ActiveRowContext);
  return useSyncExternalStore(store?.subscribe ?? NO_STORE, () => (store ? store.lit() : actions.activeSessionId) === threadId);
}

/** Scrolls the list's selected row into view when the selection moves, and
 *  only then: a list the virtualizer re-mounts around an unchanged selection
 *  must not tug the scroller. */
function useRevealActive(activeSessionId: string | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const was = useRef(activeSessionId);
  useEffect(() => {
    if (activeSessionId === was.current) return;
    was.current = activeSessionId;
    ref.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [activeSessionId]);
  return ref;
}

/** The subagent fold in a root row's tail: how many, whether they show, the flip. */
type Fold = { count: number; open: boolean; noun: "subagent" | "thread"; onToggle: () => void };

/** A row's state and what its tooltip says about it: the word, then the
 *  activity, the failure or the round's tally (docs/DESIGN.md "Status vocabulary"). */
/** The rail's planning threads whose plan awaits its build (usePlanReady), by id. */
export const PlanReadyContext = createContext<Readonly<Record<string, boolean>>>({});

export function rowMark(row: ThreadRow, planReady = false): { state: ThreadState; detail: string | null; label: string } {
  const state = rowState(row, planReady);
  const status = threadStatus({
    planReady,
    status: row.status,
    treeHasPaused: row.treeHasPaused,
    treeCanContinue: row.treeCanContinue,
    activity: row.activity,
    statusDetail: row.statusDetail,
    tasks: row.tasks,
    failure: row.failure,
    background: row.background,
    busyWith: row.busyWith,
  });
  const same = status.state === state;
  const detail = same ? [status.detail, status.tally].filter(Boolean).join(", ") || null : null;
  return { state, detail, label: statusText(state, detail) };
}

/** The mark at a row's end: the glyph alone, its word and detail as its
 *  label (the row's tooltip says them), or the glyph and its word (`word`,
 *  the popover's rows). Nothing on a settled row. */
function RowMark({ row, word }: { row: ThreadRow; word?: boolean }) {
  const { state, label } = rowMark(row, !!useContext(PlanReadyContext)[row.id]);
  if (!marksAtRest(state)) return null;
  if (word) return <StatusMark state={state} className="shrink-0" />;
  return <StatusMark state={state} word={false} aria-label={label} />;
}

/** A master's done tally over its batch: settled threads of all of them. */
export function batchTally(row: ThreadRow): { done: number; total: number } | null {
  if (!row.batch?.length) return null;
  const done = row.batch.filter((b) => !marksAtRest(rowState(b))).length;
  return { done, total: row.batch.length };
}

const ROW =
  "group/row relative flex w-full cursor-default items-center gap-2 rounded-md px-3 text-left text-[13px] has-[>[data-row-open]:active]:bg-foreground/12";

// The open control laid over the row and what the row shows above it: the
// shared recipe (components/ui/press.ts), whose fold and ⋯ are buttons of
// their own beside it, never inside it.

/**
 * A thread row, presentational: a root in the workspace column (32px, its
 * type's glyph in the lead column, so its title sits in the project name's
 * column) or a child one step in (a subagent or a batch thread, 28px, the
 * role's plain glyph or the type's tinted one before its title, what a
 * running one does after). It ends in its mark: the glyph alone, the word,
 * what it is about and a child's model on hover. Unread is weight on the title, never a dot.
 * Selection is a `muted` fill; nothing tints a paused row.
 */
export function ThreadRowView({
  row,
  selected = false,
  offline = false,
  child = false,
  word = false,
  fold,
  title,
  onOpen,
  menuId,
  more,
  onRename,
  className,
}: {
  row: ThreadRow;
  selected?: boolean;
  offline?: boolean;
  child?: boolean;
  /** The mark with its word (the popover, where the width allows it); a
   *  failed row then prints the host's verdict under its title. */
  word?: boolean;
  fold?: Fold;
  /** In place of the title: the rename field. */
  title?: ReactNode;
  onOpen?: () => void;
  /** The row's thread for the list's one right-click menu (`data-menu-id`). */
  menuId?: string;
  /** The row's ⋯ menu, over the mark on hover and focus. */
  more?: ReactNode;
  onRename?: () => void;
  /** The root's radius inside a padded surface (the popover's 8px, concentric with its 12px). */
  className?: string;
}) {
  const tally = batchTally(row);
  const RoleGlyph = child && row.agentType ? AGENT_GLYPHS[row.agentType] : null;
  // What a running subagent does: the host's detail, else an old host's activity.
  const live = child && row.running ? leadStripped(row.activity ?? "", "working", row.statusDetail) : "";
  const editing = title != null;
  const planReady = !!useContext(PlanReadyContext)[row.id];
  const verdict = word && row.failure && rowState(row) === "failed" ? row.failure : null;
  const mark = rowMark(row, planReady);
  // In the popover a watching row says what it waits on under its title, on the title's edge, as a failed row
  // says its verdict; its glyph alone ends the row ("Watching" would only repeat the glyph).
  const waits = word && !verdict && mark.state === "watching" && mark.detail ? mark.detail : null;
  const under = verdict ?? waits;
  const shownTitle = row.title || (child && !row.masterId ? "Subagent" : "Untitled");
  // A Work root leads with its provider and says a type other than chat after its title (chrome/RowMarks.tsx).
  const work = !child && isWorkThread(row);
  const named = work ? [shownTitle, ...markWords(row)].join(", ") : shownTitle;
  // Hover and focus put More over the glyph, so the row itself says the
  // word and its detail: the pointer anywhere on it, or the keyboard on it.
  const state =
    !word && !editing && marksAtRest(mark.state) ? (
      <StatusMark state={mark.state} glyph={false} detail={mark.detail} className={STATUS_ON_TIP} />
    ) : null;
  // A subagent's model is said on hover, never at the row's end: a row ends in its glyph.
  const model = child && !editing && row.provider && row.model ? modelLabel(row.provider, row.model) : null;
  const detail =
    state && model ? (
      <span className="flex gap-2">
        <span>{state}</span>
        <span>{model}</span>
      </span>
    ) : (
      state ?? model
    );
  // A cut title is the row's one tooltip too: the whole title, the word under it.
  const { ref: titleRef, cut } = useTruncated(shownTitle);
  const tip =
    cut && !editing ? (
      <span className="flex flex-col text-left">
        <span>{shownTitle}</span>
        {detail ? <span className="font-normal text-background/60">{detail}</span> : null}
      </span>
    ) : (
      detail
    );
  const element = (
    <ItemButton
      data-row-open
      aria-current={selected || undefined}
      aria-label={marksAtRest(mark.state) && !word ? `${named}, ${mark.label}` : named}
      // The popover's row draws its state in words; a reader hears them as the row's description.
      aria-description={word && marksAtRest(mark.state) ? mark.label : undefined}
      onPointerDown={(event) => {
        if (event.button === 0 && bareKey(event)) sessionPrefetch.press(row.id);
      }}
      onFocus={() => sessionPrefetch.request(row.id)}
      onClick={() => onOpen?.()}
      className={ROW_OPEN}
    />
  );
  const view = (
    <div
      data-host-offline={offline || undefined}
      data-thread-row
      onPointerEnter={() => sessionPrefetch.enter(row.id)}
      onPointerLeave={() => sessionPrefetch.leave(row.id)}
      onDoubleClick={onRename}
      data-menu-id={menuId}
      className={cn(
        ROW,
        under ? "min-h-8 py-1.5" : child ? "h-7" : "h-8",
        selected ? "bg-sidebar-group-selected text-foreground" : "text-muted-foreground hover:bg-chrome-hover hover:text-foreground",
        offline && "opacity-50",
        className,
      )}
    >
      {editing ? null : (
        // Always the same tree, the tooltip disabled when there is nothing to
        // say, so a focused row keeps its focus when its thread settles.
        <Tooltip disabled={!tip}>
          <TooltipTrigger render={element} />
          {tip ? <TooltipContent side="right">{tip}</TooltipContent> : null}
        </Tooltip>
      )}
      {/* The lead column: a root's type glyph (a Work root's provider); under it a child's one step in. */}
      <span aria-hidden className={cn(ROW_SHOWS, "grid size-4 shrink-0 place-items-center")}>
        {child ? null : work ? <ProviderLead provider={row.provider} /> : <TypeGlyph type={row.threadType} className="size-3" />}
      </span>
      {RoleGlyph ? (
        <span aria-hidden className={cn(ROW_SHOWS, "grid size-4 shrink-0 place-items-center text-muted-foreground")}>
          <RoleGlyph className="size-3" />
        </span>
      ) : child && row.threadType ? (
        <span aria-hidden className={cn(ROW_SHOWS, "grid size-4 shrink-0 place-items-center")}>
          <TypeGlyph type={row.threadType} className="size-3" />
        </span>
      ) : null}
      {editing ? (
        title
      ) : under ? (
        <span aria-hidden className={cn(ROW_SHOWS, "flex min-w-0 flex-1 flex-col gap-0.5")}>
          <span ref={titleRef} className="truncate">
            {shownTitle}
          </span>
          <span className="truncate text-xs text-muted-foreground" data-row-under>
            {under}
          </span>
        </span>
      ) : (
        <span aria-hidden ref={titleRef} className={cn(ROW_SHOWS, "min-w-0 truncate", live ? "shrink" : "flex-1", row.unread && "font-medium text-foreground")}>
          {shownTitle}
        </span>
      )}
      {!editing ? (
        <>
          {work && row.threadType && row.threadType !== "chat" ? (
            <span aria-hidden className={cn(ROW_SHOWS, "flex shrink-0")}>
              <TrailingType type={row.threadType} />
            </span>
          ) : null}
          <span aria-hidden className={cn(ROW_SHOWS, "flex shrink-0")}>
            <HostGlyph environmentId={row.environmentId} />
          </span>
          {live ? (
            <span aria-hidden className={cn(ROW_SHOWS, "min-w-0 flex-1 truncate text-xs text-muted-foreground")} data-activity>
              {live}
            </span>
          ) : null}
          {fold ? (
            <Button
              variant="ghost"
              size="xs"
              aria-expanded={fold.open}
              aria-label={`${fold.open ? "Hide" : "Show"} ${fold.count} ${fold.noun}${fold.count === 1 ? "" : "s"}`}
              onClick={(e) => {
                e.stopPropagation();
                fold.onToggle();
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              className="relative h-5 gap-0.5 px-1 text-xs font-normal tabular-nums text-muted-foreground after:absolute after:-inset-y-0.5 after:inset-x-0 after:content-[''] hover:text-foreground"
            >
              <ChevronRight
                className={cn(
                  "size-3",
                  DISCLOSURE_CHEVRON,
                  fold.open && "rotate-90",
                )}
              />
              {fold.count}
            </Button>
          ) : null}
          <span aria-hidden className={cn(ROW_SHOWS, "flex shrink-0 items-center gap-2", more && YIELDS)}>
            {tally ? (
              <span className={cn("text-xs tabular-nums", tally.done === tally.total ? "text-success" : "text-muted-foreground")}>
                {tally.done}/{tally.total}
              </span>
            ) : null}
            <span className={cn("grid shrink-0 place-items-center", word ? "min-w-4" : "size-4")}>
              <RowMark row={row} word={word && !waits} />
            </span>
          </span>
          {more}
        </>
      ) : null}
    </div>
  );
  return view;
}

const ChatRow = memo(function ChatRow({
  thread,
  actions,
  fold,
}: {
  thread: ThreadRow;
  actions: RowActions;
  fold?: Fold;
}) {
  tallyRender("railRow");
  const offline = useHostsOffline([thread.environmentId]);
  const renaming = actions.renamingId === thread.id;
  const selected = useLit(actions, thread.id);
  return (
    <ThreadRowView
      row={thread}
      selected={selected}
      offline={offline}
      fold={fold}
      onOpen={() => actions.onOpen(thread.id)}
      menuId={thread.id}
      more={<MoreMenu id={thread.id} menu={actions.menu} />}
      onRename={() => actions.onStartRename(thread.id)}
      title={
        renaming ? (
          <InlineRename
            value={thread.title}
            className="text-[13px]"
            onCommit={(t) => {
              actions.onStartRename(null);
              actions.onRename(thread.id, t);
            }}
            onCancel={() => actions.onStartRename(null)}
          />
        ) : undefined
      }
    />
  );
});

/** A rail row's ⋯: the thread's menu from its trigger. */
export function MoreMenu({ id, menu, className = "absolute top-1/2 right-1 -translate-y-1/2" }: { id: string; menu: RailThreadMenu; className?: string }) {
  return (
    <RowsMenu
      label="Thread actions"
      tip={{ label: "More", side: "right" }}
      trigger={moreTrigger(className)}
      rows={() => menu.rowsFor(id)}
      onPick={(pick) => menu.onPick(id, pick)}
      onOpenChange={(open) => menu.onOpenChange(id, open)}
      align="start"
    />
  );
}

/** A subagent under its root, or a batch thread under its master. */
const ChildRow = memo(function ChildRow({
  thread,
  actions,
}: {
  thread: ThreadRow;
  actions: RowActions;
}) {
  const offline = useHostsOffline([thread.environmentId]);
  const selected = useLit(actions, thread.id);
  return (
    <ThreadRowView
      row={thread}
      child
      selected={selected}
      offline={offline}
      onOpen={() => actions.onOpen(thread.id)}
      menuId={thread.id}
    />
  );
});

/** A root row and its subagents beneath it, or a master's batch threads
 *  (`batchHome`). They show while the root or one of them works, or while
 *  one is the open thread; otherwise the root's tail counts them and a
 *  click unfolds them (see subagentRows). */
const ThreadRows = memo(function ThreadRows({
  thread,
  actions,
}: {
  thread: ThreadRow;
  actions: RowActions;
}) {
  // A master's batch first, then its own subagents, never interleaved.
  const kids = useMemo(
    () => (thread.batch ? [...thread.batch, ...(thread.children ?? [])] : thread.children),
    [thread.batch, thread.children],
  );
  const count = kids?.length ?? 0;
  const kidActive = useActive(actions, (id) => !!id && !!kids?.some((c) => c.id === id));
  const auto = thread.running || kidActive || (kids?.some((c) => c.running) ?? false);
  const open = useSubagentRows((s) => count > 0 && subagentRowsOpen(s, thread.id, auto));
  const noun = thread.batch?.length ? "thread" : "subagent";
  const fold = useMemo<Fold | undefined>(
    () =>
      count > 0
        ? { count, open, noun, onToggle: () => subagentRows.toggle(thread.id, auto) }
        : undefined,
    [auto, count, noun, open, thread.id],
  );
  return (
    <>
      <ChatRow thread={thread} actions={actions} fold={fold} />
      {open ? kids?.map((c) => <ChildRow key={c.id} thread={c} actions={actions} />) : null}
    </>
  );
});

/** How many rows each windowed list shows, by list key; the root owns it so
 *  a section the virtualizer unmounts comes back as long as it was. */
type Pages = Record<string, number>;
const pageOf = (pages: Pages, key: string): number => pages[key] ?? SESSION_LIST_PAGE;

/** Root rows, one page at a time (`sessionListWindow`), the active row always in it. */
export const ThreadList = memo(function ThreadList({
  threads,
  actions,
  requested = SESSION_LIST_PAGE,
  onMore,
  className,
}: {
  threads: readonly ThreadRow[];
  actions: RowActions;
  requested?: number;
  onMore?: () => void;
  className: string;
}) {
  const ids = useMemo(() => new Set(threads.map((t) => t.id)), [threads]);
  const active = useActive(actions, (id) => (id && ids.has(id) ? id : undefined));
  const { shown, hidden } = windowRows(threads, requested, active);
  const ref = useRevealActive(active);
  return (
    <div ref={ref} className={className}>
      {shown.map((t) => (
        <ThreadRows key={t.id} thread={t} actions={actions} />
      ))}
      {hidden > 0 && onMore ? <MoreRow hidden={hidden} onMore={onMore} place="list" /> : null}
    </div>
  );
});

// --- project rows ----------------------------------------------------------

/** A fold's chevron: 14px, muted, a quarter turn when open. */
function FoldChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <ChevronRight
      aria-hidden
      className={cn(
        "size-3.5 shrink-0 text-muted-foreground",
        DISCLOSURE_CHEVRON,
        open && "rotate-90",
        className,
      )}
    />
  );
}

/**
 * An archived project's row, presentational: the chevron, the name and,
 * for a live caller, one word at the end, the project's loudest state.
 * Its threads fold under it.
 */
export function ProjectRowView({
  name,
  open,
  selected = false,
  unread = false,
  mark,
  title,
  onClick,
  menu,
  onRename,
}: {
  name: string;
  open: boolean;
  selected?: boolean;
  unread?: boolean;
  mark: GroupMark<ThreadRow> | null;
  /** In place of the name: the rename field. */
  title?: ReactNode;
  onClick?: () => void;
  /** The project's menu: its right-click and its ⋯ show the same rows. */
  menu?: { rows: () => readonly MenuRow[]; onPick: (id: string) => void };
  onRename?: () => void;
}) {
  const editing = title != null;
  const row = (
    <div
      data-project-row
      onDoubleClick={onRename}
      className={cn(ROW, "h-8 hover:bg-chrome-hover", selected || unread ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
    >
      {editing ? null : (
        <ItemButton
          data-row-open
          aria-expanded={open}
          aria-current={selected || undefined}
          aria-label={mark ? `${name}, ${STATUS_WORD[mark.state]}` : name}
          onClick={() => onClick?.()}
          className={ROW_OPEN}
        />
      )}
      <span aria-hidden className={cn(ROW_SHOWS, "grid size-4 shrink-0 place-items-center")}>
        <FoldChevron open={open} />
      </span>
      {editing ? title : <span aria-hidden className={cn(ROW_SHOWS, "min-w-0 flex-1 truncate", unread && "font-medium")}>{name}</span>}
      {!editing ? (
        <>
          {mark ? <StatusMark aria-hidden state={mark.state} className={cn(ROW_SHOWS, "shrink-0", menu && YIELDS)} /> : null}
          {menu ? (
            <RowsMenu
              label="Project actions"
              tip={{ label: "More", side: "right" }}
              trigger={moreTrigger("absolute top-1/2 right-1 -translate-y-1/2")}
              rows={menu.rows}
              onPick={menu.onPick}
              align="start"
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
  return menu ? (
    <RowsContextMenu label="Project actions" lazyMount rowsFor={menu.rows} onPick={(pick) => menu.onPick(pick)}>
      {row}
    </RowsContextMenu>
  ) : (
    row
  );
}

// --- project cards -----------------------------------------------------------

type CardMenu = { rows: () => readonly MenuRow[]; onPick: (id: string) => void };

/** A card line's 12px lead: the state's glyph, so titles one level down
 *  share one column whatever the mark; empty for an unread line. `still`
 *  draws working as a dot, for a line under its master's. */
function LineMark({ state, still, label }: { state: ThreadState | null; still?: boolean; label?: string }) {
  // A mark that stands for its word (a paused line's): the word on hover and to a reader, never on the line.
  if (label && state && marksAtRest(state)) {
    return (
      <Tip label={label}>
        <span role="img" aria-label={label} data-line-mark className="grid size-3 shrink-0 place-items-center">
          <StatusMark state={state} word={false} still={still} className="[&_svg]:size-3" />
        </span>
      </Tip>
    );
  }
  return (
    <span aria-hidden className="grid size-3 shrink-0 place-items-center">
      {state && marksAtRest(state) ? <StatusMark state={state} word={false} still={still} className="[&_svg]:size-3" /> : null}
    </span>
  );
}

/** A line's type glyph: the thread's kind at 12px, muted. */
function LineGlyph({ thread }: { thread: ThreadRow }) {
  return <TypeGlyph type={thread.threadType} className="size-3" />;
}

const LINE = "flex h-6 min-w-0 items-center gap-2";
const LINE_TIME = "shrink-0 tabular-nums text-muted-foreground";
/** Elapsed shows from three seconds in, as at 303: a turn that ends at once never flashes a clock. */
const SHOWS_ELAPSED_MS = 3000;

/** A fixed time for a card's clocks (a fixture, a test); null reads the live tickers. */
export const CardNowContext = createContext<number | null>(null);

/** A working line's elapsed: the one part of a card the second hand moves.
 *  It reads the shared second ticker while its thread runs (the half-minute
 *  one otherwise), so a tick renders this span alone, never the card. */
function LineElapsed({ thread, seen }: { thread: ThreadRow; seen: boolean }) {
  const fixed = useContext(CardNowContext);
  // The second hand runs only while the line can be seen (on screen or about
  // to be, the document shown); else the half-minute one keeps its text.
  const fast = useClock(fixed === null && thread.running && seen);
  const slow = useSlowClock(fixed === null && !(thread.running && seen));
  const now = fixed ?? (fast || slow);
  const ms = runningElapsed(thread, now);
  return now > 0 && ms >= SHOWS_ELAPSED_MS ? <span className={LINE_TIME}>{duration(ms)}</span> : null;
}

/** The card's last-active time ("3m"), on the half-minute ticker. */
function CardAgo({ latest, yields }: { latest: number; yields: boolean }) {
  const fixed = useContext(CardNowContext);
  const live = useSlowClock(fixed === null && latest > 0);
  const ago = latest > 0 ? timeAgo(latest, fixed ?? (live || Date.now())) : "";
  return ago ? <span className={cn("shrink-0 tabular-nums text-muted-foreground", yields && YIELDS)}>{ago}</span> : null;
}

/** An implementation thread's tally and current task, under its title. */
function TaskLine({ tasks, indent }: { tasks: NonNullable<ThreadRow["tasks"]>; indent: string }) {
  return (
    <span className={cn("flex h-4 min-w-0 items-center gap-1 text-muted-foreground", indent)}>
      <span className={cn("shrink-0 tabular-nums", tasks.done === tasks.total && "text-success")}>
        {tasks.done}/{tasks.total}
      </span>
      {tasks.current ? <span className="min-w-0 truncate">{tasks.current}</span> : null}
    </span>
  );
}

/** A thread's working subagents in the fleet's words: the count in medium
 *  weight, then each live state 4px on, needs you and failed in their tone. */
const AgentsLine = memo(function AgentsLine({ summary, indent }: { summary: AgentSummary; indent: string }) {
  tallyRender("agentsLine");
  return (
    <span className={cn("flex h-4 min-w-0 items-center gap-1 text-muted-foreground", indent)} data-agents-line>
      {agentSummaryParts(summary).map((part, i) => (
        <span key={part.text} className={cn("shrink-0 truncate", i === 0 && "font-medium", part.tone)}>
          {part.text}
        </span>
      ))}
    </span>
  );
});

/** One root's line: its mark, type glyph, title and host; at the end the
 *  elapsed while it works, or the frozen elapsed while paused, in the same right-aligned seat. A paused line's
 *  lead glyph says Paused on hover and to a reader; the word is not on the line. */
export function ThreadLine({ kind, thread }: { kind: "working" | "paused" | "unread"; thread: ThreadRow }) {
  const tasks = kind === "unread" ? null : cardTasks(thread);
  const line = useRef<HTMLSpanElement>(null);
  const onScreen = useOnScreen(line);
  const page = useDocumentVisible();
  return (
    <span ref={line} className="flex min-w-0 flex-col" data-card-line={kind}>
      <span className={LINE}>
        <LineMark state={kind === "unread" ? null : rowState(thread)} label={kind === "paused" ? STATUS_WORD.paused : undefined} />
        <LineGlyph thread={thread} />
        <span className={cn("min-w-0 flex-1 truncate", kind === "unread" ? "font-medium text-foreground" : "text-muted-foreground")}>
          {thread.title || "Untitled"}
        </span>
        <HostGlyph environmentId={thread.environmentId} />
        {kind === "working" ? <LineElapsed thread={thread} seen={onScreen && page} /> : null}
        {kind === "paused" ? <span className={LINE_TIME}>{duration(pausedElapsed(thread))}</span> : null}
      </span>
      {tasks ? <TaskLine tasks={tasks} indent="pl-10" /> : null}
    </span>
  );
}

/** A master and its batch: its line with the batch's done tally, its own
 *  working subagents, each batch thread with something to say one step
 *  in, and the queued ones as one count. Settled batch threads are the tally.
 *  The block has one moving mark, at its head: the master's line spins while
 *  anything in the block works (`block.lead`), whatever the master's own
 *  state, and a working batch thread under it draws a dot. */
const MasterLines = memo(function MasterLines({ block }: { block: MasterBlock }) {
  tallyRender("masterLines");
  const { master, unread, done, total } = block;
  return (
    <span className="flex min-w-0 flex-col" data-card-line="master">
      <span className={LINE}>
        <LineMark state={unread && !marksAtRest(block.lead) ? null : block.lead} />
        <LineGlyph thread={master} />
        <span className={cn("min-w-0 flex-1 truncate", unread ? "font-medium text-foreground" : "text-muted-foreground")}>
          {master.title || "Untitled"}
        </span>
        <HostGlyph environmentId={master.environmentId} />
        <span className={cn(LINE_TIME, done === total && "text-success")}>
          {done}/{total}
        </span>
      </span>
      {block.agents ? <AgentsLine summary={block.agents} indent="pl-10" /> : null}
      {block.lines.map(({ thread, state, agents }) => (
        <BatchLine key={thread.id} thread={thread} state={state} agents={agents} />
      ))}
      {block.queued > 0 ? (
        <span className={cn(LINE, "pl-4 text-muted-foreground")}>
          <LineMark state="queued" />
          <span>{block.queued} queued</span>
        </span>
      ) : null}
    </span>
  );
});

/** A batch thread's line one step in, memoized on its row (kept while it
 *  reads the same): one child settling renders its line, not the block's. */
const BatchLine = memo(function BatchLine({ thread, state, agents }: MasterBlock["lines"][number]) {
  const tasks = state === "working" ? cardTasks(thread) : null;
  const line = useRef<HTMLSpanElement>(null);
  const onScreen = useOnScreen(line);
  const page = useDocumentVisible();
  return (
    <span ref={line} className="flex min-w-0 flex-col pl-4">
      <span className={LINE}>
        <LineMark state={state} still />
        <LineGlyph thread={thread} />
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{thread.title || "Untitled"}</span>
        <HostGlyph environmentId={thread.environmentId} />
        {tasks ? (
          <span className={cn(LINE_TIME, tasks.done === tasks.total && "text-success")}>
            {tasks.done}/{tasks.total}
          </span>
        ) : state === "working" ? (
          <LineElapsed thread={thread} seen={onScreen && page} />
        ) : null}
      </span>
      {agents ? <AgentsLine summary={agents} indent="pl-10" /> : null}
    </span>
  );
});

/** The count line's facts, two spaces apart: needs you in amber and failed
 *  in red with their glyphs, the rest muted. A quiet fact that does not fit
 *  gives way whole, from the last: each is its own word in a one-line run
 *  that wraps what does not fit out of its 16px (the empty 16px `before:`
 *  item, which Chromium drops without a height, lets even the first one go), never cut to "1 do…". */
function CountLine({ counts }: { counts: readonly CardCount[] }) {
  // The loud counts lead, each by its glyph and tone; the quiet ones that
  // follow are one comma run in muted, so no two facts differ by space alone.
  const loud = counts.filter((c): c is CardCount & { kind: "waiting" | "failed" } => c.kind === "waiting" || c.kind === "failed");
  const quiet = counts.filter((c) => c.kind !== "waiting" && c.kind !== "failed");
  return (
    <span className="mt-1 flex h-4 min-w-0 items-center gap-1 tabular-nums text-muted-foreground" data-card-counts>
      {loud.map((c) => (
        // A glyph keeps 8px from the count before it, as from its own word.
        <StatusMark key={c.kind} state={c.kind} word={c.text} className="shrink-0 font-normal not-first:ms-1 [&_svg]:size-3" />
      ))}
      {quiet.length ? (
        <span data-card-quiet className={cn("flex h-4 min-w-0 flex-wrap overflow-hidden before:h-4 before:content-['']", loud.length > 0 && "ms-1")}>
          {quiet.map((c, i) => (
            // The comma rides with the fact after it, so it goes with that fact.
            <span key={c.kind} className="shrink-0 whitespace-pre">
              {i > 0 ? `, ${c.text}` : c.text}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}

export type ProjectCardViewProps = {
  name: string;
  branch: string | null | undefined;
  mode: ProjectMeta["mode"];
  /** A Work workspace's project card (a LifeOS project's or not): no branch line, it has no checkout. */
  lifeos?: boolean;
  /** Newest activity; 0 shows no time. Its clock, and the working lines' elapsed, are leaves of their own (CardNowContext fixes them). */
  latest: number;
  lines: readonly CardLine[];
  /** Lines behind "N more". */
  hidden: number;
  counts: readonly CardCount[];
  /** A thread in it reads unread (`ProjectCardStatus.unread`): the dot before the time, drawn only when no shown line already says so. */
  unread?: boolean;
  ariaLabel: string;
  selected?: boolean;
  offline?: boolean;
  /** In place of the name: the rename field. */
  title?: ReactNode;
  onSelect?: () => void;
  onRename?: () => void;
  onMore?: () => void;
  /** The project's menu: its right-click and its ⋯ show the same rows. */
  menu?: CardMenu;
};

/**
 * A project card, presentational: the name, the unread dot (only while no unread line shows) and its last-active time, the
 * branch line, one read-only line per working, paused or unread thread (a
 * master's batch as a block), then the counts. The card is one button: a
 * click anywhere selects the project, and its lines never open a thread
 * (the strip above the pane is where threads are picked). ⋯ and "N more"
 * are laid over it, never inside its button: "N more" on a room the card
 * keeps under its lines, so it reads as the card's.
 */
export function ProjectCardView({
  name,
  branch,
  mode,
  latest,
  lines,
  hidden,
  counts,
  unread = false,
  ariaLabel,
  selected = false,
  offline = false,
  title,
  onSelect,
  onRename,
  onMore,
  menu,
  lifeos = false,
}: ProjectCardViewProps) {
  tallyRender("projectCard");
  const editing = title != null;
  // Unread is said once: by a shown line's weight, else (its line is past the page) by the dot.
  const dot = unread && !lines.some((line) => (line.kind === "master" ? line.block.unread : line.kind === "unread"));
  const more = hidden > 0 && !!onMore;
  const body = (
    <>
      {/* The 13px name and the 12px time share a baseline. */}
      <span className={cn("flex h-5 min-w-0 gap-2", editing ? "items-center" : "items-baseline")}>
        {editing ? (
          title
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate text-[13px] leading-5 font-medium text-foreground">{name}</span>
            {dot ? <UnreadMark className={cn("self-center", menu && YIELDS)} /> : null}
            <CardAgo latest={latest} yields={!!menu} />
          </>
        )}
      </span>
      {lifeos ? null : (
      <span className="mt-0.5 flex h-4 min-w-0 items-center gap-1 text-muted-foreground" data-card-branch>
        <span className="flex min-w-0 items-center gap-1">
          <GitBranch aria-hidden className="size-3 shrink-0" />
          <span className="min-w-0 truncate">{branch ?? "local checkout"}</span>
        </span>
        {/* The mode is said only when it is not the default (a local checkout),
            and by weight, so the two facts never differ by space alone. */}
        {mode === "worktree" ? <span className="shrink-0 font-medium">worktree</span> : null}
      </span>
      )}
      {lines.length ? (
        <span className="mt-1 flex min-w-0 flex-col">
          {lines.map((line) =>
            line.kind === "master" ? (
              <MasterLines key={line.id} block={line.block} />
            ) : (
              <ThreadLine key={line.id} kind={line.kind} thread={line.thread} />
            ),
          )}
        </span>
      ) : null}
      {/* The room "N more" is laid over: it reads as the card's, under its lines, yet is no button inside the card's button. */}
      {more ? <span aria-hidden data-more-room className="h-7 shrink-0" /> : null}
      {counts.length ? <CountLine counts={counts} /> : null}
    </>
  );
  // The card is the column's one container (ItemButton's group surface):
  // always on its own fill, a step further on hover, the farthest step while
  // selected or pressed. No transition (list rows never animate).
  const box = "min-w-0 cursor-default flex-col px-3 py-2 text-xs";
  const card = (
    <div data-project-row data-host-offline={offline || undefined} className={cn("group/row relative", offline && "opacity-50")}>
      {editing ? (
        <div aria-current={selected || undefined} className={cn("flex w-full rounded-lg bg-sidebar-group-selected", box)}>
          {body}
        </div>
      ) : (
        <ItemButton
          surface="group"
          aria-current={selected || undefined}
          aria-label={ariaLabel}
          data-project-card
          onClick={onSelect}
          onDoubleClick={onRename}
          className={box}
        >
          {body}
        </ItemButton>
      )}
      {menu && !editing ? (
        <RowsMenu
          label="Project actions"
          tip={{ label: "More", side: "right" }}
          trigger={moreTrigger("absolute top-1.5 right-2")}
          rows={menu.rows}
          onPick={menu.onPick}
          align="start"
        />
      ) : null}
      {more && onMore ? (
        // On the card's room (`data-more-room`): over the count line's 20px and the card's 8px foot, else the foot alone.
        <div className={cn("absolute inset-x-1", counts.length ? "bottom-7" : "bottom-2")}>
          <MoreRow hidden={hidden} onMore={onMore} place="card" />
        </div>
      ) : null}
    </div>
  );
  return menu ? (
    <RowsContextMenu label="Project actions" lazyMount rowsFor={menu.rows} onPick={(pick) => menu.onPick(pick)}>
      {card}
    </RowsContextMenu>
  ) : (
    card
  );
}

/** A card's first-pass height: the two head lines and the padding, a line
 *  per thread with something to say (one page at most), the count line.
 *  The virtualizer measures the real card. */
export function estimateCard(group: ProjectGroup): number {
  const lines = group.threads.filter((t) => !t.housed && (t.unread || !!t.batch?.length || marksAtRest(rowState(t)))).length;
  const counts = group.threads.length === 0 || group.archivedCount > 0 || lines < group.threads.length;
  // A LifeOS project's card has no branch line (18px).
  return (group.project.lifeosProjectId ? 40 : 58) + 24 * Math.min(lines, SESSION_LIST_PAGE) + (counts ? 20 : 0);
}

type ProjectCardProps = {
  group: ProjectGroup;
  selected: boolean;
  /** The hosts of the project's copies, one per line: the card dims when none is reachable. */
  hosts: string;
  lastSeen: Record<string, number>;
  seenFloor: number;
  rows: RowActions;
  requested: number;
  onMore: (key: string) => void;
  onSelect: (projectId: string) => void;
  onNewChat: (projectId: string) => void;
  onRename: (projectId: string, name: string) => void;
  onSettings: (project: ProjectMeta) => void;
  onPreamble: (project: ProjectMeta) => void;
  onArchive: (project: ProjectMeta) => void;
  onDelete: (project: ProjectMeta) => void;
};

/** A project's card, wired: its status over every root and batch thread,
 *  the clocks its lines need, its menu. A click selects the project
 *  (App's onSelectProjectCard); a double-click renames it in place. */
export const ProjectCard = memo(function ProjectCard({
  group,
  selected,
  hosts,
  lastSeen,
  seenFloor,
  rows,
  requested,
  onMore: more,
  onSelect: selectProject,
  onNewChat: newChat,
  onRename: renameTo,
  onSettings: openSettings,
  onPreamble: openPreamble,
  onArchive: archive,
  onDelete: remove,
}: ProjectCardProps) {
  const { project, threads, latest, archivedCount } = group;
  const [renaming, setRenaming] = useState(false);
  const offline = useHostsOffline(hosts.split("\n"));
  // The open thread when it is one of this card's: a switch elsewhere renders no card.
  const roots = useMemo(() => cardThreads(threads), [threads]);
  const ids = useMemo(() => new Set([...threads, ...roots].map((t) => t.id)), [threads, roots]);
  const active = useActive(rows, (id) => (id && ids.has(id) ? id : null));
  const activeStore = useContext(ActiveRowContext);
  const activeNow = () => (activeStore ? activeStore.get() : rows.activeSessionId);
  const status = projectCardStatus(roots, active, lastSeen, seenFloor);
  const all = cardLines(threads, status);
  const { shown, hidden } = windowRows(all, requested, null);
  const batchScope: BatchScope = { kind: "projects", ids: [...new Set([project.id, ...(group.projectIds ?? [])])], name: project.name };
  const teardown = project.mode === "worktree" && Boolean(project.branch);
  // A project of a Work workspace has no checkout to name, mirrored in LifeOS or not.
  const inWork = isWorkWorkspace(useWorkspaces().find((w) => w.id === project.workspaceId));

  const dormant = () => dormantThreads(threads, lastSeen, seenFloor, rows.focusedTree);
  const menuRows = (): MenuRow[] => {
    // Its page in the Projects view: tasks, documents, activity.
    const openProject = { kind: "item", id: "open-project", label: "Open project", icon: Briefcase } as const;
    // A LifeOS project's card: LifeOS names, archives and deletes it; until it holds a thread there is no project to set up.
    if (project.id.startsWith(LIFEOS_CARD)) return [{ kind: "item", id: "chat", label: "New chat", icon: MessageSquarePlus }, openProject];
    const lifeos = !!project.lifeosProjectId;
    const all = dormant();
    const items: MenuRow[] = [
      { kind: "item", id: "chat", label: "New chat", icon: MessageSquarePlus },
      ...(lifeos ? [openProject] : [{ kind: "item", id: "rename", label: "Rename", icon: Pencil } as const]),
      { kind: "item", id: "settings", label: "Project settings", icon: Settings },
      // A Work project's rules are a part of its settings sheet.
      ...(lifeos ? [] : [{ kind: "item", id: "preamble", label: "Preamble…", icon: FileText } as const]),
      { kind: "sep" },
    ];
    // The fleet switches over the project and every linked copy, confirms
    // included (lib/threadBatch.ts); archiving is the dormant rows below.
    items.push(...batchMenuRows(batchCounts(sessionStore.metas(), selectionFor(batchScope))).filter((row) => row.kind !== "item" || row.id !== batchMenuId("archiveDone")));
    items.push(
      { kind: "sep" },
      {
        kind: "item",
        id: "archive-dormant",
        label: all.length > 0 ? `Archive ${all.length} dormant thread${all.length === 1 ? "" : "s"}` : "Archive dormant threads",
        icon: Archive,
        disabled: all.length === 0,
      },
      ...dormantByType(all).map((g): MenuRow => ({ kind: "item", id: `archive-dormant:${g.type}`, label: g.label, icon: g.type === "master" ? Archive : THREAD_MENU_ICONS[g.type] })),
      ...(lifeos
        ? []
        : ([
            { kind: "item", id: "archive", label: teardown ? "Archive project…" : "Archive project", icon: Archive },
            { kind: "sep" },
            { kind: "item", id: "delete", label: "Delete project…", icon: Trash2, danger: true },
          ] as const)),
    );
    return tidy(items);
  };
  const onMenuPick = (id: string) => {
    if (id === "chat") newChat(project.id);
    else if (id === "open-project" && project.lifeosProjectId) openWorkView({ workspaceId: project.workspaceId, view: "projects", project: project.lifeosProjectId });
    else if (id === "rename") setRenaming(true);
    else if (id === "settings") openSettings(project);
    else if (id === "preamble") openPreamble(project);
    else if (batchActionOfMenuId(id)) void requestThreadBatch(batchActionOfMenuId(id)!, batchScope, () => selectionFor(batchScope));
    else if (id === "archive-dormant") archiveDormantThreads(dormant(), activeNow());
    else if (id.startsWith("archive-dormant:"))
      archiveDormantThreads(dormantByType(dormant()).find((g) => g.type === id.slice("archive-dormant:".length))?.threads ?? [], activeNow(), true);
    else if (id === "archive") archive(project);
    else if (id === "delete") remove(project);
  };

  return (
    <ProjectCardView
      name={project.name}
      branch={project.branch}
      mode={project.mode}
      lifeos={!!project.lifeosProjectId || inWork}
      latest={latest}
      lines={shown}
      hidden={hidden}
      counts={projectCardCounts(threads, active, lastSeen, seenFloor, archivedCount)}
      unread={status.unread.length > 0}
      ariaLabel={projectCardAriaLabel(project.name, status, archivedCount)}
      selected={selected}
      offline={offline}
      onSelect={() => selectProject(project.id)}
      onRename={project.lifeosProjectId ? undefined : () => setRenaming(true)}
      onMore={() => more(project.id)}
      menu={{ rows: menuRows, onPick: onMenuPick }}
      title={
        renaming ? (
          <InlineRename
            value={project.name}
            className="text-[13px] font-medium"
            onCommit={(n) => {
              setRenaming(false);
              renameTo(project.id, n);
            }}
            onCancel={() => setRenaming(false)}
          />
        ) : undefined
      }
    />
  );
});

/** A section's heading over its rows: 28px, 12px medium muted, sentence
 *  case; the heading flips the fold, `trailing` sits at its end. */
export function SectionHeading({
  label,
  open,
  onToggle,
  trailing,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex h-7 items-center gap-1 pr-1">
      <Button
        variant="ghost"
        size="xs"
        aria-expanded={open}
        onClick={onToggle}
        className="h-7 min-w-0 flex-1 justify-start gap-1 px-3 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground aria-expanded:bg-transparent"
      >
        <span className="truncate">{label}</span>
        <FoldChevron open={open} className="size-3" />
      </Button>
      {trailing}
    </div>
  );
}

// --- archived --------------------------------------------------------------

type ArchivedState = { open: boolean; shown: string | null };

export const ArchivedProjects = memo(function ArchivedProjects({
  groups,
  rows,
  state,
  setState,
  pages,
  onMore,
  onRestore,
  onDelete,
}: {
  groups: ProjectGroup[];
  rows: RowActions;
  state: ArchivedState;
  setState: (update: (prev: ArchivedState) => ArchivedState) => void;
  pages: Pages;
  onMore: (key: string) => void;
  onRestore: (project: ProjectMeta) => void;
  onDelete: (project: ProjectMeta) => void;
}) {
  const { open, shown } = state;
  const toggle = () => setState((prev) => ({ ...prev, open: !prev.open }));
  const show = (id: string) => setState((prev) => ({ ...prev, shown: prev.shown === id ? null : id }));
  return (
    <Collapsible open={open} onOpenChange={toggle}>
      <SectionHeading
        label="Archived"
        open={open}
        onToggle={toggle}
        // The count while folded: open, the rows it counts stand under it.
        trailing={open ? undefined : <span data-archived-count className="pr-2 text-xs tabular-nums text-muted-foreground">{groups.length}</span>}
      />
      <CollapsibleContent>
        {groups.map(({ project, threads }) => (
          <Collapsible key={project.id} open={shown === project.id} onOpenChange={() => show(project.id)}>
            <ProjectRowView
              name={project.name}
              open={shown === project.id}
              mark={null}
              onClick={() => show(project.id)}
              menu={{
                rows: () => [
                  { kind: "item", id: "restore", label: "Restore", icon: ArchiveRestore },
                  { kind: "sep" },
                  { kind: "item", id: "delete", label: "Delete project…", icon: Trash2, danger: true },
                ],
                onPick: (id) => (id === "restore" ? onRestore(project) : onDelete(project)),
              }}
            />
            <CollapsibleContent>
              <ThreadList
                threads={threads}
                actions={rows}
                requested={pageOf(pages, `archived:${project.id}`)}
                onMore={() => onMore(`archived:${project.id}`)}
                // One step in, under the project's name: its rows' glyphs never share the chevron's column.
                className="flex flex-col pl-4"
              />
            </CollapsibleContent>
          </Collapsible>
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
});

/** The loose chats under the projects, folded as one. */
const ChatsSection = memo(function ChatsSection({
  threads,
  rows,
  open,
  requested,
  onMore,
  onToggle,
  onNewChat,
}: {
  threads: ThreadRow[];
  rows: RowActions;
  open: boolean;
  requested: number;
  onMore: () => void;
  onToggle: () => void;
  onNewChat: (projectId: string | null) => void;
}) {
  return (
    <Collapsible open={open} onOpenChange={onToggle}>
      <SectionHeading
        label="Chats"
        open={open}
        onToggle={onToggle}
        trailing={
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="New chat"
                  onClick={() => onNewChat(null)}
                  className="text-muted-foreground hover:text-foreground"
                />
              }
            >
              <Plus className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="right">New chat</TooltipContent>
          </Tooltip>
        }
      />
      <CollapsibleContent>
        <ThreadList threads={threads} actions={rows} requested={requested} onMore={onMore} className="flex flex-col" />
      </CollapsibleContent>
    </Collapsible>
  );
});

const ROW_PX = 32;
const HEADING_PX = 28;
/** A fold under the cards starts a new group: 12px on top of the list's 4px gap. */
const FOLD_GAP_PX = 12;

/** A Chats or Archived fold; `spaced` when cards come before it. */
function SectionGroup({ spaced, children }: { spaced: boolean; children: ReactNode }) {
  return (
    <div data-fold-spaced={spaced || undefined} className={cn(spaced && "pt-3")}>
      {children}
    </div>
  );
}

/** Heights for the virtualizer's first pass; every item is then measured.
 *  A card counts its lines and the chats section its first page. */
const estimateItem = (item: SidebarItem): number => {
  switch (item.kind) {
    case "project":
      return estimateCard(item.group);
    case "chats":
      return (item.spaced ? FOLD_GAP_PX : 0) + (item.headed ? HEADING_PX : 0) + ROW_PX * Math.min(item.threads.length, SESSION_LIST_PAGE);
    case "archived":
      return (item.spaced ? FOLD_GAP_PX : 0) + HEADING_PX;
    case "empty":
    case "work-archived":
      return ROW_PX;
    case "no-chats":
      return NO_CHATS_PX;
    case "work-projects":
      return HEADING_PX + ROW_PX * 3;
    case "work-threads":
    case "linked":
      return FOLD_GAP_PX + HEADING_PX + WORK_THREAD_PX * Math.min(item.items.length, SESSION_LIST_PAGE);
  }
};

/** The home's empty state: 24px in, its 20px title, 16px, the 28px New chat, 24px out. */
const NO_CHATS_PX = 112;

/** A Work thread's two lines (6px, 20px, 16px, 6px) and the list's 4px gap. */
const WORK_THREAD_PX = 52;

// --- root ------------------------------------------------------------------

/** What the column keeps across a remount (Settings unmounts it, Back mounts
 *  it again), per scope: where it was scrolled, how far each list was paged,
 *  whether Chats was open, and the project it last revealed. */
type ColumnMemory = { offset: number; pages: Pages; chatsOpen: boolean; revealed: string | null };
const columnMemory = new Map<string, ColumnMemory>();
const memoryOf = (scope: string): ColumnMemory => {
  let memory = columnMemory.get(scope);
  if (!memory) {
    memory = { offset: 0, pages: {}, chatsOpen: true, revealed: null };
    columnMemory.set(scope, memory);
  }
  return memory;
};
/** Tests start from a column that remembers nothing. */
export function forgetColumnMemory(): void {
  columnMemory.clear();
}

/** The column's memory and its scroller are written outside the component's
 *  own body: writing a prop or a value an effect reads, in place, keeps the
 *  React Compiler from compiling the column. */
function remember(memory: ColumnMemory, patch: Partial<ColumnMemory>): void {
  Object.assign(memory, patch);
}

/** A project group is selected when the selection names any of its copies. */
const groupHolds = (group: ProjectGroup, projectId: string | null): boolean =>
  !!projectId && (group.project.id === projectId || !!group.projectIds?.includes(projectId));

/** Whether the column of `scopeKey` (one workspace, the home as null or
 *  undefined, or a linked workspace's copies joined by newlines) can draw a
 *  meta: what `groupWorkspaceSessions` reads of it. A child goes with its root. */
export function columnHolds(
  scopeKey: string | null | undefined,
  projects: readonly ProjectMeta[],
  workspaces: readonly WorkspaceMeta[],
): (meta: SessionMeta) => boolean {
  const inScope = scopeTest(scopeKey == null ? null : scopeKey.includes("\n") ? scopeKey.split("\n") : scopeKey);
  return (meta) => {
    let at: SessionMeta | null = meta;
    // A parent chain past its depth, or one whose parent the store lacks, is held.
    for (let depth = 0; at?.parentId; depth++) {
      if (depth > 64) return true;
      at = sessionStore.metaOf(at.parentId);
    }
    if (!at) return true;
    return !!at.isMaster || !!at.masterId || inScope(workspaceIdOf(at, projects, workspaces));
  };
}

export default function WorkspaceSessions({
  workspaceId,
  workspaceIds,
  selectedProjectId,
  activeSessionId,
  onSelectProject,
  onOpenSession,
  onNewChat,
  onNewProject,
  onRenameSession,
  onDeleteSession,
  scroller,
}: Props) {
  const memory = memoryOf(workspaceId ?? "home");
  const { workspaces, projects: catalogProjects } = useWorkspaceCatalog();
  // A linked Work workspace lists its LifeOS projects live, a card for each (lib/workspaceSessions.ts).
  const workWorkspace = workspaces.find((w) => w.id === workspaceId && w.kind === "work");
  const lifeos = useLifeosProjects(workWorkspace?.sector ? workWorkspace.id : null);
  const projects = useMemo(() => withLifeosCards(catalogProjects, workWorkspace, lifeos), [catalogProjects, workWorkspace, lifeos]);
  // The metas the column can draw: its scope's roots, masters and batch threads
  // (a batch row sits under its master, whose home may be elsewhere), and the
  // children of those. A push of a thread in another workspace renders nothing.
  const scopeKey = workspaceIds && workspaceIds.length > 1 ? workspaceIds.join("\n") : workspaceId;
  const keep = useMemo(() => columnHolds(scopeKey, projects, workspaces), [scopeKey, projects, workspaces]);
  const metas = useSessionMetasWhere(keep);
  const planReady = usePlanReady(metas);
  // Each copy's host, for the card's offline tint: one string, so a
  // memoized card sees the same prop until a host changes.
  const hostsOf = useCallback(
    (group: ProjectGroup): string =>
      (group.projectIds ?? [group.project.id])
        .map((id) => projects.find((p) => p.id === id)?.environmentId ?? group.project.environmentId)
        .join("\n"),
    [projects],
  );
  const lastSeen = useLastSeen();
  const seenFloor = useSeenFloor();
  // The scope's cache outlives this mount (keyed by scope, Sidebar.tsx): a switch back reuses its rows.
  const [cache] = useState(() => rowCacheFor(workspaceId ?? "home"));
  useEffect(() => keepRowCaches(new Set(["home", WORK_CHATS, ...workspaces.map((w) => w.id)])), [workspaces]);
  const groups = useMemo(
    () =>
      groupWorkspaceSessions(
        metas,
        projects,
        workspaces,
        workspaceIds && workspaceIds.length > 1 ? workspaceIds : workspaceId,
        lastSeen,
        seenFloor,
        cache,
      ),
    [cache, lastSeen, metas, projects, seenFloor, workspaceId, workspaceIds, workspaces],
  );
  // The threads that came across a link (lib/linkedThreads.ts): a job's code threads, a code workspace's Work threads.
  const linkedKey = workspaceId && workspaceId !== WORK_CHATS ? (workspaceIds && workspaceIds.length > 1 ? workspaceIds.join("\n") : workspaceId) : "";
  const linkedKeep = useMemo(() => {
    const ids = new Set(linkedKey ? linkedKey.split("\n") : []);
    return (meta: SessionMeta) => ids.size > 0 && cameFrom(meta, ids);
  }, [linkedKey]);
  const linkedMetas = useSessionMetasWhere(linkedKeep);
  const linked = useMemo(
    () =>
      linkedKey
        ? linkedGroups(linkedMetas, { kind: workWorkspace ? "job" : "code", workspaceIds: linkedKey.split("\n") }, workspaces, (meta) => ({
            row: threadRow(meta, lastSeen, seenFloor),
            // In a job's column the line under a code thread's title names its own workspace.
            project: workWorkspace ? (workspaces.find((w) => w.id === meta.workspaceId)?.name ?? catalogProjects.find((p) => p.id === meta.projectId)?.name ?? null) : null,
          }))
        : [],
    [linkedKey, linkedMetas, workWorkspace, workspaces, catalogProjects, lastSeen, seenFloor],
  );
  // Every thread in the column on one host: its rows draw no host glyph (lib/hostSpan.ts).
  const manyHosts = useMemo(
    () => spansHosts(rowHosts([...groups.chats, ...[...groups.projects, ...groups.archived].flatMap((g) => g.threads)])),
    [groups],
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [chatsOpen, setChatsOpen] = useState(memory.chatsOpen);
  const [archived, setArchived] = useState<ArchivedState>({ open: false, shown: null });
  const [pages, setPages] = useState<Pages>(memory.pages);
  useEffect(() => {
    remember(memory, { chatsOpen, pages });
  }, [chatsOpen, memory, pages]);
  // The offset follows the scroller, and comes back the render it arrives.
  // The list's first layout is its rows' estimates, which can fall short of
  // what they measure: an offset that clamps waits for the room, applied
  // again as the list grows, until it fits or the person scrolls.
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!scroller) return;
    let pending = false;
    let applied = 0;
    const restore = () => {
      applied = restoreScrollTop(scroller, memory.offset);
      pending = applied < memory.offset;
      if (!pending) grow?.disconnect();
    };
    const grow =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => pending && restore());
    restore();
    if (pending && listRef.current) grow?.observe(listRef.current);
    const save = () => {
      // Our own restore's scroll is not a choice; any other scroll is the person's.
      if (pending && scroller.scrollTop === applied) return;
      pending = false;
      grow?.disconnect();
      remember(memory, { offset: scroller.scrollTop });
    };
    scroller.addEventListener("scroll", save, { passive: true });
    return () => {
      grow?.disconnect();
      scroller.removeEventListener("scroll", save);
    };
  }, [memory, scroller]);
  const close = () => setDialog(null);
  // A dialog edits a project in its own workspace (a linked group's leader
  // may sit in another copy than the one selected).
  const dialogProject = dialog && "project" in dialog ? dialog.project : null;
  const workspace: WorkspaceMeta | undefined = workspaces.find(
    (w) => w.id === (dialogProject?.workspaceId ?? workspaceId),
  );

  // The parent hands down fresh closures each render; the memoized cards and
  // rows see one stable callback that reads the newest.
  // Written after each commit, never during render (the React Compiler
  // compiles nothing that writes a ref while it renders); a click reads it
  // after the commit that drew the row.
  const latest = useRef({ onSelectProject, onOpenSession, onNewChat, onRenameSession, onDeleteSession, activeSessionId });
  useLayoutEffect(() => {
    latest.current = { onSelectProject, onOpenSession, onNewChat, onRenameSession, onDeleteSession, activeSessionId };
  });
  // A LifeOS project's card has no project yet: its first pick makes one, then opens it.
  const realProject = useCallback(async (id: string): Promise<string | null> => {
    if (!id.startsWith(LIFEOS_CARD) || !workspaceId) return id;
    const port = workColumnPort.get();
    // A refusal says so (Work off on that host, a key that may not): never a click that does nothing.
    return port
      ? port.openProject(workspaceId, id.slice(LIFEOS_CARD.length)).catch((error: unknown) => {
          void loadToast().then((toast) => toast.error("Couldn't open the project", { description: failureReason(error) || undefined }));
          return null;
        })
      : null;
  }, [workspaceId]);
  const selectProject = useCallback(
    (id: string) =>
      void realProject(id).then((real) => {
        if (real) latest.current.onSelectProject(real);
      }),
    [realProject],
  );
  const openSession = useCallback((id: string) => latest.current.onOpenSession(id), []);
  const newChat = useCallback(
    (projectId: string | null) =>
      void (projectId ? realProject(projectId) : Promise.resolve(null)).then((real) => {
        if (!projectId || real) latest.current.onNewChat(real);
      }),
    [realProject],
  );
  const renameSession = useCallback(
    (id: string, title: string) => latest.current.onRenameSession(id, title),
    [],
  );
  // A linked project's name and archived state live on its settings home
  // (lib/projectHome.ts); the copies follow.
  // A refusal is said in a toast, never swallowed.
  const rename = useCallback((id: string, name: string) => void renameLinked(id, name).catch((err) => actionFailed("rename it", name, err)), []);
  const openSettings = useCallback(
    (project: ProjectMeta) => setDialog({ kind: "settings", project }),
    [],
  );
  const openPreamble = useCallback(
    (project: ProjectMeta) => setDialog({ kind: "preamble", project }),
    [],
  );
  const teardownOrConfirm = useCallback(
    (project: ProjectMeta, action: "archive" | "delete") => {
      const at = projectHomeNow(project);
      // Every delete asks through the one teardown dialog (a plain confirm
      // when there is nothing to choose, its checks when there is); a linked
      // archive whose home is offline says so instead of failing out of sight.
      if (action === "delete" || (project.mode === "worktree" && project.branch) || (at.linked && at.blocked))
        setDialog({ kind: "teardown", project, action });
      else void archiveLinked(project, true).catch((err) => actionFailed("archive it", project.name, err));
    },
    [],
  );
  const archive = useCallback(
    (project: ProjectMeta) => teardownOrConfirm(project, "archive"),
    [teardownOrConfirm],
  );
  const remove = useCallback(
    (project: ProjectMeta) => teardownOrConfirm(project, "delete"),
    [teardownOrConfirm],
  );
  const restore = useCallback(
    (project: ProjectMeta) => void archiveLinked(project, false).catch((err) => actionFailed("restore it", project.name, err)),
    [],
  );
  const toggleChats = useCallback(() => setChatsOpen((o) => !o), []);
  const morePages = useCallback(
    (key: string) => setPages((prev) => ({ ...prev, [key]: nextPage(pageOf(prev, key)) })),
    [],
  );
  const moreChats = useCallback(() => morePages("chats"), [morePages]);
  const moreWorkThreads = useCallback(() => morePages("work-threads"), [morePages]);

  // The same set while the tree's members stay: every card reads it, and a new one per push re-rendered them all.
  const focused = useKept(useMemo(() => focusedTree(metas, activeSessionId), [activeSessionId, metas]), sameSet);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const threadMenu = useThreadMenu({
    onRename: setRenamingId,
    onDelete: (id) => latest.current.onDeleteSession(id),
  });
  // The rows are memoized: they get one stable menu that reads the newest.
  const menuRef = useRef(threadMenu);
  useLayoutEffect(() => {
    menuRef.current = threadMenu;
  });
  const railMenu = useMemo<RailThreadMenu>(
    () => ({
      rowsFor: (id) => menuRef.current.rowsFor(id),
      onPick: (id, pick) => menuRef.current.onPick(id, pick),
      onOpenChange: (id, open) => menuRef.current.onOpenChange(id, open),
    }),
    [],
  );
  // The open thread and its tree reach the rows without riding their props:
  // a row asks the store (`useActive`), and the tree, read when a menu opens,
  // is one set kept current after each commit. A switch renders two rows.
  // A page in front (Today, Review, the Outbox, Settings) is the one place lit: read once here, never per row.
  const covered = useShell(threadsCovered);
  const [activeRow] = useState(() => createActiveRow(activeSessionId, covered));
  const [focusedNow] = useState(() => new Set(focused));
  useLayoutEffect(() => {
    activeRow.set(activeSessionId, covered);
    focusedNow.clear();
    for (const id of focused) focusedNow.add(id);
  }, [activeRow, activeSessionId, covered, focused, focusedNow]);
  const rows = useMemo<RowActions>(
    () => ({
      focusedTree: focusedNow,
      onOpen: openSession,
      onRename: renameSession,
      menu: railMenu,
      renamingId,
      onStartRename: setRenamingId,
    }),
    [focusedNow, openSession, renameSession, railMenu, renamingId],
  );
  // The Work column's rows (work/shell/WorkColumnRows.tsx) read the open thread off their actions.
  const workRows = useMemo<RowActions>(() => ({ ...rows, activeSessionId }), [rows, activeSessionId]);

  // Cards are the list's unit (railRows.tsx, virtual once the chunk lands).
  // Every item is measured, so a card that grows a line pushes the ones
  // below it. (A fold's height animation is measured too: the root
  // re-renders per frame while a section opens or closes, and the memoized
  // cards sit that out.)
  // A Work job draws its projects and threads; Work Chats its list and the archived row (lib/sidebarRows.ts).
  const workColumn: WorkColumnKind = workWorkspace ? "job" : workspaceId === WORK_CHATS ? "chats" : null;
  const items = useMemo(
    () => sidebarItems(groups, workspaceId === null || workspaceId === WORK_CHATS, !!workWorkspace, workColumn, linked),
    [groups, workspaceId, workWorkspace, workColumn, linked],
  );
  // A project's row opens its page in the job's Projects view; one LifeOS does not hold is selected, as a card was.
  const openWorkProject = useCallback(
    (row: WorkProjectRow) => {
      if (row.lifeosProjectId && workspaceId) openWorkView({ workspaceId, view: "projects", project: row.lifeosProjectId });
      else selectProject(row.id);
    },
    [selectProject, workspaceId],
  );
  // Whose archived threads the last row lists, and the hosts asked for them: a job's copies, or every Work host.
  const workHosts = useWorkHosts();
  const workCopies = workspaceIds && workspaceIds.length > 1 ? workspaceIds : null;
  const archivedScope = useMemo(() => {
    if (workColumn === "chats") return { scope: WORK_CHATS, environmentIds: [...workHosts] };
    if (workColumn !== "job" || !workspaceId) return null;
    const ids = workCopies ?? [workspaceId];
    return { scope: workCopies ?? workspaceId, environmentIds: [...new Set(workspaces.filter((w) => ids.includes(w.id)).map((w) => w.environmentId))] };
  }, [workColumn, workCopies, workHosts, workspaceId, workspaces]);
  const estimateSize = useCallback((i: number) => estimateItem(items[i]), [items]);
  const getItemKey = useCallback((i: number) => items[i].key, [items]);
  const rowCount = useMemo(() => items.reduce((n, item) => n + estimateItem(item) / ROW_PX, 0), [items]);

  // Bring the selected card on screen once per selection: when it changes,
  // or as soon as the list fills after a boot that restored it. A meta push
  // re-sorting the cards must not scroll.
  const [reveal, setReveal] = useState<{ index: number } | null>(null);
  // A remount under the same selection keeps the remembered offset instead.
  useEffect(() => {
    if (!selectedProjectId || memory.revealed === selectedProjectId) return;
    const index = items.findIndex(
      (item) => item.kind === "project" && groupHolds(item.group, selectedProjectId),
    );
    if (index < 0) return;
    remember(memory, { revealed: selectedProjectId });
    setReveal({ index });
  }, [items, memory, selectedProjectId]);
  const revealedSession = useRef(activeSessionId);
  useEffect(() => {
    if (!activeSessionId || revealedSession.current === activeSessionId) return;
    const index = sessionItemIndex(items, activeSessionId);
    if (index < 0) return;
    revealedSession.current = activeSessionId;
    setReveal({ index });
  }, [activeSessionId, items]);

  const entry = (item: SidebarItem): ReactNode => {
    switch (item.kind) {
      case "project":
        return (
          <ProjectCard
            group={item.group}
            selected={groupHolds(item.group, selectedProjectId)}
            hosts={hostsOf(item.group)}
            lastSeen={lastSeen}
            seenFloor={seenFloor}
            rows={rows}
            requested={pageOf(pages, item.key)}
            onMore={morePages}
            onSelect={selectProject}
            onNewChat={newChat}
            onRename={rename}
            onSettings={openSettings}
            onPreamble={openPreamble}
            onArchive={archive}
            onDelete={remove}
          />
        );
      case "chats":
        return (
          <SectionGroup spaced={item.spaced}>
            {item.headed ? (
              <ChatsSection
                threads={item.threads}
                rows={rows}
                open={chatsOpen}
                requested={pageOf(pages, "chats")}
                onMore={moreChats}
                onToggle={toggleChats}
                onNewChat={newChat}
              />
            ) : (
              // The home: the column's header says Chats and holds New thread.
              <ThreadList threads={item.threads} actions={rows} requested={pageOf(pages, "chats")} onMore={moreChats} className="flex flex-col" />
            )}
          </SectionGroup>
        );
      case "archived":
        return (
          <SectionGroup spaced={item.spaced}>
            <ArchivedProjects
              groups={item.groups}
              rows={rows}
              state={archived}
              setState={setArchived}
              pages={pages}
              onMore={morePages}
              onRestore={restore}
              onDelete={remove}
            />
          </SectionGroup>
        );
      case "work-projects":
        return workWorkspace ? (
          <WorkProjectsSection workspaceId={workWorkspace.id} linked={!!workWorkspace.sector} groups={groups.projects} onOpen={openWorkProject} />
        ) : null;
      case "work-threads":
        return archivedScope ? (
          <WorkThreadsSection items={item.items} actions={workRows} requested={pageOf(pages, "work-threads")} onMore={moreWorkThreads} archived={archivedScope} />
        ) : null;
      case "work-archived":
        return archivedScope ? <WorkArchivedRow scope={archivedScope} onOpen={openSession} /> : null;
      case "linked":
        return <LinkedThreadsSection label={item.label} items={item.items} actions={workRows} />;
      case "no-chats":
        // The home holds no chat: one empty state, not a column that says nothing.
        return <EmptyState title="No chats" action={{ label: "New chat", onClick: () => newChat(null) }} />;
      case "empty":
        return (
          <Button
            variant="ghost"
            size="sm"
            onClick={onNewProject}
            className="h-8 w-full justify-start gap-2 px-3 font-normal text-muted-foreground hover:text-foreground"
          >
            <Plus className="size-4" />
            New project
          </Button>
        );
    }
  };

  return (
    <ActiveRowContext.Provider value={activeRow}>
    <PlanReadyContext.Provider value={planReady}>
    {/* The sidebar's element scrolls; this one only pads (pt-2 is the list's
    scroll margin). */}
    <div ref={listRef} className={cn("px-2 pt-2 pb-2", !manyHosts && ONE_HOST)}>
      {/* The menu's trigger is a DOM node: a component would drop its handler. */}
      <RowsContextMenu
        label="Thread actions"
        lazyMount
        rowsFor={(id) => (id ? railMenu.rowsFor(id) : null)}
        onPick={(pick, id) => id && railMenu.onPick(id, pick)}
        onOpenChange={(open, id) => id && railMenu.onOpenChange(id, open)}
      >
        <div>
          <RailRows
            count={items.length}
            rows={rowCount}
            scroller={scroller}
            scrollMargin={RAIL_SCROLL_MARGIN_PX}
            initialOffset={memory.offset}
            estimateSize={estimateSize}
            getItemKey={getItemKey}
            render={(index) => entry(items[index])}
            reveal={reveal}
          />
        </div>
      </RowsContextMenu>


      {dialog?.kind === "settings" && workspace ? (
        <ProjectSettingsDialog
          project={dialog.project}
          workspace={workspace}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "preamble" && workspace ? (
        <PreambleDialog
          scope={{ kind: "project", project: dialog.project, workspace }}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "teardown" ? (
        <ProjectTeardownDialog
          project={dialog.project}
          action={dialog.action}
          onClose={close}
          onDone={close}
        />
      ) : null}
      {threadMenu.dialogs}
    </div>
    </PlanReadyContext.Provider>
    </ActiveRowContext.Provider>
  );
}

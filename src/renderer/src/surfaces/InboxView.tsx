import { useEnvironments } from "../lib/connection";
import { usePageEscape } from "../lib/pageEscape";
import { hostOfCwd } from "../lib/tcserver/projects";
import { openUrl } from "../lib/native";
import {
  CircleDot,
  ExternalLink,
  GitCompare,
  GitPullRequest,
  Inbox,
  ListFilter,
  RefreshCw,
  Search,
} from "../chrome/icons";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Avatar, type AvatarSize } from "../components/ui/avatar";
import { InboxFiltersMenu } from "../chrome/InboxFiltersMenu";
import { HostGlyph } from "../chrome/HostGlyph";
import { InboxProviderMark } from "../chrome/InboxProviderMark";
import { WorkspaceGlyph, workspaceLook } from "../chrome/WorkspaceGlyph";
import { OverlayNav } from "../chrome/TitleBar";
import { WindowControls } from "../chrome/WindowControls";
import { useDragResize } from "../hooks/useDragResize";
import { useSashKeys } from "../hooks/useSashKeys";
import { useLockOverscroll } from "../hooks/useLockOverscroll";
import { useRovingList } from "../hooks/useRovingList";
import { BusyLabel, Button } from "../components/ui/button";
import { GroupInput, InputGroup } from "../components/ui/input";
import { ItemButton } from "../components/ui/item";
import { Region } from "../components/bones";
import { StatusMark, statusText } from "../components/ui/status";
import { Tip } from "../components/tip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/cn";
import { checksFailed, inboxItemSource, inboxRowModel, inboxStateWords } from "../lib/inboxRow";
import { useTabGroupLogos } from "../hooks/useTabGroupLogos";
import {
  githubPrDiff,
  githubWorkItemComment,
  githubWorkItemDetails,
  githubWorkItemThread,
  inboxItemKey,
  inboxItemRef,
  peekGithubPrDiff,
  peekGithubWorkItemDetails,
  peekGithubWorkItemThread,
  formatRelativeTime,
  inboxPersonAvatarUrl,
  type GithubLabel,
  type GithubPrDiff,
  type GithubWorkItemDetails,
  type GithubWorkItemThread,
  type InboxItem,
  sortInboxItems,
} from "../lib/githubTasks";
import {
  githubInboxLoading,
  githubWorkspaces,
  inboxItemsFromSnapshot,
  inboxStore,
  useInboxAll,
  mergeInboxStates,
  workspaceIdForCwd,
  type InboxScope,
  type LinearInboxQuery,
} from "../lib/inboxStore";
import { useWorkspaceCatalog } from "../lib/tcserver/workspaces";
import { aliasKeys } from "../lib/linkedRail";
import type { WorkspaceMeta } from "../lib/tcserver/types";
import {
  applyInboxFilters,
  DEFAULT_INBOX_FILTERS,
  hasActiveInboxFilters,
  inboxFetchState,
  loadInboxFilters,
  loadInboxSource,
  pruneInboxFilters,
  saveInboxFilters,
  saveInboxSource,
  type InboxFilters,
  type InboxSource,
} from "../lib/inboxFilters";
import { projectName } from "../lib/paths";
import { IS_MAC } from "../lib/platform";
import { sameProjectPath } from "../lib/recents";
import { setInboxSelection, useInboxSelection } from "../lib/inboxSelection";
import {
  isInboxEntryUnseen,
  markInboxItemSeen,
  useInboxSeenTick,
} from "../lib/inboxSeen";
import {
  LINEAR_CHANGE_EVENT,
  linearIssueComment,
  linearIssueDetails,
  linearIssueThread,
  loadHiddenLinearTeamIds,
  peekLinearIssueDetails,
  peekLinearIssueThread,
  type LinearIssueThread,
} from "../lib/linear";
import { AgentMarkdown } from "./AgentMarkdown";
import {
  InboxComments,
  InboxCommentForm,
  type InboxReplyTarget,
} from "./InboxComments";
import { InboxPrDiff } from "./InboxPrDiff";
import { Facts } from "./settings/hosts/Facts";
import { EmptyState, PAGE_LIST_WIDTH, SurfaceSkeleton } from "./SurfaceSkeleton";
import { FailLine, rawError } from "./FailLine";

const MIN_WIDTH = 240;
const MAX_WIDTH = 420;
const DEFAULT_WIDTH = PAGE_LIST_WIDTH;
/** The room the detail keeps beside the list: its 16px insets and its two actions ("Send to agent", "Open on
 *  GitHub") on one line. */
export const DETAIL_MIN_WIDTH = 320;

/** A detail action's label may wrap inside its button: 28px on one line, as tall as its lines past that. */
const ACTION_WRAP = "h-auto min-h-7 max-w-full py-1 whitespace-normal text-start";

/** The widest the list may be in an Inbox body this wide: the detail keeps `DETAIL_MIN_WIDTH`, and the list
 *  never goes under its least width (a body narrower than both leaves the detail less, its actions wrapping). */
export function inboxListMax(bodyWidth: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(bodyWidth - DETAIL_MIN_WIDTH)));
}
/** A stored snapshot older than this is refreshed when the inbox opens. */
const OPEN_REFRESH_AGE_MS = 60_000;
/** While the inbox is open and the window visible, GitHub is asked again this often. */
const INTERVAL_REFRESH_MS = 3 * 60_000;

let rememberedWidth = DEFAULT_WIDTH;

type InboxProjectOption = {
  /** workspace id */
  id: string;
  path: string;
  name: string;
  /** The key its look is saved under (`workspaceLabelKey`). */
  key: string;
  logoPath: string | null;
  mascotName: string | null;
  mascotColor: string;
};

function inboxProjectOptions(
  workspaces: readonly WorkspaceMeta[],
  logos: ReturnType<typeof useTabGroupLogos>,
): InboxProjectOption[] {
  // Keyed as the rail keys them: the link leader's id.
  const keyOf = aliasKeys(workspaces).workspaceId;
  return [...workspaces]
    .map((workspace) => {
      const key = keyOf(workspace.id);
      const look = workspaceLook(key, { logos });
      return {
        id: workspace.id,
        path: workspace.path,
        name: projectName(workspace.path),
        key,
        logoPath: look.logoPath,
        mascotName: look.mascotName,
        mascotColor: look.color,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The workspace's mark, the same glyph the rail shows (WorkspaceGlyph). */
function InboxProjectMark({
  project,
}: {
  project: Pick<
    InboxProjectOption,
    "id" | "key" | "logoPath" | "mascotName" | "mascotColor"
  >;
}) {
  return (
    <WorkspaceGlyph
      logoPath={project.logoPath}
      mascotName={project.mascotName}
      color={project.mascotColor}
      projectKey={project.key}
      workspaceId={project.id}
      className="size-3.5 shrink-0"
      mascotClassName="size-3 shrink-0"
    />
  );
}

type Props = {
  cwd: string;
  besideRail?: boolean;
  variant?: "overlay" | "sidebar";
  onClose?: () => void;
  onToggleSidebar?: () => void;
  onStart?: (item: InboxItem, body?: string) => void | Promise<void>;
};

export function InboxView({
  cwd,
  besideRail = false,
  variant = "overlay",
  onClose,
  onToggleSidebar,
  onStart,
}: Props) {
  const sidebar = variant === "sidebar";
  const listLock = useLockOverscroll<HTMLDivElement>();
  const detailLock = useLockOverscroll<HTMLDivElement>();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const logos = useTabGroupLogos();

  const [searchInput, setSearchInput] = useState("");
  // Every paired host's inbox, merged; rows name the host when there is more than one.
  const environments = useEnvironments();
  const environmentIds = useMemo(() => environments.map((e) => e.id), [environments]);
  const inboxStates = useInboxAll();
  const { githubLoaded, refreshing, githubAuthMessage, linear } = useMemo(
    () => mergeInboxStates(inboxStates, environmentIds),
    [environmentIds, inboxStates],
  );
  const catalog = useWorkspaceCatalog();
  const [refresh, setRefresh] = useState(0);
  // What the list shows: this workspace until the user asks for the rest.
  // Every refresh covers every GitHub workspace, so the toggle is instant.
  const [scope, setScope] = useState<InboxScope>("current");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [filters, setFilters] = useState(loadInboxFilters);
  const [source, setSource] = useState(loadInboxSource);
  const [filterMenu, setFilterMenu] = useState(false);
  const [linearHiddenTeamIds, setLinearHiddenTeamIds] = useState(
    loadHiddenLinearTeamIds,
  );
  const prevRefresh = useRef(refresh);

  const ghWorkspaces = useMemo(
    () => githubWorkspaces(catalog.workspaces),
    [catalog.workspaces],
  );
  // The workspace of the folder the user is looking at, when it is on GitHub.
  const currentWorkspaceId = useMemo(() => {
    const id = workspaceIdForCwd(catalog, cwd);
    return id && ghWorkspaces.some((w) => w.id === id) ? id : null;
  }, [catalog, cwd, ghWorkspaces]);
  const effectiveScope: InboxScope = currentWorkspaceId ? scope : "all";
  // Each host's snapshot against that host's own workspaces: a repo checked
  // out on two machines lists once per machine, and each row says which.
  const githubItems = useMemo(
    () =>
      sortInboxItems(
        environmentIds.flatMap((id) =>
          inboxItemsFromSnapshot(
            inboxStates.get(id)?.github ?? null,
            catalog.workspaces.filter((w) => w.environmentId === id),
            catalog.projects.filter((p) => p.environmentId === id),
            cwd,
          ),
        ),
      ),
    [catalog.projects, catalog.workspaces, cwd, environmentIds, inboxStates],
  );
  const items = useMemo(
    () =>
      source === "linear"
        ? linear.items
        : effectiveScope === "current"
          ? githubItems.filter((item) => item.workspaceId === currentWorkspaceId)
          : githubItems,
    [currentWorkspaceId, effectiveScope, githubItems, linear.items, source],
  );
  const projectOptions = useMemo(
    () => inboxProjectOptions(catalog.workspaces, logos),
    [catalog.workspaces, logos],
  );
  const workspaceOptions = useMemo(
    () => projectOptions.filter((option) => ghWorkspaces.some((w) => w.id === option.id)),
    [ghWorkspaces, projectOptions],
  );
  const activeFilters = useMemo(
    () =>
      pruneInboxFilters(
        filters,
        ghWorkspaces.map((w) => w.id),
      ),
    [filters, ghWorkspaces],
  );
  const filtersActive = hasActiveInboxFilters(activeFilters, source);
  const fetchState = inboxFetchState(activeFilters);
  const linearQuery = useMemo<LinearInboxQuery>(
    () => ({
      assignedToMe: activeFilters.mine.assigned,
      state: fetchState,
      hiddenTeamIds: linearHiddenTeamIds,
    }),
    [activeFilters.mine.assigned, fetchState, linearHiddenTeamIds],
  );
  // The open view always asks for a refresh once the stored snapshot is in;
  // until then that refresh is pending, and a never-fetched list is not a list.
  const [opened, setOpened] = useState(false);
  const scopedRepos = useMemo(
    () =>
      ghWorkspaces
        .filter((w) => effectiveScope === "all" || w.id === currentWorkspaceId)
        .map((w) => w.githubRepo as string),
    [currentWorkspaceId, effectiveScope, ghWorkspaces],
  );
  const loading =
    source === "github"
      ? environmentIds.some((id) => {
          const state = inboxStates.get(id);
          const repos = scopedRepos.filter((repo) =>
            ghWorkspaces.some((w) => w.environmentId === id && w.githubRepo === repo),
          );
          return state ? githubInboxLoading(state, repos, !opened) : repos.length > 0;
        })
      : linear.fetchedAt === null && linear.error === null;
  const revalidating = source === "github" ? refreshing : linear.loading;
  const authMessage = source === "github" ? githubAuthMessage : null;
  const sourceError = source === "linear" ? linear.error : authMessage;
  // GitHub's sign-in line is the server's own words; Linear's error is a program's, kept for the tooltip.
  const sourceWords = source === "linear" ? (linear.error ? "Couldn't load Linear issues" : null) : authMessage;
  const repoErrors = useMemo(
    () =>
      source === "github"
        ? environmentIds.flatMap((id) => (inboxStates.get(id)?.github?.repos ?? []).filter((repo) => repo.error))
        : [],
    [environmentIds, inboxStates, source],
  );
  const newestSnapshotAt = useMemo(
    () => Math.max(0, ...environmentIds.map((id) => inboxStates.get(id)?.github?.fetchedAt ?? 0)),
    [environmentIds, inboxStates],
  );

  // The list's bound is the Inbox body's own width, not the window's: a rail beside it takes its share first.
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [bodyWidth, setBodyWidth] = useState<number | null>(null);
  const listMax = () => inboxListMax(bodyRef.current?.clientWidth || bodyWidth || window.innerWidth);
  const resize = useDragResize({
    min: MIN_WIDTH,
    max: listMax,
    defaultWidth: DEFAULT_WIDTH,
    initial: rememberedWidth,
    onCommit: (width) => {
      rememberedWidth = width;
    },
  });
  const sashKeys = useSashKeys({
    label: "Resize inbox list",
    orientation: "vertical",
    value: resize.width,
    min: MIN_WIDTH,
    max: inboxListMax(bodyWidth ?? window.innerWidth),
    getSpan: (handle) => handle.closest(".app-shell")?.getBoundingClientRect().width || window.innerWidth,
    onChange: resize.resizeTo,
    onReset: resize.reset,
  });

  // The body's width as it changes (the window, the rail, a restore): the list is fitted to it at once.
  const { refit } = resize;
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || sidebar) return;
    const measure = () => setBodyWidth(body.clientWidth || null);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [sidebar]);
  useEffect(() => {
    if (bodyWidth !== null) refit();
  }, [bodyWidth, refit]);

  // The filter menu closes itself on Escape; the inbox stays.
  usePageEscape(() => onCloseRef.current?.(), { enabled: !sidebar && !filterMenu, fields: "blur" });

  useEffect(() => {
    const onChange = () => {
      setLinearHiddenTeamIds(loadHiddenLinearTeamIds());
      setRefresh((value) => value + 1);
    };
    window.addEventListener(LINEAR_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(LINEAR_CHANGE_EVENT, onChange);
  }, []);

  // GitHub: the list shows the stored snapshot at once; the view asks the
  // server for a fresh one when it opens on a snapshot older than a minute.
  // Nothing fetches while the inbox is closed.
  useEffect(() => {
    if (!githubLoaded || opened) return;
    setOpened(true);
    const age = newestSnapshotAt ? Date.now() - newestSnapshotAt : Number.POSITIVE_INFINITY;
    if (age > OPEN_REFRESH_AGE_MS) void inboxStore.refreshGithubAll("open");
  }, [githubLoaded, newestSnapshotAt, opened]);

  // ...and again every three minutes while this view is mounted and the
  // window is visible. The timer dies with the view.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void inboxStore.refreshGithubAll("interval");
    }, INTERVAL_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  // Linear: only while its tab is open, for the current query.
  useEffect(() => {
    if (source !== "linear") return;
    void inboxStore.refreshLinearAll(linearQuery);
  }, [environmentIds, linearQuery, source]);

  // The refresh button and a Linear change: fetch the open tab again now.
  useEffect(() => {
    if (refresh === prevRefresh.current) return;
    prevRefresh.current = refresh;
    if (source === "linear") void inboxStore.refreshLinearAll(linearQuery, { force: true });
    else void inboxStore.refreshGithubAll("manual");
  }, [linearQuery, refresh, source]);

  const visibleItems = useMemo(
    () =>
      applyInboxFilters(items, activeFilters, searchInput, Date.now(), source),
    [activeFilters, items, searchInput, source],
  );

  const narrowedByUser = searchInput.trim().length > 0 || filtersActive;
  // The one workspace the list is narrowed to, by name, when the rest are a press away.
  const scopedName =
    source === "github" && effectiveScope === "current" && ghWorkspaces.length > 1
      ? (projectOptions.find((option) => option.id === currentWorkspaceId)?.name ?? null)
      : null;
  // The repo or team on each row only when the list holds more than one.
  const showSource = source === "linear" || (effectiveScope === "all" && ghWorkspaces.length > 1);

  const selected =
    visibleItems.find((item) => inboxItemKey(item) === selectedKey) ??
    visibleItems[0] ??
    null;

  useEffect(() => {
    if (!selected) {
      setSelectedKey(null);
      return;
    }
    const key = inboxItemKey(selected);
    if (key !== selectedKey) setSelectedKey(key);
  }, [selected, selectedKey]);

  useEffect(() => {
    setInboxSelection(selected);
  }, [selected]);

  const selectItem = (item: InboxItem) => {
    const key = inboxItemKey(item);
    markInboxItemSeen({ key, updatedAt: item.updatedAt });
    setSelectedKey(key);
  };
  const visibleKeys = useMemo(() => visibleItems.map(inboxItemKey), [visibleItems]);
  const roving = useRovingList({
    keys: visibleKeys,
    selected: selected ? inboxItemKey(selected) : null,
    onSelect: (key) => {
      const item = visibleItems.find((candidate) => inboxItemKey(candidate) === key);
      if (item) selectItem(item);
    },
  });

  const onFiltersChange = (next: InboxFilters) => {
    const pruned = pruneInboxFilters(
      next,
      ghWorkspaces.map((w) => w.id),
    );
    setFilters(pruned);
    saveInboxFilters(pruned);
  };

  const onSourceChange = (next: InboxSource) => {
    setSource(next);
    saveInboxSource(next);
  };

  const list = (
    <div
      ref={sidebar ? undefined : resize.attachPane}
      className={
        sidebar
          ? "flex min-h-0 min-w-0 flex-1 flex-col"
          : "relative flex h-full min-h-0 shrink-0 flex-col border-r border-border"
      }
    >
      <div className="flex shrink-0 flex-col gap-2 border-b border-border p-2">
        <Tabs value={source} onValueChange={(next) => onSourceChange(next as InboxSource)}>
          <TabsList aria-label="Inbox source" className="w-full">
            <TabsTrigger value="github">
              <InboxProviderMark provider="github" className="size-3.5" />
              GitHub
            </TabsTrigger>
            <TabsTrigger value="linear">
              <InboxProviderMark provider="linear" className="size-3.5" />
              Linear
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-1">
          <InputGroup className="flex-1" leading={<Search />}>
            <GroupInput
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onKeyDown={roving.onFieldKeyDown}
              placeholder="Filter inbox"
              aria-label="Filter inbox"
              spellCheck={false}
              autoComplete="off"
            />
          </InputGroup>
          <InboxFiltersMenu
            trigger={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Filters"
                className={filtersActive || filterMenu ? "text-foreground" : "text-muted-foreground"}
              >
                <ListFilter />
              </Button>
            }
            workspaces={effectiveScope === "all" ? workspaceOptions : []}
            source={source}
            filters={activeFilters}
            onChange={onFiltersChange}
            onOpenChange={setFilterMenu}
          />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Refresh"
                  onClick={() => setRefresh((value) => value + 1)}
                  className="text-muted-foreground"
                />
              }
            >
              {loading || revalidating ? <BusyLabel busy label="" /> : <RefreshCw />}
            </TooltipTrigger>
            <TooltipContent>Refresh</TooltipContent>
          </Tooltip>
        </div>
      </div>
      <div
        ref={listLock}
        className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-none"
      >
        {/* A failure is one red line under the list's head, whether or not older rows are still listed. */}
        <InboxFailLines words={sourceWords} detail={sourceError} repos={repoErrors} />
        {sourceError && visibleItems.length === 0 ? null : loading && items.length === 0 ? (
          <SurfaceSkeleton kind="rows" count={5} label="Loading inbox" />
        ) : visibleItems.length === 0 ? (
          <InboxListEmpty
            narrowed={narrowedByUser}
            source={source}
            githubWorkspaces={ghWorkspaces.length}
            scopedTo={scopedName}
            onShowAll={() => setScope("all")}
            onClearFilters={() => {
              setSearchInput("");
              onFiltersChange(DEFAULT_INBOX_FILTERS);
            }}
          />
        ) : (
          <ul ref={roving.listRef} aria-label="Inbox items" className="flex flex-col gap-0.5 p-1">
            {visibleItems.map((item) => {
              const key = inboxItemKey(item);
              return (
                <li key={key}>
                  <InboxRow
                    item={item}
                    active={selected != null && key === inboxItemKey(selected)}
                    environmentId={item.environmentId ?? null}
                    showSource={showSource}
                    rovingKey={key}
                    tabIndex={roving.tabIndexOf(key)}
                    onKeyDown={roving.onRowKeyDown}
                    onSelect={() => selectItem(item)}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {/* The scope's loose toggle; an empty scoped list carries Show all workspaces as its own action. */}
        {source === "github" && currentWorkspaceId && ghWorkspaces.length > 1 && !loading && (visibleItems.length > 0 || narrowedByUser) ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setScope((value) => (value === "all" ? "current" : "all"))}
            className="mx-1 mb-1 justify-start self-start text-muted-foreground"
          >
            {scope === "all" ? "This workspace only" : "Show all workspaces"}
          </Button>
        ) : null}
      </div>
      {sidebar ? null : (
        <div
          {...sashKeys}
          className={`absolute inset-y-0 -right-px z-10 w-1.5 cursor-col-resize touch-none outline-none focus-visible:bg-accent ${
            resize.dragging ? "bg-foreground/12" : "hover:bg-foreground/7"
          }`}
          onPointerDown={resize.onPointerDown}
        />
      )}
    </div>
  );

  if (sidebar) {
    return (
      <div
        role="region"
        aria-label="Inbox"
        className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
      >
        {list}
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Inbox"
      data-app-inbox
      className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
    >
      <div
        className="flex h-10 shrink-0 select-none items-center border-b border-border"
        data-tauri-drag-region="deep"
      >
        {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
        {besideRail ? null : (
          <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2 px-3 text-[13px]">
          <Inbox className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate font-medium">Inbox</span>
        </div>
        {IS_MAC ? null : <WindowControls />}
      </div>

      <div ref={bodyRef} data-inbox-body className="flex min-h-0 min-w-0 flex-1">
        {list}
        <div
          ref={detailLock}
          className="@container/detail min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-none"
        >
          <InboxDetailBody
            item={selected}
            cwd={cwd}
            projects={projectOptions}
            activeWorkspaceId={workspaceIdForCwd(catalog, cwd)}
            revision={refresh}
            onStart={onStart}
          />
        </div>
      </div>
    </div>
  );
}

/** The list's failures under its head, listed rows or not: the source's own
 *  (Linear's read, GitHub's sign-in) alone when there is one, else a line a
 *  repo that could not be read; plain words, the raw text on hover. */
export function InboxFailLines({
  words,
  detail,
  repos,
}: {
  words: string | null;
  detail: string | null;
  repos: readonly { repo: string; error: string | null }[];
}) {
  if (words) return <FailLine words={words} detail={detail} className="px-3 py-2" />;
  return repos.map((repo) => (
    <FailLine key={repo.repo} words={`Couldn't read ${repo.repo}`} detail={repo.error} className="px-3 py-1" />
  ));
}

/** The list with nothing to show: what narrowed it, the one workspace it
 *  is scoped to (with the way out), or simply nothing open. */
export function InboxListEmpty({
  narrowed,
  source,
  githubWorkspaces,
  scopedTo = null,
  onShowAll,
  onClearFilters,
}: {
  narrowed: boolean;
  source: InboxSource;
  githubWorkspaces: number;
  /** The workspace's name while the list shows it alone and others hold GitHub repos too. */
  scopedTo?: string | null;
  onShowAll?: () => void;
  onClearFilters: () => void;
}) {
  if (narrowed) {
    return (
      <EmptyState
        title="Nothing matches"
        line="Filters are narrowing this list"
        action={{ label: "Clear filters", onClick: onClearFilters }}
      />
    );
  }
  if (source === "linear") return <EmptyState title="No Linear issues" />;
  if (githubWorkspaces === 0) return <EmptyState title="No GitHub workspaces" line="Add a GitHub repository as a workspace." />;
  if (scopedTo && onShowAll) {
    return <EmptyState title={`Nothing open in ${scopedTo}`} action={{ label: "Show all workspaces", onClick: onShowAll }} />;
  }
  return <EmptyState title="No issues or pull requests" />;
}

export function InboxDetailPane({
  cwd,
  onStart,
}: {
  cwd: string;
  onStart?: (item: InboxItem, body?: string) => void | Promise<void>;
}) {
  const item = useInboxSelection();
  const logos = useTabGroupLogos();
  const catalog = useWorkspaceCatalog();
  const projectOptions = useMemo(
    () => inboxProjectOptions(catalog.workspaces, logos),
    [catalog.workspaces, logos],
  );
  return (
    <div
      role="region"
      aria-label="Inbox"
      className="@container/detail flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-none text-foreground"
    >
      <InboxDetailBody
        item={item}
        cwd={cwd}
        projects={projectOptions}
        activeWorkspaceId={workspaceIdForCwd(catalog, cwd)}
        onStart={onStart}
      />
    </div>
  );
}

function InboxDetailBody({
  item,
  cwd,
  projects,
  activeWorkspaceId,
  revision = 0,
  onStart,
}: {
  item: InboxItem | null;
  cwd: string;
  projects: InboxProjectOption[];
  activeWorkspaceId: string | null;
  revision?: number;
  onStart?: (item: InboxItem, body?: string) => void | Promise<void>;
}) {
  // Nothing selected draws nothing: the list's Empty already says why.
  if (!item) return null;
  return (
    <InboxDetail
      key={inboxItemKey(item)}
      item={item}
      cwd={cwd}
      projects={projects}
      activeWorkspaceId={activeWorkspaceId}
      revision={revision}
      onStart={onStart}
    />
  );
}

/** One inbox row, two lines: the kind glyph, the title (medium while
 *  unseen, the rail's unread rule) and the time; then the ref, the source
 *  when shown, the author, the host's glyph, and failed checks at the end.
 *  Labels, avatars and the provider mark are the detail pane's. */
export function InboxRow({
  item,
  active,
  environmentId,
  showSource,
  rovingKey,
  tabIndex,
  onKeyDown,
  onSelect,
}: {
  item: InboxItem;
  active: boolean;
  /** The list's one tab stop and arrows (useRovingList). */
  rovingKey?: string;
  tabIndex?: number;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLElement>) => void;
  /** The host the row came from; its glyph shows when more than one is paired. */
  environmentId?: string | null;
  showSource: boolean;
  onSelect: () => void;
}) {
  useInboxSeenTick();
  const unseen = isInboxEntryUnseen({ key: inboxItemKey(item), updatedAt: item.updatedAt });
  const row = inboxRowModel(item, { unseen, showSource });
  const KindIcon = row.kind === "pr" ? GitPullRequest : CircleDot;
  const statusWords = row.status ? statusText(row.status.state, row.status.detail) : null;
  return (
    <ItemButton
      size="sm"
      aria-current={active ? "true" : undefined}
      aria-label={unseen ? `${item.title}, new` : undefined}
      // The glyph at the line's end says its state to the eye; its words, to a reader.
      aria-description={statusWords ?? undefined}
      data-roving-key={rovingKey}
      tabIndex={tabIndex}
      onKeyDown={onKeyDown}
      onClick={onSelect}
      className={cn(
        "flex-col flex-nowrap items-stretch gap-0.5 rounded-md px-2 py-2 text-left transition-none",
        active ? "bg-muted" : "hover:bg-foreground/5",
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <KindIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span
          data-row-title
          className={cn("min-w-0 flex-1 truncate text-[13px] leading-5 text-foreground", unseen ? "font-medium" : "font-normal")}
        >
          {row.title}
        </span>
        {row.time ? (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{row.time}</span>
        ) : null}
      </span>
      <span data-row-line className="flex min-w-0 items-center gap-2 ps-[22px] text-xs leading-4 text-muted-foreground">
        {/* One comma run on one line: the ref keeps its width, the rest truncate. */}
        <Facts
          parts={row.line}
          className="flex-nowrap overflow-hidden [&>span]:min-w-0 [&>span]:truncate [&>span:first-child]:shrink-0"
        />
        <HostGlyph environmentId={environmentId} />
        {/* One 16px seat at the line's end on every row, so the facts end on one edge down the list; a failed
            check is its glyph there, "Failed: checks" on hover (the detail pane says it in words). */}
        <span data-row-seat className="ms-auto grid size-4 shrink-0 place-items-center">
          {row.status && statusWords ? (
            <Tip label={statusWords}>
              <span className="grid place-items-center">
                <StatusMark state={row.status.state} word={false} />
              </span>
            </Tip>
          ) : null}
        </span>
      </span>
    </ItemButton>
  );
}

function InboxDetail({
  item,
  cwd,
  projects,
  activeWorkspaceId,
  revision,
  onStart,
}: {
  item: InboxItem;
  cwd: string;
  projects: InboxProjectOption[];
  activeWorkspaceId: string | null;
  revision: number;
  onStart?: (item: InboxItem, body?: string) => void | Promise<void>;
}) {
  const environmentId = item.environmentId ?? hostOfCwd(item.projectPath);
  const linear = item.provider === "linear";
  const isPr = !linear && item.kind === "pr";
  const githubKind =
    item.kind === "issue" || item.kind === "pr" ? item.kind : null;
  const cached = linear
    ? peekLinearIssueDetails(environmentId, item.id ?? "")
    : githubKind
      ? peekGithubWorkItemDetails(item.projectPath, githubKind, item.number)
      : null;
  const cachedDiff = isPr
    ? peekGithubPrDiff(item.projectPath, item.number)
    : null;
  const cachedThread = linear
    ? peekLinearIssueThread(environmentId, item.id ?? "")
    : githubKind
      ? peekGithubWorkItemThread(item.projectPath, githubKind, item.number)
      : null;
  const [details, setDetails] = useState<GithubWorkItemDetails | null>(cached);
  const [loading, setLoading] = useState(cached == null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"summary" | "code">("summary");
  const [prDiff, setPrDiff] = useState<GithubPrDiff | null>(cachedDiff);
  const [diffLoading, setDiffLoading] = useState(isPr && cachedDiff == null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [thread, setThread] = useState<
    GithubWorkItemThread | LinearIssueThread | null
  >(cachedThread);
  const [threadLoading, setThreadLoading] = useState(cachedThread == null);
  const [threadError, setThreadError] = useState<string | null>(null);
  // Each read's Retry: a new attempt runs its read again, and the press spins until it answers. A failure keeps
  // the last answer on screen and says so in its own red line (the detail is keyed by its item, so a new item
  // starts clean).
  const [bodyAttempt, setBodyAttempt] = useState(0);
  const [bodyRetrying, setBodyRetrying] = useState(false);
  const [threadAttempt, setThreadAttempt] = useState(0);
  const [threadRetrying, setThreadRetrying] = useState(false);
  const [diffAttempt, setDiffAttempt] = useState(0);
  const [diffRetrying, setDiffRetrying] = useState(false);
  const [replyTo, setReplyTo] = useState<InboxReplyTarget | null>(null);
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  const defaultProject =
    projects.find((project) => project.id === activeWorkspaceId)?.path ??
    projects[0]?.path ??
    cwd;
  const [startProject, setStartProject] = useState(defaultProject);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const source = inboxItemSource(item);
  const markdownCwd = linear ? startProject || cwd : item.projectPath || cwd;
  // The snapshot already knows the author, refs and decision; gh fills the rest.
  const authorName = item.author?.login?.trim() || details?.author?.trim() || "";
  const authorAvatar = item.author?.avatarUrl?.trim() || details?.authorAvatarUrl;
  const extraAssignees = item.assignees.filter(
    (person) =>
      !authorName ||
      person.login.trim().toLowerCase() !== authorName.toLowerCase(),
  );
  const showAssignment =
    extraAssignees.length > 0 || item.assignees.length === 0;
  const reviewDecision =
    item.reviewDecision?.trim() ||
    details?.reviewDecision?.trim() ||
    thread?.reviewDecision?.trim() ||
    "";
  const stateWords = inboxStateWords(item, reviewDecision);
  const baseRef =
    item.baseRefName?.trim() || details?.baseRefName?.trim() || thread?.baseRefName?.trim() || "";
  const headRef =
    item.headRefName?.trim() || details?.headRefName?.trim() || thread?.headRefName?.trim() || "";

  useEffect(() => {
    let cancelled = false;
    const cachedDetails = linear
      ? peekLinearIssueDetails(environmentId, item.id ?? "")
      : githubKind
        ? peekGithubWorkItemDetails(item.projectPath, githubKind, item.number)
        : null;
    if (cachedDetails) {
      setDetails(cachedDetails);
      setLoading(false);
    } else if (bodyAttempt === 0) {
      setLoading(true);
      setDetails(null);
    }
    const pending = linear
      ? item.id
        ? linearIssueDetails(environmentId, item.id)
        : Promise.reject(new Error("Missing Linear issue"))
      : githubKind
        ? githubWorkItemDetails(environmentId, item.projectPath, githubKind, item.number, item.repo)
        : Promise.reject(new Error("Unknown inbox item"));
    void pending
      .then((next) => {
        if (cancelled) return;
        setDetails(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        setBodyRetrying(false);
      });
    return () => {
      cancelled = true;
    };
    // `bodyAttempt` is its Retry.
  }, [bodyAttempt, environmentId, githubKind, item.id, item.number, item.projectPath, linear, revision]);

  useEffect(() => {
    let cancelled = false;
    if (linear) {
      const id = item.id ?? "";
      const cachedThread = peekLinearIssueThread(environmentId, id);
      if (cachedThread) {
        setThread(cachedThread);
        setThreadLoading(false);
      } else if (threadAttempt === 0) {
        setThreadLoading(true);
        setThread(null);
      }
      void linearIssueThread(environmentId, id, threadAttempt > 0 ? { force: true } : undefined)
        .then((next) => {
          if (cancelled) return;
          setThread(next);
          setThreadError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setThreadError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (cancelled) return;
          setThreadLoading(false);
          setThreadRetrying(false);
        });
      return () => {
        cancelled = true;
      };
    }
    if (!githubKind) return;
    const cachedThread = peekGithubWorkItemThread(
      item.projectPath,
      githubKind,
      item.number,
    );
    if (cachedThread) {
      setThread(cachedThread);
      setThreadLoading(false);
    } else if (threadAttempt === 0) {
      setThreadLoading(true);
      setThread(null);
    }
    void githubWorkItemThread(environmentId, item.projectPath, githubKind, item.number, { repo: item.repo, force: threadAttempt > 0 })
      .then((next) => {
        if (cancelled) return;
        setThread(next);
        setThreadError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setThreadError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (cancelled) return;
        setThreadLoading(false);
        setThreadRetrying(false);
      });
    return () => {
      cancelled = true;
    };
    // `threadAttempt` is its Retry.
  }, [environmentId, githubKind, item.id, item.number, item.projectPath, linear, revision, threadAttempt]);

  useEffect(() => {
    if (!isPr) return;
    let cancelled = false;
    const cachedDiff = peekGithubPrDiff(item.projectPath, item.number);
    if (cachedDiff) {
      setPrDiff(cachedDiff);
      setDiffLoading(false);
    } else if (diffAttempt === 0) {
      setDiffLoading(true);
      setPrDiff(null);
    }
    void githubPrDiff(environmentId, item.projectPath, item.number)
      .then((next) => {
        if (cancelled) return;
        setPrDiff(next);
        setDiffError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setDiffError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (cancelled) return;
        setDiffLoading(false);
        setDiffRetrying(false);
      });
    return () => {
      cancelled = true;
    };
    // `diffAttempt` is its Retry.
  }, [diffAttempt, environmentId, isPr, item.number, item.projectPath, revision]);

  const postComment = async (body: string) => {
    setPosting(true);
    setPostError(null);
    try {
      if (linear) {
        const id = item.id ?? "";
        await linearIssueComment(environmentId, id, body, { parentId: replyTo?.id });
        setReplyTo(null);
        try {
          setThread(await linearIssueThread(environmentId, id, { force: true }));
        } catch (err: unknown) {
          // Posted; only the reload failed, which is the comments' line to say.
          setThreadError(rawError(err));
        }
        return;
      }
      if (!githubKind) throw new Error("Unknown inbox item");
      await githubWorkItemComment(
        environmentId,
        item.projectPath,
        githubKind,
        item.number,
        body,
        { inReplyTo: replyTo?.threadId },
      );
      setReplyTo(null);
      try {
        setThread(
          await githubWorkItemThread(
            environmentId,
            item.projectPath,
            githubKind,
            item.number,
            { force: true, repo: item.repo },
          ),
        );
      } catch (err: unknown) {
        setThreadError(rawError(err));
      }
    } catch (err: unknown) {
      setPostError(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setPosting(false);
    }
  };

  return (
    // A narrow pane (under 576px) insets 16px a side, so the text keeps its room.
    <div data-inbox-detail className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 @xl/detail:px-8">
      <header className="flex flex-col">
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {/* The mark 8px from the ref; the ref, its states (a failed check's mark among them, in words) and source
              one comma run on the line's left edge. */}
          <span className="flex min-w-0 items-center gap-2">
            <InboxProviderMark provider={item.provider} className="size-3.5 shrink-0" />
            <Facts
              parts={[
                inboxItemRef(item),
                ...stateWords,
                // Words alone, in the run's own weight: the list's seat keeps the glyph, the provider mark leads here.
                checksFailed(item) ? <StatusMark key="checks" state="failed" glyph={false} wordClassName="font-normal" detail="checks" /> : null,
                source,
              ]}
              className="[&>span]:min-w-0 [&>span]:truncate"
            />
          </span>
        </div>
        <h1 className="mt-2 text-base font-semibold leading-6 tracking-[-0.01em] text-balance text-foreground">
          {item.title}
        </h1>
        {/* Who, when and which branches: one comma run, never facts set apart by space alone. */}
        <div className="mt-2 text-xs text-muted-foreground">
          <Facts
            className="items-center gap-y-1 [&>span]:min-w-0"
            parts={[
              authorName ? (
                <InboxPerson
                  key="author"
                  name={authorName}
                  avatarUrl={inboxPersonAvatarUrl(item.provider, authorName, authorAvatar)}
                  size={16}
                />
              ) : null,
              ...(showAssignment
                ? extraAssignees.length > 0
                  ? extraAssignees.map((person) => (
                      <InboxPerson
                        key={person.login}
                        name={person.login}
                        avatarUrl={inboxPersonAvatarUrl(item.provider, person.login, person.avatarUrl)}
                        size={16}
                      />
                    ))
                  : ["Unassigned"]
                : []),
              formatRelativeTime(item.updatedAt) ? `Updated ${formatRelativeTime(item.updatedAt)}` : null,
              baseRef && headRef ? (
                <span key="refs" className="inline-flex min-w-0 items-center gap-1">
                  <GitCompare className="size-3 shrink-0" />
                  <span className="min-w-0 truncate">
                    {baseRef} ← {headRef}
                  </span>
                </span>
              ) : null,
            ]}
          />
        </div>
        {item.labels.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1">
            {item.labels.map((label) => (
              <InboxLabel key={label.name} label={label} />
            ))}
          </div>
        ) : null}
        {/* The actions wrap onto lines of their own, and in a detail narrower than one, each label wraps in its
            button: never cut by the pane's edge (ACTION_WRAP). */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {onStart && item.kind !== "pr" ? (
            <>
              <Button
                size="sm"
                className={ACTION_WRAP}
                disabled={starting || (linear && (!startProject || loading || !!error))}
                onClick={() => {
                  if (starting) return;
                  setStarting(true);
                  setStartError(null);
                  const next = linear ? { ...item, projectPath: startProject } : item;
                  void Promise.resolve(onStart(next, linear ? (details?.body ?? "") : undefined))
                    .catch((err: unknown) => {
                      setStartError(err instanceof Error ? err.message : String(err));
                    })
                    .finally(() => setStarting(false));
                }}
              >
                <BusyLabel busy={starting} label="Send to agent" />
              </Button>
              {linear ? (
                <InboxProjectPicker projects={projects} value={startProject} onChange={setStartProject} />
              ) : null}
            </>
          ) : null}
          <Button
            size="sm"
            className={ACTION_WRAP}
            variant={item.kind === "pr" ? "default" : "ghost"}
            onClick={() => void openUrl(item.url)}
          >
            <ExternalLink />
            {item.kind === "pr" ? "Review on GitHub" : linear ? "Open in Linear" : "Open on GitHub"}
          </Button>
        </div>
        {startError ? <FailLine words="Couldn't send this to an agent" detail={startError} className="mt-2" /> : null}
      </header>
      {isPr ? (
        <Tabs value={tab} onValueChange={(next) => setTab(next as "summary" | "code")}>
          <TabsList
            variant="line"
            aria-label="Pull request sections"
            className="h-9 w-full justify-start gap-4 border-b border-border"
          >
            <TabsTrigger value="summary" className="flex-none">
              Summary
            </TabsTrigger>
            <TabsTrigger value="code" className="flex-none">
              Code
            </TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}
      {isPr && tab === "code" ? (
        // The diff's read: the diff itself drawn from a sample while it is out; how long it runs is the diff's own, so it lands with no ease.
        <Region key="diff" loading={diffLoading} label="Loading changes" snap bones={() => <InboxPrDiff diff={SAMPLE_PR_DIFF} />}>
          {diffLoading ? null : (
            <>
              {diffError ? (
                <FailLine
                  words="Couldn't load the changes"
                  detail={diffError}
                  retrying={diffRetrying}
                  onRetry={() => {
                    setDiffRetrying(true);
                    setDiffAttempt((n) => n + 1);
                  }}
                />
              ) : null}
              {prDiff ? (
                <InboxPrDiff key={`${item.projectPath}:${item.number}:${revision}`} diff={prDiff} />
              ) : diffError ? null : (
                <EmptyState title="No file changes" />
              )}
            </>
          )}
        </Region>
      ) : (
        // The item's read: its body drawn from a sample paragraph, in the body's own type, while it is out.
        <>
          {/* The body and the comments are two reads, two regions: either lands, or fails, on its own. */}
          <Region key="body" loading={loading} label={isPr ? "Loading pull request" : "Loading issue"} snap bones={SampleBody}>
            {loading ? null : (
              <>
                {error ? (
                  <FailLine
                    words={isPr ? "Couldn't load this pull request" : "Couldn't load this issue"}
                    detail={error}
                    retrying={bodyRetrying}
                    onRetry={() => {
                      setBodyRetrying(true);
                      setBodyAttempt((n) => n + 1);
                    }}
                  />
                ) : null}
                {details?.body.trim() ? (
                  <AgentMarkdown text={details.body} cwd={markdownCwd} size="compact" />
                ) : details ? (
                  <p className="text-[13px] text-muted-foreground">No description</p>
                ) : null}
              </>
            )}
          </Region>
          {/* The comments on their way: comment rows from a sample, as they read. */}
          <Region key="comments" loading={threadLoading && !thread} label="Loading comments" snap bones={SampleComments}>
            {threadLoading && !thread ? null : (
              <InboxComments
                thread={thread}
                loading={threadLoading}
                error={threadError}
                retrying={threadRetrying}
                onRetry={() => {
                  setThreadRetrying(true);
                  setThreadAttempt((n) => n + 1);
                }}
                cwd={markdownCwd}
                provider={item.provider}
                replyMode={linear ? "parent" : "thread"}
                onReply={setReplyTo}
              />
            )}
          </Region>
          {threadLoading && !thread ? null : (
            <InboxCommentForm
              replyTo={replyTo}
              posting={posting}
              error={postError}
              onCancelReply={() => {
                setReplyTo(null);
                setPostError(null);
              }}
              onSubmit={postComment}
            />
          )}
        </>
      )}
    </div>
  );
}

/*
 * The detail's samples (docs/agents/loading-bones.md "Samples"): nobody
 * reads the words; their lengths give the bones a body's and a diff's shape.
 */
const SAMPLE_PR_DIFF: GithubPrDiff = {
  additions: 9,
  deletions: 3,
  truncated: false,
  files: [
    { path: "src/main/server/paths.ts", additions: 6, deletions: 2 },
    { path: "src/renderer/src/chrome/Sidebar.tsx", additions: 3, deletions: 1 },
    { path: "docs/agents/releases.md", additions: 0, deletions: 0 },
  ],
  patch: [
    "diff --git a/src/main/server/paths.ts b/src/main/server/paths.ts",
    "--- a/src/main/server/paths.ts",
    "+++ b/src/main/server/paths.ts",
    "@@ -24,4 +24,5 @@",
    " export function resolve(path: string, root: string): string {",
    "-\tif (!path.startsWith(root)) return root;",
    "+\tif (!inside(path, root)) return root;",
    "+\tconst parts = path.slice(root.length).split(sep);",
    " \treturn join(root, ...parts);",
  ].join("\n"),
};

/** The comments on their way: two comments in the thread's own rows. */
const SAMPLE_THREAD = {
  truncated: false,
  comments: [
    { id: "s1", kind: "comment", author: "ana", body: "The gate holds this until the checks pass on the box.", createdAt: "2026-12-01T10:00:00Z", url: "", state: "", path: "", line: null, resolved: false, replies: [] },
    { id: "s2", kind: "comment", author: "lee", body: "Ran it again; it passes now.", createdAt: "2026-12-01T11:00:00Z", url: "", state: "", path: "", line: null, resolved: false, replies: [] },
  ],
};

function SampleComments() {
  return <InboxComments thread={SAMPLE_THREAD} loading={false} error={null} cwd="" provider="github" />;
}

/** An item's body on its way: one paragraph in the compact markdown's type, as a description reads. */
function SampleBody() {
  return (
    <p className="text-sm leading-[22px]">
      Every read has a region of its own, so no part waits for the slowest. What is known at once is drawn at once, and the rows land where their bones stood.
    </p>
  );
}

function InboxPerson({
  name,
  avatarUrl,
  size = 20,
  className = "",
}: {
  name: string;
  avatarUrl?: string;
  size?: AvatarSize;
  className?: string;
}) {
  return (
    <span className={`inline-flex min-w-0 items-center gap-2 ${className}`}>
      <Avatar name={name} src={avatarUrl} size={size} />
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}

function InboxProjectPicker({
  projects,
  value,
  onChange,
}: {
  projects: InboxProjectOption[];
  value: string;
  onChange: (path: string) => void;
}) {
  const selected =
    projects.find((project) => sameProjectPath(project.path, value)) ??
    projects[0] ??
    null;
  return (
    <Select
      value={selected?.path ?? null}
      onValueChange={(next) => {
        if (next) onChange(String(next));
      }}
      disabled={projects.length === 0}
    >
      <SelectTrigger size="sm" aria-label="Project" className="max-w-48">
        <SelectValue>
          {() =>
            selected ? (
              <>
                <InboxProjectMark project={selected} />
                <span className="min-w-0 truncate">{selected.name}</span>
              </>
            ) : (
              "Choose project"
            )
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="w-64">
        {projects.map((project) => (
          <SelectItem key={project.path} value={project.path}>
            <InboxProjectMark project={project} />
            <span className="min-w-0 truncate">{project.name}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function InboxLabel({ label }: { label: GithubLabel }) {
  const color = labelColor(label.color);
  return (
    <span className="inline-flex min-w-0 items-center gap-1 rounded-sm bg-muted px-1.5 text-xs text-muted-foreground">
      {color ? (
        // The label's own colour is data, not decoration.
        <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      ) : null}
      <span className="min-w-0 truncate">{label.name}</span>
    </span>
  );
}

function labelColor(value: string): string | null {
  const hex = value.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
  return `#${hex}`;
}

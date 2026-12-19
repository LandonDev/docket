import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronRight, MoreHorizontal } from "../../../chrome/icons";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { saveFinished, showsFinished } from "../activity/reveal";
import { visibleByDefault } from "../activity/membership";
import { useRowAction } from "../useRowAction";
import { useRowKeys } from "../useRowKeys";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../../../hooks/useOverflowEdges";
import { registry } from "../../../lib/connection";
import { linkMay } from "../../../lib/linkMay";
import { cn } from "../../../lib/cn";
import { Region } from "../../../components/bones";
import { useWorkOn } from "../../../lib/workSwitch";
import { threadWorkspace } from "../../identity";
import { awaySentence } from "@shared/hostState";
import { spansHosts } from "../../../lib/hostSpan";
import { Input } from "../../../components/ui/input";
import { ItemButton } from "../../../components/ui/item";
import { StatusMark } from "../../../components/ui/status";
import { useLastSeen, useSeenFloor } from "../../../lib/sessionSeen";
import { provisional } from "../../navigation/host";
import { threadKey } from "../../navigation/routes";
import type { FramePorts, Store, ThreadRef } from "../../ports";
import type { ActivitySnapshot } from "../activity/activity";
import type { ResultsSnapshot } from "../results/entry";
import { scope, section as stateOf, type Item } from "./scope";
import { PendingStatus } from "../PendingStatus";
import { ActivityLine, isOffline } from "./ActivityLine";
import { ThreadActions } from "../doors/ThreadActions";
import { clearTargets, useClearable } from "../clearNeed";
import { Button } from "../../../components/ui/button";
import { RowsMenu } from "../../../chrome/menuRows";
import { workspaceLayout } from "../layout";
import { ProjectMark } from "../layout/ProjectMark";
import { operatesThreads, projectMenu, runWorkspaceAction, threadRows, type Intent } from "../workspaceMenu/actions";
import { WorkspaceDialog } from "../workspaceMenu/WorkspaceDialog";
import type { WorkspaceGroup } from "../../identity";
import "./sidebar.css";

const PAGE_SIZE = 40;
const absent = () => undefined;
const noop = () => absent;
// A project heading's menu never adds a repo: that stays with the tab.
const NO_ADD = () => {};

function useSnapshot<T>(store: Store<T> | null) {
  return useSyncExternalStore(store?.subscribe ?? noop, store?.getSnapshot ?? absent);
}

export function Sidebar({ ports }: { ports: FramePorts }) {
  const activity = useSnapshot(ports.activity) as ActivitySnapshot | undefined;
  const results = useSnapshot(ports.results) as ResultsSnapshot | undefined;
  const workOn = useWorkOn();
  const seen = useLastSeen();
  const floor = useSeenFloor();
  const route = ports.getRoute();
  const key = "workspaceKey" in route ? route.workspaceKey : undefined;
  if (!key) return null;
  if (!activity) return (
    <aside className="local-activity p-4" aria-label="Workspace activity">
      <Region loading label="Loading threads" snap bones={
        <div className="grid gap-2">
          <span className="local-title">Thread title</span>
          <span className="local-details">Current step</span>
        </div>
      }>{null}</Region>
    </aside>
  );
  const view = scope(key, ports.identity, activity, results, seen, floor, workOn);
  return (
    <List
      key={view.key}
      workspace={view.key}
      groups={view.groups}
      projects={view.projects}
      ports={ports}
      activity={activity}
      selected={route.kind === "thread" ? threadKey(route.thread) : undefined}
    />
  );
}

function List({
  workspace,
  groups,
  projects,
  activity,
  ports,
  selected,
}: {
  workspace: string;
  groups: ReturnType<typeof scope>["groups"];
  projects: ReturnType<typeof scope>["projects"];
  activity: ActivitySnapshot;
  ports: FramePorts;
  selected?: string;
}) {
  const chats = groups.has("Chats");
  const [showFinished, setShowFinished] = useState(() => !chats && showsFinished("sidebar", workspace));
  function reveal(show: boolean) {
    setShowFinished(show);
    saveFinished("sidebar", workspace, show);
  }
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [searchFolds, setSearchFolds] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const [limits, setLimits] = useState<Record<string, number>>({});
  const focusNext = useRef<Element | null>(null);
  useLayoutEffect(() => {
    focusNext.current?.nextElementSibling?.querySelector<HTMLElement>(".local-thread")?.focus();
    focusNext.current = null;
  }, [limits]);
  const toggle = (key: string) => (term && !chats ? setSearchFolds : setFolds)((old) => ({ ...old, [key]: !old[key] }));
  const container = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(typeof ResizeObserver === "undefined");
  useEffect(() => {
    if (!container.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setVisible(entry.contentRect.width > 0 && entry.contentRect.height > 0),
    );
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const edges = useOverflowEdges<HTMLDivElement>("y", { content: true });
  const keys = useRowKeys(container, "button:not(.local-section)", "section");
  const hosts = new Map(activity.hosts.map((host) => [host.host, host]));
  // Include folded batches and later pages before applying the title filter.
  const listHosts = new Set<string>();
  const ancestors = new Set<string>();
  let hasChildren = false;
  function collect(item: Item): boolean {
    listHosts.add(item.row.ref.host);
    for (const child of item.pending) listHosts.add(child.ref.host);
    const key = threadKey(item.row.ref);
    for (const child of item.children) {
      hasChildren = true;
      if (collect(child) && !chats) ancestors.add(key);
    }
    return key === selected || ancestors.has(key);
  }
  for (const roots of groups.values()) roots.forEach(collect);
  const showHost = spansHosts([...listHosts].map(id => ports.identity.wireHost(id)));
  const listed = activity.hosts.filter(host => listHosts.has(host.host));
  const offline = listed.length === listHosts.size && listed.every(isOffline) ? awaySentence(listed) : null;
  const refs: ThreadRef[] = [];
  const sections = [];
  const open = useRowAction((item: Item, anchor?: number) => {
    const thread = item.row.ref;
    const owner = threadWorkspace(ports.identity, item.row);
    if (owner) ports.navigate({ version: 2, kind: "thread", thread, workspaceKey: owner, anchor });
    else ports.openThread(thread, anchor);
  });
  const rename = useRowAction((id: string, title: string) => ports.rail?.onRenameSession?.(id, title));
  const nested = !term || chats;
  const expanded = (key: string) => nested && (folds[key] ?? ancestors.has(key));
  const toggleBatch = useRowAction((item: Item) => {
    const key = threadKey(item.row.ref);
    setFolds(old => ({ ...old, [key]: !expanded(key) }));
  });
  const canClear = useClearable();
  // Clear stands where the amber mark stands: a row's own need, or its family's while the row hides them.
  const clears = new Map<string, ReturnType<typeof canClear>>();
  function line(item: Item, section: string): React.ReactNode {
    const { ref } = item.row;
    const key = threadKey(ref);
    const needs = !item.row.needsYou && !expanded(key) && stateOf(item) === "Needs you";
    const clear = item.row.needsYou || needs ? canClear(clearTargets(item, needs)) : null;
    clears.set(ref.sessionId, clear);
    const env = hosts.get(ref.host)?.environmentId;
    if (!provisional(ref.host)) refs.push(ref);
    return (
      <div key={key}>
        <ActivityLine
          item={item}
          rename={env && registry.holds(env) && linkMay(env, "session.rename") && ports.rail?.onRenameSession ? rename : undefined}
          section={section}
          needs={needs}
          clear={clear}
          offline={isOffline(hosts.get(ref.host))}
          showHost={showHost}
          current={key === selected}
          open={open}
          expanded={expanded(key)}
          toggle={nested ? toggleBatch : undefined}
        />
        {expanded(key) && (
          <div className="local-children" data-children="">
            {item.children.map((child) => line(child, section))}
            {item.pending.map((c) => (
              <ItemButton key={threadKey(c.ref)} className="local-toggle" onClick={() => ports.openThread(c.ref)}>
                <span className="truncate">{c.title}</span>
                <PendingStatus status={c.status} />
              </ItemButton>
            ))}
          </div>
        )}
      </div>
    );
  }
  let hidden = 0;
  function all(items: Item[]): Item[] {
    return items.flatMap(item => [item, ...all(item.children)]);
  }
  const tab = ports.identity.tabs.find(each => each.key === workspace);
  // A project heading's menu opens as a tab's does: right-click, the menu key or Shift+F10.
  const [menu, setMenu] = useState<{ group: WorkspaceGroup; left: number; top: number; open: boolean } | null>(null);
  const [intent, setIntent] = useState<Intent | null>(null);
  const menuOrigin = useRef<HTMLElement | null>(null);
  const current = () => {
    const route = ports.getRoute();
    return route.kind === "thread" ? route.thread.sessionId : undefined;
  };
  const rowsOf = (group: WorkspaceGroup) => {
    const layout = workspaceLayout.getSnapshot();
    return tab ? projectMenu(tab, group, ports.workspaceLinks, layout.confirmed && !layout.follow, current()) : [];
  };
  function options(group: WorkspaceGroup, origin: HTMLElement) {
    // A project this computer may change nothing about opens no empty menu.
    if (!rowsOf(group).length) return;
    const { left, bottom } = origin.getBoundingClientRect();
    menuOrigin.current = origin;
    setMenu({ group, left, top: bottom, open: true });
  }
  const projectRows = () => menu ? rowsOf(menu.group) : [];
  for (const [name, roots] of groups) {
    const home = name === "Chats" ? "chats" : name === "Work Chats" ? "workChats" : null;
    // A tab of one place has no heading: nothing names the place twice, and nothing folds it.
    const headed = !!home || !!projects;
    const folded = headed && (nested ? folds[name] : searchFolds[name]);
    const candidates = nested ? roots : all(roots);
    let items = candidates;
    if (term) {
      items = candidates.filter(item => item.row.title.toLowerCase().includes(term));
    } else if (!chats) {
      const active = roots.filter(item => visibleByDefault(item, selected));
      hidden += roots.length - active.length;
      if (!showFinished) items = active;
    }
    if (!items.length && (!home || term)) continue;
    const title = projects?.get(name) ?? (home ? name : "");
    // Masters hold the head of their place and are never paged: the page counts the other threads.
    const masters = !home && nested ? items.filter(item => item.row.isMaster) : [];
    const others = masters.length ? items.filter(item => !item.row.isMaster) : items;
    const project = projects && ports.identity.groups.get(name as WorkspaceGroup["key"]);
    const limit = limits[name] ?? PAGE_SIZE;
    // Keep a deep selection visible without subscribing to every page above it.
    const current = selected && others.length > limit
      ? others.find((item, index) => index >= limit && (threadKey(item.row.ref) === selected || ancestors.has(threadKey(item.row.ref))))
      : undefined;
    const hasMore = others.length > limit + (current ? 1 : 0);
    sections.push(
      <section key={name}>
        {headed && (
          <ItemButton
            className="local-toggle local-section"
            aria-expanded={home ? undefined : !folded}
            aria-label={home && !items.length ? "Open " + title : undefined}
            onClick={() => home ? ports.navigate({ version: 2, kind: "chats", workspaceKey: home }) : toggle(name)}
            onContextMenu={project && (event => {
              event.preventDefault();
              event.stopPropagation();
              options(project, event.currentTarget);
            })}
            onKeyDown={project && (event => {
              if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
              event.preventDefault();
              options(project, event.currentTarget);
            })}
          >
            {project && <ProjectMark group={project} tab={tab} />}
            {items.length ? (
              <>
                <span className="truncate font-semibold">{title}</span>
                <span className="shrink-0 text-muted-foreground">{term ? `${items.length} of ${candidates.length}` : items.length}</span>
              </>
            ) : (
              <span className="text-muted-foreground">{home === "workChats" ? "No Work chats" : "No chats"}</span>
            )}
            {folded && projects && items.some(item => stateOf(item) === "Needs you") && (
              <StatusMark state="waiting" className="ml-auto shrink-0" />
            )}
            {!home && <ChevronRight className={cn(DISCLOSURE_CHEVRON, !folded && "rotate-90")} />}
          </ItemButton>
        )}
        {!folded && masters.length > 0 && <div className="local-masters">{masters.map((item) => line(item, title))}</div>}
        {!folded && others.slice(0, limit).map((item) => line(item, title))}
        {!folded && hasMore && (
          <ItemButton
            className="local-toggle"
            aria-label={headed ? `Show more threads in ${title}` : undefined}
            onClick={(event) => {
              focusNext.current = event.currentTarget.previousElementSibling;
              setLimits((prev) => ({ ...prev, [name]: limit + PAGE_SIZE }));
            }}
          >
            Show more threads
          </ItemButton>
        )}
        {!folded && current && line(current, title)}
      </section>,
    );
  }
  // The workspace's own thread controls, where this window may run one: the tab's menu holds the same rows.
  const controls = !!tab && operatesThreads(tab);
  const searchable = query || hidden || (!chats && hasChildren) || [...groups.values()].some((items) => items.length > PAGE_SIZE);
  const interest = ports.interest;
  const ids = JSON.stringify(visible ? refs : []);
  useEffect(() => interest(JSON.parse(ids)), [interest, ids]);
  return (
    <aside ref={container} data-chat-lists={groups.has("Chats") || undefined} className="local-activity" aria-label="Workspace activity">
      <ThreadActions rail={ports.rail} clear={(id) => clears.get(id)}>
        <div ref={edges} {...keys} className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto", OVERFLOW_FADE_Y_EDGE)}>
          <div className="p-2">
            {offline && <p className="p-2 text-xs text-muted-foreground">{offline}</p>}
            {(searchable || controls) && (
              <div className="mb-2 flex items-center justify-end gap-1">
                {searchable && (
                  <Input
                    type="search"
                    aria-label="Filter activity by title"
                    placeholder="Filter"
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setSearchFolds({});
                      setLimits({});
                    }}
                  />
                )}
                {controls && tab && (
                  <RowsMenu
                    label={tab.label + " thread actions"}
                    align="end"
                    tip={{ label: "Thread actions" }}
                    rows={() => threadRows(tab, ports.workspaceLinks, current())}
                    trigger={<Button variant="ghost" size="icon" className="shrink-0 text-muted-foreground" aria-label="Thread actions"><MoreHorizontal /></Button>}
                    onPick={id => runWorkspaceAction(id, tab, ports.identity, setIntent, current())}
                  />
                )}
              </div>
            )}
            {hidden > 0 && (
              <ItemButton
                className="local-toggle mb-2 text-muted-foreground"
                aria-expanded={showFinished}
                onClick={() => reveal(!showFinished)}
              >
                {showFinished ? "Hide" : "Show"} {hidden} finished
              </ItemButton>
            )}
            {sections.length || hidden ? sections : (
              <p className="p-2 text-muted-foreground">{term ? "No matching threads" : "No activity in this workspace"}</p>
            )}
          </div>
        </div>
      </ThreadActions>
      {menu && tab && (
        <RowsMenu
          label={menu.group.label + " project options"}
          align="start"
          open={menu.open}
          rows={projectRows}
          finalFocus={menuOrigin}
          onOpenChange={open => setMenu({ ...menu, open })}
          // A separate anchor leaves the heading's own press and arrow keys intact.
          trigger={<Button aria-hidden tabIndex={-1} className="pointer-events-none fixed size-0 p-0 opacity-0" style={{ left: menu.left, top: menu.top }} />}
          onPick={id => runWorkspaceAction(id, tab, ports.identity, setIntent, current())}
        />
      )}
      {intent && ports.rail && (
        <WorkspaceDialog intent={intent} rail={ports.rail} model={ports.workspaceLinks} onAdded={NO_ADD} close={() => setIntent(null)} />
      )}
    </aside>
  );
}

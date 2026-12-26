import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Activity, ChevronDown, ChevronRight, ChevronUp, FoldVertical, MoreHorizontal, Plus, Settings, UnfoldVertical } from "../../../chrome/icons";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { saveFinished, showsFinished } from "../activity/reveal";
import { visibleByDefault } from "../activity/membership";
import { useRowAction } from "../useRowAction";
import { useRowKeys } from "../useRowKeys";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../../../hooks/useOverflowEdges";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import { linkMay } from "../../../lib/linkMayCore";
import { cn } from "../../../lib/cn";
import { Region } from "../../../components/bones";
import { useWorkOn } from "../../../lib/workSwitch";
import { threadWorkspace } from "../../identity";
import { awaySentence } from "@shared/hostState";
import { spansHosts } from "../../../lib/hostSpan";
import { Input } from "../../../components/ui/input";
import { ItemButton } from "../../../components/ui/item";
import { useLastSeen, useSeenFloor } from "../../../lib/sessionSeen";
import { provisional } from "../../navigation/host";
import { threadKey } from "../../navigation/routes";
import type { FramePorts, Store, ThreadRef } from "../../ports";
import type { ProjectList } from "@shared/work/workspaceProjects";
import type { ActivitySnapshot, NeedTarget } from "../activity/activity";
import type { ResultsSnapshot } from "../results/entry";
import { dormant, scope, section as stateOf, type Item } from "./scope";
import { applied, filer, type Band } from "../projects/filing";
import { projectSide } from "../projects/side";
import { listed as savedList, useProjects } from "../projects/store";
import { beginInProject } from "../projects/begin";
import { doorWords, startable, startThread, useDoorLabel } from "../project/door";
import { useOneKind } from "../project/oneKind";
import { ProjectSheet } from "../project/ProjectSheet";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { batchRows, column, defaultFold, FOLD_WORDS, FOLDS, movePlace, nextFold, orderPlaces, type Fold } from "./column";
import { RunningMark } from "../../RunningMark";
import { useSortable } from "../../../hooks/useSortable";
import { Tip } from "../../../components/tip";
import { PendingStatus } from "../PendingStatus";
import { ActivityLine, isOffline } from "./ActivityLine";
import { ThreadActions } from "../doors/ThreadActions";
import { clearTargets } from "../clearNeed";
import { Button } from "../../../components/ui/button";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { workspaceLayout } from "../layout";
import { ProjectMark } from "../layout/ProjectMark";
import { operatesThreads, projectMenu, runWorkspaceAction, threadRows, type Intent } from "../workspaceMenu/actions";
import { WorkspaceDialog } from "../workspaceMenu/WorkspaceDialog";
import type { WorkspaceGroup, WorkspaceKey } from "../../identity";
import "./sidebar.css";
import { ONE_WORDS } from "../../words";
import { windowMark } from "../../frame/windowMark";

const PAGE_SIZE = 40;
const NONE: ReadonlySet<Item> = new Set();
// Every place of the tab at once, in the menu beside the filter.
const ALL_FOLDS: MenuRow[] = [
  { kind: "item", id: "folds:running", label: "Show running only", icon: Activity },
  { kind: "item", id: "folds:open", label: "Open all", icon: UnfoldVertical },
  { kind: "item", id: "folds:closed", label: "Close all", icon: FoldVertical },
];

/** Threads at work under a heading: the tab's own mark and number, so the column and the top row count alike. */
function Work({ count }: { count: number }) {
  return (
    <span className="local-work" aria-label={count + " working"}>
      <RunningMark />
      <span aria-hidden>{count}</span>
    </span>
  );
}

// The column holds New thread: the top row's own steps back (frame.css).
const markNew = windowMark("data-side-new", ".one-side");

/** Start a thread in this workspace: the head of the column, on the rows' own mark axis. */
function NewThread({ ports }: { ports: FramePorts }) {
  const label = useDoorLabel(ports.identity, ports.getRoute());
  const start = ports.newThread;
  if (!start) return null;
  return (
    <Tip label={label}>
      <Button ref={markNew} variant="outline" size="icon" className="local-new shrink-0" aria-label={label} onClick={start}>
        <Plus />
      </Button>
    </Tip>
  );
}

/** Start a thread in one heading's project: at the heading's right end, beside its button and never inside it. */
function StartHere({ place, start }: { place: string; start(): void }) {
  const label = doorWords(place);
  return (
    <Tip label={label}>
      <Button variant="ghost" size="icon-xs" className="local-start text-muted-foreground hover:text-foreground focus-visible:text-foreground" aria-label={label} onClick={start}>
        <Plus className="size-3.5" />
      </Button>
    </Tip>
  );
}
const absent = () => undefined;
const noop = () => absent;
// A project heading's menu never adds a repo: that stays with the tab.
const NO_ADD = () => {};
/** A heading with a menu: the section's key and name, and the repo where the section is a repo's. */
type Heading = { name: string; label: string; group?: WorkspaceGroup };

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
  // The workspace's saved project list: once he has applied one, the column reads by project.
  const read = useProjects(ports.identity.tabs.find(tab => tab.key === key)?.job);
  const rows = useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.getSnapshot().projects);
  if (!key) return null;
  // A computer that has never read this job's list holds the column until the first answer, so it never draws by
  // repo and then again by project.
  if (!activity || read?.reading) return (
    <aside className="local-activity p-2" aria-label="Workspace activity">
      <div className="mb-2 flex"><NewThread ports={ports} /></div>
      <Region loading label="Loading threads" snap bones={
        <div className="grid gap-2 p-2">
          <span className="local-title">Thread title</span>
          <span className="local-details">Current step</span>
        </div>
      }>{null}</Region>
    </aside>
  );
  const list = read?.list;
  const filing = applied(list) ? { list, of: filer(list, rows, ports.identity) } : undefined;
  const view = scope(key, ports.identity, activity, results, seen, floor, workOn, undefined, filing);
  return (
    <List
      key={view.key}
      workspace={view.key}
      groups={view.groups}
      projects={view.projects}
      filed={view.filed}
      list={list}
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
  filed,
  list,
  activity,
  ports,
  selected,
}: {
  workspace: string;
  groups: ReturnType<typeof scope>["groups"];
  projects: ReturnType<typeof scope>["projects"];
  /** The tab reads by project: each section's name, home repo and standing. */
  filed: ReturnType<typeof scope>["filed"];
  /** The job's saved project list, applied or not. */
  list: ProjectList | null | undefined;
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
  // A master's Finished row: closed until he opens it, and closed again in a new window.
  const [doneOpen, setDoneOpen] = useState<Record<string, boolean>>({});
  // The paused projects and the finished ones, each behind its one line until he opens it.
  const [bandOpen, setBandOpen] = useState<Record<"paused" | "finished", boolean>>({ paused: false, finished: false });
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const [limits, setLimits] = useState<Record<string, number>>({});
  // The first row a longer page adds takes the focus its Show more had.
  const focusNext = useRef<string | null>(null);
  const container = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const id = focusNext.current;
    focusNext.current = null;
    if (id) Array.from(container.current?.querySelectorAll<HTMLElement>(".local-thread") ?? []).find(row => row.dataset.menuId === id)?.focus();
  }, [limits]);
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
  const keys = useRowKeys(container, "button:not(.local-section, .local-start)", "section");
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
  const open = useRowAction((item: Item, anchor?: number) => {
    const thread = item.row.ref;
    const owner = threadWorkspace(ports.identity, item.row);
    if (owner) ports.navigate({ version: 2, kind: "thread", thread, workspaceKey: owner, anchor });
    else ports.openThread(thread, anchor);
  });
  const rename = useRowAction((id: string, title: string) => ports.rail?.onRenameSession?.(id, title));
  const nested = !term || chats;
  // A tab is read as a column: what needs him first, then each place. Chats keep their two lists, and a
  // title filter its flat list of hits.
  const col = nested && !chats ? column(groups) : null;
  const lifted = col?.lifted ?? NONE;
  const tab = ports.identity.tabs.find(each => each.key === workspace);
  // A flipped workspace's heading starts a thread in its place and opens a project's sheet (docs/agents/one-docket.md, "A8 hand-off").
  const oneKind = useOneKind(tab?.job);
  const [sheet, setSheet] = useState<string | null>(null);
  // A master with nothing at work and nothing owed has no fold: its row says what it ended on, and its board
  // holds its threads. One that holds the open thread keeps its fold, so the open row has a place.
  const folds_ = (item: Item, key: string) =>
    nested && item.children.length + item.pending.length > 0 && (!dormant(item) || ancestors.has(key));
  const expanded = (item: Item, key: string) => folds_(item, key) && (folds[key] ?? ancestors.has(key));
  const toggleBatch = useRowAction((item: Item) => {
    const key = threadKey(item.row.ref);
    setFolds(old => ({ ...old, [key]: !expanded(item, key) }));
  });
  // Clear stands where the amber mark stands and puts away what that mark says: the row's own needs (a master's
  // hold its batch's questions and the items it raised), or its family's while the row hides them. The control says
  // where a press would clear nothing.
  const clears = new Map<string, NeedTarget[] | null>();
  function line(item: Item, section: string, group?: { place?: { label: string; mark?: WorkspaceGroup }; under?: string }): React.ReactNode {
    const { ref } = item.row;
    const key = threadKey(ref);
    const shown = expanded(item, key);
    // In a tab a thread that needs him stands in the group at the top and nowhere else: its master says Needs you
    // only for itself. Chats have no group, so a folded master there still speaks for its batch.
    const needs = !col && !item.row.needsYou && !shown && stateOf(item) === "Needs you";
    // In Chats nothing is lifted, so a folded row stands for what it hides, its own need or not.
    const hides = nested && !col && !shown;
    const clear = item.row.needsYou || needs ? clearTargets(item, needs || hides) : null;
    clears.set(ref.sessionId, clear);
    const env = hosts.get(ref.host)?.environmentId;
    if (!provisional(ref.host)) refs.push(ref);
    const batch = shown ? batchRows(item, lifted, selected) : null;
    const doneKey = "done:" + key;
    const limit = limits[doneKey] ?? PAGE_SIZE;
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
          expanded={shown}
          toggle={folds_(item, key) ? toggleBatch : undefined}
          place={group?.place}
          under={group?.under}
          lifted={!!group}
        />
        {batch && (
          <div className="local-children" data-children="">
            {batch.done.length > 0 && (
              <ItemButton
                className="local-toggle local-done"
                aria-expanded={!!doneOpen[key]}
                aria-label={`Finished threads in ${item.row.title || "Untitled thread"}`}
                onClick={() => setDoneOpen(old => ({ ...old, [key]: !old[key] }))}
              >
                <span>Finished</span>
                <span className="text-muted-foreground">{batch.done.length}</span>
                <ChevronRight className={cn(DISCLOSURE_CHEVRON, doneOpen[key] && "rotate-90")} />
              </ItemButton>
            )}
            {doneOpen[key] && batch.done.slice(0, limit).map((child) => line(child, section))}
            {doneOpen[key] && batch.done.length > limit && (
              <ItemButton
                className="local-toggle"
                aria-label={`Show more finished threads in ${item.row.title || "Untitled thread"}`}
                onClick={() => {
                  focusNext.current = batch.done[limit].row.ref.sessionId;
                  setLimits((prev) => ({ ...prev, [doneKey]: limit + PAGE_SIZE }));
                }}
              >
                Show more threads
              </ItemButton>
            )}
            {batch.live.map((child) => line(child, section))}
            {item.pending.map((c) => col && c.status === "waiting" ? null : (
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
  function all(items: readonly Item[]): Item[] {
    return items.flatMap(item => [item, ...all(item.children)]);
  }
  // His choices for this tab's column, saved with the workspace: the order of its places and each one's fold.
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot);
  // A project's section is no workspace key, so its order and fold are this window's own (projects/side.ts).
  const ownSide = useSyncExternalStore(projectSide.subscribe, () => projectSide.get(workspace));
  const side = filed ? ownSide : layout.side?.(workspace as WorkspaceKey);
  const names = projects ? orderPlaces([...groups.keys()], side?.order ?? []) : [...groups.keys()];
  const placed = !!projects && !!col;
  function saveFolds(change: Record<string, Fold>) {
    const kept = Object.fromEntries(names.flatMap(name => (side?.folds[name] ? [[name, side.folds[name]]] : [])));
    if (filed) projectSide.set(workspace, { folds: { ...kept, ...change } });
    else workspaceLayout.setSide(workspace as WorkspaceKey, { folds: { ...kept, ...change } });
  }
  const saveOrder = (next: readonly string[]) => filed
    ? projectSide.set(workspace, { order: next })
    : workspaceLayout.setSide(workspace as WorkspaceKey, { places: next as WorkspaceKey[] });
  const holdsOpen = (item: Item) => threadKey(item.row.ref) === selected || ancestors.has(threadKey(item.row.ref));
  // First what each place lists, then its rows: the headings he may drag are the ones drawn.
  const drawn = [];
  const behind = { paused: 0, finished: 0 };
  for (const name of names) {
    const roots = groups.get(name) ?? [];
    const home = name === "Chats" ? "chats" as const : name === ONE_WORDS.chats ? "workChats" as const : null;
    // A tab of one place has no heading: nothing names the place twice, and nothing folds it.
    const headed = !!home || !!projects;
    const at = col?.places.get(name);
    const candidates = at ? [...at.working, ...at.resting] : nested ? roots : all(roots);
    const working = at?.working ?? [];
    let rest = at ? at.resting : candidates;
    if (term) {
      rest = candidates.filter(item => item.row.title.toLowerCase().includes(term));
    } else if (!chats) {
      // What is at work always shows: the column counts it with the tab.
      const active = rest.filter(item => visibleByDefault(item, selected));
      hidden += rest.length - active.length;
      if (!showFinished) rest = active;
    }
    const count = working.length + rest.length;
    // A live project with no threads at all keeps its heading, shut: he applied it, and it stays where he can see
    // it. One whose threads are all finished is a place at rest, as a repo's is: hidden, its count with Show finished.
    const empty = !roots.length && !term && name !== workspace && filed?.get(name)?.band === "live";
    if (!count && !empty && (!home || term)) continue;
    // A paused or finished project stands with the live ones while a thread of it works, is unread or is open.
    const band = term || working.length > 0 || rest.some(item => item.unread || holdsOpen(item)) ? "live" : filed?.get(name)?.band ?? "live";
    if (band === "finished" && !showFinished) {
      hidden += count;
      continue;
    }
    if (band === "paused" || band === "finished") {
      behind[band]++;
      if (!bandOpen[band]) continue;
    }
    drawn.push({ name, home, headed, empty, working, rest, count, total: candidates.length, work: at?.work ?? 0, band });
  }
  // The live sections, then the paused ones under their line, then the finished ones under theirs.
  // An earlier project has no section, so it never reaches this order.
  const BANDS: readonly Band[] = ["live", "paused", "finished"];
  drawn.sort((a, b) => BANDS.indexOf(a.band) - BANDS.indexOf(b.band));
  // A tab read by project opens on what is at work alone by the count of the sections it draws with rows; the
  // paused and finished ones stand behind their lines. A tab by repo counts its places, as before.
  const live = filed ? drawn.filter(place => place.band === "live" && !place.empty).length : names.length;
  const foldOf = (name: string): Fold => (placed ? side?.folds[name] ?? defaultFold(live) : "open");
  const folded = drawn.map(place => ({
    ...place,
    fold: (place.empty ? "closed" : placed ? foldOf(place.name) : place.headed && searchFolds[place.name] ? "closed" : "open") as Fold,
  }));
  const dragNames = placed ? drawn.map(place => place.name) : [];
  // Only the places drawn take part in a move: one with nothing to show keeps its slot.
  const reorder = (next: readonly string[]) => {
    const slots = new Set(dragNames);
    const queue = [...next];
    saveOrder(names.map(name => (slots.has(name) ? queue.shift() ?? name : name)));
  };
  const sortable = useSortable(dragNames, reorder, "y");
  // A project heading's menu opens as a tab's does: right-click, the menu key or Shift+F10.
  const [menu, setMenu] = useState<{ place: Heading; left: number; top: number; open: boolean } | null>(null);
  const [intent, setIntent] = useState<Intent | null>(null);
  const menuOrigin = useRef<HTMLElement | null>(null);
  const current = () => {
    const route = ports.getRoute();
    return route.kind === "thread" ? route.thread.sessionId : undefined;
  };
  // A repo's heading adds the repo's own rows. A project's holds its fold and its place: the project is edited in
  // Review projects.
  const rowsOf = ({ name, group }: Heading): MenuRow[] => {
    const customize = layout.confirmed && !layout.follow;
    const own = tab && group ? projectMenu(tab, group, ports.workspaceLinks, customize, current()) : [];
    const shape = shapeRows(name);
    if (!placed) return [...shape, ...(shape.length && own.length ? [{ kind: "sep" } as MenuRow] : []), ...own];
    const fold = foldOf(name);
    const at = dragNames.indexOf(name);
    return [
      ...(shape.length ? [...shape, { kind: "sep" } as MenuRow] : []),
      ...FOLDS.map((each): MenuRow => ({ kind: "item", id: "fold:" + each, label: FOLD_WORDS[each], checked: fold === each })),
      { kind: "sep" },
      { kind: "item", id: "place:up", label: "Move up", icon: ChevronUp, disabled: at <= 0 },
      { kind: "item", id: "place:down", label: "Move down", icon: ChevronDown, disabled: at === dragNames.length - 1 },
      ...(own.length ? [{ kind: "sep" } as MenuRow, ...own] : []),
    ];
  };
  // Where a heading starts a thread: the workspace's own section at the workspace, else in its project or repo. None
  // where no computer in reach can start one there. The heading's + and its menu's New thread both stand on this.
  const statuses = useEnvironmentStatuses();
  const rows = useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.getSnapshot().projects);
  const workspaces = useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.getSnapshot().workspaces);
  const projectNamed = (name: string) => filed && list?.projects.find(each => each.id === name);
  function starter(name: string): (() => void) | undefined {
    const job = tab?.job;
    if (!job) return;
    const repo = filed ? undefined : ports.identity.groups.get(name as WorkspaceGroup["key"]);
    const place = projectNamed(name) || (repo?.kind === "code" ? repo : undefined);
    if (!place && name !== workspace) return;
    const reaches = (env: string) => statuses.get(env)?.transport === "open";
    if (!startable(ports.identity, job, place, { list, projects: rows, workspaces, reaches })) return;
    return () => { if (!startThread(ports.identity, job, place)) ports.newThread?.(); };
  }
  // A heading's own two rows: New thread, and a flipped workspace's project its sheet.
  function shapeRows(name: string): MenuRow[] {
    return [
      ...(starter(name) ? [{ kind: "item", id: "one:new", label: "New thread", icon: Plus } as MenuRow] : []),
      ...(oneKind && projectNamed(name) ? [{ kind: "item", id: "one:settings", label: "Project settings…", icon: Settings } as MenuRow] : []),
    ];
  }
  function options(place: Heading, origin: HTMLElement) {
    // A project this computer may change nothing about opens no empty menu.
    if (!rowsOf(place).length) return;
    const { left, bottom } = origin.getBoundingClientRect();
    menuOrigin.current = origin;
    setMenu({ place, left, top: bottom, open: true });
  }
  const closeSheet = useCallback(() => setSheet(null), []);
  const projectRows = () => menu ? rowsOf(menu.place) : [];
  function pick(id: string, place?: Heading) {
    if (id === "finished") reveal(!showFinished);
    else if (place && id === "one:settings") setSheet(place.name);
    else if (place && id === "one:new") starter(place.name)?.();
    else if (id.startsWith("folds:")) saveFolds(Object.fromEntries(names.map(name => [name, id.slice(6) as Fold])));
    else if (place && id.startsWith("fold:")) saveFolds({ [place.name]: id.slice(5) as Fold });
    else if (place && id.startsWith("place:")) {
      const next = movePlace(dragNames, place.name, id === "place:up" ? -1 : 1);
      if (next) reorder(next);
    } else if (tab) runWorkspaceAction(id, tab, ports.identity, setIntent, current());
  }
  // A row in the group at the top names its place: a repo with its mark, a project with its home repo's. The
  // workspace's own section has no name to give.
  const placeOf = (name: string) => {
    if (filed) {
      const at = filed.get(name);
      return at && name !== workspace ? { label: at.label, mark: at.home } : undefined;
    }
    const group = projects && ports.identity.groups.get(name as WorkspaceGroup["key"]);
    return group ? { label: group.label, mark: group } : undefined;
  };
  // A new thread in one of the tab's projects: in its row of its home repo, or its LifeOS mirror (projects/begin.ts).
  function startIn(id: string) {
    const list = tab?.job && savedList(tab.job.key).list;
    const project = list?.projects.find(each => each.id === id);
    if (tab?.job && list && project) void beginInProject(ports.identity, tab.job, list, project);
  }
  // Every heading's name starts on one edge: a section with no image keeps the slot while another has one.
  const marked = !!filed && [...filed.values()].some(each => each.home);
  const sections = [];
  if (col && col.needs.length > 0) {
    const master = (item?: Item) => item && (item.row.title || "Untitled thread");
    sections.push(
      <section key="needs-you" data-needs="">
        <h2 className="local-head">
          <span className="font-semibold">Needs you</span>
          <span className="text-muted-foreground">{col.needs.length}</span>
          {col.work > 0 && <Work count={col.work} />}
        </h2>
        {col.needs.map(need => need.item
          ? line(need.item, "Needs you", { place: placeOf(need.place), under: master(need.master) })
          : (
            <ItemButton key={need.key} className="local-toggle" onClick={() => ports.openThread(need.pending.ref)}>
              <span className="truncate">{need.pending.title}</span>
              <PendingStatus status={need.pending.status} />
            </ItemButton>
          ))}
      </section>,
    );
  }
  // A section of its own, so the hairline and the gap between sections hold on both sides of it.
  const bandLine = (band: "paused" | "finished") => (
    <section key={band} data-band={band}>
      <ItemButton className="local-toggle local-done" aria-expanded={bandOpen[band]} onClick={() => setBandOpen(open => ({ ...open, [band]: !open[band] }))}>
        <span>{behind[band]} {band}</span>
        <ChevronRight className={cn(DISCLOSURE_CHEVRON, bandOpen[band] && "rotate-90")} />
      </ItemButton>
    </section>
  );
  // Each line stands before the sections it lists, or where they would stand while it is shut.
  const lines = new Set<"paused" | "finished">();
  const lineBefore = (rank: number) => {
    for (const band of ["paused", "finished"] as const) {
      if (behind[band] > 0 && !lines.has(band) && BANDS.indexOf(band) <= rank) {
        lines.add(band);
        sections.push(bandLine(band));
      }
    }
  };
  for (let index = 0; index < folded.length; index++) {
    const { name, home, headed, empty, fold, working, rest, count, total, work, band } = folded[index];
    lineBefore(BANDS.indexOf(band));
    const title = projects?.get(name) ?? (home ? name : "");
    // Masters lead each band. A master at work is never paged; the page counts every other row of the place:
    // the threads at work, then the masters at rest, then the threads at rest.
    const leads = (item: Item) => !home && nested && item.row.isMaster;
    const workOthers = working.filter(item => !leads(item));
    const masters = rest.filter(leads);
    const others = masters.length ? rest.filter(item => !leads(item)) : rest;
    const repo = filed ? undefined : projects && ports.identity.groups.get(name as WorkspaceGroup["key"]);
    const mark = filed ? filed.get(name)?.home : repo;
    // Every project's and repo's heading has a menu, where it has a row to hold.
    const place: Heading | undefined = repo || filed ? { name, label: title, group: repo } : undefined;
    const limit = limits[name] ?? PAGE_SIZE;
    const paged = fold === "open" ? [...workOthers, ...masters, ...others] : fold === "running" ? workOthers : [];
    const holds = (item: Item) => threadKey(item.row.ref) === selected || ancestors.has(threadKey(item.row.ref));
    // Keep a deep selection visible without subscribing to every page above it.
    const current = selected && paged.length > limit ? paged.find((item, at) => at >= limit && holds(item)) : undefined;
    const hasMore = paged.length > limit + (current ? 1 : 0);
    const pageWork = [...working.filter(leads), ...workOthers.slice(0, limit)];
    const pageMasters = fold === "open" ? masters.slice(0, Math.max(0, limit - workOthers.length)) : [];
    const pageRest = fold === "open" ? others.slice(0, Math.max(0, limit - workOthers.length - masters.length)) : [];
    // Folded to what is at work, a place still shows the thread he has open.
    const kept = fold === "running" && selected ? rest.find(holds) : undefined;
    const veiled = fold === "open" ? 0 : rest.length - (kept ? 1 : 0);
    const unread = fold === "open" ? 0
      : rest.filter(item => item !== kept && item.unread).length + (fold === "closed" ? working.filter(item => item.unread).length : 0);
    const showing = fold === "open" || (fold === "running" && working.length + (kept ? 1 : 0) > 0);
    const start = home ? undefined : starter(name);
    const drop = placed && sortable.toIndex === index && sortable.fromIndex !== null ? sortable.fromIndex - index : 0;
    sections.push(
      <section
        key={name}
        ref={placed ? node => sortable.setItemRef(name, node) : undefined}
        data-fold={placed ? fold : undefined}
        className={cn(placed && "relative", sortable.draggingId === name && "z-10 bg-sidebar")}
      >
        {headed && (
          <div className={cn("relative", !home && "local-starts")}>
            <ItemButton
              className="local-toggle local-section"
              aria-expanded={home || empty ? undefined : showing}
              aria-description={empty ? "No threads yet. Press to start one." : placed && fold === "running" ? "Running only" : undefined}
              aria-label={home && !count ? "Open " + title : undefined}
              // A mouse drags a heading. A finger scrolls the list: its way to move a place is the heading's menu.
              onPointerDown={placed ? event => { if (event.pointerType === "mouse") sortable.onItemPointerDown(name, event); } : undefined}
              onClick={event => {
                if (home) ports.navigate({ version: 2, kind: "chats", workspaceKey: home });
                else if (!placed) setSearchFolds(old => ({ ...old, [name]: !old[name] }));
                // A project with no threads yet: its press starts its first there.
                else if (empty) { if (!event.detail || !sortable.consumeClick()) startIn(name); }
                else if (!event.detail || !sortable.consumeClick()) saveFolds({ [name]: nextFold(fold, working.length > 0) });
              }}
              onContextMenu={place && (event => {
                event.preventDefault();
                event.stopPropagation();
                options(place, event.currentTarget);
              })}
              onKeyDown={place && (event => {
                if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
                event.preventDefault();
                options(place, event.currentTarget);
              })}
            >
              {mark ? <ProjectMark group={mark} /> : marked && <span aria-hidden className="size-5 shrink-0" />}
              {count || empty ? (
                <>
                  <span className="truncate font-semibold">{title}</span>
                  {/* A project with no threads yet is its name alone: no count to read, nothing to open. */}
                  {!empty && <span className="shrink-0 text-muted-foreground">{term ? `${count} of ${total}` : count}</span>}
                </>
              ) : (
                <span className="text-muted-foreground">{home === "workChats" ? `No ${ONE_WORDS.chatsInLine}` : "No chats"}</span>
              )}
              {(unread > 0 || work > 0) && (
                <span className="local-marks">
                  {/* The number with its word: beside the place's count and the working number, a bare one says nothing. */}
                  {unread > 0 && <span><span className="local-unread">{unread}</span> unread</span>}
                  {work > 0 && <Work count={work} />}
                </span>
              )}
              {!home && !empty && <ChevronRight className={cn(DISCLOSURE_CHEVRON, showing && "rotate-90")} />}
            </ItemButton>
            {start && <StartHere place={name === workspace && tab ? tab.label : title} start={start} />}
          </div>
        )}
        {fold !== "closed" && pageWork.length > 0 && <div className="local-working">{pageWork.map((item) => line(item, title))}</div>}
        {pageMasters.length > 0 && <div className="local-masters">{pageMasters.map((item) => line(item, title))}</div>}
        {pageRest.map((item) => line(item, title))}
        {hasMore && (
          <ItemButton
            className="local-toggle"
            aria-label={headed ? `Show more threads in ${title}` : undefined}
            onClick={() => {
              focusNext.current = paged[limit].row.ref.sessionId;
              setLimits((prev) => ({ ...prev, [name]: limit + PAGE_SIZE }));
            }}
          >
            Show more threads
          </ItemButton>
        )}
        {current && line(current, title)}
        {kept && line(kept, title)}
        {fold === "running" && showing && veiled > 0 && (
          <ItemButton
            className="local-toggle local-rest text-muted-foreground"
            aria-label={`Show ${veiled} more in ${title}`}
            onClick={() => saveFolds({ [name]: "open" })}
          >
            Show {veiled} more
          </ItemButton>
        )}
        {drop !== 0 && <span aria-hidden className={cn("pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-accent", drop > 0 ? "-top-px" : "-bottom-1")} />}
      </section>,
    );
  }
  lineBefore(BANDS.length);
  // The workspace's own thread controls, where this window may run one: the tab's menu holds the same rows.
  const controls = !!tab && operatesThreads(tab);
  const searchable = query || hidden || (!chats && hasChildren) || [...groups.values()].some((items) => items.length > PAGE_SIZE);
  const interest = ports.interest;
  const ids = JSON.stringify(visible ? refs : []);
  useEffect(() => interest(JSON.parse(ids)), [interest, ids]);
  const actionRows = (): MenuRow[] => {
    const threads = controls && tab ? threadRows(tab, ports.workspaceLinks, current()) : [];
    // Finished threads are listed or not for the whole tab: one switch, here.
    const finished: MenuRow[] = hidden > 0 || showFinished
      ? [{ kind: "item", id: "finished", label: "Show finished threads", checked: showFinished, hint: hidden ? String(hidden) : undefined }]
      : [];
    const view = [...finished, ...(placed ? ALL_FOLDS : [])];
    return [...threads, ...(threads.length && view.length ? [{ kind: "sep" } as MenuRow] : []), ...view];
  };
  const hasActions = controls || placed || hidden > 0 || showFinished;
  return (
    <aside ref={container} data-chat-lists={groups.has("Chats") || undefined} className="local-activity" aria-label="Workspace activity">
      <ThreadActions rail={ports.rail} clear={(id) => clears.get(id)}>
        <div ref={edges} {...keys} className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto", OVERFLOW_FADE_Y_EDGE)}>
          <div className="p-2">
            {offline && <p className="p-2 text-xs text-muted-foreground">{offline}</p>}
            {(searchable || hasActions || ports.newThread) && (
              <div className="mb-2 flex items-center justify-between gap-1">
                <NewThread ports={ports} />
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
                {hasActions && tab && (
                  <RowsMenu
                    label={tab.label + " thread actions"}
                    align="end"
                    tip={{ label: "Thread actions" }}
                    rows={actionRows}
                    trigger={<Button variant="ghost" size="icon" className="ml-auto shrink-0 text-muted-foreground" aria-label="Thread actions"><MoreHorizontal /></Button>}
                    onPick={id => pick(id)}
                  />
                )}
              </div>
            )}
            {sections.length ? sections : hidden && !term ? (
              // Nothing but finished threads: the list's one row is the way to them.
              <ItemButton className="local-toggle text-muted-foreground" onClick={() => reveal(true)}>
                Show {hidden} finished
              </ItemButton>
            ) : (
              <p className="p-2 text-muted-foreground">{term ? "No matching threads" : "No activity in this workspace"}</p>
            )}
          </div>
        </div>
      </ThreadActions>
      {menu && tab && (
        <RowsMenu
          label={menu.place.label + " project options"}
          align="start"
          open={menu.open}
          rows={projectRows}
          finalFocus={menuOrigin}
          onOpenChange={open => setMenu({ ...menu, open })}
          // A separate anchor leaves the heading's own press and arrow keys intact.
          trigger={<Button aria-hidden tabIndex={-1} className="pointer-events-none fixed size-0 p-0 opacity-0" style={{ left: menu.left, top: menu.top }} />}
          onPick={id => pick(id, menu.place)}
        />
      )}
      {sheet && tab?.job && <ProjectSheet job={tab.job} projectId={sheet} identity={ports.identity} close={closeSheet} />}
      {intent && ports.rail && (
        <WorkspaceDialog intent={intent} rail={ports.rail} model={ports.workspaceLinks} onAdded={NO_ADD} close={() => setIntent(null)} />
      )}
    </aside>
  );
}

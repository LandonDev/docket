import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ROW_CONTROL } from "../../../chrome/composerRow";
import { Briefcase, ChevronDown, ChevronRight } from "../../../chrome/icons";
import { LazyPopover } from "../../../chrome/menuRows";
import { Region } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Combobox, ComboboxEmpty, ComboboxItem, ComboboxList, ComboboxSearch, ComboboxSeparator } from "../../../components/ui/combobox";
import { Spinner } from "../../../components/ui/spinner";
import { loadToast } from "../../../components/ui/toaster";
import { cn } from "../../../lib/cn";
import type { DraftWhereProps, TaskPlacesProps } from "../../../lib/draftPlacePort";
import type { CodeWorkspace } from "../../../work/tasks/codeThread";
import { layoutWords } from "../../../lib/layoutWords";
import type { DraftPlace } from "../../../lib/projectDrafts";
import { sessionStore } from "../../../lib/tcserver/store";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { onWorkspacePolicy } from "../../../lib/workspacePolicy";
import { workErrorWords } from "../../../lib/workErrorWords";
import { shownRail } from "../../frame/shownRail";
import type { WorkspaceTab } from "../../identity";
import { workspaceLayout } from "../layout";
import { ProjectMark } from "../layout/ProjectMark";
import { useHostProjects } from "./hostProjects";
import { destinationOf, hostName, keepJob } from "./placePick";
import { findPlaces, placesOf, rowKey, type ThreadPlace } from "./places";
import { placesPolicy } from "./start";

/** Past this many rows the menu opens with its field that filters; under it, typing brings the field. */
const SCAN = 8;
const NONE: readonly never[] = [];

type Item =
  | { kind: "place"; key: string; place: ThreadPlace }
  | { kind: "tab"; key: string; tab: WorkspaceTab; host?: string }
  /** The way to the other jobs' places. */
  | { kind: "others"; key: string };

/** The rail's jobs, each once, in its order: a repo in no job is a tab of its own there and here. One he put away or
 *  whose sector he archived is offered nowhere; the draft's own always is. */
export function offeredTabs(tabs: readonly WorkspaceTab[], rail: readonly string[] | null, own?: string): WorkspaceTab[] {
  const order = rail ?? tabs.map(tab => tab.key);
  return tabs.filter(tab => tab.key === own || (order.includes(tab.key) && !tab.job?.retired))
    .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
}

/**
 * Where a new thread files, on every draft of One Docket (docs/agents/one-docket.md "Where a new thread files"): the
 * job's projects in one list, LifeOS's and its linked repos alike, threads or none, in the side column's order, with a
 * field that filters when they are many; no project; and the other jobs, whose places show the same way. A pick moves
 * the unsent draft whole.
 */
export function PlaceControl({ sessionId, enabled, onFile, beforeFile, onFiling, onClose }: DraftWhereProps) {
  // One string, so a push that moves anything else of the draft renders nothing here. The tab is read in the snapshot,
  // not in the render: a call's answer is kept there until its arguments change, and a filed draft keeps its id.
  const at = useSyncExternalStore(sessionStore.subscribe, () => {
    const draft = sessionStore.get(sessionId);
    return JSON.stringify([draft?.environmentId ?? "", draft?.workspaceId ?? null, draft?.projectId ?? null, draft?.scope === "work", !!draft?.draftSuccessor, placesPolicy()?.tabOf(sessionId)?.key ?? null]);
  });
  const [environmentId, workspaceId, projectId, work, successor, ownKey] = JSON.parse(at) as [string, string | null, string | null, boolean, boolean, string | null];
  const policy = useSyncExternalStore(onWorkspacePolicy, placesPolicy);
  const { projects } = useWorkspaceCatalog();
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot);
  const rail = useSyncExternalStore(shownRail.subscribe, shownRail.get);

  const tabs = policy?.identity.tabs ?? NONE;
  const own = tabs.find(tab => tab.key === ownKey);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Another job whose places the menu shows, or the jobs themselves; null is the draft's own job.
  const [view, setView] = useState<string | null>(null);
  const others = view === "others" || (!own && !view);
  const shown = others ? undefined : view ? tabs.find(tab => tab.key === view) ?? own : own;

  const jobHome = (shown ?? own)?.job?.home;
  // Asked as the menu opens on the job: a pick is all it is for.
  const { rows: lifeos, reading, failed } = useHostProjects(jobHome, open && !others);
  const placesIn = (tab: WorkspaceTab | undefined) =>
    tab ? placesOf({ tab, projects, lifeos: lifeos ?? NONE, order: layout.side?.(tab.key).order ?? NONE }) : NONE;
  const places = placesIn(shown);
  const home = shown === own ? places : placesIn(own);
  const key = rowKey({ environmentId, workspaceId, projectId });
  const current = home.find(place => place.rows.includes(key));

  const [making, setMaking] = useState<string | null>(null);
  useEffect(() => {
    if (!making || !onFiling) return;
    onFiling(true);
    return () => onFiling(false);
  }, [making, onFiling]);

  const offered = offeredTabs(tabs, rail, own?.key);
  const twice = (tab: WorkspaceTab) => offered.some(each => each !== tab && each.label === tab.label);
  const items = others
    ? offered.filter(tab => tab.label.toLowerCase().includes(query.trim().toLowerCase()))
        .map((tab): Item => ({ kind: "tab", key: tab.key, tab, host: twice(tab) ? hostName((tab.job?.home ?? tab.job?.copies[0] ?? tab.code[0]?.leader)?.environmentId) : undefined }))
    : [
        ...findPlaces(places, query).map((place): Item => ({ kind: "place", key: place.key, place })),
        ...(!query.trim() && offered.some(tab => tab !== shown) ? [{ kind: "others", key: "others" } as const] : []),
      ];
  const chosen = items.find(item => (item.kind === "place" ? item.place.key === current?.key && shown === own : item.kind === "tab" && item.tab === own)) ?? null;
  const field = (others ? offered : places).length > SCAN || !!query;
  // LifeOS's projects land after the job's own rows.
  const awaited = !lifeos && (reading || failed);
  const lastOwn = awaited && !query.trim() ? places.findLast(place => place.group === shown?.job)?.key : undefined;

  const search = useRef<HTMLInputElement>(null);
  // The row the arrows or a typed word stand on, for an Enter with none: the first row then.
  const highlighted = useRef<Item | undefined>(undefined);

  const file = (place: ThreadPlace, tab: WorkspaceTab, to: DraftPlace) => {
    beforeFile?.();
    keepJob(sessionId, place, tab);
    onFile(to);
  };
  const choose = (item: Item) => {
    if (item.kind !== "place") {
      setView(item.kind === "others" ? "others" : item.tab.key);
      setQuery("");
      search.current?.focus();
      return;
    }
    setOpen(false);
    onClose();
    const { place } = item;
    if (!shown || (shown === own && place.key === current?.key)) return;
    const tab = shown;
    const to = destinationOf(place, tab);
    if (!(to instanceof Promise)) return file(place, tab, to);
    setMaking(place.name);
    void to.then(made => file(place, tab, made), error => void loadToast().then(toast =>
      toast.error(`Couldn't file it under ${place.name}`, { description: workErrorWords(error, { host: hostName(tab.job?.home?.environmentId) ?? tab.label, write: true }) || undefined })))
      .finally(() => setMaking(null));
  };

  // A draft in a project the list no longer holds (finished since) is still named by it.
  const lost = projectId && !current ? projects.find(p => p.id === projectId && p.environmentId === environmentId)?.name : undefined;
  const lead = own ? current?.group.label ?? own.label : work ? layoutWords().chats : "Chats";
  const name = making ?? (current?.group.kind === "job" && !current.loose ? current.name : lost);
  const group = current?.group ?? own?.job ?? own?.code[0];
  const trigger = (
    <Button
      variant="ghost"
      size="xs"
      data-place={current?.key ?? ""}
      aria-label={`Files in ${lead}${name ? `, ${name}` : ""}`}
      disabled={!enabled || !!making || successor}
      className={cn("min-w-0 shrink disabled:opacity-100", ROW_CONTROL)}
    >
      {group ? <ProjectMark group={group} size="sm" className="-mx-0.5" /> : null}
      {/* Short of room, the job gives way before its project does. */}
      <span className={cn("flex min-w-0 items-center", name && "@max-[40rem]/draft-row:hidden")}>
        <span className="truncate">{lead}</span>
        {name ? <ChevronRight aria-hidden className="ms-1 size-3 shrink-0" /> : null}
      </span>
      {name ? <span className="max-w-3/4 min-w-0 shrink-0 truncate @max-[40rem]/draft-row:max-w-none @max-[40rem]/draft-row:shrink">{name}</span> : null}
      <ChevronDown aria-hidden className="size-3 shrink-0" />
    </Button>
  );

  return (
    <div className="flex max-w-[45%] min-w-12 items-center gap-1">
      <LazyPopover
        trigger={trigger}
        open={open}
        onOpenChange={next => {
          setOpen(next);
          if (next) {
            setView(null);
            setQuery("");
          } else onClose();
        }}
        side="top"
        align="start"
        label="Where it files"
        initialFocus={search}
        finalFocus={false}
        className="max-h-[min(26rem,var(--available-height))] w-72 gap-0 p-1"
      >
        <Combobox<Item>
          inline
          open
          items={items}
          filter={null}
          value={chosen}
          inputValue={query}
          autoHighlight
          itemToStringLabel={item => (item.kind === "place" ? item.place.name : item.kind === "tab" ? item.tab.label : "Another job")}
          isItemEqualToValue={(a, b) => a.key === b.key}
          onInputValueChange={(next, details) => {
            // A pick never writes its row's name into the field: only typing changes the query.
            if (details.reason === "input-change" || details.reason === "input-clear") setQuery(next);
          }}
          onItemHighlighted={item => { highlighted.current = item; }}
        >
          <ComboboxSearch
            ref={search}
            placeholder={others ? "Find a job" : "Find a project"}
            aria-label={others ? "Find a job" : "Find a project"}
            className={field ? "mb-1 border-input" : "sr-only"}
            onKeyDown={event => {
              if (event.key !== "Enter" || highlighted.current || !items[0]) return;
              event.preventDefault();
              choose(items[0]);
            }}
          />
          <ComboboxEmpty>No matches</ComboboxEmpty>
          <ComboboxList aria-label={others ? "Jobs" : `Places in ${shown?.label ?? ""}`}>
            {(item: Item) => (
              <PlaceItem key={item.key} item={item} after={item.key !== lastOwn ? undefined : failed ? "failed" : "reading"} onPick={() => choose(item)} />
            )}
          </ComboboxList>
        </Combobox>
      </LazyPopover>
      {making ? <Spinner role="status" aria-label={`Opening ${making}`} className="size-3 text-muted-foreground" /> : null}
    </div>
  );
}

/** A place's mark: a repo's own image, the Projects view's for any other project, the job's for none. */
const PlaceMark = ({ place }: { place: ThreadPlace }) =>
  place.group.kind === "job" && !place.loose ? <Briefcase aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : <ProjectMark group={place.group} size="sm" className="-mx-0.5" />;

/** Where a task's thread can start (work/tasks/CodeThreadDialog.tsx): this menu's list for the task's job, over the
 *  dialog's own rows. A LifeOS project and a repo with no row yet are made at Start. */
export function TaskPlaces({ sector, children }: TaskPlacesProps) {
  const policy = useSyncExternalStore(onWorkspacePolicy, placesPolicy);
  const { projects } = useWorkspaceCatalog();
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot);
  const tab = sector ? policy?.identity.tabs.find(each => each.job?.copies.some(w => w.sector === sector)) : undefined;
  const { rows: lifeos, reading } = useHostProjects(tab?.job?.home, !!tab);
  const places = tab ? placesOf({ tab, projects, lifeos: lifeos ?? NONE, order: layout.side?.(tab.key).order ?? NONE }) : NONE;
  return (
    <Region loading={!lifeos && reading} label="Loading projects" bones={children(places.map(place => rowOf(place, tab!, sector)))}>
      {children(places.map(place => rowOf(place, tab!, sector)))}
    </Region>
  );
}

const rowOf = (place: ThreadPlace, tab: WorkspaceTab, sector: string | null): CodeWorkspace => ({
  id: place.key, name: place.name, path: "", sector, projects: [], environmentId: tab.job?.home?.environmentId ?? "",
  mark: <PlaceMark place={place} />, open: () => destinationOf(place, tab),
});

/** A line under a job's rows that is no row, on their text edge. */
const UNDER = "flex min-h-7 items-center ps-[34px] pe-3 text-[13px] text-muted-foreground";

/** A row: a project with its mark, a repo by its own image, any other by the Projects view's. */
function PlaceItem({ item, after, onPick }: { item: Item; after?: "reading" | "failed"; onPick: () => void }) {
  if (item.kind === "others") return (
    <>
      <ComboboxSeparator />
      <ComboboxItem value={item} indicator={false} onClick={onPick}>
        <span className="min-w-0 flex-1 truncate">Another job</span>
        <ChevronRight aria-hidden className="text-muted-foreground" />
      </ComboboxItem>
    </>
  );
  const place = item.kind === "place" ? item.place : undefined;
  const group = item.kind === "tab" ? item.tab.job ?? item.tab.code[0] : undefined;
  const name = item.kind === "place" ? item.place.name : item.tab.label;
  const host = item.kind === "tab" ? item.host : undefined;
  return (
    <>
      <ComboboxItem value={item} onClick={onPick}>
        {place ? <PlaceMark place={place} /> : group ? <ProjectMark group={group} size="sm" className="-mx-0.5" /> : null}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {host ? <span className="max-w-1/2 truncate text-muted-foreground">{host}</span> : null}
      </ComboboxItem>
      {after ? (
        <Region loading={after === "reading"} label="Loading projects" bones={<p className={UNDER}>A project’s name</p>}>
          <p className={UNDER}>LifeOS didn’t answer</p>
        </Region>
      ) : null}
    </>
  );
}

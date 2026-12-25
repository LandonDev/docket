import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Backfill, ResourceActions, RowActions } from "./actions";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { NewBoard } from "./board/Cover";
import { useColorScheme } from "../../../hooks/useColorScheme";
import type { MadeKind } from "@shared/contract-resources-made";
import type { SessionMeta } from "@shared/events";
import { Activity, ChevronRight, File, FileText, GridView, ListChecks, ListFilter, ListView, Search, Telescope, Workflow } from "../../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { Bones, Region } from "../../../components/bones";
import { Tip } from "../../../components/tip";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, DISCLOSURE_CHEVRON } from "../../../components/ui/collapsible";
import { ROW_PRESS } from "../../../components/ui/press";
import { GroupInput, InputGroup } from "../../../components/ui/input";
import { Spinner } from "../../../components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "../../../components/ui/toggle-group";
import { cn } from "../../../lib/cn";
import { clockTime, dayShort } from "../../../lib/duration";
import { readFilePreview } from "../../../lib/fs";
import { useWanted } from "../../../lib/tcserver/store";
import { hostName } from "../../../lib/threadResources";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { LookPicture } from "../../../surfaces/threads/prototype/LookPicture";
import { ModelMark } from "../../../surfaces/threads/ModelMark";
import { Doc, Media, Slides, Table } from "../../../work/icons";
import type { FramePorts } from "../../ports";
import { bodyOf, byDay, clockGroup, dayGroup, factLine, keepView, livePage, oneHouse, KIND_ORDER, KIND_WORD, kindFact, versionRow, viewOf, type Ask, type Made, type MadeView } from "./model";
import { MarkdownReader, openMade } from "./open";
import { PageReader, PageThumb } from "./page";
import { useMade, type Unanswered } from "./useMade";
import { NewPictureSet } from "./pictures/NewPictureSet";
import { PicturesReader } from "./pictures/PictureSet";

/**
 * The Resources screen (docs/agents/resources.md; look A by day, look C's previews as its second view): what a scope's
 * threads made for him, newest first under day headings. Its head never scrolls: the find field, the kinds and the
 * switch stay in reach over hundreds of rows. Every row opens in its kind's viewer (open.tsx).
 */

export const KIND_GLYPH: Record<MadeKind, ComponentType<{ className?: string }>> = {
  page: FileText,
  looks: Media,
  plan: ListChecks,
  report: Telescope,
  document: Doc,
  sheet: Table,
  deck: Slides,
  board: Workflow,
  file: File,
  run: Activity,
};

/** Where a row is housed, in words: stable across pushes, so a push that names no house redraws no row. */
export type HouseOf = (row: Made) => string | null;

export type ResourcesProps = {
  ports: Pick<FramePorts, "openThread" | "identity">;
  asks: readonly Ask[];
  /** Where the view he picked is kept: one key per master or tab. */
  viewKey: string;
  /** What leads the head: the page's name, or nothing on a master's face. */
  lead?: ReactNode;
  /** What ends the head: the page's close. */
  trail?: ReactNode;
  /** Where a row is housed, said once the scope is wider than one master; absent on a master's face. */
  houseOf?: HouseOf;
  /** Read the list from the top once more each time this changes: a master's face, told a newer resource was made. */
  again?: number;
};

const ROW_HOVER = "hover:bg-(--chrome-hover) focus-visible:bg-(--chrome-hover)";
const HEADING = "flex h-8 items-end px-2 pb-1.5 text-xs font-medium text-muted-foreground";
const MEASURE = { list: "max-w-[1040px]", previews: "max-w-[1240px]" } as const;
const INSET = "mx-auto w-full px-6 @max-[640px]/pane:px-3";

/** The time a row says: the hour today and yesterday, the day before that (the heading names the rest). */
const whenOf = (row: Made, group: string): string => (clockGroup(group) ? clockTime(row.changedAt) : dayShort(row.changedAt));

/** An earlier page's own time: the hour when it is of its row's day, else the day. */
const versionTime = (at: number, group: string): string => (clockGroup(group) && dayGroup(at) === group ? clockTime(at) : dayShort(at));

/** "2 earlier": the press that shows the pages one title was shown as before. */
const EARLIER = cn("flex h-6 items-center gap-1 rounded-md pe-2 text-xs text-muted-foreground outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", ROW_PRESS);

/** Where it is housed, unless that is its maker's own name: a master's own page says the master once. */
const placeOf = (row: Made, houseOf?: HouseOf): string | null => {
  const place = houseOf?.(row) ?? null;
  if (row.archived) return place ? place + " (archived)" : "Archived";
  return place && place !== row.by.title ? place : null;
};

/* ---------------------------------------------------------------- the list by day */

const ListRow = memo(function ListRow({
  row,
  group,
  place,
  housed,
  columns,
  onOpen,
}: {
  row: Made;
  group: string;
  place: string | null;
  housed: boolean;
  columns: string;
  onOpen: (row: Made) => void;
}) {
  const Glyph = KIND_GLYPH[row.kind];
  const line = (
    <div className="grid grid-cols-[minmax(0,1fr)_32px] items-center">
      <button
        type="button"
        onClick={() => onOpen(row)}
        className={cn(
          "grid w-full gap-x-4 rounded-md px-2 py-1.5 text-start outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          columns,
          ROW_HOVER,
        )}
      >
        <span className="grid min-w-0 grid-cols-[16px_minmax(0,1fr)] gap-x-3">
          <Glyph className="mt-0.5 size-4 text-muted-foreground" />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-[13px] leading-5 text-foreground">{row.title}</span>
            <span className="truncate text-xs leading-4 text-muted-foreground @max-[640px]/pane:hidden">{factLine(row)}</span>
            {/* What a page was about runs on under the time (its 84px and the gap): the line has the row to itself. */}
            <span className={cn("truncate text-xs leading-4 text-muted-foreground @min-[641px]/pane:hidden", row.about && "@max-[640px]/pane:-me-[100px]")}>{row.about ? factLine(row) : `${KIND_WORD[row.kind].one}, ${row.by.title}`}</span>
          </span>
        </span>
        <span className="flex min-w-0 flex-col @max-[640px]/pane:hidden">
          <span className="truncate text-[13px] leading-5 text-muted-foreground">{row.by.title}</span>
          {row.by.model && (
            <ModelMark
              meta={{ provider: row.by.provider as SessionMeta["provider"], model: row.by.model, reasoning: (row.by.reasoning ?? undefined) as SessionMeta["reasoning"] | undefined }}
              effort
              className="leading-4"
            />
          )}
        </span>
        {housed && <span className="truncate text-[13px] leading-5 text-muted-foreground @max-[640px]/pane:hidden">{place}</span>}
        <span className="h-5 text-end text-xs leading-5 text-muted-foreground tabular-nums">{whenOf(row, group)}</span>
      </button>
      <RowActions row={row} />
    </div>
  );
  if (!row.earlier?.length) return line;
  return (
    <Collapsible className="group/earlier">
      {line}
      {/* Its chevron and words start on the name's edge, as each page under it does. */}
      <CollapsibleTrigger className={cn(EARLIER, "ms-8 ps-1")} aria-label={`${row.earlier.length} earlier of ${row.title}`}>
        <ChevronRight aria-hidden className={cn("size-3 group-data-[open]/earlier:rotate-90", DISCLOSURE_CHEVRON)} />
        {row.earlier.length} earlier
      </CollapsibleTrigger>
      <CollapsibleContent className="me-8">
        {row.earlier.map((version) => (
          <button
            key={version.id}
            type="button"
            onClick={() => onOpen(versionRow(row, version))}
            className={cn("grid h-8 w-full grid-cols-[minmax(0,1fr)_84px] items-center gap-x-4 rounded-md ps-9 pe-2 text-start text-[13px] text-muted-foreground outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", ROW_HOVER)}
          >
            <span className="truncate">{version.about ?? version.title}</span>
            <span className="text-end text-xs tabular-nums">{versionTime(version.changedAt, group)}</span>
          </button>
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
});

function ByDay({ rows, onOpen, houseOf }: { rows: readonly Made[]; onOpen: (row: Made) => void; houseOf?: HouseOf }) {
  // A tab with one master would say its name on every row: the column is drawn only when houses differ.
  const housed = useMemo(() => !!houseOf && !oneHouse(rows, houseOf), [rows, houseOf]);
  const columns = cn(housed ? "grid-cols-[minmax(0,1fr)_216px_160px_84px]" : "grid-cols-[minmax(0,1fr)_260px_84px]", "@max-[640px]/pane:grid-cols-[minmax(0,1fr)_84px]");
  const days = useMemo(() => byDay(rows), [rows]);
  return (
    <div className="flex flex-col">
      <div className={cn("sticky top-0 z-[1] me-8 grid gap-x-4 border-b border-border bg-background px-2 text-xs font-medium text-muted-foreground", columns)}>
        <span className="flex h-8 items-center ps-7">Name</span>
        <span className="flex h-8 items-center @max-[640px]/pane:hidden">Made by</span>
        {housed && <span className="flex h-8 items-center @max-[640px]/pane:hidden">In</span>}
        <span className="flex h-8 items-center justify-end">Made</span>
      </div>
      {days.map((group) => (
        <section key={group.name} className="mt-3 first:mt-0" aria-label={group.name}>
          <h3 className={HEADING}>{group.name}</h3>
          {group.rows.map((row) => (
            <ListRow key={row.environmentId + row.id} row={row} group={group.name} place={housed ? placeOf(row, houseOf) : null} housed={housed} columns={columns} onOpen={onOpen} />
          ))}
        </section>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- previews: the same days as tiles */

/** The width a plan's or a report's first lines are drawn at before they are drawn small, and how many lines are read for them. */
const WORDS_WIDTH = 640;
const WORDS_LINES = 40;

/** A box's width, and whether it is near the screen now: a page in a tile is live only while it is. */
function useNear<T extends Element>(): [React.RefObject<T | null>, boolean, number] {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const sized = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    sized.observe(box);
    const seen = new IntersectionObserver(([entry]) => entry && setNear(entry.isIntersecting), { rootMargin: "600px 0px" });
    seen.observe(box);
    return () => {
      sized.disconnect();
      seen.disconnect();
    };
  }, []);
  return [ref, near, width];
}

/** The first lines of a plan or a report, read once its tile nears the screen. Null while it is read; false when it cannot be. */
function useWords(row: Made, near: boolean): string | null | false {
  const path = row.open.at === "markdown" ? row.open.path : null;
  const [words, setWords] = useState<{ path: string; text: string | false } | null>(null);
  const have = words?.path === path;
  useEffect(() => {
    if (!path || !near || have) return;
    let alive = true;
    void readFilePreview(row.environmentId, path, WORDS_LINES).then(
      (lines) => alive && setWords({ path, text: bodyOf(lines.join("\n"), row.title) || false }),
      () => alive && setWords({ path, text: false }),
    );
    return () => {
      alive = false;
    };
  }, [path, near, have, row.environmentId, row.title]);
  return have ? words!.text : null;
}

/** A tile's picture: the file itself drawn small where that costs nothing new (a page, a look, a plan's or report's first lines), its kind's glyph elsewhere. */
function Picture({ row }: { row: Made }) {
  const [ref, near, width] = useNear<HTMLDivElement>();
  const words = useWords(row, near);
  const Glyph = KIND_GLYPH[row.kind];
  const scheme = useColorScheme();
  const open = row.open;
  const live = livePage(row);
  // Words stand in for a page's picture until its host has drawn one: the live page is drawn here instead.
  const drawn = row.previews && !(live && row.previews[scheme].startsWith("data:image/svg")) ? row.previews[scheme] : null;
  const glyph = (
    <span className="flex size-full items-center justify-center text-muted-foreground">
      <Glyph className="size-6" />
    </span>
  );
  return (
    <div ref={ref} className="pointer-events-none relative aspect-[16/10] overflow-hidden rounded-lg bg-(--stage) outline-1 -outline-offset-1 outline-(--image-outline)" aria-hidden>
      {drawn ? (
        <img alt="" src={drawn} className="size-full object-cover object-top" loading="lazy" />
      ) : live ? (
        near && width > 0 ? (
          <PageThumb environmentId={row.environmentId} sessionId={live.sessionId} pageId={live.pageId} title={row.title} width={width} />
        ) : null
      ) : open.at === "looks" && row.thumb ? (
        <LookPicture environmentId={row.environmentId} look={{ title: row.title, thumb: row.thumb }} small className="size-full object-cover object-top" />
      ) : open.at === "markdown" ? (
        words === false ? (
          glyph
        ) : words && width > 0 ? (
          <div className="absolute start-0 top-0 origin-top-left bg-background px-8 py-7" style={{ width: WORDS_WIDTH, height: (WORDS_WIDTH * 10) / 16, transform: `scale(${width / WORDS_WIDTH})` }}>
            <AgentMarkdown text={words} />
          </div>
        ) : null
      ) : (
        glyph
      )}
    </div>
  );
}

/** A row's tile, and once he opens them a tile for each page its title was shown as before, right after it. */
const Tiles = memo(function Tiles({ row, group, place, onOpen }: { row: Made; group: string; place: string | null; onOpen: (row: Made) => void }) {
  const [open, setOpen] = useState(false);
  const { earlier } = row;
  return (
    <>
      <Tile row={row} when={whenOf(row, group)} place={place} onOpen={onOpen}>
        {earlier?.length ? (
          <button type="button" aria-expanded={open} aria-label={`${earlier.length} earlier of ${row.title}`} onClick={() => setOpen(!open)} className={cn(EARLIER, "ms-5 ps-1")}>
            <ChevronRight aria-hidden className={cn("size-3", DISCLOSURE_CHEVRON, open && "rotate-90")} />
            {earlier.length} earlier
          </button>
        ) : null}
      </Tile>
      {open ? earlier?.map((version) => <Tile key={version.id} row={versionRow(row, version)} when={versionTime(version.changedAt, group)} place={place} onOpen={onOpen} />) : null}
    </>
  );
});

const Tile = memo(function Tile({ row, when, place, onOpen, children }: { row: Made; when: string; place: string | null; onOpen: (row: Made) => void; children?: ReactNode }) {
  const Glyph = KIND_GLYPH[row.kind];
  const who = place ? `${row.by.title}, ${place}` : row.by.title;
  const kind = kindFact(row);
  return (
    <div className="min-w-0">
    <div className="relative">
      <button
        type="button"
        onClick={() => onOpen(row)}
        aria-label={[row.title, factLine(row), who, when].join(", ")}
        className="group/tile flex w-full min-w-0 flex-col rounded-lg text-start outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Picture row={row} />
        <span className="mt-2 grid w-full grid-cols-[16px_minmax(0,1fr)_auto] gap-x-2 pe-8" aria-hidden>
          <Glyph className="mt-0.5 size-4 text-muted-foreground" />
          <span className="truncate text-[13px] leading-5 text-foreground group-hover/tile:underline group-hover/tile:underline-offset-2">{row.title}</span>
          <span className="text-xs leading-5 text-muted-foreground tabular-nums @max-[640px]/pane:hidden">{when}</span>
          <span className="col-span-2 col-start-2 truncate text-xs leading-4 text-muted-foreground @max-[640px]/pane:hidden">{row.about ? factLine(row) : `${kind}, ${who}`}</span>
          <span className="col-span-2 col-start-2 truncate text-xs leading-4 text-muted-foreground tabular-nums @min-[641px]/pane:hidden">{`${KIND_WORD[row.kind].one}, ${when}`}</span>
          {row.about && <span className="col-span-2 col-start-2 truncate text-xs leading-4 text-muted-foreground @min-[641px]/pane:hidden">{row.about}</span>}
        </span>
      </button>
      <div className="absolute end-0 bottom-1">
        <RowActions row={row} />
      </div>
    </div>
    {children}
    </div>
  );
});

function Previews({ rows, onOpen, houseOf }: { rows: readonly Made[]; onOpen: (row: Made) => void; houseOf?: HouseOf }) {
  const days = useMemo(() => byDay(rows), [rows]);
  const housed = useMemo(() => !!houseOf && !oneHouse(rows, houseOf), [rows, houseOf]);
  return (
    <div className="flex flex-col">
      {days.map((group) => (
        <section key={group.name} className="mt-5 first:mt-0" aria-label={group.name}>
          <h3 className={HEADING}>{group.name}</h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-x-4 gap-y-6 px-2 pt-1 @max-[640px]/pane:grid-cols-2">
            {group.rows.map((row) => (
              <Tiles key={row.environmentId + row.id} row={row} group={group.name} place={housed ? placeOf(row, houseOf) : null} onOpen={onOpen} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- the screen */

/** The bones' sample: a day of three rows. */
const SAMPLE: Made[] = (["page", "document", "looks"] as const).map((kind, i) => ({
  id: String(i),
  environmentId: "sample",
  kind,
  title: "A resource a thread made",
  by: { sessionId: "s", title: "The thread that made it", provider: "claude", model: "claude-fable-5-2", reasoning: "high" },
  house: { masterId: null, projectId: null, workspaceId: null },
  madeAt: 0,
  changedAt: Date.now(),
  open: { at: "looks", sessionId: "s" },
}));

/** Resources' bones, for a master's face drawn before the frame's ports are held: the head's height, then the list. */
export function ResourcesBones() {
  return (
    <div className="@container/pane flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="h-12 shrink-0" />
      <div className={cn(INSET, MEASURE.list)}>
        <Bones label="Loading resources">
          <ByDay rows={SAMPLE} onOpen={() => {}} />
        </Bones>
      </div>
    </div>
  );
}

/** Who gave no list, in one line: a computer that did not answer, and one that runs a Docket from before Resources. */
function unansweredWords(unanswered: readonly Unanswered[]): string {
  const names = (why: Unanswered["why"]) =>
    unanswered
      .filter((u) => u.why === why)
      .map((u) => hostName(u.environmentId))
      .join(", ");
  const off = names("offline");
  const behind = names("behind");
  return [off && `${off} did not answer`, behind && `${behind} needs an update to list these`].filter(Boolean).join(". ");
}

export function Resources({ ports, asks, viewKey, lead, trail, houseOf, again }: ResourcesProps) {
  const [kind, setKind] = useState<MadeKind | null>(null);
  const [text, setText] = useState("");
  const [finding, setFinding] = useState(false);
  const [view, setView] = useState<MadeView>(() => viewOf(viewKey));
  const [viewFor, setViewFor] = useState(viewKey);
  if (viewFor !== viewKey) {
    setViewFor(viewKey);
    setView(viewOf(viewKey));
  }
  const made = useMade(asks, kind ? [kind] : [], text, again);
  // A row is housed under its master's name, and most masters of old rows are archived.
  useWanted(houseOf ? [...new Set((made.rows ?? []).map((row) => row.house.masterId))] : []);
  // One function for the screen's life: a session push hands every memoized row and tile the same `onOpen`, with or
  // without the compiler. The ports it opens through are the newest, read at the press.
  const latest = useRef(ports);
  useEffect(() => {
    latest.current = ports;
  }, [ports]);
  const onOpen = useCallback((row: Made) => openMade(row, latest.current), []);
  const pick = (next: MadeView) => {
    setView(next);
    keepView(viewKey, next);
  };
  const kindRows = (): MenuRow[] => [
    { kind: "item", id: "all", label: "All kinds", checked: kind === null },
    { kind: "sep" },
    ...KIND_ORDER.filter((each) => made.counts[each] || each === kind).map((each): MenuRow => ({
      kind: "item",
      id: each,
      label: KIND_WORD[each].many,
      checked: kind === each,
      hint: String(made.counts[each] ?? 0),
    })),
  ];
  const filtered = kind !== null || text.trim() !== "";
  // No computer answered, or the scope holds nothing at all: there is nothing to find, narrow or view another way,
  // so the head offers none of it. While a request is out the last answer's word holds, so clearing a find that
  // matched nothing keeps the find, and a refresh of an empty scope does not bring it in.
  const settled = made.rows !== null && (made.answered === 0 || (made.rows.length === 0 && !filtered));
  const [held, setHeld] = useState(settled);
  if (!made.pending && held !== settled) setHeld(settled);
  const unread = made.pending ? held : settled;
  const List = view === "previews" ? Previews : ByDay;
  const inset = cn(INSET, MEASURE[view]);
  return (
    <div className="@container/pane flex min-h-0 min-w-0 flex-1 flex-col">
      <div className={cn("flex h-12 shrink-0 items-center gap-2", inset, !!trail && "pe-2 @max-[640px]/pane:pe-1")}>
        <div className={cn("min-w-0 flex-1", finding && !unread && "@max-[640px]/pane:hidden")}>{lead}</div>
        {!unread && (
          <>
            <InputGroup
              leading={<Search aria-hidden />}
              trailing={made.pending ? <Spinner aria-label="Finding" className="me-1.5" /> : undefined}
              className={cn("h-7 w-56 @max-[640px]/pane:flex-1", !finding && "@max-[640px]/pane:hidden")}
            >
              <GroupInput
                type="search"
                aria-label="Find in Resources"
                placeholder="Find by name or maker"
                value={text}
                onChange={(event) => setText(event.target.value)}
                onBlur={() => !text && setFinding(false)}
                autoFocus={finding}
              />
            </InputGroup>
            {!finding && (
              <Tip label="Find">
                <Button variant="ghost" size="icon-sm" aria-label="Find in Resources" className="text-muted-foreground @min-[641px]/pane:hidden" onClick={() => setFinding(true)}>
                  <Search aria-hidden />
                </Button>
              </Tip>
            )}
            <RowsMenu
              label="Kinds"
              align="end"
              rows={kindRows}
              onPick={(id) => setKind(id === "all" ? null : (id as MadeKind))}
              trigger={
                <Button variant="ghost" size="sm" className="gap-1.5 px-2 font-normal text-muted-foreground" aria-label={kind ? `Kind: ${KIND_WORD[kind].many}` : "All kinds"}>
                  <ListFilter aria-hidden />
                  <span className="@max-[640px]/pane:sr-only">{kind ? KIND_WORD[kind].many : "All kinds"}</span>
                </Button>
              }
            />
            <ToggleGroup value={[view]} onValueChange={(next: unknown[]) => next[0] && pick(next[0] as MadeView)} aria-label="View" size="sm">
              <Tip label="List">
                <ToggleGroupItem value="list" aria-label="List">
                  <ListView aria-hidden />
                </ToggleGroupItem>
              </Tip>
              <Tip label="Previews">
                <ToggleGroupItem value="previews" aria-label="Previews">
                  <GridView aria-hidden />
                </ToggleGroupItem>
              </Tip>
            </ToggleGroup>
          </>
        )}
        <NewBoard asks={asks} refresh={made.retry} />
        <NewPictureSet asks={asks} refresh={made.retry} />
        <Backfill asks={asks} refresh={made.retry} />
        {trail}
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className={cn(inset, "pb-12")}>
          {made.unanswered.length > 0 && made.rows && (
            <div role="status" className="mb-2 flex items-center gap-2 px-2 text-xs text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">{unansweredWords(made.unanswered)}</span>
              <Button variant="ghost" size="xs" onClick={made.retry} disabled={made.pending}>
                <BusyLabel busy={made.pending} label="Retry" />
              </Button>
            </div>
          )}
          <Region id={`resources:${view}`} loading={!made.rows} label="Loading resources" bones={<List rows={SAMPLE} onOpen={() => {}} houseOf={houseOf} />}>
            {made.rows && made.rows.length > 0 ? (
              <div aria-busy={made.pending || undefined}>
                <ResourceActions refresh={made.retry}>
                  <List rows={made.rows} onOpen={onOpen} houseOf={houseOf} />
                </ResourceActions>
                {made.more && (
                  <div className="mt-3 flex justify-center">
                    <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={made.loadingMore} onClick={made.loadMore}>
                      <BusyLabel busy={made.loadingMore} label="Show more" />
                    </Button>
                  </div>
                )}
              </div>
            ) : made.answered > 0 && (filtered || unread) ? (
              <Empty className="py-12">
                <EmptyHeader>
                  <EmptyTitle>{filtered ? "Nothing matches" : "Nothing made for you yet"}</EmptyTitle>
                  <EmptyDescription>{filtered ? `Narrowed to ${[kind && KIND_WORD[kind].many, text.trim() && `“${text.trim()}”`].filter(Boolean).join(" and ")}` : "Pages a master shows, what a thread or the sister files for you, and pages you keep"}</EmptyDescription>
                </EmptyHeader>
                {filtered && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setKind(null);
                      setText("");
                    }}
                  >
                    Clear filters
                  </Button>
                )}
              </Empty>
            ) : null}
          </Region>
        </div>
      </div>
      <MarkdownReader />
      <PageReader />
      <PicturesReader />
    </div>
  );
}

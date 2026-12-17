import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { FileCrumb, FilePage, FileTab } from "@shared/contract-work-files";
import { matchesName, nameWords } from "@shared/work/fileSearch";
import { canDo, DEFAULT_SORT, makeRows, refusal, type FileEntry, type FilePlace, type FileSort, type FileSortBy, type FolderRef, type MakeKind, type MakeRow } from "@shared/work/files";
import type { OwnForm } from "@shared/work/fileForms";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CornerDownRight, FileText, Layers, ListChecks, MoreHorizontal, Plus, Search, type IconComponent } from "../../chrome/icons";
import { FORM_KIND_WORDS, type FormKind } from "../msforms/newForm";
import { RowsContextMenu, RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { VirtualRows } from "../../chrome/railVirtualRows";
import { Tip, TruncateTip } from "../../components/tip";
import { Bones, Region } from "../../components/bones";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "../../components/ui/breadcrumb";
import { BusyLabel, Button } from "../../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { ROW_PRESS } from "../../components/ui/press";
import { Spinner } from "../../components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { clockTime, dayTime } from "../../lib/duration";
import { chordKey, modOrCtrl } from "../../lib/keys";
import { IS_MAC } from "../../lib/platform";
import { shortcutFor } from "../../lib/settings";
import { claimFileDrop } from "../../lib/workSwitch";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { BesideShape, ColumnsShape, Doc, FolderAdd, GalleryShape, GridShape, ListShape, Slides, Table, Upload } from "../icons";
import { ViewStateLine } from "../views/ViewStateLine";
import { DownEmpty } from "../shell/DownEmpty";
import { HostLine } from "../shell/DownLine";
import { useHostLive, useLiveDown } from "../shell/lifeosLive";
import { refreshLifeos } from "../shell/lifeos";
import { readsLifeos, readsSession, useLifeosPlace } from "./lifeosPlace";
import type { UploadProgress } from "./acts";
import { closedBack, GoToField, SearchField, type GoToRow } from "./GoTo";
import { KindGlyph } from "./KindGlyph";
import { DetailsPane, FileBeside, FileGallery, type BesideSeatOf } from "./Looks";
import {
  actsFor,
  shownName,
  farWhy,
  carryRefusal,
  DEFAULT_TILE,
  GROUP_WORDS,
  groupEntries,
  groupHeads,
  NOTHING_PICKED,
  PAGE_SHAPES,
  pick,
  pickAll,
  pickedAmong,
  folderGone,
  readRefused,
  placeNote,
  vmSleepNote,
  searchingNote,
  searchGap,
  SHAPE_WORDS,
  TILE_SIZES,
  TILE_WORDS,
  whereWords,
  answersWords,
  formEntryOf,
  EXPORT_AS,
  exportAsRow,
  type ActRow,
  type EntryAct,
  type FilesNote,
  type PageGroup,
  type PageLook,
  type PageShape,
  type Picked,
  type PickHow,
  type PlaceCopy,
} from "./model";
import { busyOf, type Busy, type RowBusy } from "./busy";
import { draggableRow, dragging, dragProps, dropVerb, formOnly, heldRow, howOf, NAME_LINE, NameField, onNameOf, RowMark, RowName, ROWS_MIME, RowWords, StateLine, stateWords, setDragging, setDragLabel, stepHow, whenDragEnds, WhereWords, type RowDrag, type ShapeProps } from "./rowParts";
import type { PictureFrom } from "./previews";
import { QuickLook } from "./QuickLook";
import { FileColumns, FileGrid, GridBones } from "./Shapes";
import { SAMPLE_ENTRIES } from "./samples";
import { keepPageLook, pageLookOf, usePageLook, type ListFrom, type Listing } from "./store";

/**
 * One page of the Files place (docs/DESIGN.md "The Files place"): a folder or a lens in a tab. Its bar is 44px:
 * Back and Forward for this tab, then the trail (the place, then each folder; the last step medium), then the
 * view switch (List, Grid, Columns, Gallery, Beside) and the page's own options. Under it the folder in its shape.
 * The list: 36px rows (28px compact), only the ones on screen mounted, a kind's glyph in its tint, the name, one
 * state at most, who last changed it and when; columns leave from the right as the list narrows. A click selects,
 * a second opens; the arrows walk, Return opens and Space is Quick Look. Grid and Columns are Shapes.tsx, Gallery
 * and Beside Looks.tsx.
 */

export const ROW_PX = 36;
export const ROW_COMPACT_PX = 28;
/** A row with a state line under its name (`TWO_LINE_ROW`). */
export const ROW_TWO_LINE_PX = 44;
/** Up to this many rows a list is drawn whole: the virtual list earns its keep only past it. */
export const PLAIN_MOST = 80;

const SHAPE_GLYPH = { list: ListShape, grid: GridShape, columns: ColumnsShape, gallery: GalleryShape, beside: BesideShape } as const;

/** What a note's press does; the view gives the handlers. */
export interface NoteFixes {
  busy: boolean;
  /** his press: a Retry's answer settles what it returns */
  run(fix: NonNullable<FilesNote["fix"]>): void | Promise<void>;
  /** Who can, for a fix this window's key may not make (`managedElsewhere`): said in the press's place. */
  elsewhere?(fix: NonNullable<FilesNote["fix"]>): string | null;
}
const FIX_LABEL = { allow: "Allow", retry: "Retry", "sign-in": "Sign in to OneDrive", "open-vm": "Open the Windows VM", settings: "Open Settings", wake: "Wake it" } as const;

/** A note with nothing listed under it: the one cause and its press, centred where the list would be. A stage under way leads with its spinner. */
export function NoteEmpty({ note, fixes }: { note: FilesNote; fixes: NoteFixes }) {
  const elsewhere = note.fix ? (fixes.elsewhere?.(note.fix) ?? null) : null;
  const line = elsewhere ?? note.line;
  return (
    <Empty {...(note.busy ? { role: "status", "aria-busy": true } : {})}>
      {note.busy ? (
        <EmptyMedia>
          <Spinner className="size-4" />
        </EmptyMedia>
      ) : null}
      <EmptyHeader>
        <EmptyTitle>{note.title}</EmptyTitle>
        {line ? <EmptyDescription>{line}</EmptyDescription> : null}
      </EmptyHeader>
      {note.fix && !elsewhere ? (
        <Button size="sm" variant="secondary" disabled={fixes.busy} onClick={() => fixes.run(note.fix!)}>
          <BusyLabel busy={fixes.busy} label={FIX_LABEL[note.fix.kind]} />
        </Button>
      ) : null}
    </Empty>
  );
}

/**
 * An empty page's one state with its one press (`EmptyState`'s shape), whose press spins while it is out: his Retry on
 * "This folder did not load" keeps the failure and its words until the answer replaces them.
 */
function FailedEmpty({ title, line, action, busy }: { title: string; line?: string | undefined; action?: { label: string; onClick(): void }; busy: boolean }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {line ? <EmptyDescription>{line}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? (
        <Button size="sm" variant="secondary" disabled={busy} onClick={action.onClick}>
          <BusyLabel busy={busy} label={action.label} />
        </Button>
      ) : null}
    </Empty>
  );
}

/** A note over a list that is still shown: the state line's shape, in the note's own tone, with its one press. */
function NoteLine({ note, fixes }: { note: FilesNote; fixes: NoteFixes }) {
  if (note.away && note.fix?.kind === "retry") return <ViewStateLine word={note.title} detail={note.line} onRetry={() => fixes.run({ kind: "retry" })} />;
  const elsewhere = note.fix ? (fixes.elsewhere?.(note.fix) ?? null) : null;
  const line = elsewhere ?? note.line;
  // A note with nothing to do and nothing more to say is a fact about the list, muted, never a heading over it.
  const quiet = !line && !(note.fix && !elsewhere);
  return (
    <div data-files-note role="status" aria-busy={note.busy || undefined} className="flex min-h-8 min-w-0 shrink-0 items-center gap-2 border-b border-border bg-background px-3 py-1 text-[13px] leading-5">
      {note.busy ? <Spinner className="size-3 shrink-0" /> : null}
      {/* Cut in a narrow list (the places searched by name only), each says the whole of itself on hover. */}
      <TruncateTip text={note.title}>
        <span className={`min-w-0 truncate ${quiet ? "text-muted-foreground" : "font-medium text-foreground"}`}>{note.title}</span>
      </TruncateTip>
      {line ? (
        <TruncateTip text={line}>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{line}</span>
        </TruncateTip>
      ) : (
        <span className="flex-1" />
      )}
      {note.fix && !elsewhere ? (
        <Button variant="ghost" size="xs" disabled={fixes.busy} onClick={() => fixes.run(note.fix!)}>
          <BusyLabel busy={fixes.busy} label={FIX_LABEL[note.fix.kind]} />
        </Button>
      ) : null}
    </div>
  );
}

const STILL = (): void => undefined;

/**
 * The list's own bones: its column heads, known at once and drawn as they are (`skullet-own`) in his sort, over its
 * rows from the sample, at rest, so each name's bar is where the name lands and nothing moves when it does. `second`
 * is the list's second fact and `when` its date column, as the loaded list names them.
 */
export function ListBones({ compact = false, second = "Last change by", sort = DEFAULT_SORT, when }: { compact?: boolean; second?: string; sort?: FileSort; when?: string }) {
  return (
    <div className="@container/files-list flex min-h-0 min-w-0 flex-1 flex-col">
      <div data-files-head-own skullet-own="" className="flex shrink-0 flex-col">
        <Head sort={sort} second={second} {...(when ? { when } : {})} onSort={STILL} />
      </div>
      <FileList entries={SAMPLE_ENTRIES} picked={NOTHING_PICKED} compact={compact} busy={null} more={false} loadingMore={false} renaming={null} onPick={STILL} onOpen={STILL} onMore={STILL} onRenamed={STILL} />
    </div>
  );
}

/**
 * The page bar while a place loads: Back and Forward as the bar draws them (known at once, so kept as they are) and the
 * trail's folder from a sample, 44px like the bar, so the list under it does not move when the bar lands.
 */
export function BarBones() {
  return (
    <div data-files-bar-bones className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
      <Button variant="ghost" size="icon-sm" disabled tabIndex={-1} skullet-own="" className="shrink-0 text-muted-foreground">
        <ChevronLeft />
      </Button>
      <Button variant="ghost" size="icon-sm" disabled tabIndex={-1} skullet-own="" className="shrink-0 text-muted-foreground">
        <ChevronRight />
      </Button>
      <span className="ms-2 min-w-0 truncate text-[13px] font-medium text-foreground">Team files</span>
    </div>
  );
}

/** A page with nothing known yet (its tab on its way): the bar and the list, drawn as one wait. */
export function PageBones() {
  return (
    <Bones fill label="Loading the folder">
      <BarBones />
      <ListBones />
    </Bones>
  );
}

/** The space between two of the trail's items (`BreadcrumbList`'s `gap-0.5`). */
const TRAIL_GAP = 2;

/**
 * How many of the steps above the last a trail folds into its ⋯ menu, from the top, so every step it draws stands
 * whole (docs/DESIGN.md "Spacing": the least fact gives way first, and whole). `above` is each step's width with the
 * chevron before it (the first has none), `last` the folder's or the file's, `ellipsis` the ⋯ press's. With no room
 * measured (a trail not laid out) nothing folds; where the last step alone is wider than the room every step folds and
 * the last is cut, its whole name on hover.
 */
export function trailFold(above: readonly number[], last: number, ellipsis: number, room: number): number {
  if (room <= 0) return 0;
  for (let fold = 0; fold <= above.length; fold++) {
    const kept = above.slice(fold).reduce((sum, width) => sum + width + TRAIL_GAP, 0);
    if ((fold ? ellipsis + TRAIL_GAP : 0) + kept + last <= room) return fold;
  }
  return above.length;
}

/**
 * The trail over a folder (the shared Breadcrumb, at the bar's 13px and 14px chevrons): each step above it a press,
 * the folder itself the medium last step. Over an open file (`file`, its header's name) the file is the last step and
 * the folders it lies in are the presses. A step that cannot stand whole goes, whole, into the ⋯ press at the trail's
 * start (a menu of the folded steps, top first), the steps nearest the folder staying longest; the last step is never
 * folded. The widths are read off an unseen copy of the trail beside it.
 */
export function Trail({ trail, name, file, onGo, onEmpty }: { trail: readonly FileCrumb[]; name: string; file?: ReactNode; onGo(page: FilePage): void; onEmpty?(): void }) {
  const steps = file ? [...trail, { name, at: null as FolderRef | null }] : trail.length ? trail : [{ name, at: null as FolderRef | null }];
  const above = steps.length - 1;
  const [fold, setFold] = useState(0);
  const nav = useRef<HTMLElement | null>(null);
  const ruler = useRef<HTMLOListElement | null>(null);
  const names = steps.map((crumb) => crumb.name).join("\n");
  useLayoutEffect(() => {
    const room = nav.current;
    const items = ruler.current;
    if (!room || !items) return;
    const read = (): void => {
      // The ruler holds the ⋯ press, every step above, then the last step.
      const widths = [...items.children].map((item) => item.getBoundingClientRect().width);
      setFold(trailFold(widths.slice(1, 1 + above), widths[1 + above] ?? 0, widths[0] ?? 0, room.getBoundingClientRect().width));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(room);
    return () => observer.disconnect();
  }, [names, above, !!file]);
  const folded = steps.slice(0, fold);
  const lastWords = file ? <span className="ps-2 text-sm leading-5 font-semibold whitespace-nowrap">{shownName(name)}</span> : <span className="px-2 font-medium whitespace-nowrap">{steps[above]!.name}</span>;
  return (
    <>
      <Breadcrumb
        ref={nav}
        aria-label={file ? "File" : "Folder"}
        className="flex h-full flex-1 items-center overflow-hidden"
        // A press on the trail's empty part turns it into Go to's field.
        onClick={(event) => {
          if (!(event.target as Element).closest("li")) onEmpty?.();
        }}
      >
        <BreadcrumbList className="h-full flex-1 flex-nowrap">
          {fold ? (
            <BreadcrumbItem data-trail-step="folded" className="shrink-0">
              <RowsMenu
                label="Folders above"
                align="start"
                rows={folded.map((crumb, i) => ({ kind: "item", id: String(i), label: crumb.name }))}
                onPick={(id) => {
                  const crumb = folded[Number(id)];
                  if (crumb?.at) onGo({ at: crumb.at, name: crumb.name });
                }}
                tip={{ label: "Folders above" }}
                trigger={
                  <Button variant="ghost" size="icon-xs" aria-label="Folders above" className="text-muted-foreground">
                    <MoreHorizontal />
                  </Button>
                }
              />
            </BreadcrumbItem>
          ) : null}
          {steps.map((crumb, i) => {
            if (i < fold) return null;
            const last = i === above;
            return (
              <BreadcrumbItem key={i} data-trail-step={last ? (file ? "file" : "folder") : "above"} className={last ? "min-w-0" : "shrink-0"}>
                {i > 0 ? <BreadcrumbSeparator className="[&_svg]:size-3.5" /> : null}
                {last && file ? (
                  // The file's name stands 8px off its chevron, as the place he is in does (BreadcrumbPage's own room).
                  <span className="flex min-w-0 ps-2">{file}</span>
                ) : last ? (
                  // Cut where it alone is wider than the bar, the folder's whole name is in its tooltip.
                  <TruncateTip text={crumb.name}>
                    <BreadcrumbPage className="max-w-none font-medium">{crumb.name}</BreadcrumbPage>
                  </TruncateTip>
                ) : (
                  <BreadcrumbLink className="max-w-none font-medium" onClick={() => onGo({ at: crumb.at!, name: crumb.name })}>
                    {crumb.name}
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            );
          })}
        </BreadcrumbList>
      </Breadcrumb>
      {/* The trail at its own width, unseen and out of the flow (in a box of no size, so it widens no scroller), for
          `trailFold` to measure. */}
      <div aria-hidden className="pointer-events-none invisible absolute top-0 left-0 size-0 overflow-hidden">
        <ol ref={ruler} data-trail-ruler className="flex w-max items-center gap-0.5 text-[13px]">
          <li className="flex items-center">
            <Button variant="ghost" size="icon-xs" tabIndex={-1}>
              <MoreHorizontal />
            </Button>
          </li>
          {steps.slice(0, above).map((crumb, i) => (
            <li key={i} className="flex items-center gap-0.5">
              {i > 0 ? <BreadcrumbSeparator className="[&_svg]:size-3.5" /> : null}
              <BreadcrumbLink tabIndex={-1} className="max-w-none font-medium">
                {crumb.name}
              </BreadcrumbLink>
            </li>
          ))}
          <li className="flex items-center gap-0.5">
            {above ? <BreadcrumbSeparator className="[&_svg]:size-3.5" /> : null}
            {lastWords}
          </li>
        </ol>
      </div>
    </>
  );
}

/**
 * The columns' widths, shared by the heads and the rows. Who changed it is the first to go as the list narrows, under
 * 640px, so a 1,024px window keeps the names whole; where a file lives (`data-files-where` on the list's container)
 * stays to 480px, 128px wide under 640px, since two results of one name differ only by it (a 1,024px window's search
 * list is about 540px); when it changed stays beside the name longest.
 */
const COL_BY =
  "hidden w-40 shrink-0 leading-5 @[640px]/files-list:block @[480px]/files-list:in-data-[files-where]:block @max-[640px]/files-list:in-data-[files-where]:w-32";
const COL_CHANGED = "hidden w-32 shrink-0 text-end leading-5 @[360px]/files-list:block";
/** A busy row's words, in By's and Changed's room: from 480px By's empty room too, so the figures he waits on stand
 *  whole and the name gives way first; Changed's alone under 480px, none under 360px. */
const COL_BUSY = "hidden h-5 w-32 shrink-0 @[360px]/files-list:flex @[480px]/files-list:w-66 @[640px]/files-list:w-74";

/** A column's head that sorts: a press sorts by it, a second press turns the order round. */
function SortHead({ by, label, sort, onSort, className }: { by: FileSortBy; label: string; sort: FileSort; onSort(next: FileSort): void; className: string }) {
  const active = sort.by === by;
  // Names start A to Z; times start newest first.
  const first = by === "changed" ? "desc" : "asc";
  const Arrow = sort.dir === "asc" ? ChevronUp : ChevronDown;
  return (
    <span role="columnheader" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={className}>
      <Button
        variant="ghost"
        size="xs"
        data-files-sort={by}
        className={`-mx-2 max-w-full gap-1 font-normal ${active ? "text-foreground" : "text-muted-foreground"}`}
        onClick={() => onSort({ by, dir: active ? (sort.dir === "asc" ? "desc" : "asc") : first })}
      >
        <span className="truncate">{label}</span>
        {active ? <Arrow aria-hidden /> : null}
      </Button>
    </span>
  );
}

/** The list's heads. "Last change by" is a fact of each file, not an order the host keeps: its head only names the column. */
function Head({ sort, second, when = "Changed", onSort }: { sort: FileSort; second: string; /** the date column's name: Trash dates a delete */ when?: string; onSort(next: FileSort): void }) {
  return (
    // The head keeps the room the list's bar takes (`scrollbar-gutter`), so Changed ends on its dates' edge.
    <div role="row" className="flex h-7 shrink-0 items-center gap-2 overflow-hidden border-b border-border px-4 text-xs text-muted-foreground [scrollbar-gutter:stable]">
      <span aria-hidden className="w-4 shrink-0" />
      <SortHead by="name" label="Name" sort={sort} onSort={onSort} className="min-w-0 flex-1" />
      <span role="columnheader" className={COL_BY}>
        {second}
      </span>
      <SortHead by="changed" label={when} sort={sort} onSort={onSort} className={COL_CHANGED} />
    </div>
  );
}

/** What a row calls when pressed, as the list has it now. */
interface RowLive {
  onPick: ShapeProps["onPick"];
  onOpen: ShapeProps["onOpen"];
  onRenamed: ShapeProps["onRenamed"];
  drag?: RowDrag;
}

/** A list row with a state line (`FileRow`): 36px and one line under 360px of list, else 44px, its parts on the name's line. */
const TWO_LINE_ROW = "h-9 items-center @[360px]/files-list:h-11 @[360px]/files-list:items-start @[360px]/files-list:py-1";
/** Its 16px glyph on the name's 20px line. */
const TWO_LINE_GLYPH = "size-4 shrink-0 @[360px]/files-list:mt-0.5";

/**
 * One row of the list: its kind's glyph, the name with its one state, who changed it, when. Drawn again only when its
 * entry (kept as the same object while it says the same), its selection, the drag over it, its progress or its
 * rename changes: a push that changed one file draws one row, a press that moves the selection draws two.
 */
const FileRow = memo(function FileRow({
  entry,
  index,
  on,
  over,
  height,
  busy,
  renaming,
  head,
  drag,
  dragFrom,
  shut,
  live,
  compact,
}: {
  entry: FileEntry;
  index: number;
  on: boolean;
  over: boolean;
  height: number;
  /** his act on this row while the host works: its word, and the name a rename typed */
  busy: RowBusy | null;
  /** only a LifeOS session that is down opens it (`heldRow`) */
  shut: boolean;
  renaming: boolean;
  head: string | undefined;
  drag: RowDrag | undefined;
  /** whether rows may be dragged now: only so the row draws again when it changes */
  dragFrom: boolean;
  live: RefObject<RowLive>;
  /** a 28px row: no room for a second line */
  compact: boolean;
}) {
  const said = stateWords(entry);
  // A row with a state line is two lines, 44px (Beside's recipe): the glyph on the name's line, 4px over the name and
  // under the words, so a state stands closer to its own name than to the next row's. Under 360px of list, where the
  // words go from sight, and in a compact row, it keeps the one line.
  const twoLine = !!said && !compact;
  const line = (
    <div
      key={entry.key}
      id={`files-row-${index}`}
      role="option"
      aria-selected={on}
      data-files-row={entry.key}
      data-menu-id={entry.key}
      data-kind={entry.kind}
      data-drop-over={over || undefined}
      {...heldRow(shut)}
      data-files-two-line={twoLine || undefined}
      style={twoLine ? undefined : { height }}
      className={`flex cursor-default gap-2 rounded-md px-2 text-[13px] select-none ${twoLine ? TWO_LINE_ROW : "items-center"} ${on || over ? "bg-muted" : ROW_PRESS} ${shut ? "opacity-50" : ""}`}
      onClick={(event) => live.current.onPick(entry.key, howOf(event), onNameOf(event))}
      onDoubleClick={() => live.current.onOpen(entry)}
      {...dragProps(drag, entry)}
      // Whether it may be dragged is this render's, not the handlers' (which are the list's after it commits).
      {...(drag ? { draggable: dragFrom && draggableRow(entry) } : {})}
    >
      <KindGlyph kind={entry.kind} className={twoLine ? TWO_LINE_GLYPH : undefined} />
      {/* The name on its 20px line with a state's glyph beside it; a state in words stacks under the name on its edge
          (docs/DESIGN.md "Grounded text"). A compact row has no room under: its words are the name's tip. */}
      <span className="flex min-w-0 flex-1 flex-col justify-center">
        {/* The field typed in place is 24px: its line takes that height while he types. */}
        <span className={renaming ? "flex min-w-0 items-center" : NAME_LINE}>
          {renaming ? (
            <NameField name={entry.name} folder={!!entry.folder} onDone={(next) => live.current.onRenamed(entry, next)} />
          ) : (
            <RowName name={busy?.name ?? shownName(entry.name)} fresh={!!entry.fresh} tip={compact && busy === null ? said?.words : undefined} />
          )}
          {busy !== null ? (
            // Under 360px of list, where neither column shows, the spinner stays by the name and the words go from sight
            // (still read out): the name has first claim on the row.
            <span data-files-busy-narrow="" className="flex min-w-0 shrink-[999] @[360px]/files-list:hidden">
              <RowWords busy words={busy.word} cut="max-w-0" />
            </span>
          ) : (
            <RowMark entry={entry} />
          )}
        </span>
        {said && !renaming ? (
          // Under 360px of list, and in a compact row, the words go from sight whole: still read out, and a compact
          // row's name says them on hover.
          <StateLine words={said.words} tone={said.tone} className={compact ? "sr-only" : "sr-only @[360px]/files-list:not-sr-only @[360px]/files-list:flex"} />
        ) : null}
      </span>
      {busy !== null ? (
        // His act's words stand where who and when stand (both and the gap between, 296px; 264px from 480px, where By has gone), so
        // "Downloading… 2.1 of 8.4 MB" is read whole beside a name that keeps its own room. The whole of it on hover.
        <span data-files-busy="" className={COL_BUSY}>
          <RowWords busy words={busy.word} />
        </span>
      ) : (
        <>
          <span className={`${COL_BY} truncate text-xs text-muted-foreground`}>{entry.where ? <WhereWords where={entry.where} /> : entry.answersTo ? answersWords(entry.answersTo) : (entry.madeBy ?? entry.by ?? "")}</span>
          <span className={`${COL_CHANGED} text-xs text-muted-foreground tabular-nums`}>{entry.changed ? dayTime(entry.changed) : ""}</span>
        </>
      )}
    </div>
  );
  if (head === undefined) return line;
  // A group's heading stands over its first row on its rows' title edge, and scrolls with it.
  return (
    <div role="presentation">
      <div role="presentation" data-files-group={head} className={`flex h-7 items-end ps-8 pe-2 pb-1 text-xs font-medium text-muted-foreground ${index ? "mt-2" : ""}`}>
        {head}
      </div>
      {line}
    </div>
  );
});

export function FileList({
  entries,
  picked,
  compact,
  heads,
  busy,
  more,
  loadingMore,
  renaming,
  onPick,
  onOpen,
  onMore,
  onParent,
  onRenamed,
  drag,
  sessionHeld,
  bulk = false,
}: ShapeProps & {
  compact: boolean;
  /** where each heading stands: the index of a group's first row, and its words */
  heads?: ReadonlyMap<number, string> | null;
  /** the bar for many floats over the list's foot: the last row is kept clear of it */
  bulk?: boolean;
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const height = compact ? ROW_COMPACT_PX : ROW_PX;
  const [reveal, setReveal] = useState<{ index: number } | null>(null);
  const at = entries.findIndex((e) => e.key === picked.cursor);
  // The next page is asked for as the list nears its end.
  useEffect(() => {
    if (!scroller || !more) return;
    const near = (): void => {
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < height * 12) onMore();
    };
    near();
    scroller.addEventListener("scroll", near, { passive: true });
    return () => scroller.removeEventListener("scroll", near);
    // `onMore` is the caller's newest each render; the scroller and the count decide when to listen again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, more, entries.length, height]);
  const move = (to: number, event: KeyboardEvent<HTMLDivElement>): void => {
    const next = Math.max(0, Math.min(entries.length - 1, to));
    if (!entries[next]) return;
    event.preventDefault();
    onPick(entries[next].key, stepHow(event));
    setReveal({ index: next });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "ArrowUp" && modOrCtrl(event) && !event.altKey && !event.shiftKey) return void (event.preventDefault(), onParent?.());
    if (chordKey(event)) return;
    if (event.key === "ArrowDown") return move(at < 0 ? 0 : at + 1, event);
    if (event.key === "ArrowUp") return move(at < 0 ? entries.length - 1 : at - 1, event);
    if (event.key === "Home") return move(0, event);
    if (event.key === "End") return move(entries.length - 1, event);
    if (event.key === "Enter" && at >= 0) return void (event.preventDefault(), onOpen(entries[at]!));
    if (event.key === "Escape" && picked.keys.size) return void (event.preventDefault(), onPick(null));
  };
  // The handlers a row calls, read when it is pressed: a row draws again only when what it shows changes.
  const live = useRef<RowLive>({ onPick, onOpen, onRenamed, drag });
  useLayoutEffect(() => {
    live.current = { onPick, onOpen, onRenamed, drag };
  });
  const liveDrag = useMemo<RowDrag>(
    () => ({
      get from() {
        return live.current.drag?.from ?? false;
      },
      get over() {
        return live.current.drag?.over ?? null;
      },
      onStart: (entry, event) => live.current.drag?.onStart(entry, event),
      onEnd: () => live.current.drag?.onEnd(),
      onOver: (entry, event) => live.current.drag?.onOver(entry, event) ?? false,
      onLeave: (entry) => live.current.drag?.onLeave(entry),
      onDrop: (entry, event) => live.current.drag?.onDrop(entry, event),
    }),
    [],
  );
  const row = (index: number): ReactNode => {
    const entry = entries[index]!;
    return (
      <FileRow
        key={entry.key}
        entry={entry}
        index={index}
        on={picked.keys.has(entry.key)}
        over={drag?.over === entry.key}
        height={height}
        compact={compact}
        busy={busyOf(busy, entry.key)}
        renaming={renaming === entry.key}
        head={heads?.get(index)}
        drag={drag ? liveDrag : undefined}
        dragFrom={!!drag?.from}
        shut={!!sessionHeld?.has(entry.key)}
        live={live}
      />
    );
  };
  return (
    <div
      ref={setScroller}
      role="listbox"
      aria-label="Files"
      aria-multiselectable
      aria-activedescendant={at >= 0 ? `files-row-${at}` : undefined}
      tabIndex={0}
      data-files-list
      className={`focus-ring min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pt-1 outline-none [scrollbar-gutter:stable] ${bulk ? "pb-14" : "pb-2"}`}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        // A press on the list's own ground lets go of the selection.
        if (event.target === event.currentTarget) onPick(null);
      }}
    >
      {/* A short list is drawn whole; a long one mounts only the rows on screen. */}
      {entries.length <= PLAIN_MOST ? (
        entries.map((_, index) => row(index))
      ) : (
        <VirtualRows count={entries.length} scroller={scroller} scrollMargin={4} estimateSize={(index) => (!compact && stateWords(entries[index]!) ? ROW_TWO_LINE_PX : height)} getItemKey={(index) => entries[index]!.key} gap={0} reveal={reveal} sizeKey="work-files-list" render={row} />
      )}
      {loadingMore ? (
        <div aria-busy className="flex items-center gap-2 px-2 text-xs text-muted-foreground" style={{ height }}>
          <Spinner className="size-3" />
          Loading more
        </div>
      ) : null}
    </div>
  );
}

/**
 * A page's bar, 44px: Back and Forward for the tab, then the trail, or Go to's or Search's field in its place,
 * then the page's own controls. Home has the same bar with no controls of its own.
 */
export function PageBar({
  name,
  trail,
  canBack,
  canForward,
  onBack,
  onForward,
  onGo,
  find,
  filter = "",
  onFilter = () => undefined,
  children,
}: {
  name: string;
  trail: readonly FileCrumb[];
  canBack: boolean;
  canForward: boolean;
  onBack(): void;
  onForward(): void;
  onGo(page: FilePage): void;
  find: PageFind | null;
  /** what Search's field holds, where the page filters its rows by it */
  filter?: string;
  onFilter?(text: string): void;
  children?: ReactNode;
}) {
  // Escape gives the focus back once the bar has its presses again (`closedBack`).
  const gotoPress = useRef<HTMLButtonElement>(null);
  const searchPress = useRef<HTMLButtonElement>(null);
  const back = useRef<{ to: Element | null; field: "goto" | "search" } | null>(null);
  const mode = find?.mode ?? null;
  useEffect(() => {
    if (mode !== null || !back.current) return;
    const { to, field } = back.current;
    back.current = null;
    closedBack(to, (field === "goto" ? gotoPress : searchPress).current);
  }, [mode]);
  const closeFind = (field: "goto" | "search") => (to?: Element | null) => {
    // A blur as the field leaves the page must not drop what Escape asked.
    if (to !== undefined) back.current = { to, field };
    find?.setMode(null);
  };
  return (
    <div data-files-bar className="@container/files-bar flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
      <Tip label="Back" shortcut={shortcutFor("Files (Work)", "Back")}>
        <Button variant="ghost" size="icon-sm" aria-label="Back" disabled={!canBack} className="shrink-0 text-muted-foreground" onClick={onBack}>
          <ChevronLeft />
        </Button>
      </Tip>
      <Tip label="Forward" shortcut={shortcutFor("Files (Work)", "Forward")}>
        <Button variant="ghost" size="icon-sm" aria-label="Forward" disabled={!canForward} className="shrink-0 text-muted-foreground" onClick={onForward}>
          <ChevronRight />
        </Button>
      </Tip>
      {find?.mode === "goto" ? (
        <GoToField link={find.link} workspaceId={find.workspaceId} tabs={find.tabs} onPick={find.onGoTo} onClose={closeFind("goto")} />
      ) : find?.mode === "search" ? (
        <SearchField
          start={filter}
          onFilter={onFilter}
          onSearch={(text) => {
            onFilter("");
            find.setMode(null);
            find.onSearch(text);
          }}
          onClose={closeFind("search")}
        />
      ) : (
        <Trail trail={trail} name={name} onGo={onGo} {...(find ? { onEmpty: () => find.setMode("goto") } : {})} />
      )}
      {find && find.mode === null ? (
        <>
          <Tip label="Go to" shortcut={shortcutFor("Files (Work)", "Go to")}>
            <Button ref={gotoPress} variant="ghost" size="icon-sm" aria-label="Go to" className="shrink-0 text-muted-foreground" onClick={() => find.setMode("goto")}>
              <CornerDownRight />
            </Button>
          </Tip>
          <Tip label="Search" shortcut={shortcutFor("Files (Work)", "Search")}>
            <Button ref={searchPress} variant="ghost" size="icon-sm" aria-label="Search" className="shrink-0 text-muted-foreground" onClick={() => find.setMode("search")}>
              <Search />
            </Button>
          </Tip>
        </>
      ) : null}
      {children}
    </div>
  );
}

/** Go to and Search, in a page's bar: which of them stands in the trail's place, and what each takes. */
export interface PageFind {
  /** the workspace's own host, which keeps the names */
  link: string;
  workspaceId: string;
  tabs: readonly FileTab[];
  mode: "goto" | "search" | null;
  setMode(mode: "goto" | "search" | null): void;
  onGoTo(row: GoToRow): void;
  /** his words, searched in every place: a page of results */
  onSearch(text: string): void;
}

/**
 * What a page can do to what is in it (docs/agents/work-files.md): the view gives these, each asking the file's
 * own host. Absent on a page that only shows (a host a release behind, a team's own page), where the rows open
 * and nothing more.
 */
export interface PageActs {
  /** the place the folder lies in, as its host said it; the grammar's refusals are read from it */
  place: FilePlace;
  /** that place's copy the page reads from: where a drag of its rows comes from */
  from: PlaceCopy;
  /** the workspace's host keeps tabs and his marks */
  tabs: boolean;
  /** the place's computer is reached only through another host: its greyed verbs say so (`farWhy`) */
  far?: { computer: string; via: string };
  /** New: makes a thing of the kind here; answers it, to select and name */
  make(kind: MakeKind, form?: OwnForm): Promise<FileEntry | null>;
  /** New → Form: the kinds this place offers and the make, which opens the form in a tab (work/msforms/newForm.ts) */
  forms?: { kinds: readonly FormKind[]; /** a Microsoft form cannot be made here: the off row's line */ refused?: string; make(kind: FormKind): Promise<void>; /** a Microsoft form is being made in Forms */ making: boolean; /** where that make stands, in words */ stage?: string | null };
  rename(entry: FileEntry, name: string): Promise<FileEntry | null>;
  /** Move to… and Copy to…: the dialog that picks the folder */
  carry(verb: "move" | "copy", entries: readonly FileEntry[]): void;
  trash(entries: readonly FileEntry[]): void;
  /** Put Back; absent where this window's key may not */
  restore?(entries: readonly FileEntry[]): void;
  /** Delete for good: these rows of Trash, or with none given all of it; absent where this window's key may not */
  purge?(entries?: readonly FileEntry[]): void;
  star(entries: readonly FileEntry[], on: boolean): void;
  openTab(entry: FileEntry): void;
  /** Ask about what is selected: a new chat whose first message holds the files, eight at most; absent where a thread cannot start here */
  ask?(entries: readonly FileEntry[]): void;
  /** Keep: a mail's files copied into the workspace's folder (the From mail lens) */
  keep?(entries: readonly FileEntry[]): void;
  /** the sector's projects a file can be added to, and the change; absent where the workspace has none */
  projects?: readonly { id: string; name: string }[];
  project?(entry: FileEntry, project: { id: string; name: string }, on: boolean): void;
  /** Open to the Side: the file goes at the side of the file tab he was last in; absent where there is none to take it */
  openSide?(entry: FileEntry): void;
  /** Open beside a chat…: the file into one of the job's chats (work/beside); absent where a thread's pane cannot take it */
  beside?(entry: FileEntry): void;
  /** Open in its app: absent where the place's computer cannot open it for this window (`appOpens`) */
  openApp?(entry: FileEntry): void;
  /** Download: the files' bytes to this computer, one after another, by the route a tab's own file takes; absent where this window cannot be given them (`placeDownloads`) */
  download?(entries: readonly FileEntry[]): void;
  /** Export…: the file opens in its tab on Preview at the format he last used; absent where this page opens no tabs */
  export?(entry: FileEntry): void;
  /** Export as: each file made in the format by its host and saved where a download goes; absent where the place's files are not given to this window */
  exportAs?(entries: readonly FileEntry[], format: string): void;
  /** Share…: a document's or a sheet's Share sheet; absent where nothing of this place can be shared from this window */
  share?(entry: FileEntry): void;
  /**
   * A place others open (a library, his OneDrive): Share in Teams opens the file's own page, as the workspace's host knows
   * it; `pageOf` is undefined until asked, null where it knows none. Present, no guest link is offered here.
   */
  shareIn?: { home: "Teams" | "OneDrive"; pageOf(entry: FileEntry): string | null | undefined; ask(entry: FileEntry): void; open(url: string): void };
  /** Add from Drive…: Google's Picker, for a Drive place; what he picks is what the place may list */
  addFromDrive?(): void;
  /** From a Template…: the templates pillar's own dialog, the file kept in this folder; absent where that pillar is not there */
  fromTemplate?(): void;
  /** Upload files…: the system's picker, then the upload into this folder */
  pickUpload(): void;
  /** files dropped from the desktop onto this folder, or onto a folder row of it */
  upload(files: readonly File[], into?: FileEntry): void;
  /** rows dragged onto a folder row of this page, from this page or another place's; `back` the one folder they lie in, for a move's Undo */
  drop(verb: "move" | "copy", entries: readonly FileEntry[], into: FileEntry, from: PlaceCopy, back?: { at: FolderRef; name: string }): void;
  /**
   * Rows dragged out to the desktop: where every one of them is a file that lies on this computer, the system
   * carries them and this answers when the drag ends; null where they cannot go (a folder among them, a file kept
   * in the cloud, another computer's), and the drag stays the window's own.
   */
  dragOut?(entries: readonly FileEntry[]): Promise<void> | null;
  /** an upload under way into this folder */
  uploading: UploadProgress | null;
  cancelUpload(): void;
}

const MAKE_GLYPH: Record<MakeKind, IconComponent> = { document: Doc, sheet: Table, deck: Slides, text: FileText, folder: FolderAdd };
const makeId = (row: MakeRow): string => `make:${row.kind}${row.form ? `:${row.form}` : ""}`;

/** New: the page's one primary button, a menu of what its place makes, then Upload files…, and where it is kept. */
function NewMenu({ acts, name, onMade }: { acts: PageActs; name: string; onMade(entry: FileEntry): void }) {
  const [busy, setBusy] = useState(false);
  const makes = makeRows(acts.place);
  // A computer reached through another host takes no upload from this window: the bytes would have no road there.
  const upload = canDo(acts.place, "upload") && !acts.far;
  const forms = acts.forms?.kinds ?? [];
  const refused = acts.forms?.refused;
  // Two kinds of form are one Form row with a line each; one kind is the row itself; a refused Microsoft form is an off row with its reason as its line, asked of no one.
  const formRow: MenuRow[] = refused && !forms.length
    ? [{ kind: "item", id: "form:refused", label: FORM_KIND_WORDS.microsoft.label, icon: ListChecks, description: refused, disabled: true }]
    : forms.length > 1
      ? [{ kind: "sub", id: "form", label: "Form", icon: ListChecks, items: forms.map((f): MenuRow => ({ kind: "item", id: `form:${f}`, label: FORM_KIND_WORDS[f].label, description: FORM_KIND_WORDS[f].line })) }]
      : forms.length === 1
        ? [{ kind: "item", id: `form:${forms[0]}`, label: "Form", icon: ListChecks }]
        : [];
  const rows: MenuRow[] = [
    ...makes.map((row): MenuRow => ({ kind: "item", id: makeId(row), label: row.label, icon: MAKE_GLYPH[row.kind], ...(row.kind === "folder" ? { shortcut: shortcutFor("Files (Work)", "New folder") } : {}) })),
    ...formRow,
    ...(acts.fromTemplate || acts.addFromDrive || upload ? ([{ kind: "sep" }] satisfies MenuRow[]) : []),
    ...(acts.fromTemplate ? ([{ kind: "item", id: "template", label: "From a Template…", icon: Layers }] satisfies MenuRow[]) : []),
    ...(acts.addFromDrive ? ([{ kind: "item", id: "drive", label: "Add from Drive…" }] satisfies MenuRow[]) : []),
    ...(upload ? ([{ kind: "item", id: "upload", label: "Upload Files…", icon: Upload }] satisfies MenuRow[]) : []),
    { kind: "sep" },
    // On the rows' own leading edge, as the menu's note row draws it: no inset of its own.
    { kind: "note", id: "where", content: <span className="min-w-0 truncate">Kept in {name}</span> },
  ];
  // A place that makes nothing and takes no upload offers no New: its rows' own menus say why.
  if (!makes.length && !forms.length && !refused && !upload && !acts.addFromDrive) return null;
  return (
    <RowsMenu
      label="New"
      align="end"
      rows={rows}
      onPick={(id) => {
        if (id === "upload") return acts.pickUpload();
        if (id === "template") return acts.fromTemplate?.();
        if (id === "drive") return acts.addFromDrive?.();
        const form = forms.find((f) => id === `form:${f}`);
        if (form && acts.forms && !busy) {
          setBusy(true);
          void acts.forms.make(form).finally(() => setBusy(false));
          return;
        }
        const row = makes.find((r) => id === makeId(r));
        if (!row || busy) return;
        setBusy(true);
        void acts
          .make(row.kind, row.form)
          .then((made) => made && onMade(made))
          .finally(() => setBusy(false));
      }}
      trigger={
        <Button size="sm" data-files-new className="ms-1 shrink-0" disabled={busy}>
          <Plus />
          <BusyLabel busy={busy} label="New" />
        </Button>
      }
    />
  );
}

/** The bar's own words for a verb, where they are shorter than the menu's: "Move", not "Move to…". */
/** The verbs a row's LifeOS session runs: none is offered for a row that session shuts. */
const SESSION_ACTS: ReadonlySet<EntryAct> = new Set<EntryAct>(["open", "open-form", "open-side", "beside", "open-app", "share", "export"]);
const BULK_WORDS: Partial<Record<EntryAct, string>> = { move: "Move", copy: "Copy" };

/** Share in Teams for one row of a place others open: live once the host names its page, else greyed with where to share it. */
const shareInOf = (acts: PageActs, on: readonly FileEntry[]): { shareIn?: { home: string; refused?: string } } =>
  acts.shareIn && on.length === 1 ? { shareIn: { home: acts.shareIn.home, ...(acts.shareIn.pageOf(on[0]!) ? {} : { refused: `Share it from ${acts.shareIn.home}.` }) } } : {};
/** The key a row's verb answers to, shown at its row's end (a PC's Delete key alone deletes, so it is not shown there). */
const ROW_KEYS: Partial<Record<EntryAct, string>> = { "quick-look": "Quick Look", rename: "Rename", delete: "Delete" };

/**
 * With two or more selected, one bar floats at the foot of the list: how many, the verbs for them all, and Clear. Under
 * 30rem of list the verbs are one Actions menu between the count and Clear, so none is cut off the bar's end.
 */
function BulkBar({ count, rows, onAsk, onAct, onClear }: { count: number; rows: readonly ActRow[]; onAsk?(): void; onAct(act: EntryAct): void; onClear(): void }) {
  const shown = rows.filter((row) => row.act === "download" || row.act === "move" || row.act === "copy" || row.act === "keep" || row.act === "delete" || row.act === "restore" || row.act === "purge");
  const words = (row: ActRow): string => BULK_WORDS[row.act] ?? row.label.replace("…", "");
  const menu: MenuRow[] = [
    ...(onAsk ? ([{ kind: "item", id: "ask", label: "Ask" }] satisfies MenuRow[]) : []),
    ...shown.map((row): MenuRow => ({ kind: "item", id: row.act, label: words(row), ...(row.refused ? { disabled: true, reason: row.refused } : {}), ...(row.danger ? { danger: true } : {}) })),
  ];
  return (
    <div data-files-bulk role="toolbar" aria-label={`${count} selected`} className="@container/files-bulk pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-3">
      <div className="pointer-events-auto flex h-10 max-w-full items-center gap-1 rounded-xl bg-popover px-2 shadow-overlay ring-1 ring-border">
        <span className="px-2 text-[13px] font-medium whitespace-nowrap text-foreground tabular-nums">{count} selected</span>
        <span data-files-bulk-verbs className="hidden items-center gap-1 @[30rem]/files-bulk:flex">
          {onAsk ? (
            <Button variant="ghost" size="sm" data-files-bulk-ask onClick={onAsk}>
              Ask
            </Button>
          ) : null}
          {shown.map((row) => (
            <Tip key={row.act} label={row.refused ?? row.label} disabled={!row.refused}>
              <span className="inline-flex">
                <Button variant="ghost" size="sm" disabled={!!row.refused} className={row.danger ? "text-destructive" : ""} onClick={() => onAct(row.act)}>
                  {words(row)}
                </Button>
              </span>
            </Tip>
          ))}
        </span>
        {menu.length ? (
          <span data-files-bulk-menu className="inline-flex @[30rem]/files-bulk:hidden">
            <RowsMenu
              label="Actions"
              align="center"
              rows={menu}
              onPick={(id) => (id === "ask" ? onAsk?.() : onAct(id as EntryAct))}
              trigger={
                <Button variant="ghost" size="sm" className="gap-1">
                  Actions
                  <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
                </Button>
              }
            />
          </span>
        ) : null}
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onClear}>
          Clear
        </Button>
      </div>
    </div>
  );
}

/** A Microsoft form being made in Forms on the box browser, in the state line's place: the stage it is at. */
function MakingLine({ stage }: { stage: string }) {
  return (
    <div data-files-making role="status" className="flex min-h-8 min-w-0 shrink-0 items-center gap-2 border-b border-border bg-background px-3 py-1 text-[13px] leading-5">
      <Spinner className="size-3 shrink-0" />
      <span className="min-w-0 truncate text-foreground">{stage}</span>
    </div>
  );
}

/** An upload under way: the file now going and how far, with Cancel, in the state line's place. */
function UploadLine({ progress, onCancel }: { progress: UploadProgress; onCancel(): void }) {
  const percent = progress.total > 0 ? Math.round((progress.sent / progress.total) * 100) : 0;
  return (
    <div data-files-upload role="status" className="flex min-h-8 min-w-0 shrink-0 items-center gap-2 border-b border-border bg-background px-3 py-1 text-[13px] leading-5">
      <Spinner className="size-3 shrink-0" />
      <span className="min-w-0 truncate font-medium text-foreground">Uploading {progress.name}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
        {progress.count > 1 ? `${progress.index + 1} of ${progress.count}, ` : ""}
        {percent}%
      </span>
      <Button variant="ghost" size="xs" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

/** The shown page's New Folder, set only while it makes folders (null elsewhere: the app's New Window keeps the key). */
export type PageCommands = { current: ((command: "new-folder") => void) | null };

export function PageView({
  page,
  panelId,
  listing,
  copy,
  from = null,
  trail,
  canBack,
  canForward,
  busy,
  commands,
  note,
  fixes,
  acts = null,
  find = null,
  under,
  results = false,
  lifeosHost = null,
  drawn,
  seat = null,
  pictures = null,
  libraryBins = false,
  onFetch,
  onReveal,
  onBack,
  onForward,
  onGo,
  onOpen,
}: {
  page: FilePage;
  panelId: string;
  /** the folder's rows; null while its place is not known yet */
  listing: (Listing & { loadMore(): void; retry(): void | Promise<void>; retryRest?(): Promise<void> }) | null;
  /** the copy of the place the folder is read from */
  copy: PlaceCopy | null;
  /** where the folder's rows are asked, for the shapes that list more than this folder (Columns); null where there is no host to ask */
  from?: ListFrom | null;
  trail: readonly FileCrumb[];
  canBack: boolean;
  canForward: boolean;
  busy: Busy;
  /** where this page answers the Files commands that act on its folder; absent, it answers none */
  commands?: PageCommands;
  /** in the list's place, when there is no place to list (no Teams files, and why) */
  note?: FilesNote | null;
  fixes: NoteFixes;
  /** what can be done to what is in the page; absent, its rows open and nothing more */
  acts?: PageActs | null;
  /** Go to and Search in the trail's place; absent where the workspace's host keeps no names (a release behind) */
  find?: PageFind | null;
  /** a bar of the page's own under its bar (a search's filters) */
  under?: ReactNode;
  /** the rows are a search's results from many places: the second column says where each lives */
  results?: boolean;
  /** a search's: the host whose LifeOS rows it reads (the workspace's, with LifeOS among the places searched); a lens of his
   * marks: the host that opens its LifeOS rows (the workspace's, for a job with a sector); null where it reads none */
  lifeosHost?: string | null;
  /** the shape and order to draw with, in place of the ones this window keeps for the folder (a preview page) */
  drawn?: PageLook & { picked?: readonly string[]; renaming?: string; quick?: boolean };
  /** the window's Beside seat, where a file of the workspace's own host opens as itself beside the list */
  seat?: BesideSeatOf | null;
  /** where the rows' pictures are asked, on a page with no one folder to list from (a search's results) */
  pictures?: PictureFrom | null;
  /** Trash: the workspace lists a Teams or OneDrive library, whose deletes go to that library's own bin */
  libraryBins?: boolean;
  /** Show in Its Folder, for a row of a lens or of a search's results: goes to the folder it lives in */
  onReveal?(entry: FileEntry): void;
  /** brings a file kept in the cloud onto its computer (Download and look) */
  onFetch?(entry: FileEntry): Promise<void>;
  onBack(): void;
  onForward(): void;
  onGo(page: FilePage): void;
  onOpen(entry: FileEntry): void;
}) {
  const [kept, setLook] = usePageLook(page.at);
  // Under 600px of page the view switch gives its room to the trail: the shapes are rows of View options instead.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [tight, setTight] = useState(false);
  useEffect(() => {
    if (!root || typeof ResizeObserver === "undefined") return;
    const measure = (): void => setTight(root.clientWidth > 0 && root.clientWidth < 600);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(root);
    return () => watch.disconnect();
  }, [root]);
  const look = drawn ?? kept;
  const sort = look.sort ?? DEFAULT_SORT;
  const compact = look.compact === true;
  // Search's field filters the folder shown as he types: only the names that hold every word stay.
  const [filter, setFilter] = useState("");
  const listed = listing?.entries ?? NO_ENTRIES;
  const named = useMemo(() => {
    const words = nameWords(filter);
    return words.length ? listed.filter((e) => matchesName(e.name, words)) : listed;
  }, [listed, filter]);
  // Under headings (the list alone draws them), the rows stand group by group: the arrows walk them in that order.
  const grouping = (look.shape ?? "list") === "list" ? (look.group ?? null) : null;
  const [entries, heads] = useMemo((): [readonly FileEntry[], ReadonlyMap<number, string> | null] => {
    if (!grouping) return [named, null];
    const groups = groupEntries(named, grouping, Date.now());
    return [groups.flatMap((g) => g.entries), groupHeads(groups)];
  }, [named, grouping]);
  const order = useMemo(() => entries.map((e) => e.key), [entries]);
  const [state, setPicked] = useState<Picked>(() => (drawn?.picked?.length ? { keys: new Set(drawn.picked), cursor: drawn.picked[0]!, anchor: drawn.picked[0]! } : NOTHING_PICKED));
  const [renaming, setRenaming] = useState<string | null>(drawn?.renaming ?? null);
  /** a thing New just made, named as soon as its row is listed */
  const [fresh, setFresh] = useState<string | null>(null);
  // Another folder starts with nothing selected; a selection is held to the rows that are still there.
  const at = useRef(page.at);
  if (at.current !== page.at) {
    at.current = page.at;
    if (state !== NOTHING_PICKED) setPicked(NOTHING_PICKED);
    if (renaming !== null) setRenaming(null);
    if (filter) setFilter("");
  }
  const picked = pickedAmong(state, order);
  useEffect(() => {
    if (fresh === null || !order.includes(fresh)) return;
    setPicked({ keys: new Set([fresh]), cursor: fresh, anchor: fresh });
    setRenaming(fresh);
    setFresh(null);
  }, [fresh, order]);
  const chosen = useMemo(() => entries.filter((e) => picked.keys.has(e.key)), [entries, picked]);
  const inTrash = acts?.place.kind === "trash";
  const pics: PictureFrom | null = from ?? pictures;
  // Quick Look: Space on the row the arrows rest on; it follows the list until Space or Escape.
  const [quick, setQuick] = useState(drawn?.quick === true);
  // Opened by a press (the row's Quick Look) it plays its entrance; by Space it appears at once.
  const [lookPressed, setLookPressed] = useState(false);
  const cursor = picked.cursor ? (entries.find((e) => e.key === picked.cursor) ?? null) : null;
  const looked = quick && cursor && !inTrash ? cursor : null;
  if (quick && !cursor) setQuick(false);

  // Columns lists each folder from its place's top, so it needs a host to ask; a page with none is drawn as the list.
  // Trash is a list alone: what was deleted, where it was and when.
  const shape: PageShape = inTrash || (look.shape === "columns" && !from) ? "list" : (look.shape ?? "list");
  const tile = look.tile ?? DEFAULT_TILE;
  // A lens and a page of results list files from many places: there the rows can stand under where each lives.
  const manyPlaces = results || listed.some((e) => e.where);
  const group = look.group ?? null;
  const details = look.details === true && (shape === "list" || shape === "grid");
  const rows: MenuRow[] = useMemo(
    () => [
      ...(tight && !inTrash
        ? ([{ kind: "label", label: "View" }, ...PAGE_SHAPES.map((id): MenuRow => ({ kind: "item", id: `shape:${id}`, label: SHAPE_WORDS[id], checked: shape === id, disabled: id === "columns" && !from })), { kind: "sep" }] satisfies MenuRow[])
        : []),
      ...(shape === "list"
        ? ([
            { kind: "item", id: "rows:roomy", label: "Comfortable rows", checked: !compact },
            { kind: "item", id: "rows:compact", label: "Compact rows", checked: compact },
            { kind: "sep" },
          ] satisfies MenuRow[])
        : []),
      ...(shape === "grid" ? ([...TILE_SIZES.map((size) => ({ kind: "item" as const, id: `tile:${size}`, label: TILE_WORDS[size], checked: tile === size })), { kind: "sep" }] satisfies MenuRow[]) : []),
      { kind: "label", label: "Sort by" },
      ...SORTS.map(([by, label]): MenuRow => ({ kind: "item", id: `sort:${by}`, label, checked: sort.by === by, ...(sort.by === by ? { hint: SORT_DIR[by][sort.dir] } : {}) })),
      ...(shape === "list"
        ? ([
            { kind: "sep" },
            { kind: "label", label: "Group by" },
            { kind: "item", id: "group:none", label: "None", checked: group === null },
            { kind: "item", id: "group:kind", label: GROUP_WORDS.kind, checked: group === "kind" },
            { kind: "item", id: "group:date", label: GROUP_WORDS.date, checked: group === "date" },
            ...(manyPlaces ? ([{ kind: "item", id: "group:place", label: GROUP_WORDS.place, checked: group === "place" }] satisfies MenuRow[]) : []),
          ] satisfies MenuRow[])
        : []),
      ...(shape === "list" || shape === "grid" ? ([{ kind: "sep" }, { kind: "item", id: "details", label: "Show Details", checked: details }] satisfies MenuRow[]) : []),
    ],
    [compact, shape, sort.by, sort.dir, tile, group, manyPlaces, details, tight, from, inTrash],
  );
  const pickOption = (id: string): void => {
    const picked = PAGE_SHAPES.find((name) => id === `shape:${name}`);
    if (picked) return setLook({ ...look, shape: picked });
    if (id === "rows:roomy") return setLook({ ...look, compact: false });
    if (id === "rows:compact") return setLook({ ...look, compact: true });
    if (id === "details") return setLook({ ...look, details: !details });
    if (id.startsWith("group:")) {
      const next = id.slice(6);
      const { group: _was, ...rest } = look;
      return setLook(next === "none" ? rest : { ...rest, group: next as PageGroup });
    }
    // A press on the order it already has turns it round.
    const by = SORTS.find(([name]) => id === `sort:${name}`)?.[0];
    if (by) return setLook({ ...look, sort: { by, dir: sort.by === by ? (sort.dir === "asc" ? "desc" : "asc") : by === "changed" || by === "size" ? "desc" : "asc" } });
    const size = TILE_SIZES.find((n) => id === `tile:${n}`);
    if (size) setLook({ ...look, tile: size });
  };
  // A row of Trash is no file to open: Put back is its verb.
  // A search that reads LifeOS while its host's LifeOS is down or on its way leaves LifeOS's rows out: one line over
  // the results says why, by the rule, and the search runs again once LifeOS is back. A lens of his marks keeps its
  // LifeOS rows, greyed and shut, as Home does, under the same one line; each opens again once LifeOS is back.
  const searchHost = results ? lifeosHost : null;
  const hostLive = useHostLive(lifeosHost ?? "");
  const hostSays = !!lifeosHost && (!!hostLive.down || hostLive.waits);
  const sessionHeld = useMemo(() => (!results && hostSays ? new Set(listed.filter(readsSession).map((e) => e.key)) : null), [results, hostSays, listed]);
  const lineSays = hostSays && (results || !!sessionHeld?.size);
  // A row only a LifeOS session that is down opens is shut (`sessionHeld`): the line over the list says why.
  const open = (entry: FileEntry): void => (inTrash || sessionHeld?.has(entry.key) ? undefined : entry.folder ? onGo({ at: entry.folder, name: entry.name }) : onOpen(entry));
  const pickedAt = useRef(0);
  const onPick = (key: string | null, how: PickHow = "one", onName = false): void => {
    if (key === null) return setPicked(NOTHING_PICKED);
    // A slow second press on the name of the one thing selected starts its rename; a quick one is a double click, which opens.
    const again = onName && how === "one" && picked.keys.size === 1 && picked.keys.has(key);
    if (again && Date.now() - pickedAt.current > RENAME_AFTER_MS && acts && !inTrash && !refusal(acts.place, "rename", entries.find((e) => e.key === key))) return setRenaming(key);
    pickedAt.current = Date.now();
    setPicked(pick(picked, order, key, acts ? how : "one"));
  };

  // The verbs for what is selected: one table for a row's menu, the bar and the keys.
  // A page that only shows (a search's results) still opens a row and shows the folder it lives in.
  const plain = (on: readonly FileEntry[]): ActRow[] => (on.length === 1 ? [{ act: "open", label: "Open" }, ...(onReveal && on[0]!.where ? ([{ act: "reveal", label: "Show in Its Folder" }] satisfies ActRow[]) : [])] : []);
  // A row shut by its LifeOS session offers no verb that session runs: it can still be starred, or shown in its folder.
  const unshut = (list: ActRow[], on: readonly FileEntry[]): ActRow[] => (on.some((e) => sessionHeld?.has(e.key)) ? list.filter((row) => !SESSION_ACTS.has(row.act)) : list);
  const verbs = unshut(acts ? actsFor(chosen, acts.place, { tabs: acts.tabs, side: !!acts.openSide, beside: !!acts.beside, reveal: !!onReveal, projects: !!acts.projects?.length, restore: !!acts.restore, purge: !!acts.purge, app: !!acts.openApp, share: !!acts.share, look: !inTrash, download: !!acts.download, exports: !!acts.export, exportRows: !!acts.exportAs, ...shareInOf(acts, chosen), ...(acts.far ? { far: acts.far } : {}) }) : plain(chosen), chosen);
  const run = (act: EntryAct, on: readonly FileEntry[] = chosen): void => {
    const one = on[0];
    if (!one) return;
    if (act === "open") return open(one);
    if (act === "quick-look") {
      setPicked({ keys: new Set([one.key]), cursor: one.key, anchor: one.key });
      setLookPressed(true);
      return setQuick(true);
    }
    if (act === "open-form") return one.answersTo ? open(formEntryOf(one.answersTo)) : undefined;
    if (act === "reveal") return onReveal?.(one);
    if (!acts) return;
    if (act === "open-tab") return acts.openTab(one);
    if (act === "open-side") return acts.openSide?.(one);
    if (act === "beside") return acts.beside?.(one);
    if (act === "keep") return acts.keep?.(on);
    if (act === "project-out") return one.project ? acts.project?.(one, one.project, false) : undefined;
    if (act === "open-app") return acts.openApp?.(one);
    if (act === "share") {
      const page = acts.shareIn?.pageOf(one);
      return acts.shareIn ? (page ? acts.shareIn.open(page) : undefined) : acts.share?.(one);
    }
    if (act === "download") return acts.download?.(on);
    if (act === "export") return acts.export?.(one);
    if (act === "rename") return setRenaming(one.key);
    if (act === "move" || act === "copy") return acts.carry(act, on);
    if (act === "star" || act === "unstar") return acts.star(on, act === "star");
    if (act === "delete") return acts.trash(on);
    if (act === "restore") return acts.restore?.(on);
    if (act === "purge") return acts.purge?.(on);
  };
  const menuFor = (id: string | null): MenuRow[] | null => {
    const on = id !== null && !picked.keys.has(id) ? entries.filter((e) => e.key === id) : chosen;
    const list = unshut(acts ? actsFor(on, acts.place, { tabs: acts.tabs, side: !!acts.openSide, beside: !!acts.beside, reveal: !!onReveal, projects: !!acts.projects?.length, restore: !!acts.restore, purge: !!acts.purge, app: !!acts.openApp, share: !!acts.share, look: !inTrash, download: !!acts.download, exports: !!acts.export, exportRows: !!acts.exportAs, ...shareInOf(acts, on), ...(acts.far ? { far: acts.far } : {}) }) : plain(on), on);
    if (!list.length) return null;
    // Add to a Project lists the sector's projects, less the one the file is in, before Delete.
    const one = on.length === 1 && !on[0]!.folder ? on[0]! : null;
    const adds = one && acts?.projects && acts.place.kind !== "mail" && acts.place.kind !== "trash" ? acts.projects.filter((p) => p.id !== one.project?.id) : [];
    const add: MenuRow[] = adds.length ? [{ kind: "sub", id: "project-add", label: "Add to a Project", items: adds.map((p): MenuRow => ({ kind: "item", id: `project-add:${p.id}`, label: p.name })) }] : [];
    return list.flatMap((row): MenuRow[] => [
      ...(row.act === "delete" ? add : []),
      ...(row.rule ? ([{ kind: "sep" }] satisfies MenuRow[]) : []),
      row.formats ? exportAsRow(row.formats, !!row.preview) : { kind: "item", id: row.act, label: row.label, ...(row.refused ? { disabled: true, reason: row.refused } : {}), ...(row.danger ? { danger: true } : {}), ...(ROW_KEYS[row.act] && (row.act !== "delete" || IS_MAC) ? { shortcut: shortcutFor("Files (Work)", ROW_KEYS[row.act]!) } : {}) },
    ]);
  };
  // ⌘⇧N makes a folder here where New would offer one, named in place as New's are (decision 2 of the files pass).
  const makesFolder = !!acts && !inTrash && (acts.place.makes ?? []).includes("folder") && !(listing?.error && !listed.length);
  useEffect(() => {
    if (!commands) return;
    // Set only while this page makes folders: the view's ⌘⇧N and New Window are New Window wherever it makes none.
    commands.current = makesFolder ? () => void acts!.make("folder").then((made) => made && setFresh(made.key)) : null;
    return () => {
      commands.current = null;
    };
  });
  // The keys for what is selected, heard from anywhere in the page but a field he is typing in.
  // A key the Beside seat's editor heard, or one an editor took (a deck's Delete), is the file's, never the folder's.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || (event.target as HTMLElement).closest("input, textarea, [contenteditable=true], [data-files-seat]")) return;
    const can = (act: EntryAct): boolean => verbs.some((row) => row.act === act && !row.refused);
    if (event.key === "a" && modOrCtrl(event) && !event.shiftKey && !event.altKey && acts && order.length) return void (event.preventDefault(), setPicked(pickAll(order)));
    // ⌘⌫ moves the selection to Trash, as in Finder (in Trash, deletes it for good, asked first); a bare ⌫ does
    // nothing, so a stray press while he thinks a field has focus moves no file. A PC's bare Delete does as Explorer's.
    const deleteKey = event.key === "Backspace" || event.key === "Delete";
    if (deleteKey && chosen.length && !event.altKey && !event.shiftKey && (modOrCtrl(event) || (!IS_MAC && event.key === "Delete" && !chordKey(event)))) {
      if (can("delete")) return void (event.preventDefault(), run("delete"));
      if (can("purge")) return void (event.preventDefault(), run("purge"));
      return;
    }
    if (chordKey(event)) return;
    if (event.key === "/" && find) return void (event.preventDefault(), find.setMode("search"));
    // Space is Quick Look for the row the arrows rest on, from the folder itself (a button keeps its own Space).
    if (event.key === " " && cursor && !inTrash && renaming === null && (event.target as HTMLElement).closest("[data-files-body]") && !(event.target as HTMLElement).closest("button, a, video, audio")) return void (event.preventDefault(), setLookPressed(false), setQuick(!quick));
    if (event.key === "F2" && can("rename")) return void (event.preventDefault(), run("rename"));
  };

  const drag = useRowDrag(acts && !inTrash ? acts : null, entries, picked, page);
  // A place read through the host's LifeOS session while that session is down says its state in the body's place, by
  // the host's live status, and lists again by itself once it is back; nothing that needs the session is offered.
  const lifeos = useLifeosPlace(copy, listing);
  const lifeosDown = readsLifeos(copy) && (!!lifeos.down || lifeos.waits);
  // Back since its last read failed, and listing again: the list's bones, never the old cause.
  const lifeosAgain = readsLifeos(copy) && !!lifeos.again;
  const newestListing = useRef(listing);
  newestListing.current = listing;
  useLiveDown(null, searchHost, () => newestListing.current?.retry());
  const shapeProps: ShapeProps = {
    entries,
    picked,
    busy,
    // A page that failed waits for Retry on its line, rather than being asked again on every scroll.
    more: !!listing?.more && !listing.error,
    // A later page on its way (the places still searched are said on the page's line, not at its foot).
    loadingMore: !!listing && entries.length > 0 && listing.loading && listing.more && !listing.retrying,
    renaming,
    onPick,
    onOpen: open,
    onMore: () => listing?.loadMore(),
    onRenamed: (entry, name) => {
      setRenaming(null);
      if (name !== null && acts) void acts.rename(entry, name).then((made) => made && setPicked({ keys: new Set([made.key]), cursor: made.key, anchor: made.key }));
    },
    ...(drag ? { drag } : {}),
    ...(sessionHeld?.size ? { sessionHeld } : {}),
  };
  // A folder in the VM says what its own answer said of the machine; rows it read live (no kept time: a host a release
  // behind says one for a kept list) put the place's older "asleep" away.
  const slept = copy && listing ? vmSleepNote(copy, listing, clockTime) : null;
  const placeSaid = copy ? placeNote(copy, clockTime) : null;
  const vmLive = !!copy?.place.vm && !!listing?.loaded && !listing.loading && !listing.sleeping && !listing.asOf && !listing.error;
  const down = slept ?? (vmLive && placeSaid?.fix?.kind === "wake" ? null : placeSaid);
  // Wake it over a VM folder is his press for that folder: it is listed again, and the wake goes on behind the answer.
  const noteFixes: NoteFixes = copy?.place.vm && listing ? { ...fixes, busy: fixes.busy || !!listing.retrying, run: (fix) => (fix.kind === "wake" ? listing.retry() : fixes.run(fix)) } : fixes;
  const parent = trail.length > 1 ? trail[trail.length - 2]! : null;
  const toParent = parent ? () => onGo({ at: parent.at, name: parent.name }) : undefined;
  // A search that left a place out says so, with Retry, whether or not anything came back.
  const gap = results && listing?.loaded && !listing.error ? searchGap(listing, entries.length > 0) : null;
  // A folder that is gone, or one he may not read, cannot come back on Retry: the folder above it is the way on, else
  // Back, else nothing to press. Retry is for a host that did not answer.
  const refused = !!listing?.error && readRefused(listing.error);
  const gone = refused || (!!listing?.error && folderGone(listing.error));
  const way = gone && parent ? { label: `Open ${parent.name}`, onClick: toParent! } : gone && canBack ? { label: "Back", onClick: onBack } : refused ? undefined : { label: "Retry", onClick: () => void listing?.retry() };
  // His Retry (or Wake it) keeps the state it was pressed on, spinning; any other read with no rows draws the bones, and
  // so does a search with none while LifeOS, which it also reads, is on its way.
  const retrying = !!listing?.retrying;
  const pressedOn = !!listing?.error || !!gap?.fix || !!down?.fix;
  const reading = !!listing && ((listing.loading && !(retrying && pressedOn)) || (!!searchHost && hostSays && hostLive.waits));
  // The folder's one wait: the shape it will land in, drawn from the sample.
  const waits = !note && !lifeosDown && (!listing || !listing.loaded || (!entries.length && (lifeosAgain || listing.searching || !!listing.pending?.length || reading)));
  const second = inTrash ? "Was in" : manyPlaces && acts?.place.kind !== "made" ? "Where" : "Last change by";
  // Trash dates a delete: its date column's name, the same in the list and its bones.
  const when = inTrash ? { when: "Deleted" } : {};
  const shapeBones = (): ReactNode => (shape === "grid" ? <GridBones size={tile} /> : <ListBones compact={compact} second={second} sort={sort} {...when} />);
  let body: ReactNode;
  if (note) body = <NoteEmpty note={note} fixes={fixes} />;
  else if (lifeosDown)
    body = (
      <DownEmpty
        live={lifeos}
        environmentId={copy!.link}
        // Retry is for silence: it asks the host's LifeOS status again, then the folder.
        onRetry={() => refreshLifeos(copy!.link).catch(() => undefined).then(() => listing?.retry())}
      />
    );
  else if (waits || !listing) body = null;
  else if (listing.error && !entries.length) body = listing.away ? null : <FailedEmpty title="This folder did not load" line={listing.error} {...(way ? { action: way } : {})} busy={retrying && way?.label === "Retry"} />;
  else if (!entries.length && filter) body = (
      // Clear filters puts the whole folder and its trail back; Return in the field still searches every place.
      <EmptyState
        title="Nothing here by that name"
        line="Return searches every place."
        action={{
          label: "Clear filters",
          onClick: () => {
            setFilter("");
            find?.setMode(null);
          },
        }}
      />
    );
  else if (!entries.length && results) body = <FailedEmpty title="Nothing found" line={gap ? `${gap.title}.` : listing.more ? "Some places are still being searched." : undefined} {...(gap?.fix ? { action: { label: "Retry", onClick: () => void listing.retry() } } : {})} busy={retrying} />;
  else if (!entries.length)
    body =
      down && (down.fix?.kind !== "wake" || !!slept) ? (
        <NoteEmpty note={down} fixes={noteFixes} />
      ) : inTrash ? (
        // A file deleted in a library is not here: the empty Trash says where it went.
        <EmptyState title="Trash is empty" line={libraryBins ? `What you delete waits here for 30 days. ${LIBRARY_BINS}` : "What you delete waits here for 30 days."} />
      ) : (
        <EmptyState title="This folder is empty" />
      );
  else if (shape === "columns" && from)
    body = (
      <FileColumns
        from={from}
        page={page}
        trail={trail}
        sort={sort}
        rows={entries}
        picked={picked}
        renaming={renaming}
        onPick={onPick}
        onRenamed={shapeProps.onRenamed}
        drag={shapeProps.drag}
        // A folder walked to through the columns is drawn in columns too: the shape goes with him down and back up.
        onGo={(next) => {
          if (!drawn) keepPageLook(next.at, { ...pageLookOf(next.at), shape: "columns", sort: look.sort });
          onGo(next);
        }}
        onOpen={open}
        {...(sessionHeld?.size ? { sessionHeld } : {})}
      />
    );
  else if (shape === "gallery") body = <FileGallery {...shapeProps} from={pics} {...(onFetch ? { onFetch } : {})} />;
  else if (shape === "beside") body = <FileBeside {...shapeProps} from={pics} seat={inTrash ? null : sessionHeld?.size && seat ? { ...seat, can: (entry) => !sessionHeld.has(entry.key) && seat.can(entry) } : seat} onParent={toParent} {...(onFetch ? { onFetch } : {})} />;
  else {
    const folder =
      shape === "grid" ? (
        <FileGrid {...shapeProps} size={tile} from={pics} onParent={toParent} />
      ) : (
        // The list's columns leave by the list's own width, with the details pane beside it or not.
        // Where a file lives (a search, a lens, Trash's Was in) is the list's second fact and stays to 560px; who last
        // changed it goes under 640px (`COL_BY`).
        <div data-files-where={second !== "Last change by" || undefined} className="@container/files-list flex min-h-0 min-w-0 flex-1 flex-col">
          <Head sort={sort} second={second} {...when} onSort={(next) => setLook({ ...look, sort: next })} />
          <FileList {...shapeProps} compact={compact} heads={heads} onParent={toParent} bulk={!!acts && chosen.length >= 2} />
        </div>
      );
    // Show Details: the selected file's picture and facts beside the folder, where there is room for both.
    body = details ? (
      <div className="flex min-h-0 flex-1">
        {folder}
        <DetailsPane from={pics} entry={chosen.length === 1 ? chosen[0]! : null} onOpen={open} className="hidden h-full w-72 shrink-0 border-s border-border @[640px]/files-body:block" />
      </div>
    ) : (
      folder
    );
  }
  // One line over the list at most: an upload under way, the folder that did not load on a machine that is away, else what its place says.
  const line = gap && entries.length ? (
    <NoteLine note={gap} fixes={{ busy: listing!.loading, run: () => listing!.retry() }} />
  ) : lifeosDown || lifeosAgain ? null : lineSays ? (
    <div data-files-note className="flex min-h-8 min-w-0 shrink-0 items-center border-b border-border bg-background px-3 py-1">
      <HostLine live={hostLive} className="min-h-6 flex-1" />
    </div>
  ) : acts?.uploading ? (
    <UploadLine progress={acts.uploading} onCancel={acts.cancelUpload} />
  ) : acts?.forms?.making ? (
    <MakingLine stage={acts.forms.stage ?? "Making the form…"} />
  ) : listing?.error && listing.away ? (
    // The word says it did not answer; the detail says what is still shown, as the asleep line does, never the same again.
    <ViewStateLine word={`${copy?.host ?? "The host"} did not answer`} {...(entries.length && listing.asOf ? { detail: `This is the list from ${clockTime(listing.asOf)}.` } : {})} onRetry={listing.lostPage ? (listing.retryRest ?? listing.loadMore) : listing.retry} />
  ) : listing?.error && entries.length ? (
    // The rows it has stay; a later page that failed is asked again from where it stopped.
    <ViewStateLine word={listing.lostPage ? "The rest did not load" : "This folder did not load"} detail={listing.error} onRetry={listing.lostPage ? (listing.retryRest ?? listing.loadMore) : listing.retry} />
  ) : results && listing?.pending?.length ? (
    // A place still being searched: its rows join below as it answers, and the line says which.
    <NoteLine note={searchingNote(listing.pending)!} fixes={noteFixes} />
  ) : down && !note && entries.length ? (
    <NoteLine note={down.fix?.kind === "wake" && listing?.asOf ? { ...down, line: `This is the list from ${clockTime(listing.asOf)}.` } : down} fixes={noteFixes} />
  ) : null;
  // Files dropped from the desktop on the page land in its folder; on a folder row, in that folder (the row takes the drop first).
  const takesFiles = !!acts && !inTrash && canDo(acts.place, "upload") && !acts.far;
  const [filesOver, setFilesOver] = useState(false);
  const desktopFiles = (event: DragEvent): boolean => !!acts && !dragging() && [...event.dataTransfer.types].includes("Files");
  const fromDesktop = (event: DragEvent): boolean => takesFiles && desktopFiles(event);
  // Over a folder that takes them the wash says where they go; over a place that refuses, its sentence, and no drop.
  const dropWords = takesFiles ? `Drop to upload to ${page.name}` : acts ? (acts.far ? farWhy(acts.far) : (refusal(acts.place, "upload")?.text ?? "Nothing can be uploaded here.")) : "";
  return (
    <div
      ref={setRoot}
      role="tabpanel"
      id={panelId}
      data-files-page
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      onKeyDown={onKeyDown}
      // Escape closes Quick Look before the list under it hears the key.
      onKeyDownCapture={(event) => {
        if (!looked || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        setQuick(false);
      }}
    >
      <PageBar name={page.name} trail={trail} canBack={canBack} canForward={canForward} onBack={onBack} onForward={onForward} onGo={onGo} find={find} filter={filter} onFilter={setFilter}>
        {tight || inTrash ? null : (
        <ToggleGroup
          size="sm"
          spacing={0}
          aria-label="View"
          className="shrink-0"
          value={[shape]}
          onValueChange={(value) => {
            const next = value[0] as PageShape | undefined;
            if (next) setLook({ ...look, shape: next });
          }}
        >
          {PAGE_SHAPES.map((id) => {
            const Glyph = SHAPE_GLYPH[id];
            return (
              <Tip key={id} label={SHAPE_WORDS[id]}>
                <ToggleGroupItem value={id} aria-label={SHAPE_WORDS[id]} data-files-shape={id} disabled={id === "columns" && !from}>
                  <Glyph />
                </ToggleGroupItem>
              </Tip>
            );
          })}
        </ToggleGroup>
        )}
        <RowsMenu
          label="View options"
          align="end"
          rows={rows}
          onPick={pickOption}
          tip={{ label: "View options" }}
          trigger={
            <Button variant="ghost" size="icon-sm" aria-label="View options" className="shrink-0 text-muted-foreground">
              <MoreHorizontal />
            </Button>
          }
        />
        {inTrash && acts?.purge && entries.length ? (
          // Quiet in the bar beside its glyphs, red only under the pointer: the confirm it asks is the red verb.
          <Button variant="ghost" size="sm" data-files-empty-trash className="ms-1 shrink-0 text-muted-foreground hover:text-destructive" onClick={() => acts.purge?.()}>
            Empty Trash
          </Button>
        ) : null}
        {/* New makes a file in this folder: not while its session is away, nor in a folder whose read failed with nothing
            listed, nor over a place's note with nothing listed (signed out, not allowed): there it could make nothing. */}
        {acts && !inTrash && !lifeosDown && !lifeosAgain && !(listing?.error && !listed.length) && !(down && !listed.length && down.fix?.kind !== "wake") ? <NewMenu acts={acts} name={page.name} onMade={(made) => setFresh(made.key)} /> : null}
      </PageBar>
      {under}
      {line}
      <RowsContextMenu label="File" lazyMount rowsFor={menuFor} onPick={(pickId, id) => {
        const on = id !== null && !picked.keys.has(id) ? entries.filter((e) => e.key === id) : chosen;
        const project = pickId.startsWith("project-add:") ? acts?.projects?.find((p) => p.id === pickId.slice("project-add:".length)) : undefined;
        if (project && on[0]) return acts?.project?.(on[0], project, true);
        if (pickId.startsWith(EXPORT_AS)) return acts?.exportAs?.(on, pickId.slice(EXPORT_AS.length));
        run(pickId as EntryAct, on);
      }} onOpenChange={(opened, id) => {
        // A right-click on a row that is not selected selects it alone, so the menu is plainly about it.
        if (opened && id !== null && !picked.keys.has(id)) setPicked(pick(NOTHING_PICKED, order, id, "one"));
        // Share in Teams asks the host for the file's page as the menu opens: greyed until it answers.
        const shown = opened ? (id !== null && !picked.keys.has(id) ? entries.filter((e) => e.key === id) : chosen) : [];
        if (shown.length === 1) acts?.shareIn?.ask(shown[0]!);
      }}>
        <div
          data-files-body
          data-files-over={filesOver || undefined}
          className="@container/files-body relative flex min-h-0 flex-1 flex-col"
          onDragOver={(event) => {
            if (!desktopFiles(event)) return;
            if (!filesOver) setFilesOver(true);
            // A place that refuses takes no drop: the pointer says so, and the wash says why.
            if (!fromDesktop(event)) return void (event.dataTransfer.dropEffect = "none");
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            setFilesOver(false);
          }}
          onDrop={(event) => {
            setFilesOver(false);
            if (!fromDesktop(event) || !acts) return;
            event.preventDefault();
            // Files claims the drop: the canvas's own rule for a drop on a thread is not asked.
            claimFileDrop(event.nativeEvent);
            acts.upload([...event.dataTransfer.files]);
          }}
        >
          <Region loading={waits} fill label="Loading the folder" bones={shapeBones}>
            {body}
          </Region>
          {filesOver ? (
            // The document surface's wash (formats/Import.tsx, canvas/fileDrop.tsx): 12px inside, a hairline, one line.
            <div data-files-drop aria-live="polite" className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-lg border border-border bg-muted/70 px-6 transition-opacity duration-(--dur-fast) ease-(--ease-out) starting:opacity-0">
              <span className="max-w-96 text-center text-[13px] text-muted-foreground">{dropWords}</span>
            </div>
          ) : null}
          {acts && chosen.length >= 2 ? <BulkBar count={chosen.length} rows={verbs} {...(acts.ask && !inTrash ? { onAsk: () => acts.ask!(chosen) } : {})} onAct={(act) => run(act)} onClear={() => setPicked(NOTHING_PICKED)} /> : null}
        </div>
      </RowsContextMenu>
      {looked ? (
        <QuickLook
          entry={looked}
          where={looked.where ? whereWords(looked.where) : page.name}
          from={pics}
          onOpen={(entry) => {
            setQuick(false);
            open(entry);
          }}
          onClose={() => setQuick(false)}
          pressed={lookPressed}
          still={drawn?.quick === true}
          {...(onFetch ? { onFetch } : {})}
        />
      ) : null}
    </div>
  );
}

const NO_ENTRIES: readonly FileEntry[] = [];
/** Where a library's delete went, as the empty Trash says it (files/trash.ts: a library's file goes to its computer's bin, and OneDrive takes it to the library's). */
export const LIBRARY_BINS = "Files deleted in Teams or OneDrive are in their own recycle bin.";
/** The orders a folder can be listed in, as the host sorts them, and what each direction is called. */
const SORTS: readonly (readonly [FileSortBy, string])[] = [
  ["name", "Name"],
  ["changed", "When Changed"],
  ["size", "Size"],
  ["kind", "Kind"],
];
const SORT_DIR: Record<FileSortBy, Record<"asc" | "desc", string>> = {
  name: { asc: "A to Z", desc: "Z to A" },
  changed: { asc: "Oldest first", desc: "Newest first" },
  size: { asc: "Smallest first", desc: "Largest first" },
  kind: { asc: "A to Z", desc: "Z to A" },
};
/** A second press on a selected name is a rename only after this long: sooner, it is the second half of a double click. */
export const RENAME_AFTER_MS = 500;

/**
 * Rows dragged within a page: onto a folder row is a move inside one place; ⌥ copies. The target takes the
 * `muted` fill and the pointer carries the verb; nothing moves until the drop.
 */
function useRowDrag(acts: PageActs | null, entries: readonly FileEntry[], picked: Picked, page: FilePage): RowDrag | null {
  const [over, setOver] = useState<string | null>(null);
  if (!acts) return null;
  const takes = (into: FileEntry, event: DragEvent): { verb: "move" | "copy"; files: boolean } | null => {
    const types = [...event.dataTransfer.types];
    const drag = dragging();
    // Rows the system carries (a drag that can leave the window) read as files: they are still the rows being dragged.
    if (!drag && types.includes("Files")) return canDo(acts.place, "upload") ? { verb: "copy", files: true } : null;
    if (!drag || !(types.includes(ROWS_MIME) || types.includes("Files"))) return null;
    const verb = formOnly(drag.entries) ? "move" : dropVerb(event, drag.from.place.id === acts.place.id);
    // Never onto itself, and only where the place the rows come from takes the verb for every row dragged.
    if (drag.entries.some((e) => e.key === into.key) || drag.entries.some((e) => carryRefusal(drag.from.place, verb, e, acts.place) !== null)) return null;
    return { verb, files: false };
  };
  const clear = (): void => {
    setOver(null);
    setDragLabel(null);
  };
  return {
    from: canDo(acts.place, "move") || canDo(acts.place, "copy"),
    over,
    onStart(entry, event) {
      // A Microsoft form goes alone, never with the rows picked beside it.
      const rows = entry.kind === "form" ? [entry] : picked.keys.has(entry.key) ? entries.filter((e) => picked.keys.has(e.key) && e.kind !== "form") : [entry];
      // Rows of one folder (not a lens's, which say where each lives) can be moved back there by Undo.
      setDragging({ entries: rows, from: acts.from, ...(rows.some((e) => e.where) ? {} : { back: { at: page.at, name: page.name } }) });
      // Files that lie on this computer go with the system's own drag, so they can be dropped on the desktop; a drop
      // in the Files place still reads what is being dragged from here.
      const out = acts.dragOut?.(rows) ?? null;
      if (out) {
        event.preventDefault();
        void out.finally(() =>
          whenDragEnds(() => {
            setDragging(null);
            clear();
          }),
        );
        return;
      }
      event.dataTransfer.setData(ROWS_MIME, JSON.stringify(rows.map((e) => e.key)));
      event.dataTransfer.effectAllowed = "copyMove";
    },
    onEnd() {
      setDragging(null);
      clear();
    },
    onOver(entry, event) {
      const how = takes(entry, event);
      if (!how) return false;
      event.stopPropagation();
      event.dataTransfer.dropEffect = how.verb;
      if (over !== entry.key) setOver(entry.key);
      setDragLabel({ text: how.files ? `Upload to ${entry.name}` : `${how.verb === "copy" ? "Copy" : "Move"} to ${entry.name}`, x: event.clientX, y: event.clientY });
      return true;
    },
    onLeave(entry) {
      if (over === entry.key) clear();
    },
    onDrop(entry, event) {
      const how = takes(entry, event);
      clear();
      if (!how) return;
      event.stopPropagation();
      if (how.files) {
        claimFileDrop(event.nativeEvent);
        return acts.upload([...event.dataTransfer.files], entry);
      }
      const drag = dragging();
      setDragging(null);
      if (drag?.entries.length) acts.drop(how.verb, drag.entries, entry, drag.from, drag.back);
    },
  };
}

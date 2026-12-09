import { useCallback, useEffect, useRef, type KeyboardEvent, type ReactElement, type ReactNode, type WheelEvent } from "react";
import type { CanvasItem, CanvasKind } from "@shared/work";
import { MoreHorizontal, X } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { Tip, TruncateTip, useTruncated } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { StatusMark } from "../../components/ui/status";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { reveal } from "../../components/ui/reveal";
import { shortcutFor } from "../../lib/settings";
import { OVERFLOW_FADE, useOverflowEdges } from "../../hooks/useOverflowEdges";
import { useSortable } from "../../hooks/useSortable";
import { glyphOf, type CanvasKindDef } from "./kind";
import { CANVAS, kindDefOf } from "./registry";
import { tabEnds, tabMin, tabShrink } from "./tabShrink";
import { TabName } from "./TabName";
import { shownName } from "../files/model";

/**
 * The canvas pane's tab row (docs/DESIGN.md "The canvas pane"): the open
 * items as tabs in the strip's chip shape, each led by its kind's glyph. One
 * item alone is named as a split view's title is, with one muted fact after
 * it. Each closes by its own ×, as a Files tab does: on the selected tab and on the
 * one under the pointer, and always after a lone item's name. The row is the lead of the split view's header (SplitShell `lead`), so
 * More and the conversation toggle end it. Past what fits, the tabs shrink to
 * a few letters of their name (`tabMin`) and then scroll, as the title strip's settled row does: no bar,
 * a faded edge where there is more, a mouse wheel turned sideways, and the
 * selected tab brought into view. More and the toggle never move. A
 * subagent's view (work/watch) passes no close and no reorder: its tabs keep
 * the close's room but draw no ×, take no middle click and do not move, and a
 * tab may be a thing of the subagent's record with no item yet (`TabRef`).
 */

/** A tab drawn from a subagent's record before the pane holds its item: its kind's glyph and a name. */
export interface TabRef {
  id: string;
  kind: CanvasKind;
  title: string;
}
export type CanvasTab = CanvasItem | TabRef;
const isItem = (tab: CanvasTab): tab is CanvasItem => "source" in tab;
const glyphOfTab = (kinds: Record<CanvasKind, CanvasKindDef>, tab: CanvasTab) => (isItem(tab) ? glyphOf(kindDefOf(kinds, tab.kind), tab) : kindDefOf(kinds, tab.kind).icon);
const NO_REORDER = (): void => undefined;

/**
 * A tab's glyph slot: its kind's glyph, or while a subagent writes its file working's still dot (one moving mark a
 * row), in the same 14px, so the name never moves. The tab says it in words too.
 */
function TabGlyph({ busy, Glyph }: { busy: boolean; Glyph: ReturnType<typeof glyphOfTab> }) {
  return busy ? <StatusMark state="working" word={false} still aria-hidden data-tab-busy className="size-3.5 shrink-0 items-center justify-center" /> : <Glyph className="size-3.5 shrink-0" />;
}
const BUSY_WORDS = <span className="sr-only">, being written</span>;

/** A tab's element id and its panel's: the tab names the panel (`aria-controls`), the panel takes its name from the tab. */
export const canvasTabId = (itemId: string): string => `canvas-tab-${itemId}`;
export const canvasPanelId = (itemId: string): string => `canvas-panel-${itemId}`;

/** Mouse wheels only emit deltaY; turn it sideways. Trackpad swipes keep native scrolling. (The title strip's `wheelToX`.) */
function wheelToX(event: WheelEvent<HTMLDivElement>): void {
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
}
/**
 * A lone item's name as the strip's title. Its one fact (`detail`) is never drawn after it in a smaller face
 * (docs/DESIGN.md "Grounded text"): the strip is one line, so the fact is the title's tooltip, under the name, and part
 * of what a reader hears.
 */
function LoneTitle({ name, busy, detail }: { name: string; busy: boolean; detail: string | null }) {
  const title = (
    <span data-view-title className="min-w-0 truncate text-sm font-semibold text-foreground">
      {name}
      {busy ? BUSY_WORDS : null}
      {detail ? <span className="sr-only">, {detail}</span> : null}
    </span>
  );
  if (!detail) return <TruncateTip text={name}>{title}</TruncateTip>;
  return (
    <Tooltip>
      <TooltipTrigger render={title} />
      <TooltipContent className="flex-col items-start gap-0.5 text-left">
        <span>{name}</span>
        <span data-view-detail className="text-background/70">
          {detail}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

export function CanvasTabs({
  items,
  selected,
  detail,
  onSelect,
  onClose,
  onReorder,
  busy,
  kinds = CANVAS,
}: {
  items: readonly CanvasTab[];
  selected: string | null;
  /** One fact of a lone item (the computer a page runs on): the title's tooltip says it under the name, never the strip. */
  detail?: string | null;
  onSelect(itemId: string): void;
  /** Absent in a subagent's view: no ×, no middle click. */
  onClose?(itemId: string): void;
  /** Absent in a subagent's view: the tabs keep the pane's order. */
  onReorder?(order: string[]): void;
  /** The tabs whose file a subagent is writing now (work/watch/touches.ts). */
  busy?: ReadonlySet<string>;
  /** The registry; a test's or a preview's own kinds in its place. */
  kinds?: Record<CanvasKind, CanvasKindDef>;
}) {
  const ids = items.map((item) => item.id);
  // A name as he reads it: Docket's own ".tcdoc" and ".tcsheet" are never shown (files/model.ts `shownName`).
  const names = items.map((item) => shownName(item.title));
  // Tabs that share a start keep the ends that differ.
  const ends = tabEnds(names);
  const sortable = useSortable(ids, onReorder ?? NO_REORDER);
  const edges = useOverflowEdges<HTMLDivElement>();
  const list = useRef<HTMLDivElement | null>(null);
  const setList = useCallback(
    (el: HTMLDivElement | null) => {
      list.current = el;
      edges(el);
    },
    [edges],
  );
  // A × that held focus goes with its tab: the tab shown next takes the focus (the lone title's × once the row folds),
  // unless he moved it elsewhere while the close went through.
  const refocus = useRef(false);
  const closeFrom = (itemId: string): void => {
    refocus.current = !!document.activeElement?.closest("[data-canvas-close]");
    onClose?.(itemId);
  };
  // The selected tab comes into view when it changes, and when a tab opens or closes beside it.
  useEffect(() => {
    if (!selected) return;
    const tab = list.current?.querySelector<HTMLElement>(`[data-canvas-tab="${CSS.escape(selected)}"]`);
    tab?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
    if (!refocus.current) return;
    const lost = !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected;
    if (!lost) return;
    refocus.current = false;
    (tab ?? document.querySelector<HTMLElement>("[data-canvas-title] [data-canvas-close]"))?.focus();
  }, [selected, items.length]);
  if (items.length === 1) {
    const [item] = items;
    const Glyph = glyphOfTab(kinds, item);
    return (
      // A focus target for the keys (a subagent's view hands it the focus after Follow by a key), never a Tab stop.
      <div data-canvas-title tabIndex={-1} className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 outline-none">
        <span className="flex shrink-0 text-muted-foreground">
          <TabGlyph busy={!!busy?.has(item.id)} Glyph={Glyph} />
        </span>
        <div className="flex min-w-0">
          <LoneTitle name={names[0]!} busy={!!busy?.has(item.id)} detail={detail ?? null} />
        </div>
        {onClose ? <CloseButton title={names[0]!} tabbable onClose={() => closeFrom(item.id)} /> : <span aria-hidden className="size-6 shrink-0" />}
      </div>
    );
  }
  // One tab stop: the arrows move along the row and show the tab they land on.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if ((event.target as HTMLElement).closest("[data-canvas-close]")) return;
    const at = ids.indexOf(selected ?? "");
    const to =
      event.key === "ArrowRight" ? at + 1 : event.key === "ArrowLeft" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? ids.length - 1 : -1;
    if (to < 0 || to >= ids.length || to === at) return;
    event.preventDefault();
    onSelect(ids[to]);
    event.currentTarget.querySelector<HTMLElement>(`[data-canvas-tab="${CSS.escape(ids[to])}"]`)?.focus();
  };
  return (
    <div
      ref={setList}
      role="tablist"
      aria-label="Open items"
      aria-orientation="horizontal"
      data-canvas-tabs
      className={`scrollbar-none flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overflow-y-hidden overscroll-none ${OVERFLOW_FADE}`}
      onKeyDown={onKeyDown}
      onWheel={wheelToX}
    >
      {items.map((item, index) => {
        const Glyph = glyphOfTab(kinds, item);
        const active = item.id === selected;
        const dragging = sortable.draggingId === item.id;
        const moving = sortable.draggingId !== null && sortable.toIndex === index && sortable.fromIndex !== null;
        const lineStart = moving && sortable.toIndex! < sortable.fromIndex!;
        const lineEnd = moving && sortable.toIndex! > sortable.fromIndex!;
        return (
          <div key={item.id} ref={(el) => sortable.setItemRef(item.id, el)} className={`group/dock-tab relative flex max-w-60 ${dragging ? "z-10" : ""}`} style={{ flexShrink: tabShrink(names[index]!, active), minWidth: tabMin(names[index]!) }}>
            {lineStart ? <div className="pointer-events-none absolute inset-y-1 -left-0.5 z-20 w-0.5 rounded-full bg-accent" /> : null}
            {lineEnd ? <div className="pointer-events-none absolute inset-y-1 -right-0.5 z-20 w-0.5 rounded-full bg-accent" /> : null}
            <TitleTip title={names[index]!}>
              {(titleRef) => (
                <Button
                  variant="ghost"
                  role="tab"
                  id={canvasTabId(item.id)}
                  // Only the shown item's panel is drawn, so only its tab names one.
                  aria-controls={active ? canvasPanelId(item.id) : undefined}
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  data-canvas-tab={item.id}
                  data-dragging={dragging || undefined}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    onSelect(item.id);
                    if (onReorder) sortable.onItemPointerDown(item.id, event);
                  }}
                  onClick={(event) => {
                    // A pointer selected on its press; this is Enter and Space.
                    if (event.detail === 0) onSelect(item.id);
                  }}
                  onAuxClick={(event) => {
                    if (event.button === 1) onClose?.(item.id);
                  }}
                  // The close control lies over the tab's end: every tab keeps its room, so a name is cut at one
                  // point and nothing moves under the pointer when the close appears.
                  className={`h-7 w-full min-w-0 shrink touch-none justify-start gap-2 rounded-md ps-2 text-[13px] font-normal text-muted-foreground hover:bg-foreground/5 hover:text-foreground aria-selected:bg-sidebar-group-selected aria-selected:text-foreground aria-selected:transition-none data-dragging:opacity-50 pe-7`}
                >
                  <TabGlyph busy={!!busy?.has(item.id)} Glyph={Glyph} />
                  <TabName name={names[index]!} keep={ends[index]} titleRef={titleRef} />
                  {busy?.has(item.id) ? BUSY_WORDS : null}
                </Button>
              )}
            </TitleTip>
            {onClose ? (
              <div className={`absolute end-0.5 top-0.5 ${active ? "" : reveal("dock-tab", { row: true })}`}>
                <CloseButton title={names[index]!} tabbable={active} onClose={() => closeFrom(item.id)} />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** An item's ×: the Files tab's own, named for the item, with Close's key in its tip. */
function CloseButton({ title, tabbable, onClose }: { title: string; tabbable: boolean; onClose(): void }) {
  return (
    <Tip label="Close" shortcut={shortcutFor("Panes", "Close")}>
      <Button variant="ghost" size="icon-xs" data-canvas-close aria-label={`Close ${title}`} tabIndex={tabbable ? 0 : -1} className="shrink-0 text-muted-foreground" onClick={onClose}>
        <X />
      </Button>
    </Tip>
  );
}

/**
 * A tab's whole title on hover and on focus while its title is cut: the tab itself is the tip's trigger, so the arrow
 * keys' focus shows it too, and the title span alone is measured. The tip is always there and off while the title
 * fits, so a resize never swaps the tab under the focus.
 */
function TitleTip({ title, children }: { title: string; children: (titleRef: (el: HTMLElement | null) => void) => ReactElement }) {
  const { ref, cut } = useTruncated(title);
  return (
    <Tip label={title} disabled={!cut}>
      {children(ref)}
    </Tip>
  );
}

/** More, at the tab row's end: the verbs on every pending change, then on the tabs. */
export function CanvasMore({ rows, onPick, children }: { rows: readonly MenuRow[]; onPick(id: string): void; children?: ReactNode }) {
  return (
    <>
      {children}
      <RowsMenu
        label="More"
        align="end"
        rows={rows}
        onPick={onPick}
        tip={{ label: "More" }}
        trigger={
          <Button variant="ghost" size="icon-sm" aria-label="More">
            <MoreHorizontal />
          </Button>
        }
      />
    </>
  );
}

import { shallow } from "zustand/vanilla/shallow";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, MessageMultiple, Minus, MoveVertical, PanelLeft, PanelRight, Plus } from "../../chrome/icons";
import { RowsMenu, type MenuRow, type RowsMenuProps } from "../../chrome/menuRows";
import { tabAppearance } from "../features/layout/appearance";
import { WorkspaceGlyph } from "../../chrome/WorkspaceGlyph";
import { Tip, useTruncated } from "../../components/tip";
import { Button, buttonVariants } from "../../components/ui/button";
import { bareKey } from "../../lib/keys";
import { defineChunk, preloadWhenIdle } from "../../lib/lazyChunk";
import { workAddPort } from "../../lib/workAddPort";
import { TabName } from "../../work/canvas/TabName";
import { workspaceLayout, type LayoutSnapshot } from "../features/layout";
import type { FramePorts } from "../ports";
import { useSortable } from "../../hooks/useSortable";
import { moveItem } from "../../lib/reorder";
import { hasWorkspaceActions, runWorkspaceAction, workspaceMenu, type Intent } from "../features/workspaceMenu/actions";
import { projectRows, useProjectSheet } from "../features/doors/Projects";
import type { CodeKey, JobKey } from "../identity";
import { RunningMark, runningLabel } from "../RunningMark";
import { reorderSlots, type Row } from "./rows";

const newWorkspaceChunk = defineChunk("newWorkspace", () => import("../features/newWorkspace/NewWorkspace"));
const workspaceDialogChunk = defineChunk("workspaceDialog", () => import("../features/workspaceMenu/WorkspaceDialog"));
const combineChunk = defineChunk("combine", () => import("../features/combine"));
const NewWorkspace = newWorkspaceChunk.surface("NewWorkspace");
const WorkspaceDialog = workspaceDialogChunk.surface("WorkspaceDialog");
const AddToJobItem = combineChunk.surface("AddToJobItem");

function glyph(row: Row, size: string) {
  return <WorkspaceGlyph {...tabAppearance(row.key, row.glyph, row.look).glyph} projectKey={row.key} workspaceId={row.repoId} className={size} />;
}

const capped = (count: number) => count > 99 ? "99+" : String(count);

/** What the tail adds to a tab's width: nothing when the tab has neither
 *  number; else the unread count 4px after the name (8px a digit) and the
 *  working unit 8px after what precedes it (a 14px mark, 2px, its number). */
export function tailWidth(count: number, running: number) {
  return (count ? 4 + 8 * capped(count).length : 0) + (running ? 24 + 8 * capped(running).length : 0);
}

/** The threads at work: the mark and, tight after it, how many, in the mark's
 *  quiet tone. One unit, so the number never reads as the unread count. */
function Working({ count, sample }: { count: number; sample?: boolean }) {
  return (
    <span className="one-work">
      {sample ? <span className="size-3.5" /> : <RunningMark />}
      <span className="one-working text-xs font-normal tabular-nums text-muted-foreground">{capped(count)}</span>
    </span>
  );
}

/** After a name, and only when there is something to say: the unread count
 *  close to the name in the foreground tone (it is the one that wants him),
 *  then a clear step to the working unit. A tab with neither ends at its
 *  name. A sample holds the mark's box alone, so the measuring rack never
 *  mounts a spinner. */
function Tail({ count, running, sample }: { count: number; running: number; sample?: boolean }) {
  if (!count && !running) return null;
  return (
    <span className="one-tail">
      {count > 0 && <span className="one-count text-xs font-medium tabular-nums text-foreground">{capped(count)}</span>}
      {running > 0 && <Working count={running} sample={sample} />}
    </span>
  );
}

function menuRow(row: Row, show = false): Extract<MenuRow, { kind: "item" }> {
  return {
    kind: "item", id: show ? "show:" + row.key : row.key, label: show ? "Show " + row.label : row.label,
    icon: () => glyph(row, "size-3.5"),
    end: row.count || row.running ? <Tail count={row.count} running={row.running} /> : undefined,
    description: row.detail,
  };
}

// Find the longest contiguous interval containing the current workspace.
// Prefer the first such interval so selecting a visible tab keeps its neighbours.
export function visibleRows(rows: Row[], active: string, room: number, widths: number[] = [], more = 0, reserve = false) {
  const index = Math.max(
    0,
    rows.findIndex((row) => row.key === active),
  );
  const { first, length } = interval(index, room, widths, more, reserve);
  // Only the extra neighbour can shrink. Reserve its gap, padding and
  // glyph, about four letters and an ellipsis, plus its tail.
  const used = widths.slice(first, first + length).reduce((sum, w) => sum + w + 4, more);
  const spare = room - used;
  const visible = rows.slice(first, first + Math.max(1, length));
  if (length && (reserve || length + 1 < rows.length)) {
    for (const i of [first + length, first - 1]) {
      const extra = rows[i];
      if (!extra) continue;
      if (spare < 88 + 14 + 4 + tailWidth(extra.count, extra.running)) continue;
      return { visible: i < first ? [extra, ...visible] : [...visible, extra], extra };
    }
  }
  return { visible, extra: undefined };
}

function interval(index: number, room: number, widths: number[], more: number, reserve: boolean) {
  if (!reserve && widths.reduce((sum, w) => sum + w + 4, -4) <= room) return { first: 0, length: widths.length };
  let first = index,
    length = 0,
    start = 0,
    used = more;
  for (let end = 0; end < widths.length; end++) {
    used += widths[end]! + 4;
    while (used > room && start <= end) used -= widths[start++]! + 4;
    if (start <= index && end >= index && end - start + 1 > length) {
      first = start;
      length = end - start + 1;
    }
  }
  return { first, length };
}

function move(e: KeyboardEvent<HTMLElement>) {
  if (!bareKey(e) || e.nativeEvent.isComposing) return;
  if (!["Home", "End", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const items = Array.from(e.currentTarget.querySelectorAll("button"));
  const index = items.indexOf(e.target as HTMLButtonElement);
  if (index < 0) return;
  e.preventDefault();
  const next =
    e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (index + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
}

const FIT_STEPS = ["full", "counts", "history", "pages", "dense", "compact", "minimal"] as const;
type MeasuredStep = { step: (typeof FIT_STEPS)[number]; room: number; widths: number[]; more: number };

function pickFit(steps: readonly MeasuredStep[], selected: number, size: number, reserve: boolean) {
  let best = { step: "full" as (typeof FIT_STEPS)[number], count: -1, room: 0, widths: [] as number[], more: 0 };
  for (const m of steps) {
    const { length: count } = interval(selected, m.room, m.widths, m.more, reserve);
    if (count > best.count || best.count === 0) best = { step: m.step, count, room: m.room, widths: m.widths, more: m.more };
    if (count === size || (["pages", "dense", "compact"].includes(m.step) && best.count >= 2)) break;
  }
  return best;
}

function useRoom(selected: number, size: number, keys: string, reserve: boolean) {
  const rail = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const measured = useRef<MeasuredStep[]>([]);
  const selectedRef = useRef(selected);
  const reserveRef = useRef(reserve);
  const [fit, setFit] = useState({ room: 0, widths: [] as number[], more: 0 });

  useLayoutEffect(() => {
    selectedRef.current = selected;
    reserveRef.current = reserve;
  }, [selected, reserve]);

  useLayoutEffect(() => {
    const rack = measure.current!;
    const bar = rail.current!.closest("header");
    const read = () => {
      const room = () => rail.current!.getBoundingClientRect().width;
      const widthsOfTabs = () => Array.from(rack.children, (el) => el.getBoundingClientRect().width);
      const menuWidth = () => rack.nextElementSibling!.getBoundingClientRect().width;
      const steps: MeasuredStep[] = [];
      let best = { step: "full" as (typeof FIT_STEPS)[number], count: -1, room: 0, widths: [] as number[], more: 0 };
      const curSelected = selectedRef.current;
      const curReserve = reserveRef.current;
      for (const step of FIT_STEPS) {
        if (bar && bar.dataset.fit !== step) bar.dataset.fit = step;
        const available = room();
        const widths = widthsOfTabs();
        const more = menuWidth();
        steps.push({ step, room: available, widths, more });
        const { length: count } = interval(curSelected, available, widths, more, curReserve);
        if (count > best.count || best.count === 0) best = { step, count, room: available, widths, more };
        // After the toolbar has given up its labels, compact the tabs
        // one detail at a time until the active tab has a neighbour.
        if (count === size || (["pages", "dense", "compact"].includes(step) && best.count >= 2)) break;
      }
      measured.current = steps;
      if (bar && bar.dataset.fit !== best.step) bar.dataset.fit = best.step;
      const { widths, more, room: available } = best;
      setFit((old) =>
        old.room === available && old.more === more && old.widths.length === widths.length && widths.every((w, i) => w === old.widths[i])
          ? old
          : { room: available, widths, more },
      );
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(rail.current!);
    observer.observe(rack);
    if (bar) observer.observe(bar);
    return () => observer.disconnect();
  }, [size, keys, reserve]);

  // Tab selection changes only re-run pure JS interval arithmetic over cached step geometry
  // unless overflow broke out early before measuring deeper compaction steps.
  useLayoutEffect(() => {
    const steps = measured.current;
    if (!steps.length) return;
    let best = pickFit(steps, selected, size, reserve);
    const bar = rail.current?.closest("header");
    const lastStep = steps[steps.length - 1]!.step;
    const settled = best.count === size || steps.length === FIT_STEPS.length || (["pages", "dense", "compact"].includes(lastStep) && best.count >= 2);
    if (!settled) {
      // Rare narrow-window case where selecting a wider tab needs steps beyond what was previously measured.
      const rack = measure.current!;
      const room = () => rail.current!.getBoundingClientRect().width;
      const widthsOfTabs = () => Array.from(rack.children, (el) => el.getBoundingClientRect().width);
      const menuWidth = () => rack.nextElementSibling!.getBoundingClientRect().width;
      const nextSteps = [...steps];
      for (let i = steps.length; i < FIT_STEPS.length; i++) {
        const step = FIT_STEPS[i]!;
        if (bar && bar.dataset.fit !== step) bar.dataset.fit = step;
        nextSteps.push({ step, room: room(), widths: widthsOfTabs(), more: menuWidth() });
      }
      measured.current = nextSteps;
      best = pickFit(nextSteps, selected, size, reserve);
    }
    if (bar && bar.dataset.fit !== best.step) bar.dataset.fit = best.step;
    const { widths, more, room: available } = best;
    setFit((old) =>
      old.room === available && old.more === more && old.widths.length === widths.length && widths.every((w, i) => w === old.widths[i])
        ? old
        : { room: available, widths, more },
    );
  }, [selected, size, reserve]);

  return { rail, measure, ...fit };
}

export const TabContents = memo(function TabContents({ row, titleRef }: {
  row: Row;
  titleRef?: (node: HTMLElement | null) => void;
}) {
  return (
    <>
      {titleRef ? glyph(row, "size-4 shrink-0") : <span className="size-4 shrink-0" />}
      <span className="one-name min-w-0" data-label={row.label}>
        {titleRef && <TabName name={row.label} titleRef={titleRef} />}
      </span>
      <Tail count={row.count} running={row.running} sample={!titleRef} />
    </>
  );
}, (a, b) => {
  // The measuring rack needs only the name's and the tail's width: a
  // status update that leaves both alone redraws no sample.
  return !a.titleRef && !b.titleRef && a.row.label === b.row.label
    && tailWidth(a.row.count, a.row.running) === tailWidth(b.row.count, b.row.running);
});

type Sortable = ReturnType<typeof useSortable>;
type TabMenu = { row: Row; fromMore: boolean; left: number; top: number; open: boolean };

const WorkspaceButton = memo(function WorkspaceButton({ row, selected, focusable, extra, onSelect, sortable, index, options }: {
  sortable?: Sortable;
  index: number;
  options?: (row: Row, origin: HTMLElement) => void;
  row: Row;
  selected: boolean;
  focusable: boolean;
  extra: boolean;
  onSelect(row: Row): void;
}) {
  const { ref, cut } = useTruncated(row.label);
  const drop = sortable?.toIndex === index && sortable.fromIndex !== null ? sortable.fromIndex - index : 0;
  const label = row.detail ? row.label + ", " + row.detail : row.label;
  return (
    <Tip label={runningLabel(label, row.running)} disabled={!!sortable?.draggingId || (!cut && !row.detail && !row.running)} side="bottom">
      <Button
        variant="ghost"
        size="sm"
        ref={node => sortable?.setItemRef(row.key, node)}
        className={`one-choice relative ${extra ? "min-w-0 shrink" : ""} ${sortable ? "touch-none" : ""}
          ${sortable?.draggingId === row.key ? "z-10 bg-sidebar" : ""}`}
        data-offline={row.offline || undefined}
        tabIndex={focusable ? 0 : -1}
        aria-current={selected || undefined}
        aria-label={label}
        aria-description={row.running ? row.running + " working" : undefined}
        onPointerDown={event => sortable?.onItemPointerDown(row.key, event)}
        onClick={event => {
          if (!event.detail || !sortable?.consumeClick()) onSelect(row);
        }}
        onContextMenu={options && (event => {
          event.preventDefault();
          options(row, event.currentTarget);
        })}
        onKeyDown={options && (event => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          options(row, event.currentTarget);
        })}
      >
        <TabContents row={row} titleRef={ref} />
        {drop !== 0 && <span aria-hidden className={`pointer-events-none absolute inset-y-1 w-0.5 rounded-full bg-accent ${drop > 0 ? "-left-0.5" : "-right-0.5"}`} />}
      </Button>
    </Tip>
  );
}, ({ row: a, sortable: dragA, ...before }, { row: b, sortable: dragB, ...after }) => {
  // Layout and the drag hook return fresh objects even on a session push.
  const { look: lookA, ...tabA } = a;
  const { look: lookB, ...tabB } = b;
  return shallow(before, after) && shallow(tabA, tabB) && shallow(lookA, lookB) && shallow(dragA, dragB);
});

const ChatsButton = memo(function ChatsButton({ count, running, current, focusable, onClick }: {
  count: number; running: number; current: boolean; focusable: boolean; onClick(): void;
}) {
  return (
    <Tip label={runningLabel("Chats", running)} side="bottom">
      <Button variant="ghost" size="sm" aria-label="Chats" className="one-choice one-chats"
        aria-description={running ? running + " working" : undefined}
        tabIndex={focusable ? 0 : -1} aria-current={current || undefined} onClick={onClick}>
        <MessageMultiple aria-hidden className="size-4" />
        <span className="one-name" data-label="Chats">Chats</span>
        <Tail count={count} running={running} />
      </Button>
    </Tip>
  );
});

export function WorkspaceRow({
  rows: source,
  ports,
  layout,
  active,
  covered = false,
  home,
  chatCount,
  chatRunning = 0,
  onChats,
  onSelect,
  empty,
}: {
  rows: Row[];
  ports: Pick<FramePorts, "rail" | "navigate" | "workspaceOrder" | "workspaceLinks"> & Partial<Pick<FramePorts, "getRoute">>;
  layout: LayoutSnapshot;
  active: string;
  covered?: boolean;
  home: boolean;
  chatCount: number;
  chatRunning?: number;
  onChats(): void;
  onSelect(row: Row): void;
  empty: ReactNode;
}) {
  // Let a memoized tab reach the current navigation handlers even when
  // nothing about that particular tab changed.
  const actions = useRef({ onSelect, onChats });
  useLayoutEffect(() => { actions.current = { onSelect, onChats }; }, [onSelect, onChats]);
  // Warm the code-tab context menu chunk quietly in an idle slice after mount so first right-click is instant.
  useEffect(() => {
    preloadWhenIdle(combineChunk);
  }, []);
  const select = useCallback((row: Row) => actions.current.onSelect(row), []);
  const chats = useCallback(() => actions.current.onChats(), []);
  const railActions = ports.rail;
  const [creating, setCreating] = useState<"any" | "job" | null>(null);
  const [intent, setIntent] = useState<Intent | null>(null);
  // A page that offers Add workspace (Today with no jobs) opens this row's New workspace on
  // a project, the one kind that page can show: no rail stands here to press.
  const offersNew = !!railActions?.onOpenProject;
  useEffect(() => offersNew ? workAddPort.claim(() => setCreating("job")) : undefined, [offersNew]);
  // The tab's projects (Settings, Preamble, folders, earlier projects) under Manage, read as its menu opens.
  const sheet = useProjectSheet(railActions);
  const manage = useRef<ReturnType<typeof projectRows> | null>(null);
  const readOnly = !layout.confirmed || layout.follow;
  const all = source.map(row => ({ ...row, look: layout.look?.(row.key) }));
  const rows: Row[] = all.filter(row => !layout.hidden.has(row.key));
  const hidden = all.filter(row => layout.hidden.has(row.key));
  const reserve = hidden.length > 0 || !!railActions?.onOpenProject;
  const {
    rail,
    measure,
    room,
    widths,
    more: moreWidth,
  } = useRoom(
    Math.max(
      0,
      rows.findIndex((row) => row.key === active),
    ),
    rows.length,
    JSON.stringify(rows.map(row => row.key)),
    reserve,
  );
  const { visible, extra } = visibleRows(rows, active, room, widths, moreWidth, reserve);
  const more = rows.filter((row) => !visible.includes(row));
  const current = !home && visible.some((row) => row.key === active);
  const optionOrigin = useRef<HTMLElement | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [menu, setMenu] = useState<TabMenu | null>(null);
  const [added, setAdded] = useState<{ workspaceKey: JobKey; repoKey: CodeKey } | null>(null);
  // Add publishes its replacement link list before it resolves. Navigate
  // from the next render, even if that replacement unmounted the old tab.
  useLayoutEffect(() => {
    if (!added) return;
    setAdded(null);
    ports.navigate({ version: 2, kind: "workspace", ...added });
  }, [added, ports]);

  function reorder(keys: string[], next: string[]) {
    if (readOnly) return;
    const full = ports.workspaceOrder;
    const result = reorderSlots(full, keys, next);
    if (result !== full) workspaceLayout.setOrder(result);
  }
  const dragKeys = visible.map(row => row.key);
  const sortable = useSortable(dragKeys, next => {
    // Reparenting a focused button on drop can restore a keyboard ring.
    rail.current?.querySelector<HTMLElement>(".one-choice:focus")?.blur();
    reorder(dragKeys, next);
  });
  const ids = rows.map(row => row.key);
  const index = menu ? ids.indexOf(menu.row.key) : -1;
  const count = more.length + hidden.length;
  const overflowRunning = [...more, ...hidden].reduce((sum, row) => sum + row.running, 0);
  const canAdd = ports.workspaceLinks.identity.tabs.some(tab =>
    tab.job && ports.workspaceLinks.state(tab.job) !== "readonly");
  const canManage = (row: Row) => {
    if (!readOnly || (canAdd && row.key.startsWith("code:"))) return true;
    const tab = railActions && ports.workspaceLinks.identity.tabs.find(t => t.key === row.key);
    return !!tab && hasWorkspaceActions(tab, ports.workspaceLinks);
  };
  const options = useCallback((row: Row, origin: HTMLElement, fromMore = false) => {
    const { left, bottom } = origin.getBoundingClientRect();
    optionOrigin.current = origin;
    setMenu({ row, left, top: bottom, open: true, fromMore });
  }, []);
  // RowsMenu portals the items. Capture the same gestures as on a tab
  // before the menu handles them, leaving a plain press for navigation.
  function overflowOptions(event: MouseEvent | KeyboardEvent) {
    if (!moreOpen || !(event.target instanceof Element)) return;
    if ("key" in event && event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    const key = event.target.closest<HTMLElement>("[data-menu-row]")?.dataset.menuRow;
    const row = more.find(item => item.key === key);
    const trigger = rail.current?.querySelector<HTMLElement>(".one-more");
    if (!row || !trigger || !canManage(row)) return;
    event.preventDefault();
    event.stopPropagation();
    setMoreOpen(false);
    options(row, trigger, true);
  }
  function menuFor(tab: TabMenu) {
    const { row, open, left, top } = tab;
    const target = railActions && ports.workspaceLinks.identity.tabs.find(t => t.key === row.key);
    const actions: MenuRow[] = [];
    if (!readOnly && ids.length > 1) {
      actions.push({
        kind: "sub", id: "move", label: "Move", icon: () => <MoveVertical className="rotate-90" />,
        items: [
          { kind: "item", id: "first", label: "Move to start", icon: PanelLeft, disabled: index === 0 },
          { kind: "item", id: "left", label: "Move left", icon: ChevronLeft, disabled: index === 0 },
          { kind: "item", id: "right", label: "Move right", icon: ChevronRight, disabled: index === ids.length - 1 },
          { kind: "item", id: "last", label: "Move to end", icon: PanelRight, disabled: index === ids.length - 1 },
        ],
      });
    }
    if (!readOnly) actions.push({ kind: "item", id: "hide", label: "Hide tab", icon: Minus });
    const props: RowsMenuProps = {
      label: row.label + " tab options", align: "start", open: open && index >= 0,
      rows: () => {
        const route = ports.getRoute?.();
        const thread = route?.kind === "thread" ? route.thread.sessionId : undefined;
        const items = target ? workspaceMenu(target, ports.workspaceLinks, actions, !!railActions?.onRemoveProject, !readOnly, thread) : actions;
        manage.current = target ? projectRows(ports.workspaceLinks.identity, target.key, thread, sheet.show) : null;
        if (manage.current?.rows.length) items.push({ kind: "sep" }, ...manage.current.rows);
        return tab.fromMore ? [{ kind: "label", label: row.label }, ...items] : items;
      },
      finalFocus: optionOrigin,
      onOpenChange: next => setMenu({ ...tab, open: next }),
      // A separate anchor leaves the tab's own press and arrow keys intact.
      trigger: <Button aria-hidden tabIndex={-1} className="pointer-events-none fixed size-0 p-0 opacity-0" style={{ left, top }} />,
      onPick(id) {
        if (index < 0) return;
        if (id.startsWith("project:")) return manage.current?.pick(id);
        if (!["first", "left", "right", "last", "hide"].includes(id)) {
          if (target) {
            const route = ports.getRoute?.();
            runWorkspaceAction(id, target, ports.workspaceLinks.identity, setIntent, route?.kind === "thread" ? route.thread.sessionId : undefined);
          }
          return;
        }
        if (readOnly) return;
        if (id === "hide") return workspaceLayout.hide(row.key);
        const to = id === "first" ? 0 : id === "last" ? ids.length - 1 : index + (id === "left" ? -1 : 1);
        reorder(ids, moveItem(ids, index, to));
      },
    };
    return row.key.startsWith("code:")
      ? <AddToJobItem key={row.key} {...props} model={ports.workspaceLinks} codeKey={row.key as CodeKey}
          onAdded={(workspaceKey, repoKey) => setAdded({ workspaceKey, repoKey })} />
      : <RowsMenu {...props} />;
  }
  function pick(key: string) {
    if (key === "new-workspace") return setCreating("any");
    const show = hidden.find(row => key === "show:" + row.key);
    if (show && !readOnly) return workspaceLayout.show(show.key);
    const row = source.find((row) => row.key === key);
    if (row) onSelect(row);
  }
  const probe = buttonVariants({ variant: "ghost", size: "sm" });
  return (
    <>
      <nav aria-label="Workspaces" onKeyDown={move} className="flex min-w-0 flex-1 items-center gap-1">
        <ChatsButton count={chatCount} running={chatRunning} current={!covered && home} focusable={!current} onClick={chats} />
        <div ref={rail} onKeyDownCapture={overflowOptions} onContextMenuCapture={overflowOptions} className="flex min-w-0 flex-1 items-center gap-1">
          <div aria-hidden className="one-probe">
            <div ref={measure} className="flex w-max gap-1">
              {rows.map((row) => (
                <span key={row.key} className={probe + " one-sample"}>
                  <TabContents row={row} />
                </span>
              ))}
            </div>
            <span className={probe + " one-sample-more tabular-nums"}>
              +{Math.max(1, all.length - 1)}
              <ChevronDown className="one-chev" />
            </span>
          </div>
          {visible.map((row, index) => (
            <WorkspaceButton
              key={row.key}
              row={row}
              selected={!covered && active === row.key}
              extra={row === extra}
              index={index}
              sortable={readOnly || visible.length < 2 ? undefined : sortable}
              options={canManage(row) ? options : undefined}
              focusable={current && active === row.key}
              onSelect={select}
            />
          ))}
          {count > 0 && (
            <RowsMenu
              label="More workspaces"
              tip={{ label: runningLabel("More workspaces", overflowRunning), side: "bottom" }}
              open={moreOpen}
              onOpenChange={setMoreOpen}
              finalFocus={menu?.open ? false : undefined}
              align="start"
              rows={() => {
                const items: MenuRow[] = more.map(row => menuRow(row));
                if (hidden.length) {
                  items.push({ kind: "label", label: "Hidden" });
                  for (const row of hidden) items.push(menuRow(row, !readOnly));
                }
                if (railActions?.onOpenProject) items.push({ kind: "sep" }, { kind: "item", id: "new-workspace", label: "New…", icon: Plus });
                return items;
              }}
              onPick={pick}
              trigger={
                <Button
                  tabIndex={-1}
                  variant="ghost"
                  size="sm"
                  className="one-more text-muted-foreground tabular-nums"
                  aria-label="More workspaces"
                  aria-description={overflowRunning ? overflowRunning + " working" : undefined}
                >
                  +{count}{overflowRunning ? <RunningMark /> : <ChevronDown aria-hidden className="one-chev" />}
                </Button>
              }
            />
          )}
          {count === 0 && railActions?.onOpenProject && (
            <Button size="sm" variant="ghost" className="one-more text-muted-foreground" onClick={() => setCreating("any")}>New…</Button>
          )}
          {!all.length && !railActions?.onOpenProject && empty}
        </div>
      </nav>
      {menu && canManage(menu.row) && menuFor(menu)}
      {creating && railActions && (
        <NewWorkspace rail={railActions} identity={ports.workspaceLinks.identity} close={() => setCreating(null)}
          start={creating === "job" ? "job" : undefined}
          links={ports.workspaceLinks} addCode={key => {
            const tab = ports.workspaceLinks.identity.tabs.find(tab => tab.key === key);
            if (tab?.job) setIntent({ action: "add-code", group: tab.job, tab, choosing: true });
          }} />
      )}
      {sheet.dialog}
      {intent && railActions && (
        <WorkspaceDialog intent={intent} rail={railActions} model={ports.workspaceLinks} close={() => setIntent(null)}
          onAdded={(workspaceKey, repoKey) => setAdded({ workspaceKey, repoKey })} />
      )}
    </>
  );
}

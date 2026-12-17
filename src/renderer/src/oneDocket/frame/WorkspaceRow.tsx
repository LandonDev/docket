import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, MessageMultiple } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { WorkspaceGlyph, workspaceLook } from "../../chrome/WorkspaceGlyph";
import { Tip, useTruncated } from "../../components/tip";
import { Button, buttonVariants } from "../../components/ui/button";
import { bareKey } from "../../lib/keys";
import { TabName, lastWord } from "../../work/canvas/TabName";
import { tabEnds } from "../../work/canvas/tabShrink";
import type { Row } from "./rows";

function glyph(row: Row, size: string) {
  return <WorkspaceGlyph {...workspaceLook(row.glyph)} projectKey={row.key} workspaceId={row.repoId} className={size} />;
}

function menuRow(row: Row): MenuRow {
  return {
    kind: "item", id: row.key, label: row.label, icon: () => glyph(row, "size-3.5"),
    description: row.detail, hint: row.count ? String(row.count) : undefined,
  };
}

// Find the longest contiguous interval containing the current workspace.
// Prefer the first such interval so selecting a visible tab keeps its neighbours.
export function visibleRows(rows: Row[], active: string, room: number, widths: number[] = [], more = 0) {
  const index = Math.max(
    0,
    rows.findIndex((row) => row.key === active),
  );
  const { first, length } = interval(index, room, widths, more);
  // Only the extra neighbour can shrink. Reserve its gap, padding and
  // glyph, then about four letters and an ellipsis before any count.
  const used = widths.slice(first, first + length).reduce((sum, w) => sum + w + 4, more);
  const spare = room - used;
  const visible = rows.slice(first, first + Math.max(1, length));
  if (length && length + 1 < rows.length) {
    for (const i of [first + length, first - 1]) {
      const extra = rows[i];
      if (!extra) continue;
      const countWidth = extra.count ? 12 + 8 * String(extra.count).length : 0;
      if (spare < 88 + countWidth) continue;
      return { visible: i < first ? [extra, ...visible] : [...visible, extra], extra };
    }
  }
  return { visible, extra: undefined };
}

function interval(index: number, room: number, widths: number[], more: number) {
  if (widths.reduce((sum, w) => sum + w + 4, -4) <= room) return { first: 0, length: widths.length };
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

function useRoom(selected: number, size: number) {
  const rail = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ room: 0, widths: [] as number[], more: 0 });
  useLayoutEffect(() => {
    const rack = measure.current!;
    const bar = rail.current!.closest("header");
    const read = () => {
      const room = () => rail.current!.getBoundingClientRect().width;
      const widthsOfTabs = () => Array.from(rack.children, (el) => el.getBoundingClientRect().width);
      const menuWidth = () => rack.nextElementSibling!.getBoundingClientRect().width;
      // Count complete tabs including the cost of More. Keep the first
      // layout on a tie, so a label only gives way for another whole tab.
      let best = { step: "full", count: -1, room: 0, widths: [] as number[], more: 0 };
      for (const step of ["full", "counts", "history", "favorites", "pages", "dense", "compact", "minimal"]) {
        if (bar) bar.dataset.fit = step;
        const available = room();
        const widths = widthsOfTabs();
        const more = menuWidth();
        const { length: count } = interval(selected, available, widths, more);
        if (count > best.count || best.count === 0) best = { step, count, room: available, widths, more };
        // After the toolbar has given up its labels, compact the tabs
        // one detail at a time until the active tab has a neighbour.
        if (count === size || (["pages", "dense", "compact"].includes(step) && best.count >= 2)) break;
      }
      if (bar) bar.dataset.fit = best.step;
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
  }, [selected, size]);
  return { rail, measure, ...fit };
}

function TabContents({ row, keep, titleRef }: {
  row: Row;
  keep?: number | null;
  titleRef?: (node: HTMLElement | null) => void;
}) {
  return (
    <>
      {titleRef ? glyph(row, "size-4 shrink-0") : <span className="size-4 shrink-0" />}
      <span className="one-name min-w-0" data-label={row.label}>
        {titleRef && <TabName name={row.label} keep={keep} titleRef={titleRef} />}
      </span>
      {row.count > 0 && <span className="one-count shrink-0 text-xs font-medium tabular-nums text-muted-foreground">{row.count}</span>}
    </>
  );
}

function WorkspaceButton({ row, keep, selected, focusable, extra, onSelect }: {
  row: Row;
  keep: number | null;
  selected: boolean;
  focusable: boolean;
  extra: boolean;
  onSelect(row: Row): void;
}) {
  const { ref, cut } = useTruncated(row.label);
  const label = row.detail ? row.label + ", " + row.detail : row.label;
  return (
    <Tip label={label} disabled={!cut && !row.detail} side="bottom">
      <Button
        variant="ghost"
        size="sm"
        className={extra ? "one-choice min-w-0 shrink" : "one-choice"}
        data-offline={row.offline || undefined}
        tabIndex={focusable ? 0 : -1}
        aria-current={selected || undefined}
        aria-label={label}
        onClick={() => onSelect(row)}
      >
        <TabContents row={row} keep={keep} titleRef={ref} />
      </Button>
    </Tip>
  );
}

export function WorkspaceRow({
  rows,
  active,
  home,
  chatCount,
  onChats,
  onSelect,
  empty,
}: {
  rows: Row[];
  active: string;
  home: boolean;
  chatCount: number;
  onChats(): void;
  onSelect(row: Row): void;
  empty: ReactNode;
}) {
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
  );
  const { visible, extra } = visibleRows(rows, active, room, widths, moreWidth);
  const more = rows.filter((row) => !visible.includes(row));
  const names = rows.map((row) => row.label);
  const cuts = tabEnds(names);
  const current = !home && visible.some((row) => row.key === active);
  function pick(key: string) {
    const row = rows.find((row) => row.key === key);
    if (row) onSelect(row);
  }
  const probe = buttonVariants({ variant: "ghost", size: "sm" });
  return (
    <nav aria-label="Workspaces" onKeyDown={move} className="flex min-w-0 flex-1 items-center gap-1">
      <Tip label="Chats" side="bottom">
        <Button
          variant="ghost"
          size="sm"
          aria-label="Chats"
          tabIndex={current ? -1 : 0}
          aria-current={home || undefined}
          onClick={onChats}
          className="one-choice one-chats"
        >
          <MessageMultiple aria-hidden />
          <span className="one-name" data-label="Chats">
            Chats
          </span>
          {chatCount > 0 && <span className="one-count text-xs font-medium tabular-nums text-muted-foreground">{chatCount}</span>}
        </Button>
      </Tip>
      <div ref={rail} className="flex min-w-0 flex-1 items-center gap-1">
        <div aria-hidden className="one-probe">
          <div ref={measure} className="flex w-max gap-1">
            {rows.map((row) => (
              <span key={row.key} className={probe + " one-sample"}>
                <TabContents row={row} />
              </span>
            ))}
          </div>
          <span className={probe + " one-sample-more tabular-nums"}>
            +{Math.max(1, rows.length - 1)}
            <ChevronDown />
          </span>
        </div>
        {visible.map((row) => (
          <WorkspaceButton
            key={row.key}
            row={row}
            keep={cuts[rows.indexOf(row)] ?? lastWord(row.label)}
            selected={active === row.key}
            extra={row === extra}
            focusable={current && active === row.key}
            onSelect={onSelect}
          />
        ))}
        {more.length > 0 && (
          <RowsMenu
            label="More workspaces"
            align="start"
            rows={() => more.map(menuRow)}
            onPick={pick}
            trigger={
              <Button
                tabIndex={-1}
                variant="ghost"
                size="sm"
                className="one-more text-muted-foreground tabular-nums"
                aria-label="More workspaces"
              >
                +{more.length}
                <ChevronDown aria-hidden />
              </Button>
            }
          />
        )}
        {!rows.length && empty}
      </div>
    </nav>
  );
}

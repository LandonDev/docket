import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, MessageMultiple } from "../../chrome/icons";
import { HostGlyph } from "../../chrome/HostGlyph";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { WorkspaceGlyph, workspaceLook } from "../../chrome/WorkspaceGlyph";
import { Tip } from "../../components/tip";
import { Button, buttonVariants } from "../../components/ui/button";
import { hostKind, platformOf } from "../../lib/hostPlatform";
import { hostLabel } from "../../lib/hostState";
import { bareKey } from "../../lib/keys";
import { TabName, lastWord } from "../../work/canvas/TabName";
import { tabEnds } from "../../work/canvas/tabShrink";
import { refKey } from "../navigation/routes";
import type { Row } from "./rows";

const choice = (row: Row): MenuRow => ({
  kind: "item",
  id: refKey(row.target),
  label: row.hostName,
  hint: row.offline ? "Offline" : undefined,
});

function glyph(row: Row, size: string) {
  return <WorkspaceGlyph {...workspaceLook(row.glyph)} projectKey={row.glyph} workspaceId={row.target.workspaceId} className={size} />;
}

// Hints name computers, not rows. Reserve unique initials before assigning
// letters to the remaining hosts so a hint never looks like an unread count.
export function hostHint(row: Row, peers: Row[]) {
  const kind = (item: Row) => hostKind(item.environmentId ? platformOf(item.environmentId) : undefined);
  const glyph = kind(row);
  const initials = new Map<string, string>();
  for (const peer of peers) {
    if (kind(peer) === glyph) initials.set(peer.target.host, peer.hostName.trim().toUpperCase().match(/^\p{L}/u)?.[0] ?? "");
  }
  if (initials.size < 2) return "";

  const letters = [...initials.values()];
  const reserved = new Set(letters.filter((letter, i) => letter && letters.indexOf(letter) === i && letters.lastIndexOf(letter) === i));
  const initial = initials.get(row.target.host);
  if (initial && reserved.has(initial)) return initial;

  // Assign A through Z, then AA, AB and so on, independent of tab order.
  function lettersAt(index: number): string {
    const prefix = index < 26 ? "" : lettersAt(Math.floor(index / 26) - 1);
    return prefix + String.fromCharCode(65 + (index % 26));
  }
  let next = 0;
  for (const host of [...initials.keys()].sort()) {
    if (reserved.has(initials.get(host)!)) continue;
    while (reserved.has(lettersAt(next))) next++;
    if (host === row.target.host) return lettersAt(next);
    next++;
  }
  return "";
}

function menuRow(row: Row, hosts: boolean): MenuRow {
  const common = { id: refKey(row.target), label: row.label, icon: () => glyph(row, "size-3.5") };
  const hint = [hosts && !row.choices && row.hostName, row.offline && "Offline", row.count ? String(row.count) : ""]
    .filter(Boolean)
    .join(", ");
  return row.choices
    ? { ...common, kind: "sub", items: row.choices.map(choice), trailing: hint }
    : { ...common, kind: "item", hint: hint || undefined };
}

// Find the longest contiguous interval containing the current workspace.
// Prefer the first such interval so selecting a visible tab keeps its neighbours.
export function visibleRows(rows: Row[], active: string, room: number, widths: number[] = [], more = 0) {
  const index = Math.max(
    0,
    rows.findIndex((row) => refKey(row.target) === active),
  );
  const { first, length } = interval(index, room, widths, more);
  return rows.slice(first, first + Math.max(1, length));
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
      rows.findIndex((row) => refKey(row.target) === active),
    ),
    rows.length,
  );
  const visible = visibleRows(rows, active, room, widths, moreWidth);
  const more = rows.filter((row) => !visible.includes(row));
  const names = rows.map((row) => row.label);
  const cuts = tabEnds(names);
  const hosts = new Set(rows.flatMap((row) => (row.choices ?? [row]).map((r) => r.target.host))).size > 1;
  const current = !home && visible.some((row) => refKey(row.target) === active);
  function pick(key: string) {
    const row = rows.flatMap((row) => row.choices ?? [row]).find((row) => refKey(row.target) === key);
    if (row) onSelect(row);
  }
  function contents(row: Row, measuring = false) {
    const i = rows.indexOf(row);
    const peers = rows.filter((other) => other.label === row.label);
    const same = peers.some((other) => other.target.host !== row.target.host);
    const hint = same && hostHint(row, peers);
    return (
      <>
        {measuring ? <span className="size-4 shrink-0" /> : glyph(row, "size-4 shrink-0")}
        <span className="one-name" data-label={row.label}>
          {!measuring && <TabName name={row.label} keep={cuts[i] ?? lastWord(row.label)} titleRef={() => {}} />}
        </span>
        {same && (
          <span className="inline-flex shrink-0 items-center text-xs font-normal text-muted-foreground">
            <HostGlyph bare environmentId={row.environmentId} />
            {hint && <span aria-hidden>{hint}</span>}
          </span>
        )}
        {row.count > 0 && <span className="one-count text-xs font-medium tabular-nums text-muted-foreground">{row.count}</span>}
        {row.choices && <ChevronDown aria-hidden />}
      </>
    );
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
              <span key={refKey(row.target)} className={probe + " one-sample"}>
                {contents(row, true)}
              </span>
            ))}
          </div>
          <span className={probe + " one-sample-more tabular-nums"}>
            +{Math.max(1, rows.length - 1)}
            <ChevronDown />
          </span>
        </div>
        {visible.map((row) => {
          const key = refKey(row.target);
          const host = row.offline && row.environmentId ? hostLabel(row.environmentId) : null;
          const label = row.label + " on " + row.hostName + (row.offline ? " is offline" : "");
          const button = (
            <Button
              variant="ghost"
              size="sm"
              className="one-choice"
              data-offline={row.offline || undefined}
              tabIndex={current && active === key ? 0 : -1}
              aria-current={active === key || undefined}
              aria-label={row.choices ? row.label : label}
              onClick={row.choices ? undefined : () => onSelect(row)}
            >
              {contents(row)}
            </Button>
          );
          return row.choices ? (
            <RowsMenu key={key} label={row.label} trigger={button} onPick={pick} rows={row.choices.map(choice)} />
          ) : (
            <Tip key={key} label={host && host !== row.hostName ? row.label + ", " + host : label} side="bottom">
              {button}
            </Tip>
          );
        })}
        {more.length > 0 && (
          <RowsMenu
            label="More workspaces"
            align="start"
            rows={() => more.map((row) => menuRow(row, hosts))}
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

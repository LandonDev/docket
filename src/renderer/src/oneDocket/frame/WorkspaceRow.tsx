import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, MessageMultiple } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { WorkspaceGlyph, workspaceLook } from "../../chrome/WorkspaceGlyph";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { bareKey } from "../../lib/keys";
import { refKey } from "../navigation/routes";

import type { Row } from "./rows";

const choice = (row: Row): MenuRow => ({
  kind: "item",
  id: refKey(row.target),
  label: row.hostName,
  hint: row.offline ? "Offline" : undefined,
});

export function visibleRows(rows: Row[], active: string, width: number) {
  const limit = Math.max(1, Math.min(6, Math.floor((width - 64) / 116)));
  const index = rows.findIndex((row) => refKey(row.target) === active);
  const visible = rows.slice(0, limit);
  if (index >= limit) visible[limit - 1] = rows[index]!;
  return visible;
}

function move(e: KeyboardEvent<HTMLElement>) {
  if (!bareKey(e) || e.nativeEvent.isComposing) return;
  const keys = ["Home", "End", "ArrowLeft", "ArrowRight"];
  if (!keys.includes(e.key)) return;
  const items = Array.from(e.currentTarget.querySelectorAll("button"));
  const index = items.indexOf(e.target as HTMLButtonElement);
  if (index < 0) return;
  e.preventDefault();
  const next =
    e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (index + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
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
  const rail = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(0);
  useLayoutEffect(() => {
    const el = rail.current!;
    resize(el.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => resize(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const visible = visibleRows(rows, active, width);
  const more = rows.filter((row) => !visible.includes(row));
  function pick(key: string) {
    const row = rows.flatMap((row) => row.choices ?? [row]).find((row) => refKey(row.target) === key);
    if (row) onSelect(row);
  }
  return (
    <nav aria-label="Workspaces" onKeyDown={move} className="flex min-w-0 flex-1 items-center gap-1">
      <Button variant="ghost" size="sm" aria-current={home || undefined} onClick={onChats} className="one-choice">
        <MessageMultiple aria-hidden />
        Chats
        {chatCount > 0 && <span className="one-count ms-1 text-xs tabular-nums text-muted-foreground">{chatCount}</span>}
      </Button>
      <div ref={rail} className="flex min-w-0 flex-1 items-center gap-1">
        {visible.map((row) => {
          const key = refKey(row.target);
          const label = row.offline ? `${row.label} on ${row.hostName} is offline` : `${row.label} on ${row.hostName}`;
          const button = (
            <Button
              variant="ghost"
              size="sm"
              className={`one-choice min-w-0 max-w-40 ${active === key && visible.length > 1 ? "shrink-0" : "shrink"}`}
              aria-current={active === key || undefined}
              aria-label={row.choices ? row.label : label}
              onClick={row.choices ? undefined : () => onSelect(row)}
            >
              <WorkspaceGlyph
                {...workspaceLook(row.glyph)}
                projectKey={row.glyph}
                workspaceId={row.target.workspaceId}
                className="size-4 shrink-0"
              />
              <span className="min-w-0 truncate">{row.label}</span>
              {row.count > 0 && <span className="one-count ms-1 text-xs tabular-nums text-muted-foreground">{row.count}</span>}
              {row.choices && <ChevronDown aria-hidden />}
            </Button>
          );
          return row.choices ? (
            <RowsMenu key={key} label={row.label} trigger={button} onPick={pick} rows={row.choices.map(choice)} />
          ) : (
            <Tip key={key} label={label} side="bottom">
              {button}
            </Tip>
          );
        })}
        {more.length > 0 && (
          <RowsMenu
            label="More workspaces"
            align="start"
            rows={() =>
              more.map((row): MenuRow =>
                row.choices
                  ? { kind: "sub", id: refKey(row.target), label: row.label, items: row.choices.map(choice) }
                  : {
                      kind: "item",
                      id: refKey(row.target),
                      label: row.label,
                      description: row.hostName,
                      hint: row.offline ? "Offline" : undefined,
                    },
              )
            }
            onPick={pick}
            trigger={
              <Button variant="ghost" size="sm" className="one-more text-muted-foreground" aria-label="More workspaces">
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

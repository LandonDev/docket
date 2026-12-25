import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import type { ServersState } from "@shared/contract-servers";
import { ChevronRight, FolderOpen, MoreHorizontal, Search, X } from "../../../chrome/icons";
import { RowsContextMenu, type MenuOpen } from "../../../chrome/menuRows";
import { Tip, TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { GroupInput, InputGroup } from "../../../components/ui/input";
import { ItemButton } from "../../../components/ui/item";
import { Kbd } from "../../../components/ui/kbd";
import { ROW_CONTROLS, ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from "../../../components/ui/press";
import { reveal, yields } from "../../../components/ui/reveal";
import { StatusMark } from "../../../components/ui/status";
import { cn } from "../../../lib/cn";
import { modOrCtrl } from "../../../lib/keys";
import { groupMenuRows, move, moveBeside, moveGroup, pickGroup, pickServer, serverRows } from "../menus";
import { isBuilt } from "../parts";
import { groupRows, rowState, type GroupRows, type RowState } from "../rows";
import { page } from "../tabs";

/**
 * The servers and their groups, one column: find on top, the groups under it, one press into a terminal. A row is
 * dragged to its place, onto a group, or onto a terminal, which it then splits (parts/Terminals.tsx).
 */

/** What a dragged row carries: its server's id. */
export const SERVER_DRAG = "application/x-docket-server";
const GROUP_DRAG = "application/x-docket-server-group";
const FOLDED = "docket.servers.folded";
const NO_GROUP = "none";

const readFolded = (): string[] => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(FOLDED) ?? "[]");
    return Array.isArray(kept) ? kept.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** A server's state in its 14px slot: a still dot while it is connected, nothing at rest. */
export function LinkMark({ mark, className }: { mark: RowState["mark"]; className?: string }) {
  return (
    <span className={cn("grid size-3.5 shrink-0 place-items-center", className)}>
      {mark === "open" ? (
        <span role="img" aria-label="Connected" className="size-1.5 rounded-full bg-muted-foreground" />
      ) : mark === "connecting" ? (
        <StatusMark state="working" word={false} aria-label="Connecting" />
      ) : mark === "needs-you" ? (
        <StatusMark state="waiting" word={false} aria-label="Needs you" />
      ) : null}
    </span>
  );
}

type Over = { id: string; side: "before" | "after" | "in" } | null;
const sameOver = (a: Over, b: Over): boolean => a?.id === b?.id && a?.side === b?.side;

const Row = memo(function Row({ id, name, address, mark, word, current, picked, stop, over, find, onPress, onMore }: { id: string; name: string; address: string; mark: RowState["mark"]; word: string | null; current: boolean; picked: boolean; stop: boolean; over: "before" | "after" | null; find: boolean; onPress: (id: string, event: MouseEvent) => void; onMore: (id: string, event: MouseEvent<HTMLElement>) => void }) {
  return (
    <div
      data-menu-id={`s:${id}`}
      data-server={id}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "copyMove";
        event.dataTransfer.setData(SERVER_DRAG, id);
      }}
      className={cn("group/row flex h-7 min-w-0 items-center gap-2 rounded-md px-2", ROW_HOLDS, current ? "bg-sidebar-group-selected hover:bg-sidebar-group-selected" : (picked || find) && "bg-foreground/5")}
    >
      <ItemButton data-row-open tabIndex={stop ? 0 : -1} aria-label={word ? `${name}, ${word}` : name} aria-current={current || undefined} onClick={(event) => onPress(id, event)} className={ROW_OPEN} />
      {over ? <span aria-hidden className={cn("pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-accent", over === "before" ? "-top-px" : "-bottom-px")} /> : null}
      <LinkMark mark={mark} className={ROW_SHOWS} />
      <TruncateTip text={name} side="right">
        <span className={cn("min-w-0 flex-1 truncate text-[13px] leading-5", ROW_SHOWS, word === "Offline" ? "text-muted-foreground" : "text-foreground")}>{name}</span>
      </TruncateTip>
      <span className={cn("relative flex h-6 max-w-[50%] min-w-14 shrink-0 items-center justify-end", ROW_CONTROLS)}>
        <span className={cn("pointer-events-none min-w-0 truncate text-xs text-muted-foreground tabular-nums", yields("row"))}>{word ?? address}</span>
        <span className={cn("absolute inset-y-0 end-0 flex items-center", reveal("row", { overlay: true, row: true }))}>
          {isBuilt("files") ? (
            <Tip label="Files">
              <Button variant="ghost" size="icon-xs" tabIndex={-1} aria-label={`Files on ${name}`} className="text-muted-foreground" onClick={() => page.files(id)}>
                <FolderOpen />
              </Button>
            </Tip>
          ) : null}
          <Tip label="More">
            <Button variant="ghost" size="icon-xs" tabIndex={-1} aria-label={`${name} actions`} className="-me-1 text-muted-foreground" onClick={(event) => onMore(`s:${id}`, event)}>
              <MoreHorizontal />
            </Button>
          </Tip>
        </span>
      </span>
    </div>
  );
});

export function ServerList({ state, current, field }: { state: ServersState; current: string | null; field: RefObject<HTMLInputElement | null> }) {
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState(readFolded);
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [over, setOver] = useState<Over>(null);
  const anchor = useRef<string | null>(null);
  const list = useRef<HTMLElement>(null);
  const openMenu = useRef<((at: MenuOpen) => void) | null>(null);
  // the field answers each key at once; two hundred rows follow
  const asked = useDeferredValue(query);
  const finding = asked.trim() !== "";
  const { groups: made, servers } = state;
  const groups = useMemo(() => groupRows({ groups: made, servers }, asked), [made, servers, asked]);
  const live = useMemo(() => new Map(state.live.map((l) => [l.serverId, l])), [state.live]);
  const asks = useMemo(() => new Set(state.waits.flatMap((w) => w.serverIds)), [state.waits]);
  const isOpen = (g: GroupRows): boolean => finding || !folded.includes(g.group?.id ?? NO_GROUP);
  const shown = groups.flatMap((g) => (isOpen(g) ? g.servers.map((s) => s.id) : []));
  const lit = finding ? shown[Math.min(at, shown.length - 1)] : undefined;
  const stop = lit ?? (current && shown.includes(current) ? current : shown[0]);
  const alone = groups.length === 1 && groups[0]!.group === null;

  // The server in hand is in view, wherever its group is.
  useEffect(() => {
    if (current) list.current?.querySelector(`[data-server="${CSS.escape(current)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [current]);
  useEffect(() => {
    if (lit) list.current?.querySelector(`[data-server="${CSS.escape(lit)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [lit]);

  const find = (text: string): void => {
    setQuery(text);
    setAt(0);
    setPicked([]);
  };
  const fold = (id: string): void => {
    const next = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id];
    setFolded(next);
    try {
      localStorage.setItem(FOLDED, JSON.stringify(next));
    } catch {
      // the fold holds for this window alone
    }
  };
  const press = (id: string, event: MouseEvent): void => {
    if (modOrCtrl(event) || event.shiftKey) {
      const from = event.shiftKey ? shown.indexOf(anchor.current ?? current ?? id) : -1;
      const to = shown.indexOf(id);
      if (from >= 0) return setPicked(shown.slice(Math.min(from, to), Math.max(from, to) + 1));
      anchor.current = id;
      const was = picked.length ? picked : current && current !== id ? [current] : [];
      return setPicked(was.includes(id) ? was.filter((x) => x !== id) : [...was, id]);
    }
    anchor.current = id;
    setPicked([]);
    page.open(id);
    if (finding) find("");
  };
  // the rows keep one pair of functions, so a press redraws only the rows it changes
  const latest = useRef(press);
  useEffect(() => {
    latest.current = press;
  });
  const [onPress] = useState(() => (id: string, event: MouseEvent): void => latest.current(id, event));
  const [onMore] = useState(() => (id: string, event: MouseEvent<HTMLElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    openMenu.current?.({ x: box.left, y: box.bottom + 4, id, opener: event.currentTarget });
  });

  const fieldKeys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (finding) setAt((now) => Math.max(0, Math.min(shown.length - 1, Math.min(now, shown.length - 1) + (event.key === "ArrowDown" ? 1 : -1))));
      else if (event.key === "ArrowDown") list.current?.querySelector<HTMLElement>('[data-row-open][tabindex="0"]')?.focus();
    } else if (event.key === "Enter" && lit) {
      event.preventDefault();
      page.open(lit);
      find("");
    } else if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      find("");
    }
  };
  // One tab stop: the arrows walk the rows.
  const rowKeys = (event: KeyboardEvent<HTMLElement>): void => {
    if (!(event.target as HTMLElement).matches("[data-row-open]")) return;
    const rows = [...list.current!.querySelectorAll<HTMLElement>("[data-row-open]")];
    const now = rows.indexOf(event.target as HTMLElement);
    const to = event.key === "ArrowDown" ? now + 1 : event.key === "ArrowUp" ? now - 1 : event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : -1;
    if (event.key === "Escape" && picked.length) {
      event.preventDefault();
      event.stopPropagation();
      return setPicked([]);
    }
    if (event.key === "ArrowUp" && now === 0) return field.current?.focus();
    if (!rows[to]) return;
    event.preventDefault();
    rows[to].focus();
  };

  const groupOf = (el: EventTarget): string | null => (el as HTMLElement).closest<HTMLElement>("[data-group]")?.dataset.group ?? null;
  const onDragOver = (event: DragEvent<HTMLElement>): void => {
    const types = event.dataTransfer.types;
    const target = event.target as HTMLElement;
    const section = target.closest<HTMLElement>("[data-group]");
    let next: Over = null;
    const half = (el: HTMLElement): "before" | "after" => (event.clientY < el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 ? "before" : "after");
    if (types.includes(GROUP_DRAG) && section && section.dataset.group !== NO_GROUP) next = { id: section.dataset.group!, side: half(section) };
    else if (types.includes(SERVER_DRAG) && !finding) {
      const row = target.closest<HTMLElement>("[data-server]");
      if (row) next = { id: row.dataset.server!, side: half(row) };
      else if (section) next = { id: section.dataset.group!, side: "in" };
    }
    if (next) event.preventDefault();
    if (!sameOver(next, over)) setOver(next);
  };
  const onDrop = (event: DragEvent<HTMLElement>): void => {
    const where = over;
    setOver(null);
    if (!where) return;
    event.preventDefault();
    const group = event.dataTransfer.getData(GROUP_DRAG);
    if (group) return void (group !== where.id && moveGroup(state, group, where.id, where.side === "after"));
    const id = event.dataTransfer.getData(SERVER_DRAG);
    if (!id || id === where.id) return;
    const at = state.servers.find((s) => s.id === where.id);
    if (at && where.side !== "in") return moveBeside(state, id, at, where.side === "after");
    // several picked go together
    const ids = picked.includes(id) ? picked : [id];
    move(state.servers.filter((s) => ids.includes(s.id)), groupOf(event.target) === NO_GROUP ? null : groupOf(event.target));
    setPicked([]);
  };

  const idsFor = (id: string): readonly string[] => (picked.length > 1 && picked.includes(id) ? picked : [id]);
  const groupFor = (id: string): GroupRows | undefined => groups.find((g) => (g.group?.id ?? NO_GROUP) === id);
  return (
    <>
      <div className="shrink-0 p-2">
        <InputGroup
          leading={<Search aria-hidden className="size-4" />}
          trailing={
            query ? (
              <Button variant="ghost" size="icon-xs" aria-label="Clear" className="text-muted-foreground" onClick={() => (find(""), field.current?.focus())}>
                <X />
              </Button>
            ) : (
              <Kbd size="md" className="me-0.5">
                /
              </Kbd>
            )
          }
        >
          <GroupInput ref={field} aria-label="Find a server" placeholder="Find a server" autoComplete="off" spellCheck={false} value={query} onChange={(event) => find(event.target.value)} onKeyDown={fieldKeys} />
        </InputGroup>
      </div>
      <RowsContextMenu
        label="Servers"
        lazyMount
        openRef={openMenu}
        rowsFor={(id) => {
          if (id?.startsWith("s:")) return serverRows(state, idsFor(id.slice(2)));
          const group = id?.startsWith("g:") ? groupFor(id.slice(2)) : null;
          if (group) return groupMenuRows(group.group, group.servers.length);
          return [
            { kind: "item", id: "add", label: "Add servers…" },
            { kind: "item", id: "group", label: "New group…" },
          ];
        }}
        onPick={(pick, id) => {
          if (id?.startsWith("s:")) return pickServer(state, idsFor(id.slice(2)), pick);
          const group = id?.startsWith("g:") ? groupFor(id.slice(2)) : null;
          if (group) return pickGroup(group.group, group.servers.map((s) => s.id), pick);
          page.ask(pick === "add" ? { is: "add" } : { is: "group", groupId: null });
        }}
      >
        <nav
          ref={list}
          aria-label="Servers"
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-3"
          onKeyDown={rowKeys}
          onDragOver={onDragOver}
          onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node) && setOver(null)}
          onDrop={onDrop}
        >
          {groups.length ? null : <p className="px-2 py-1 text-[13px] leading-5 text-muted-foreground">No server matches</p>}
          {groups.map((g) => {
            const id = g.group?.id ?? NO_GROUP;
            const name = g.group?.name ?? "No group";
            const open = isOpen(g);
            const waits = !open && g.servers.some((s) => rowState(live.get(s.id), asks.has(s.id)).mark === "needs-you");
            const line = over?.id === id && over.side !== "in" ? over.side : null;
            return (
              <section key={id} data-group={id} aria-label={name} className="relative not-first:mt-3">
                {line ? <span aria-hidden className={cn("pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-accent", line === "before" ? "-top-[7px]" : "-bottom-[7px]")} /> : null}
                {alone ? null : (
                  <div data-menu-id={`g:${id}`} className="group/row relative flex items-center">
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-expanded={open}
                      draggable={!!g.group && !finding}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData(GROUP_DRAG, id);
                      }}
                      onClick={() => fold(id)}
                      className={cn("h-7 w-full min-w-0 justify-start gap-2 px-2 text-muted-foreground hover:bg-transparent hover:text-foreground aria-expanded:bg-transparent", over?.id === id && over.side === "in" && "bg-foreground/8 text-foreground hover:bg-foreground/8 aria-expanded:bg-foreground/8")}
                    >
                      <span className="grid size-3.5 shrink-0 place-items-center">
                        <ChevronRight aria-hidden className={cn("size-3", DISCLOSURE_CHEVRON, open && "rotate-90")} />
                      </span>
                      <span className="min-w-0 truncate">{name}</span>
                      {waits ? <StatusMark state="waiting" word={false} aria-label="One needs you" className="shrink-0" /> : null}
                      <span className={cn("ms-auto shrink-0 font-normal tabular-nums", yields("row"))}>{g.servers.length}</span>
                    </Button>
                    <span className={cn("absolute end-1", reveal("row", { overlay: true, row: true }))}>
                      <Tip label="More">
                        <Button variant="ghost" size="icon-xs" aria-label={`${name} actions`} className="text-muted-foreground" onClick={(event) => onMore(`g:${id}`, event)}>
                          <MoreHorizontal />
                        </Button>
                      </Tip>
                    </span>
                  </div>
                )}
                {open
                  ? g.servers.map((s) => {
                      const { mark, word } = rowState(live.get(s.id), asks.has(s.id));
                      return (
                        <Row
                          key={s.id}
                          id={s.id}
                          name={s.name}
                          address={s.host}
                          mark={mark}
                          word={word}
                          current={s.id === current}
                          picked={picked.includes(s.id)}
                          find={s.id === lit}
                          stop={s.id === stop}
                          over={over?.id === s.id && over.side !== "in" ? over.side : null}
                          onPress={onPress}
                          onMore={onMore}
                        />
                      );
                    })
                  : null}
              </section>
            );
          })}
        </nav>
      </RowsContextMenu>
    </>
  );
}

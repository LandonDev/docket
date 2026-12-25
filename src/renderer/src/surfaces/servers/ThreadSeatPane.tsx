import { useEffect, type KeyboardEvent, type RefObject } from "react";
import { MessageSquare, MoreHorizontal, Plus, Terminal, X } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { reveal } from "../../components/ui/reveal";
import { useSashKeys } from "../../hooks/useSashKeys";
import { useServers } from "../../lib/servers";
import { newTerminal, openServer } from "../../lib/serverBeside";
import { seatOf, SERVER_DRAG, setSeat, shownServer, SPLIT_START, useServerSeat } from "../../lib/threadServers";
import { useSplit } from "../threads/SplitShell";
import { sayFailed, ServerBody, ServerTools } from "./ThreadServer";

const SPLIT_MIN = 30;
const SPLIT_MAX = 70;

/** The pane of a thread's servers: a tab for each, the one on top, and the sash (ThreadSeat.tsx says when it shows). */
export function ThreadSeatPane({ rootId, ids, narrow, row }: { rootId: string; ids: readonly string[]; narrow: boolean; row: RefObject<HTMLDivElement | null> }) {
  const seat = useServerSeat(rootId);
  const state = useServers((kept) => kept.state);
  const split = useSplit(seat.split, row);
  useEffect(() => {
    if (!split.dragging && Math.round(split.split) !== seatOf(rootId).split) setSeat(rootId, { split: Math.round(split.split) });
  }, [split.dragging, split.split, rootId]);
  const sash = useSashKeys({
    label: "Resize",
    orientation: "vertical",
    value: split.split,
    min: SPLIT_MIN,
    max: SPLIT_MAX,
    getSpan: () => 100,
    onChange: (next) => {
      split.setManual(true);
      split.setSplit(next);
    },
    onReset: () => split.setSplit(SPLIT_START),
  });
  const at = shownServer(ids, seat);
  const nameOf = (id: string): string => state?.servers.find((s) => s.id === id)?.name ?? (state ? "Removed server" : "");
  const pick = (id: string): void => setSeat(rootId, { server: id });
  const close = (closing: readonly string[]): void => {
    const { closed, server } = seatOf(rootId);
    const left = ids.filter((id) => !closing.includes(id));
    setSeat(rootId, { closed: [...new Set([...closed, ...closing])], server: server && left.includes(server) ? server : (left.at(-1) ?? null), over: seat.over && left.length > 0 });
  };
  const others = (state?.servers ?? []).filter((s) => !ids.includes(s.id));
  const keys = (event: KeyboardEvent<HTMLDivElement>): void => {
    const now = ids.indexOf(at ?? "");
    const to = event.key === "ArrowRight" ? now + 1 : event.key === "ArrowLeft" ? now - 1 : event.key === "Home" ? 0 : event.key === "End" ? ids.length - 1 : -1;
    if (to < 0 || to >= ids.length || to === now) return;
    event.preventDefault();
    pick(ids[to]);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  const more: MenuRow[] = [
    { kind: "item", id: "new", label: "New terminal", icon: Plus },
    { kind: "sep" },
    { kind: "item", id: "close", label: "Close", icon: X },
    ...(ids.length > 1 ? ([{ kind: "item", id: "close-all", label: "Close all", icon: X }] satisfies MenuRow[]) : []),
  ];
  if (!at) return null;
  return (
    <>
      <section data-board data-server-pane={rootId} aria-label="Servers" className="flex min-h-0 min-w-0 flex-col bg-background" style={{ flexBasis: narrow ? "100%" : `${String(split.split)}%`, flexGrow: 0, flexShrink: 1 }}>
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-1.5">
          <div className="scrollbar-none flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
            <div role="tablist" aria-label="Servers in this thread" className="flex min-w-0 items-center gap-0.5" onKeyDown={keys}>
              {ids.map((id) => (
                <div key={id} className="group/dock-tab relative flex max-w-48 min-w-16 shrink">
                  <Button
                    role="tab"
                    aria-selected={id === at}
                    tabIndex={id === at ? 0 : -1}
                    variant="ghost"
                    size="sm"
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData(SERVER_DRAG, id);
                      event.dataTransfer.effectAllowed = "copy";
                    }}
                    onClick={() => pick(id)}
                    onAuxClick={(event) => event.button === 1 && close([id])}
                    className="w-full min-w-0 justify-start gap-2 pe-7 font-normal text-muted-foreground aria-selected:bg-muted aria-selected:text-foreground"
                  >
                    <Terminal />
                    <span className="truncate">{nameOf(id)}</span>
                  </Button>
                  <div className={`absolute end-0.5 top-0.5 ${id === at ? "" : reveal("dock-tab", { row: true })}`}>
                    <Tip label="Close">
                      <Button variant="ghost" size="icon-xs" aria-label={`Close ${nameOf(id)}`} tabIndex={id === at ? 0 : -1} className="text-muted-foreground" onClick={() => close([id])}>
                        <X />
                      </Button>
                    </Tip>
                  </div>
                </div>
              ))}
            </div>
            {others.length ? (
              <RowsMenu
                label="Add a server"
                tip={{ label: "Add a server" }}
                rows={others.map((s) => ({ kind: "item", id: s.id, label: s.name, icon: Terminal }))}
                onPick={(id) => {
                  const server = others.find((s) => s.id === id);
                  if (server) void openServer(rootId, server).catch((err: unknown) => sayFailed(`Couldn't open ${server.name}`, err));
                }}
                trigger={
                  <Button variant="ghost" size="icon-sm" aria-label="Add a server" className="shrink-0 text-muted-foreground">
                    <Plus />
                  </Button>
                }
              />
            ) : null}
          </div>
          <ServerTools rootId={rootId} serverId={at} />
          <RowsMenu
            label="More"
            align="end"
            tip={{ label: "More" }}
            rows={more}
            onPick={(id) => {
              if (id === "new") void newTerminal(rootId, at).catch((err: unknown) => sayFailed("Couldn't open a terminal", err));
              else close(id === "close" ? [at] : ids);
            }}
            trigger={
              <Button variant="ghost" size="icon-sm" aria-label="More" className="text-muted-foreground">
                <MoreHorizontal />
              </Button>
            }
          />
          {narrow ? (
            <Tip label="Thread">
              <Button variant="ghost" size="icon-sm" aria-label="Thread" className="text-muted-foreground" onClick={() => setSeat(rootId, { over: false })}>
                <MessageSquare />
              </Button>
            </Tip>
          ) : null}
        </div>
        <ServerBody key={at} rootId={rootId} serverId={at} />
      </section>
      {narrow ? null : (
        <div {...sash} onPointerDown={split.startDrag} className={`relative w-px shrink-0 cursor-col-resize outline-none focus-visible:bg-accent ${split.dragging ? "bg-foreground/12" : "bg-border hover:bg-foreground/7"}`}>
          {/* The hairline is the sash; this widens the grab to 8px. */}
          <span className="absolute inset-y-0 -inset-x-1" />
        </div>
      )}
    </>
  );
}

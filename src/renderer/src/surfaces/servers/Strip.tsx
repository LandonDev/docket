import { useCallback, useEffect, useRef, type KeyboardEvent, type ReactNode, type WheelEvent } from "react";
import type { ServersState } from "@shared/contract-servers";
import { confirmAction } from "../../chrome/confirmQueue";
import { FolderOpen, Key, ListChecks, Terminal, X } from "../../chrome/icons";
import { RowsContextMenu, type MenuRow } from "../../chrome/menuRows";
import { Tip, TruncateTip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { reveal } from "../../components/ui/reveal";
import { OVERFLOW_FADE, useOverflowEdges } from "../../hooks/useOverflowEdges";
import { useSortable } from "../../hooks/useSortable";
import { cn } from "../../lib/cn";
import { mayPopOut } from "../../lib/serverWindows";
import { shortcutFor } from "../../lib/settings";
import { focusedPane, panesOf, type Tab } from "./layout";
import { isBuilt } from "./parts";
import { paneName } from "./parts/Terminals";
import { failed } from "./say";
import { folderOf, page } from "./tabs";

/** The page's open tabs, the look and the presses of the app's own (docs/DESIGN.md "Tabs"). */
const GLYPH = { terminal: Terminal, files: FolderOpen, keys: Key, record: ListChecks } as const;

/** Mouse wheels only emit deltaY; turn it sideways. */
const wheelToX = (event: WheelEvent<HTMLDivElement>): void => {
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
};

export const tabName = (state: ServersState, tab: Tab): string => {
  const server = (id: string): string => state.servers.find((s) => s.id === id)?.name ?? "Server";
  if (tab.kind === "keys") return "Keys";
  if (tab.kind === "record") return tab.serverId ? `Record of ${server(tab.serverId)}` : "Record";
  if (tab.kind === "files") return server(tab.serverId);
  const panes = panesOf(tab);
  return tab.name ?? (panes.length === 1 ? paneName(state, panes[0]!) : [...new Set(panes.map((p) => server(p.serverId)))].join(", "));
};

/** What he can do to a tab of terminals, from its right-click and from its ⋯. */
export function terminalRows(tab: Tab, cast: boolean, own: boolean): MenuRow[] {
  if (tab.kind !== "terminal") return [];
  const panes = panesOf(tab);
  return [
    ...(own ? [{ kind: "item", id: "cast", label: "Type in all at once", checked: cast, ...(panes.length < 2 ? { disabled: true, reason: "Split the tab first" } : {}) } satisfies MenuRow] : []),
    ...(isBuilt("files") && folderOf(focusedPane(tab)) ? [{ kind: "item", id: "files", label: "Files here" } satisfies MenuRow] : []),
    { kind: "item", id: "rename", label: "Rename…" },
    { kind: "sep" },
    { kind: "item", id: "end", label: panes.length > 1 ? "End this terminal…" : "End terminal…", danger: true, disabled: !focusedPane(tab)?.terminalId },
  ];
}
export function pickTerminal(state: ServersState, tab: Tab, pick: string, cast: boolean): void {
  if (pick === "cast") {
    page.activate(tab.id);
    return page.cast(!cast);
  }
  if (pick === "rename") return page.ask({ is: "rename", tabId: tab.id });
  const pane = focusedPane(tab);
  if (pick === "files" && pane) return page.files(pane.serverId, folderOf(pane));
  if (pick !== "end" || !pane) return;
  const row = state.terminals.find((t) => t.id === pane.terminalId);
  if (!row || row.state === "ended") return void page.end(pane.id).catch(failed("Couldn't close it"));
  void confirmAction({ title: `End ${row.title}?`, body: "The shell and what runs in it stop.", action: "End terminal", danger: true, run: () => page.end(pane.id) });
}

export function Strip({ state, tabs, active, cast, onSplitOut, children }: { state: ServersState; tabs: readonly Tab[]; active: string | null; cast: boolean; onSplitOut?: (tabId: string) => void; children?: ReactNode }) {
  const ids = tabs.map((t) => t.id);
  const sortable = useSortable(ids, (order) => page.reorder(order));
  const edges = useOverflowEdges<HTMLDivElement>();
  const list = useRef<HTMLDivElement | null>(null);
  const setList = useCallback(
    (el: HTMLDivElement | null) => {
      list.current = el;
      edges(el);
    },
    [edges],
  );
  useEffect(() => {
    if (active) list.current?.querySelector(`[data-servers-tab="${CSS.escape(active)}"]`)?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [active, tabs.length]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if ((event.target as HTMLElement).closest("[data-tab-close]")) return;
    const at = ids.indexOf(active ?? "");
    const to = event.key === "ArrowRight" ? at + 1 : event.key === "ArrowLeft" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? ids.length - 1 : -1;
    if (to < 0 || to >= ids.length || to === at) return;
    event.preventDefault();
    page.activate(ids[to]!);
    list.current?.querySelector<HTMLElement>(`[data-servers-tab="${CSS.escape(ids[to]!)}"]`)?.focus();
  };
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-1.5">
      <RowsContextMenu
        label="Tab"
        lazyMount
        rowsFor={(id) => {
          const tab = tabs.find((t) => t.id === id);
          if (!tab) return null;
          return [
            ...(tab.kind === "terminal" && mayPopOut() ? ([{ kind: "item", id: "out", label: "Open in a new window" }] satisfies MenuRow[]) : []),
            ...terminalRows(tab, cast && tab.id === active, true),
            { kind: "sep" },
            { kind: "item", id: "close", label: "Close tab", shortcut: shortcutFor("Panes", "Close") },
            { kind: "item", id: "others", label: "Close other tabs", disabled: tabs.length < 2 },
          ];
        }}
        onPick={(pick, id) => {
          const tab = tabs.find((t) => t.id === id);
          if (!tab) return;
          if (pick === "out") return onSplitOut?.(tab.id);
          if (pick === "close") return page.close(tab.id);
          if (pick === "others") return ids.filter((each) => each !== tab.id).forEach(page.close);
          pickTerminal(state, tab, pick, cast && tab.id === active);
        }}
      >
        <div ref={setList} role="tablist" aria-label="Open" className={`scrollbar-none flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overflow-y-hidden overscroll-none ${OVERFLOW_FADE}`} onKeyDown={onKeyDown} onWheel={wheelToX}>
          {tabs.map((tab, index) => {
            const on = tab.id === active;
            const Glyph = GLYPH[tab.kind];
            const name = tabName(state, tab);
            const moving = sortable.draggingId !== null && sortable.toIndex === index && sortable.fromIndex !== null && sortable.toIndex !== sortable.fromIndex;
            return (
              <div
                key={tab.id}
                ref={(el) => sortable.setItemRef(tab.id, el)}
                data-menu-id={tab.id}
                className={cn("group/item relative flex h-7 max-w-56 min-w-16 shrink items-center rounded-md", on ? "bg-muted" : "hover:bg-foreground/5", sortable.draggingId === tab.id && "z-10 opacity-60")}
              >
                {moving ? <span aria-hidden className={cn("pointer-events-none absolute inset-y-1 z-20 w-0.5 rounded-full bg-accent", sortable.toIndex! < sortable.fromIndex! ? "-start-0.5" : "-end-0.5")} /> : null}
                <TruncateTip text={name}>
                  <button
                    type="button"
                    role="tab"
                    data-servers-tab={tab.id}
                    aria-selected={on}
                    aria-label={tab.kind === "files" ? `Files on ${name}` : name}
                    tabIndex={on ? 0 : -1}
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      page.activate(tab.id);
                      sortable.onItemPointerDown(tab.id, event);
                    }}
                    onClick={(event) => event.detail === 0 && page.activate(tab.id)}
                    onAuxClick={(event) => event.button === 1 && page.close(tab.id)}
                    onDoubleClick={() => tab.kind === "terminal" && page.ask({ is: "rename", tabId: tab.id })}
                    className={cn("focus-ring flex h-7 w-full min-w-0 cursor-default touch-none items-center gap-2 rounded-md ps-2.5 pe-7 text-[13px] leading-5", on ? "text-foreground" : "text-muted-foreground")}
                  >
                    <Glyph aria-hidden className="size-3.5 shrink-0" />
                    <span className="min-w-0 truncate">{name}</span>
                  </button>
                </TruncateTip>
                <span className={cn("absolute end-1 flex", !on && reveal("item"))}>
                  <Tip label="Close" shortcut={on ? shortcutFor("Panes", "Close") : undefined}>
                    <Button variant="ghost" size="icon-xs" data-tab-close aria-label={`Close ${name}`} tabIndex={on ? 0 : -1} className="size-5 text-muted-foreground" onClick={() => page.close(tab.id)}>
                      <X />
                    </Button>
                  </Tip>
                </span>
              </div>
            );
          })}
        </div>
      </RowsContextMenu>
      {children}
    </div>
  );
}

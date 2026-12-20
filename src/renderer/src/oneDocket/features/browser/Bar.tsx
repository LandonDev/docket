import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { BrowserPage } from "@server/shared/browserPane";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Tip } from "../../../components/tip";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { ArrowLeft, Globe, Layers, MessageSquare, MoreHorizontal, RefreshCw, X } from "../../../chrome/icons";
import { addressParts } from "./store";

/**
 * The pane's bar, 36px (docs/DESIGN.md "The browser pane"): back, reload (Stop while the page loads), the address (the
 * page's host in foreground, its path muted; a press makes it a field that lists this thread's servers), the page menu
 * when there are several pages, the fold and ⋯, then the one verb: Take over while the agent drives, Hand back while he
 * holds the page; in a row that holds the page alone, the Thread press before it. The load is a 2px line along the
 * bar's foot.
 */
export function Bar({
  page,
  pages,
  servers,
  editing,
  onEdit,
  onNavigate,
  onOpen,
  onPick,
  onFold,
  onClose,
  onDriver,
  narrow = false,
}: {
  page: BrowserPage | null;
  pages: BrowserPage[];
  servers: number[];
  editing: boolean;
  onEdit: (on: boolean) => void;
  onNavigate: (how: "back" | "reload" | "stop") => void;
  onOpen: (port: number, path: string, fresh: boolean) => void;
  onPick: (pageId: string) => void;
  onFold: () => void;
  onClose: () => void;
  onDriver: (driver: "owner" | "agent") => void;
  /** The row holds the page alone: the bar carries the press that brings the thread back, the page folded over it. */
  narrow?: boolean;
}) {
  const loading = page?.state === "loading";
  const owner = page?.driver === "owner";
  const menu: MenuRow[] = [
    ...pages.map((p): MenuRow => ({ kind: "item", id: `page:${p.id}`, label: p.title || addressParts(p.url).host, checked: p.id === page?.id })),
    { kind: "sep" },
    { kind: "item", id: "new", label: "New page", icon: Globe },
  ];
  return (
    <div data-slot="browser-bar" className="relative flex h-9 shrink-0 items-center gap-1 border-b border-border px-1.5">
      <Tip label="Back">
        <Button variant="ghost" size="icon-sm" aria-label="Back" disabled={!page} onClick={() => onNavigate("back")}>
          <ArrowLeft />
        </Button>
      </Tip>
      <Tip label={loading ? "Stop" : "Reload"}>
        <Button variant="ghost" size="icon-sm" aria-label={loading ? "Stop" : "Reload"} disabled={!page} onClick={() => onNavigate(loading ? "stop" : "reload")}>
          {loading ? <X /> : <RefreshCw />}
        </Button>
      </Tip>
      <div className="min-w-0 flex-1">
        {editing || !page ? (
          <AddressField servers={servers} onOpen={(port, path) => onOpen(port, path, !page)} onCancel={() => onEdit(false)} />
        ) : (
          <button
            type="button"
            aria-label="Address"
            onClick={() => onEdit(true)}
            className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-xs hover:bg-muted"
          >
            <Globe className="size-3.5 shrink-0 text-muted-foreground" />
            {/* The path gives way first, and whole before the host loses a letter. */}
            <span className="flex min-w-0">
              <span className="min-w-0 truncate text-foreground">{addressParts(page.url).host}</span>
              <span className="min-w-0 shrink-[999] truncate text-muted-foreground">{addressParts(page.url).path}</span>
            </span>
          </button>
        )}
      </div>
      {pages.length > 1 ? (
        <RowsMenu
          label="Pages"
          tip={{ label: "Pages" }}
          align="end"
          rows={menu}
          onPick={(id) => (id === "new" ? onEdit(true) : onPick(id.slice(5)))}
          trigger={
            <Button variant="ghost" size="sm" aria-label="Pages" className="gap-1 px-1.5 text-xs tabular-nums text-muted-foreground">
              <Layers />
              {pages.length}
            </Button>
          }
        />
      ) : null}
      <RowsMenu
        label="More"
        tip={{ label: "More" }}
        align="end"
        rows={[
          { kind: "item", id: "fold", label: "Fold beside the thread" },
          ...(pages.length <= 1 ? [{ kind: "item" as const, id: "new", label: "New page", icon: Globe }] : []),
          { kind: "sep" },
          { kind: "item", id: "close", label: "Close page", icon: X, disabled: !page },
        ]}
        onPick={(id) => (id === "fold" ? onFold() : id === "new" ? onEdit(true) : onClose())}
        trigger={
          <Button variant="ghost" size="icon-sm" aria-label="More">
            <MoreHorizontal />
          </Button>
        }
      />
      {narrow ? (
        <Tip label="Thread">
          <Button variant="ghost" size="icon-sm" aria-label="Thread" onClick={onFold}>
            <MessageSquare />
          </Button>
        </Tip>
      ) : null}
      {page ? (
        <Button data-browser-verb variant={owner ? "default" : "secondary"} size="xs" onClick={() => onDriver(owner ? "agent" : "owner")}>
          {owner ? "Hand back" : "Take over"}
        </Button>
      ) : null}
      {loading ? (
        <span aria-hidden className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 overflow-hidden">
          <span className="t-load-line block h-full w-2/5 bg-accent" />
        </span>
      ) : null}
    </div>
  );
}

/**
 * The address as a field: empty, it lists this thread's servers, and Return on one opens it; typed, a path or an address
 * on one of them opens as his act. Escape gives the bar back.
 */
function AddressField({ servers, onOpen, onCancel }: { servers: number[]; onOpen: (port: number, path: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const typed = parseAddress(text, servers);
  const list = text ? [] : servers;
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Escape") onCancel();
    else if (e.key === "ArrowDown" && list.length) setAt((i) => Math.min(list.length - 1, i + 1));
    else if (e.key === "ArrowUp" && list.length) setAt((i) => Math.max(0, i - 1));
    else if (e.key === "Enter") {
      if (typed) onOpen(typed.port, typed.path);
      else if (list[at] !== undefined) onOpen(list[at]!, "/");
    } else return;
    e.preventDefault();
  };
  return (
    <div className="relative">
      <Input ref={input} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onBlur={onCancel} placeholder="Address" aria-label="Address" className="h-7 text-xs" />
      {list.length ? (
        <div role="listbox" aria-label="This thread's servers" className="absolute inset-x-0 top-8 z-10 rounded-xl bg-popover p-1 text-popover-foreground shadow-overlay ring-1 ring-border">
          <div className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">This thread's servers</div>
          {list.map((port, i) => (
            <div
              key={port}
              role="option"
              aria-selected={i === at}
              onMouseEnter={() => setAt(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                onOpen(port, "/");
              }}
              className={`flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-xs ${i === at ? "bg-muted" : ""}`}
            >
              <Globe className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="tabular-nums">localhost:{port}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** What he typed, as one of the thread's servers and a path: `localhost:5173/checkout`, `5173/checkout`, `/checkout` (the only server). */
export function parseAddress(text: string, servers: readonly number[]): { port: number; path: string } | null {
  const t = text.trim();
  if (!t) return null;
  if (t.startsWith("/")) return servers.length === 1 ? { port: servers[0]!, path: t } : null;
  const m = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])?:?(\d{2,5})(\/.*)?$/i.exec(t);
  if (!m) return null;
  const port = Number(m[1]);
  return servers.includes(port) ? { port, path: m[2] ?? "/" } : null;
}

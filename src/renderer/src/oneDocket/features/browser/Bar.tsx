import { useEffect, useRef, useState } from "react";
import type { BrowserPage } from "@server/shared/browserPane";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { defineChunk } from "../../../lib/lazyChunk";
import { Tip } from "../../../components/tip";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { ArrowLeft, Globe, Layers, MessageSquare, MoreHorizontal, RefreshCw, X } from "../../../chrome/icons";
import { addressParts } from "./store";

/** The address field and its combobox stay out of One Docket's chunk; the bar warms it as it mounts. */
const addressChunk = defineChunk("browserAddress", () => import("./AddressField"));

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
  const address = page ? addressParts(page.url) : null;
  const button = useRef<HTMLButtonElement>(null);
  // Escape gives the keyboard back to the address it left
  const [refocus, setRefocus] = useState(false);
  useEffect(() => addressChunk.preload(), []);
  useEffect(() => {
    if (!editing && refocus) {
      button.current?.focus();
      setRefocus(false);
    }
  }, [editing, refocus]);
  const owner = page?.driver === "owner";
  const menu: MenuRow[] = [
    ...pages.map((p): MenuRow => ({ kind: "item", id: `page:${p.id}`, label: p.title || addressParts(p.url).host, checked: p.id === page?.id })),
    { kind: "sep" },
    { kind: "item", id: "new", label: "New page", icon: Globe },
  ];
  return (
    <div data-slot="browser-bar" className="relative flex h-9 shrink-0 items-center gap-1 border-b border-border px-1.5">
      <Tip label="Back">
        <Button variant="ghost" size="icon-sm" aria-label="Back" disabled={!page?.canGoBack} onClick={() => onNavigate("back")}>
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
          <AddressSurface
            servers={servers}
            current={address ? `${address.host}${address.path}` : ""}
            onOpen={(port: number, path: string) => onOpen(port, path, !page)}
            onCancel={(how: "escape" | "blur") => {
              if (how === "escape") setRefocus(true);
              onEdit(false);
            }}
          />
        ) : (
          <button
            ref={button}
            type="button"
            onClick={() => onEdit(true)}
            className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-xs hover:bg-muted"
          >
            <Globe className="size-3.5 shrink-0 text-muted-foreground" />
            {/* The path gives way first, and whole before the host loses a letter. */}
            <span className="flex min-w-0">
              <span className="min-w-0 truncate text-foreground">{address?.host}</span>
              <span className="min-w-0 shrink-[999] truncate text-muted-foreground">{address?.path}</span>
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

/** Until the chunk lands (it is warm before a press, all but always): a field of the same box that takes the keys. */
const AddressSurface = addressChunk.surface("AddressField", <Input aria-label="Address" placeholder="Address" className="h-7 rounded-md text-xs" autoFocus />);

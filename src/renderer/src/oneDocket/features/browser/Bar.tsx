import { useEffect, useRef, useState } from "react";
import type { BrowserPage } from "@server/shared/browserPane";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { defineChunk } from "../../../lib/lazyChunk";
import { Tip } from "../../../components/tip";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { ArrowLeft, FolderOpen, Globe, Layers, LockOpen, MessageSquare, MoreHorizontal, PictureInPicture, RefreshCw, Search, X } from "../../../chrome/icons";
import { addressParts } from "./store";

/** The address field and its combobox stay out of One Docket's chunk; the bar warms it as it mounts. */
const addressChunk = defineChunk("browserAddress", () => import("./AddressField"));

/**
 * The pane's bar, 36px (docs/DESIGN.md "The browser pane"): back, reload (Stop while the page loads), the address (the
 * page's host in foreground, its path muted, his search words with the search glyph, the open lock on a plain-http web
 * page; a press makes it a field for any address or words, over this thread's servers), the page menu when there are
 * several pages, ⋯, then the one verb: Take over while the agent drives (the primary when the thread asked for him),
 * Hand back while he holds the page; in a row that holds the page alone, the Thread press before it. The load is a 2px
 * line along the bar's foot.
 */
export function Bar({
  page,
  pages,
  servers,
  editing,
  onEdit,
  onNavigate,
  onGo,
  onReveal,
  onPick,
  onFold,
  onClose,
  onDriver,
  driverBusy = null,
  narrow = false,
}: {
  page: BrowserPage | null;
  pages: BrowserPage[];
  servers: number[];
  editing: boolean;
  onEdit: (on: boolean) => void;
  onNavigate: (how: "back" | "reload" | "stop") => void;
  /** His address or words: the page in view goes there, or a new page opens; the answer is why not, or null. */
  onGo: (text: string, newPage: boolean) => Promise<string | null>;
  /** A file the page saved, shown in its folder. */
  onReveal: (path: string) => void;
  onPick: (pageId: string) => void;
  onFold: () => void;
  onClose: () => void;
  onDriver: (driver: "owner" | "agent") => void;
  /** Active Take over / Hand back transition on this page. */
  driverBusy?: "take" | "back" | null;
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
  // the thread asked for him: Take over is the press it waits on
  const asked = !owner && !!page?.needs;
  // a new page's field starts empty; the page's own starts at its address, or his words
  const [fresh, setFresh] = useState(false);
  const edit = (on: boolean, newPage = false): void => {
    setFresh(on && newPage);
    onEdit(on);
  };
  const saved = (page?.downloads ?? []).filter((d) => d.state === "saved");
  // a web page over plain http: anyone on the way can read and change it
  const insecure = !!page && page.port === null && !!address?.http;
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
            current={!page || fresh || !address ? "" : (address.search ?? (page.port === null ? page.url : `${address.host}${address.path}`))}
            onGo={(text: string) => onGo(text, !page || fresh)}
            onCancel={(how: "escape" | "blur") => {
              if (how === "escape") setRefocus(true);
              edit(false);
            }}
          />
        ) : (
          <button
            ref={button}
            type="button"
            data-browser-address
            onClick={() => edit(true)}
            className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-xs hover:bg-muted"
          >
            {address?.search ? (
              <Search data-browser-search className="size-3.5 shrink-0 text-muted-foreground" />
            ) : insecure ? (
              <Tip label="Not secure">
                <LockOpen data-browser-insecure aria-label="Not secure" className="size-3.5 shrink-0 text-warning" />
              </Tip>
            ) : (
              <Globe className="size-3.5 shrink-0 text-muted-foreground" />
            )}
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
          onPick={(id) => (id === "new" ? edit(true, true) : onPick(id.slice(5)))}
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
          { kind: "item", id: "fold", label: "Fold beside the thread", icon: PictureInPicture },
          ...(pages.length <= 1 ? [{ kind: "item" as const, id: "new", label: "New page", icon: Globe }] : []),
          ...(saved.length
            ? [{ kind: "sep" as const }, { kind: "label" as const, label: "Saved" }, ...saved.map((d) => ({ kind: "item" as const, id: `file:${d.path}`, label: d.name, icon: FolderOpen }))]
            : []),
          { kind: "sep" },
          { kind: "item", id: "close", label: "Close page", icon: X, disabled: !page },
        ]}
        onPick={(id) => (id === "fold" ? onFold() : id === "new" ? edit(true, true) : id.startsWith("file:") ? onReveal(id.slice(5)) : onClose())}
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
        <Button data-browser-verb variant={owner || asked ? "default" : "secondary"} size="xs" disabled={!!driverBusy} onClick={() => onDriver(owner ? "agent" : "owner")}>
          <BusyLabel busy={!!driverBusy} label={owner ? "Hand back" : "Take over"} />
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
const AddressSurface = addressChunk.surface("AddressField", <Input aria-label="Address" placeholder="Search or enter address" className="h-7 rounded-md text-xs" autoFocus />);

/** What the thread asked of him, one line under the bar until he takes the page. */
export function NeedsLine({ needs }: { needs: string }) {
  return (
    <div data-slot="browser-needs" role="status" className="flex h-8 shrink-0 items-center gap-1 border-b border-border px-3 text-xs">
      <span className="shrink-0 text-muted-foreground">The thread asks:</span>
      <span className="min-w-0 truncate text-foreground">{needs}</span>
    </div>
  );
}

/** A page that did not load, in his words, by why (main says the kind), and the one press that can help. */
export function failureWords(page: { url: string; port: number | null; failureKind?: string }): { title: string; line?: string; action?: "again" | "open again" | "outside" } {
  const host = addressParts(page.url).host;
  switch (page.failureKind) {
    case "crashed":
      return { title: "This page stopped", action: "open again" };
    case "refused":
      return { title: `${host} doesn't open here`, line: "Pages can't reach this computer or your network.", ...(page.port === null && /^https?:/i.test(page.url) ? { action: "outside" as const } : {}) };
    case "certificate":
      return { title: `${host} isn't safe to open`, line: "Its certificate is not trusted." };
    case "name":
      return { title: `No site at ${host}`, line: "Check the address.", action: "again" };
    default:
      return { title: `Can't reach ${host}`, line: page.port === null ? "The site did not answer." : "The dev server stopped answering.", action: "again" };
  }
}

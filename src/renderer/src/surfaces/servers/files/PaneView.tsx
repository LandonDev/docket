import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { FileSort } from "@shared/work/files";
import { ArrowDownLong, ArrowUpLong, ChevronLeft, ChevronRight, ClipboardPaste, Copy, FilePlus, FolderOpen, FolderPlus, Lock, MoreHorizontal, Pencil, RefreshCw, Scissors, Search, Terminal, Trash2, Undo2 } from "../../../chrome/icons";
import { VirtualRows } from "../../../chrome/railVirtualRows";
import { RowsContextMenu, RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { Region } from "../../../components/bones";
import { ChoiceCombobox } from "../../../components/choice-combobox";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { copyText } from "../../../lib/clipboard";
import { cn } from "../../../lib/cn";
import { getPathForFile, invoke, open as openDialog } from "../../../lib/native";
import { isWebMode } from "../../../lib/nativeWeb";
import { bareKey, chordKey, keyHint, modOrCtrl } from "../../../lib/keys";
import { IS_MAC } from "../../../lib/platform";
import { terminalFinders } from "../../../lib/serverTerminals";
import { claimFileDrop } from "../../../lib/workSwitch";
import { dropVerb, howOf, onNameOf, setDragLabel, stepHow, whenDragEnds } from "../../../work/files/rowParts";
import { MoveTo } from "../../../work/icons";
import { clips, otherSide, type Computer, type Desk, type Side } from "./desk";
import { dragNow, setDragNow } from "./dragging";
import { endKey, endOf, sameEnd, type End } from "./ends";
import { FileView } from "./FileView";
import { FindInFolder, PathBar } from "./PathBar";
import { joinPath, nameOf, parentOf } from "./paths";
import { rowOf, type Row } from "./rows";
import { COLUMNS, ROW_PX, RowLine, WIDE } from "./RowLine";
import { useStore } from "./store";

export interface PlaceChoice {
  value: string;
  label: string;
  /** as it is said mid-line */
  said: string;
  group: string;
}
/** How long a drag rests on a folder before it opens. */
const SPRING_MS = 900;
/** Letters typed this close together are one name. */
const LETTERS_MS = 700;
/** He has stopped typing: a look goes through every folder under this one. */
const LOOK_MS = 250;

const SAMPLE: readonly Row[] = ["releases", "shared", "config", "docker-compose.yml", "nginx.conf", "server.js", "package.json", "deploy.sh", "access.log"].map((name, i) =>
  rowOf({ name, kind: i < 3 ? "folder" : "file", leadsTo: null, size: 2048 * (i + 1), modifiedAt: 1_798_000_000_000, mode: 0o644, owner: null, group: null }),
);
const never = (): void => undefined;
const scrollTo = (el: HTMLElement, top: number): void => void (el.scrollTop = top);

/** One side: where it is, and its folder. Its keys and drags are heard by the list, never by a row. */
export function PaneView({ desk, side, places, here, onTerminal }: { desk: Desk; side: Side; places: readonly PlaceChoice[]; /** the computer this window runs on */ here: Computer | undefined; onTerminal?(serverId: string, folder: string): void }) {
  const pane = desk.pane(side);
  const now = useStore(pane);
  const facing = useStore(desk.pane(otherSide(side)));
  const { two, undo, active } = useStore(desk);
  const { held } = useStore(clips);
  const { end, folder, rows, waiting, filling, fault, sort, hidden, picked, naming, reveal, search, open } = now;
  const list = useRef<HTMLDivElement>(null);
  const findField = useRef<HTMLInputElement>(null);
  const look = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** what stands in the find field; the pane takes it once he pauses */
  const [sought, setSought] = useState(() => pane.now.search?.text ?? "");
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  // the box of the folder he leaves goes after the next one has come: it takes only itself away
  const takeScroller = useCallback((el: HTMLDivElement | null) => {
    setScroller(el);
    return () => setScroller((now) => (now === el ? null : now));
  }, []);
  const [typing, setTyping] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const letters = useRef({ text: "", at: 0 });
  const spring = useRef<{ folder: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const slow = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ids = useId();
  const other = two ? desk.pane(otherSide(side)) : null;
  const server = end.at === "server" ? end.serverId : null;
  const nameAt = (at: End): string => places.find((p) => p.value === endKey(at))?.said ?? "";
  const name = nameAt(end);
  const rights = end.at === "server";
  const finds = !!pane.files?.find && !open;


  const focus = (): void => list.current?.focus({ preventScroll: true });
  const openFind = useCallback((): void => {
    if (pane.now.search) return findField.current?.select();
    setSought("");
    void pane.seek("");
  }, [pane]);
  const find = (text: string): void => {
    setSought(text);
    if (look.current) clearTimeout(look.current);
    look.current = setTimeout(() => void pane.seek(text), text.trim() ? LOOK_MS : 0);
  };
  const endFind = (): void => {
    if (look.current) clearTimeout(look.current);
    pane.endSeek();
    queueMicrotask(focus);
  };
  // the app's Find goes to the side he is on
  useEffect(() => (finds && (active === side || !two) ? terminalFinders.add(desk.seat, openFind) : undefined), [finds, active, side, two, desk, openFind]);
  // a pane he goes into takes the keys once its rows are there
  useEffect(() => {
    if (!waiting && !open && desk.now.active === side && (document.activeElement === document.body || document.activeElement === null)) list.current?.focus({ preventScroll: true });
  }, [waiting, open, desk, side]);
  useLayoutEffect(() => {
    if (!scroller || !reveal) return;
    const top = reveal.index * ROW_PX;
    if (top < scroller.scrollTop) scrollTo(scroller, top);
    else if (top + ROW_PX + 8 > scroller.scrollTop + scroller.clientHeight) scrollTo(scroller, top + ROW_PX + 8 - scroller.clientHeight);
  }, [scroller, reveal]);
  useEffect(() => () => [slow, look].forEach((t) => t.current && clearTimeout(t.current)), []);

  const act = (id: string): void => {
    const row = pane.chosen[0];
    if (id === "open" && row) void desk.open(pane, row);
    else if (id === "send") send();
    else if (id === "save") void saveHere();
    else if (id === "cut" || id === "copy") desk.copy(pane, id === "cut", (text) => void copyText(text));
    else if (id === "paste") void navigator.clipboard.readText().then((text) => desk.paste(pane, text), () => desk.paste(pane, null));
    else if (id === "rename" && row && !search) pane.set({ naming: row.name });
    else if (id === "rights") desk.askRights(side);
    else if (id === "path") void copyText((pane.chosen.length ? pane.chosen.map((r) => joinPath(folder, r.name)) : [folder]).join("\n"));
    else if (id === "terminal" && server) onTerminal?.(server, pane.chosen.length === 1 && row?.folder ? joinPath(folder, row.name) : folder);
    else if (id === "delete") void desk.remove(pane);
    else if (id === "folder") void desk.make(pane, "folder");
    else if (id === "file") void desk.make(pane, "text");
    else if (id === "refresh") void pane.refresh();
    else if (id === "hidden") pane.showHidden(!hidden);
    else if (id === "undo") void desk.undo();
    else if (id === "find") openFind();
    else if (id === "go") setTyping(folder);
    else if (id === "two") desk.setTwo(!two);
  };
  const send = (): void => {
    if (!other?.files || !pane.files || !pane.chosen.length || other.now.fault) return;
    void desk.carry(pane.files, pane.chosen.map((r) => joinPath(folder, r.name)), other.files, other.now.folder, "copy");
  };
  const saveHere = async (): Promise<void> => {
    const from = pane.chosen.map((r) => joinPath(folder, r.name));
    if (!here || !pane.files || !from.length) return;
    const to = await openDialog({ directory: true, title: `Copy to ${here.files.name}` }).catch(() => null);
    if (typeof to === "string") void desk.carry(pane.files, from, here.files, to.replaceAll("\\", "/"), "copy");
  };

  const windows = !!server && /^\/[A-Za-z]:/.test(folder);
  const terminalRow: MenuRow[] = server && onTerminal ? [{ kind: "item", id: "terminal", label: "Open a terminal here", icon: Terminal, ...(windows ? { disabled: true, reason: "A Windows server's terminal starts in the login's home" } : {}) }] : [];
  const pasteRow: MenuRow = { kind: "item", id: "paste", label: "Paste", icon: ClipboardPaste, shortcut: keyHint("mod+V"), disabled: !held };
  const emptyRows = (): MenuRow[] => [
    { kind: "item", id: "folder", label: "New folder", icon: FolderPlus, shortcut: keyHint("mod+shift+N") },
    { kind: "item", id: "file", label: "New text file", icon: FilePlus },
    pasteRow,
    { kind: "sep" },
    { kind: "item", id: "path", label: "Copy path", icon: Copy },
    ...terminalRow,
    { kind: "item", id: "refresh", label: "Refresh", icon: RefreshCw, shortcut: keyHint("F5") },
  ];
  const rowsFor = (id: string | null): MenuRow[] => {
    if (id === null) return emptyRows();
    // a right-click on a row that is not picked is about that row
    const chosen = picked.keys.has(id) ? pane.chosen : rows.filter((r) => r.name === id);
    const one = chosen.length === 1 ? chosen[0]! : null;
    return [
      ...(one ? [{ kind: "item", id: "open", label: "Open", icon: one.folder ? FolderOpen : undefined, shortcut: keyHint("enter") } as MenuRow] : []),
      ...(other ? [{ kind: "item", id: "send", label: `Copy to ${sameEnd(facing.end, end) ? `“${nameOf(facing.folder)}”` : nameAt(facing.end)}`, icon: MoveTo, shortcut: keyHint("mod+enter"), disabled: !!facing.fault } as MenuRow] : []),
      ...(here && server ? [{ kind: "item", id: "save", label: `Copy to a folder on ${here.files.name}…` } as MenuRow] : []),
      { kind: "sep" },
      { kind: "item", id: "cut", label: "Cut", icon: Scissors, shortcut: keyHint("mod+X") },
      { kind: "item", id: "copy", label: "Copy", icon: Copy, shortcut: keyHint("mod+C") },
      pasteRow,
      { kind: "sep" },
      ...(one && !search ? [{ kind: "item", id: "rename", label: "Rename", icon: Pencil, shortcut: keyHint("F2") } as MenuRow] : []),
      ...(pane.files?.change ? [{ kind: "item", id: "rights", label: "Permissions…", icon: Lock } as MenuRow] : []),
      { kind: "item", id: "path", label: one ? "Copy path" : "Copy paths" },
      ...(one?.folder ? terminalRow : []),
      { kind: "sep" },
      { kind: "item", id: "delete", label: "Delete…", icon: Trash2, danger: true, shortcut: IS_MAC ? keyHint("mod+delete") : "Del" },
    ];
  };
  const moreRows = (): MenuRow[] => [
    { kind: "item", id: "file", label: "New text file", icon: FilePlus },
    ...(undo ? [{ kind: "item", id: "undo", label: undo, icon: Undo2, shortcut: keyHint("mod+Z") } as MenuRow] : []),
    { kind: "sep" },
    ...(finds ? [{ kind: "item", id: "find", label: "Find in this folder…", icon: Search, shortcut: keyHint("mod+F") } as MenuRow] : []),
    { kind: "item", id: "go", label: "Go to a path…", shortcut: keyHint("mod+L") },
    { kind: "item", id: "path", label: "Copy path" },
    ...terminalRow,
    { kind: "item", id: "refresh", label: "Refresh", shortcut: keyHint("F5") },
    { kind: "sep" },
    { kind: "item", id: "hidden", label: "Hidden files", checked: hidden, shortcut: keyHint("mod+shift+.") },
    { kind: "item", id: "two", label: "Two sides", checked: two },
  ];

  // ── keys ─────────────────────────────────────────────────────────────

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const { key } = event;
    const take = (run: () => void): void => {
      event.preventDefault();
      event.stopPropagation();
      run();
    };
    const mod = modOrCtrl(event) && !event.altKey;
    const at = pane.cursor;
    const low = key.toLowerCase();
    if (mod && !event.shiftKey) {
      if (key === "ArrowUp") return take(() => pane.up());
      if (key === "ArrowDown") return take(() => act("open"));
      if (key === "[") return take(() => pane.step("back"));
      if (key === "]") return take(() => pane.step("forward"));
      if (low === "a") return take(() => pane.pickAll());
      if (low === "f" && finds) return take(openFind);
      if (low === "l") return take(() => setTyping(folder));
      if (low === "z") return take(() => act("undo"));
      if (key === "Enter") return take(send);
      if (key === "Backspace" && pane.chosen.length) return take(() => act("delete"));
    }
    if (mod && event.shiftKey) {
      if (low === "n") return take(() => act("folder"));
      if (low === "g") return take(() => setTyping(folder));
      if (event.code === "Period") return take(() => act("hidden"));
    }
    if (event.altKey && !IS_MAC && (key === "ArrowLeft" || key === "ArrowRight")) return take(() => pane.step(key === "ArrowLeft" ? "back" : "forward"));
    if (chordKey(event)) return;
    const page = Math.max(1, Math.floor((scroller?.clientHeight ?? ROW_PX) / ROW_PX) - 1);
    const step: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at < 0 ? rows.length - 1 : at - 1, Home: 0, End: rows.length - 1, PageDown: at + page, PageUp: at - page };
    if (key in step) return take(() => pane.moveTo(step[key]!, stepHow(event)));
    if (key === "F5") return take(() => act("refresh"));
    if (!bareKey(event) && key.length > 1) return;
    if (key === "Enter") return take(() => act("open"));
    if (key === "F2") return take(() => act("rename"));
    if (key === "Delete" && !IS_MAC) return take(() => act("delete"));
    if (key === "Backspace" && !IS_MAC) return take(() => pane.up());
    if (key === "Escape" && picked.keys.size) return take(() => pane.pick(null));
    if (key === "Escape" && search) return take(endFind);
    // Tab leaves for the header; the arrows across go between the two lists
    if ((key === "ArrowLeft" || key === "ArrowRight") && two && (key === "ArrowRight") === (side === "left"))
      return take(() => {
        desk.activate(otherSide(side));
        document.querySelector<HTMLElement>(`[data-servers-list="${desk.seat}:${otherSide(side)}"]`)?.focus();
      });
    if (key === "/" || key === "~") return take(() => setTyping(key));
    if (key.length === 1 && key !== " ") {
      const held = letters.current;
      const text = Date.now() - held.at < LETTERS_MS ? held.text + key : key;
      letters.current = { text, at: Date.now() };
      take(() => pane.find(text));
    }
  };

  // ── the pointer ──────────────────────────────────────────────────────

  const rowAt = (event: { target: EventTarget }): Row | null => {
    const at = (event.target as HTMLElement).closest<HTMLElement>("[data-row]")?.dataset.row;
    return at === undefined ? null : (rows[Number(at)] ?? null);
  };
  const onClick = (event: MouseEvent): void => {
    if ((event.target as HTMLElement).closest("input")) return;
    const row = rowAt(event);
    if (slow.current) clearTimeout(slow.current);
    const how = howOf(event);
    // a second, slow press on the name of the one picked row renames it
    if (row && !search && how === "one" && event.detail === 1 && onNameOf(event) && picked.keys.size === 1 && picked.keys.has(row.name)) slow.current = setTimeout(() => pane.set({ naming: row.name }), 500);
    if (row || how === "one") pane.pick(row?.name ?? null, how);
    focus();
  };

  const target = (event: DragEvent, row: Row | null): { folder: string; verb: "copy" | "move"; words: string } | null => {
    const to = pane.files;
    if (!to || fault) return null;
    const into = row?.folder ? joinPath(folder, row.name) : folder;
    const drag = dragNow();
    if (!drag) return event.dataTransfer.types.includes("Files") && here ? { folder: into, verb: "copy", words: `Copy to ${nameOf(into)}` } : null;
    const same = sameEnd(drag.files.end, to.end);
    const verb = dropVerb(event, same);
    // onto itself, or where it lies already
    if (same && (drag.from.includes(into) || (verb === "move" && drag.from.every((f) => parentOf(f) === into)))) return null;
    const what = drag.from.length === 1 ? nameOf(drag.from[0]!) : `${drag.from.length} items`;
    return { folder: into, verb: same ? verb : "copy", words: `${same && verb === "move" ? "Move" : "Copy"} ${what} to ${nameOf(into)}` };
  };
  const unspring = (): void => {
    if (spring.current) clearTimeout(spring.current.timer);
    spring.current = null;
  };
  const clearDrag = (): void => {
    unspring();
    setOver(null);
    setDragLabel(null);
  };
  const onDragStart = (event: DragEvent): void => {
    const row = rowAt(event);
    if (!row || !pane.files) return;
    if (!picked.keys.has(row.name)) pane.pick(row.name);
    const from = (picked.keys.has(row.name) ? pane.chosen : [row]).map((r) => joinPath(folder, r.name));
    setDragNow({ desk, files: pane.files, from });
    const gone = (): void => whenDragEnds(() => (setDragNow(null), setDragLabel(null)));
    // things of this computer go with the system's own drag, so the desktop and other apps take them too
    if (here && sameEnd(here.files.end, end)) {
      event.preventDefault();
      void invoke("drag_files_out", { paths: from }).then(gone, gone);
      return;
    }
    event.dataTransfer.effectAllowed = "copyMove";
    event.dataTransfer.setData("text/plain", from.join("\n"));
    gone();
  };
  const onDragOver = (event: DragEvent, onto?: Row | null): void => {
    const row = onto === undefined ? rowAt(event) : onto;
    const to = target(event, row);
    if (!to) {
      if (over !== null) clearDrag();
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = to.verb;
    const key = row?.folder ? row.name : "";
    if (over !== key) setOver(key);
    setDragLabel({ text: to.words, x: event.clientX, y: event.clientY });
    if (!row?.folder) unspring();
    else if (spring.current?.folder !== to.folder) {
      unspring();
      spring.current = { folder: to.folder, timer: setTimeout(() => (clearDrag(), void pane.go(to.folder)), SPRING_MS) };
    }
  };
  const drop = (event: DragEvent, to: ReturnType<typeof target>): void => {
    clearDrag();
    if (!to || !pane.files) return;
    event.preventDefault();
    const drag = dragNow();
    if (drag) {
      setDragNow(null);
      return void desk.carry(drag.files, drag.from, pane.files, to.folder, to.verb);
    }
    claimFileDrop(event.nativeEvent);
    desk.bring([...event.dataTransfer.files].map((f) => (isWebMode() ? "" : getPathForFile(f).replaceAll("\\", "/"))), pane.files, to.folder);
  };
  /** A folder on the way to this one takes a drop too. */
  const dropAt = (at: string): Record<string, unknown> => {
    const to = (event: DragEvent): ReturnType<typeof target> => {
      const drag = dragNow();
      if (!drag || !pane.files || at === folder) return null;
      const same = sameEnd(drag.files.end, pane.files.end);
      const verb = same ? dropVerb(event, true) : "copy";
      return { folder: at, verb, words: `${verb === "move" ? "Move" : "Copy"} to ${nameOf(at)}` };
    };
    return {
      onDragOver: (event: DragEvent) => {
        const how = to(event);
        if (!how) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = how.verb;
        setDragLabel({ text: how.words, x: event.clientX, y: event.clientY });
      },
      onDragLeave: () => setDragLabel(null),
      onDrop: (event: DragEvent) => drop(event, to(event)),
    };
  };

  const onNamed = useCallback(
    (next: string | null): void => {
      const row = pane.now.rows.find((r) => r.name === pane.now.naming);
      if (row) void desk.rename(pane, row, next);
      else pane.set({ naming: null });
      queueMicrotask(() => document.querySelector<HTMLElement>(`[data-servers-list="${desk.seat}:${side}"]`)?.focus());
    },
    [desk, pane, side],
  );
  const line = (index: number): ReactNode => {
    const row = rows[index]!;
    return <RowLine row={row} id={`${ids}-${index}`} index={index} on={picked.keys.has(row.name)} over={over === row.name} rights={rights} naming={naming === row.name} onNamed={onNamed} />;
  };
  const bones = useMemo(
    () => (
      <div className="flex flex-col p-1">
        {SAMPLE.map((row, i) => (
          <RowLine key={row.name} row={row} id={`${ids}-bone-${i}`} index={i} on={false} over={false} rights={rights} naming={false} onNamed={never} />
        ))}
      </div>
    ),
    [ids, rights],
  );

  if (open)
    return (
      <Frame name={name} side={side} desk={desk}>
        <FileView open={open} onBack={() => void desk.close(pane)} />
      </Frame>
    );
  return (
    <Frame name={name} side={side} desk={desk}>
      <header className="flex h-10 shrink-0 items-center gap-1 px-1.5">
        <ChoiceCombobox label="Place" size="sm" value={endKey(end)} onChange={(key) => { const to = endOf(key); if (to) void pane.to(to); }} options={places as PlaceChoice[]} className="w-32 shrink-0 @lg/pane:w-40" />
        <span className="flex shrink-0 items-center">
          <Tip label="Back" shortcut={keyHint("mod+[")}>
            <Button variant="ghost" size="icon-xs" aria-label="Back" disabled={!now.back.length} className="text-muted-foreground" onClick={() => pane.step("back")}>
              <ChevronLeft />
            </Button>
          </Tip>
          <Tip label="Forward" shortcut={keyHint("mod+]")}>
            <Button variant="ghost" size="icon-xs" aria-label="Forward" disabled={!now.forward.length} className="text-muted-foreground" onClick={() => pane.step("forward")}>
              <ChevronRight />
            </Button>
          </Tip>
        </span>
        {search ? (
          <FindInFolder field={findField} folder={folder} text={sought} busy={filling} onText={find} onEnd={endFind} onDown={() => (focus(), pane.moveTo(0, "one"))} />
        ) : (
          <PathBar
            folder={folder}
            typing={typing}
            onGo={(to) => void pane.go(to)}
            onType={setTyping}
            onTyped={(path) => {
              setTyping(null);
              if (path !== null) void pane.type(path);
              queueMicrotask(focus);
            }}
            onDropAt={dropAt}
          />
        )}
        {finds && !search ? (
          <Tip label="Find" shortcut={keyHint("mod+F")}>
            <Button variant="ghost" size="icon-sm" aria-label="Find in this folder" className="hidden text-muted-foreground @lg/pane:inline-flex" onClick={openFind}>
              <Search />
            </Button>
          </Tip>
        ) : null}
        <Tip label="New folder" shortcut={keyHint("mod+shift+N")}>
          <Button variant="ghost" size="icon-sm" aria-label="New folder" className="text-muted-foreground" onClick={() => act("folder")}>
            <FolderPlus />
          </Button>
        </Tip>
        <RowsMenu
          label={`More for ${name}`}
          rows={moreRows}
          onPick={act}
          align="end"
          tip={{ label: "More" }}
          trigger={
            <Button variant="ghost" size="icon-sm" aria-label="More" className="text-muted-foreground">
              <MoreHorizontal />
            </Button>
          }
        />
      </header>
      <div className={cn(COLUMNS, rights && WIDE, "h-7 shrink-0 border-b border-border px-3 text-xs font-medium text-muted-foreground")}>
        <Head by="name" sort={sort} onSort={(by) => pane.sortBy(by)} className="ps-6">
          Name
        </Head>
        {rights ? <span className="hidden @2xl/pane:block">Rights</span> : null}
        <Head by="size" sort={sort} onSort={(by) => pane.sortBy(by)} className="justify-end">
          Size
        </Head>
        <Head by="changed" sort={sort} onSort={(by) => pane.sortBy(by)} className="hidden justify-end @sm/pane:flex">
          Changed
        </Head>
      </div>
      <RowsContextMenu lazyMount label={`Files on ${name}`} rowsFor={rowsFor} onPick={act} onOpenChange={(opened, id) => { if (opened && id !== null && !picked.keys.has(id)) pane.pick(id); if (opened && id === null) pane.pick(null); }}>
        <div
          ref={list}
          role="listbox"
          aria-label={`${name}, ${folder}`}
          aria-multiselectable
          aria-busy={waiting || filling || undefined}
          aria-activedescendant={pane.cursor >= 0 ? `${ids}-${pane.cursor}` : undefined}
          tabIndex={0}
          data-servers-list={`${desk.seat}:${side}`}
          data-own-keys="BracketLeft BracketRight shift+KeyN"
          className={cn("focus-ring relative flex min-h-0 flex-1 flex-col transition-[background-color] duration-(--dur-fast)", over === "" && "bg-accent/8")}
          onKeyDown={onKeyDown}
          onClick={onClick}
          onDoubleClick={(event) => {
            if (slow.current) clearTimeout(slow.current);
            const row = rowAt(event);
            if (row && !(event.target as HTMLElement).closest("input")) void desk.open(pane, row);
          }}
          onDragStart={onDragStart}
          onDragOver={(event) => onDragOver(event)}
          onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && clearDrag()}
          onDrop={(event) => drop(event, target(event, rowAt(event)))}
          onCopy={(event) => desk.copy(pane, false, (text) => event.clipboardData.setData("text/plain", text)) && event.preventDefault()}
          onCut={(event) => desk.copy(pane, true, (text) => event.clipboardData.setData("text/plain", text)) && event.preventDefault()}
          onPaste={(event) => {
            if ((event.target as HTMLElement).closest("input")) return;
            const files = [...event.clipboardData.files];
            if (files.length && pane.files) {
              event.preventDefault();
              return desk.bring(files.map((f) => (isWebMode() ? "" : getPathForFile(f).replaceAll("\\", "/"))), pane.files, folder);
            }
            if (desk.paste(pane, event.clipboardData.getData("text/plain"))) event.preventDefault();
          }}
        >
          <Region loading={waiting && !fault} fill label="Loading the folder" id={`servers-files:${endKey(end)}`} bones={bones}>
            {fault && !rows.length ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>{fault.code === "no-file" ? "This folder is not there" : "Could not open this folder"}</EmptyTitle>
                  <EmptyDescription>{fault.words}</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button size="sm" variant="secondary" onClick={() => void pane.load(folder)}>
                    Try again
                  </Button>
                </EmptyContent>
              </Empty>
            ) : !rows.length && !filling ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>{pane.empty ? (search?.text.trim() ? `Nothing named “${search.text.trim()}” here` : "Empty folder") : "Only hidden files"}</EmptyTitle>
                </EmptyHeader>
              </Empty>
            ) : (
              <div ref={takeScroller} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-1">
                <VirtualRows count={rows.length} scroller={scroller} scrollMargin={4} estimateSize={rowPx} getItemKey={(i) => rows[i]?.name ?? String(i)} render={line} reveal={null} gap={0} />
              </div>
            )}
          </Region>
        </div>
      </RowsContextMenu>
      {search?.more && !filling ? <p className="shrink-0 border-t border-border px-3 py-1.5 text-xs text-muted-foreground">There are more. Type more of the name.</p> : null}
      {fault && rows.length ? (
        <p role="alert" className="shrink-0 border-t border-border px-3 py-1.5 text-xs text-destructive">
          {fault.words}
        </p>
      ) : null}
    </Frame>
  );
}
const rowPx = (): number => ROW_PX;

function Frame({ name, side, desk, children }: { name: string; side: Side; desk: Desk; children: ReactNode }) {
  return (
    <section aria-label={name} data-servers-pane={side} className="@container/pane flex min-h-0 min-w-0 flex-1 basis-0 flex-col" onPointerDownCapture={() => desk.activate(side)} onFocusCapture={() => desk.activate(side)}>
      {children}
    </section>
  );
}

/** A column's name, pressed to sort by it. */
function Head({ by, sort, onSort, className, children }: { by: FileSort["by"]; sort: FileSort; onSort(by: FileSort["by"]): void; className?: string; children: string }) {
  const on = sort.by === by;
  const Arrow = sort.dir === "asc" ? ArrowUpLong : ArrowDownLong;
  return (
    <button type="button" aria-label={`Sort by ${children.toLowerCase()}`} aria-pressed={on} className={cn("focus-ring flex h-full min-w-0 items-center gap-1 rounded-sm transition-colors duration-(--dur-hover) hover:text-foreground", on && "text-foreground", className)} onClick={() => onSort(by)}>
      {children}
      {on ? <Arrow aria-hidden className="size-3 shrink-0" /> : null}
    </button>
  );
}

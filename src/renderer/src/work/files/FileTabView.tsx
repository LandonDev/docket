import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { confirmAction, confirmChoice } from "../../chrome/ConfirmDialog";
import type { CopyBack, FileCrumb, FilePage, FileTab } from "@shared/contract-work-files";
import type { OfficeLiveOf } from "@shared/contract-work-office";
import { filesPaneOf, type CanvasItem, type CanvasKind, type ContextChip } from "@shared/work";
import { kindOfEntry } from "@shared/work/files";
import { templateFormOf } from "@shared/work/templates";
import { Maximize2, Minimize2, MoreHorizontal, X } from "../../chrome/icons";
import { RowsMenu, tidy, type MenuRow } from "../../chrome/menuRows";
import { Tip, TruncateTip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { Progress } from "../../components/ui/progress";
import { loadToast } from "../../components/ui/toaster";
import { ItemBeside } from "../../lib/threads/itemBeside";
import { registry } from "../../lib/connection";
import { nameInLine } from "../../lib/hostWords";
import { useLinkMay } from "../../lib/linkMay";
import { shortcutFor } from "../../lib/settings";
import { shell as appShell } from "../../stores/shell";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { CanvasPane, useKindModule } from "../canvas/CanvasPane";
import { CANVAS, kindDefOf } from "../canvas/registry";
import { keepState, openItem, useKeptState } from "../canvas/store";
import { sayError, useFrame } from "../canvas/frame";
import { PAUSE_MS } from "../canvas/calm";
import { useLast, useSaving, useSince, useStage } from "../canvas/useCalm";
import { ItemSkeleton } from "../canvas/ItemBones";
import type { CanvasKindDef, CanvasSelection, SavedAction, SavedLine } from "../canvas/kind";
import { keepItem } from "../canvas/fetched";
import { flushedItem } from "../canvas/flush";
import { liveLayer, STAGE_SHARE, useLiveState } from "../office/live/layer";
import { LiveBody } from "../office/live/LiveBody";
import { LiveCover } from "../office/live/cover";
import { leaveForSwitch } from "../office/live/leave";
import { LiveControl, useLiveOf, type LiveDesktop } from "../office/live/LiveControl";
import { appOfName, liveLine, liveSourceOf, offersLive, switchTo, type LiveSetAnswer } from "../office/live/liveSwitch";
import { Ask, History } from "../icons";
import { saveAsTemplate, workTemplatePort } from "../templates/open";
import { KindGlyph } from "./KindGlyph";
import { Dock, DockSash } from "./Dock";
import type { DockThread } from "./dockThread";
import { dockShape, EXPORT_AS, exportAsRow, shownName, type ActRow, type EntryAct } from "./model";
import type { ExportFormat } from "@shared/work/exportFormats";
import { saveWordFile, saveWordNow, saveWordReviewed, sendCopyBack, setWordAuto, useDock, useDockWidth, wordTheirs } from "./store";
import { changedHints, saveAsWord, saveForLive, serviceOf, wordLine, wordName, wordPress, wordWaitsWords, type WordSave } from "./wordSave";
import { wordDefault } from "./wordDefault";
import { importLosses } from "../formats/importOnce";
import { askWithin } from "../formats/command";
import { canvasFlushPort } from "../../lib/canvasFlushPort";
import { saveKeyPort } from "../../lib/saveKey";
import { NameField, useSideOver } from "./rowParts";
import { Trail } from "./Page";
import { useEscapeOver } from "./escapeOver";
import { cloudLine, cloudOfBack, copyBackDue, copyLine, isCopyBack, newestBack, offlineNamed, staysLine, type CopyAsk, type HeaderLine } from "./fileText";
import { drawnAt, FolderLink, LINK_ROOM, SaveActions, SaveLine, tuckedAction, tuckedRows } from "./SaveLine";
import { SidePane, SideSash, sideWidth } from "./SideFile";
import { dropsOf, openSaveAs } from "./saveAsPort";
import { useWorkspaceOf } from "./workspaceOf";

// What changed in a Word file where it lies: a dialog he opens from the changed line, loaded when he does.
const WordChanges = lazy(() => import("./WordChanges"));

/**
 * A file open as itself in a Files tab (docs/DESIGN.md "The Files place"): its own header, then its kind's bar and
 * body exactly as beside a thread. The header is two lines at the left (the kind's glyph in its tint and the name;
 * under it where the file is kept, or whose copy this is) and, at the right, the file's menu and Ask. The thread
 * is never the first thing he sees, and opening a file makes none: Ask docks a chat at the file's right
 * (Dock.tsx), the thread that holds this file or a draft that becomes one only when he sends. Open to the Side puts
 * a second file at the right of the tab's own (SideFile.tsx), between the file and the dock.
 */

/** What can be done to a file from its own tab: its row's verbs, asked of the file's own host. */
export interface FileManage {
  rows: readonly ActRow[];
  run(act: EntryAct): void;
  rename(name: string): void;
  /** its bytes to this computer; absent where they cannot be read from here */
  download?(): void;
}

/** Where a copy's file lies, as its line says it. */
export interface CopyWords {
  /** the computer, as he names it: "MacBook", "the Windows VM" */
  host: string;
  /** opens the file itself on that computer; absent where it cannot be asked */
  openThere?(): void;
  /** a copy that saves back (`tab.back`): send it to its file, read the file into it again, keep his beside the file */
  send?(): Promise<unknown>;
  reload?(): Promise<void>;
  keepBoth?(): Promise<void>;
}

/** The workspace's computer as a line names it mid-sentence ("the box"); none where this window has no name for it. */
const hostInLine = (environmentId: string): string | undefined => {
  const name = registry.environment(environmentId)?.name;
  return name ? nameInLine(name) : undefined;
};

/**
 * The header's line for a copy that saves back: the words `copyLine` writes, with the presses its state needs (at
 * most two): Reload and Keep Both over a file that changed there, Keep Both over one that went, Retry where its
 * computer did not answer or refused. Reload drops what was not sent, so it asks first.
 */
function savingCopyLine(kind: SavedLine | null, tab: FileTab, back: CopyBack, copy: CopyWords, ask: CopyAsk, reloaded: () => void, send: () => Promise<void>): HeaderLine {
  const line = copyLine(kind, back, copy.host, Date.now(), ask);
  if (line.words === undefined) return line;
  const retry = copy.send ? [{ id: "retry", label: "Retry", run: send }] : [];
  if (ask.failed && back.is === "ok") return { ...line, actions: retry };
  const keep = copy.keepBoth ? [{ id: "keep", label: "Keep Both", run: copy.keepBoth }] : [];
  const reload = copy.reload
    ? [
        {
          id: "reload",
          label: "Reload",
          run: async () => {
            if (!(await confirmAction({ title: `Reload ${tab.name}?`, body: `Your changes that have not reached ${copy.host} are dropped.`, action: "Reload", danger: true }))) return;
            await copy.reload!();
            reloaded();
          },
        },
      ]
    : [];
  switch (back.is) {
    case "changed":
      return { ...line, actions: [...reload, ...keep] };
    case "gone":
      return { ...line, actions: keep };
    case "away":
    case "refused":
      return { ...line, actions: retry };
    default:
      return line;
  }
}

/**
 * The frame's own save line, for an item whose kind says nothing of saving: a copy of a file on another computer
 * (its changes stay here, and the file itself opens there) and a mail's file (read only until he keeps it). A copy
 * whose edits go nowhere (`stays`: a .doc, .rtf or .odt, or a file its computer named no version of) says so, with
 * Save As… where its kind has one (docs/DESIGN.md "A document opened as a copy").
 */
function frameLine(copy: CopyWords | null, item: CanvasItem | null, env: string, stays?: { saveAs?: () => void }): HeaderLine | null {
  if (copy && stays) return staysLine(copy.host, stays.saveAs, copy.openThere);
  if (copy) return { state: "copy", detail: copy.host, ...(copy.openThere ? { actions: [{ id: "there", label: `Open on ${copy.host}`, run: copy.openThere }] } : {}) };
  if (item?.source.at === "mail") return { state: "readonly", detail: "a mail's file", ...(item.workspaceId ? { actions: [{ id: "keep", label: "Save to workspace", run: () => keepItem(env, item.id).then(() => undefined) }] } : {}) };
  return null;
}

/**
 * A file's header: 48px, two lines at the left (the kind's glyph in its tint and the name; under it the save
 * line, or where the file is kept while its kind says nothing of saving), then the line's presses, the file's
 * menu and Ask.
 */
/** What saving over a Word file loses: its import's losses with what Preview counts for Word; null where this window did not import it. */
function wordLosses(item: CanvasItem | null | undefined): string[] | null {
  if (!item) return null;
  const imported = importLosses(item.source);
  return imported === null ? null : [...imported, ...dropsOf(item.id, "docx")];
}

/**
 * The end of a file tab's ⋯ (docs/DESIGN.md "The Files place"): the ways the file leaves or is saved (Download, Export…,
 * Save As…, Save as Template…, and a Word file's own choice, save by itself or ask each time), then Full Window and Close
 * Tab, always last. `wordAuto` is whether that Word file saves by itself; null where it has no such choice.
 */
export function fileMenuEnd(o: { download: boolean; exports: boolean; formats?: readonly ExportFormat[]; saveAs: boolean; template: boolean; wordAuto: boolean | null; full: boolean }): MenuRow[] {
  const saves: MenuRow[] = [
    ...(o.download ? ([{ kind: "item", id: "download", label: "Download" }] satisfies MenuRow[]) : []),
    // Export as: the formats Files makes of the file, then Export…, this tab's Preview; Export… alone where none is made.
    ...(o.formats?.length ? [exportAsRow(o.formats, o.exports)] : o.exports ? ([{ kind: "item", id: "export", label: "Export…" }] satisfies MenuRow[]) : []),
    ...(o.saveAs ? ([{ kind: "item", id: "save-as", label: "Save As…" }] satisfies MenuRow[]) : []),
    ...(o.template ? ([{ kind: "item", id: "save-template", label: "Save as Template…" }] satisfies MenuRow[]) : []),
    ...(o.wordAuto !== null ? ([{ kind: "item", id: "word-auto", label: o.wordAuto ? "Ask Before Saving to Word" : "Save to Word Automatically" }] satisfies MenuRow[]) : []),
  ];
  return [
    ...(saves.length ? ([{ kind: "sep" }, ...saves] satisfies MenuRow[]) : []),
    { kind: "sep" },
    { kind: "item", id: "full", label: o.full ? "Leave Full Window" : "Full Window", icon: o.full ? Minimize2 : Maximize2 },
    { kind: "item", id: "close", label: "Close Tab", icon: X, shortcut: shortcutFor("Files (Work)", "Close tab") },
  ];
}

export function FileHeader({
  name,
  line,
  where,
  trail,
  running,
  onRun,
  onShowFolder,
  rows,
  onPick,
  rename,
  ask,
  leave,
  note,
  progress,
  end,
}: {
  name: string;
  line: SavedLine | null;
  where: string | null;
  /** the folders the file lies in (`fileTrail`), drawn before its name, each a press back to that folder; absent or
   *  empty where they are not known, and the line names the folder instead */
  trail?: { steps: readonly FileCrumb[]; onGo(page: FilePage): void };
  /** the id of the line's press that is under way */
  running: string | null;
  onRun(action: SavedAction): void;
  onShowFolder?(): void;
  rows: MenuRow[];
  onPick(id: string): void;
  /** the name is a press that renames it in place; absent where the file cannot be renamed here */
  rename?: { on: boolean; start(): void; done(next: string | null): void };
  /** Ask is a toggle: it opens the chat beside the file, and closes it */
  ask: { disabled: boolean; pressed: boolean; run(): void };
  /** in the full window: the way back, and room at the header's start for the window's own controls */
  leave?(): void;
  /** the frame's own words in the line's place while something is under way ("Opening in Word…") */
  note?: string | null;
  /** a load the frame can measure: a 4px bar along the header's foot, in place of its rule */
  progress?: number | null;
  /** a control before ⋯ (a shared Office file's Edit here or Live) */
  end?: ReactNode;
}) {
  // How many of the line's presses the header's width draws; ⋯ holds the rest (SaveActions hides them at the same widths).
  const [drawn, setDrawn] = useState(Infinity);
  const head = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = head.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setDrawn(entry ? drawnAt(entry.contentRect.width) : Infinity));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const actions = line?.actions?.length && !note ? line.actions : undefined;
  const menuRows = tuckedRows(rows, actions, drawn, running);
  const pick = (id: string): void => {
    const tucked = tuckedAction(id, actions);
    if (tucked) return onRun(tucked);
    onPick(id);
  };
  const crumbs = !!trail?.steps.length;
  const title = rename?.on ? (
    <NameField name={name} className="h-5 flex-none text-sm font-semibold" onDone={rename.done} />
  ) : (
    <TruncateTip text={shownName(name)}>
      {rename ? (
        // The name cuts in its own span, so the press's 24px hit area (over its 20px line) is not cut by the heading.
        <h2 className="min-w-0 text-sm leading-5 font-semibold text-foreground">
          <Button variant="link" data-files-rename-name className="relative h-5 max-w-full min-w-0 justify-start rounded-sm p-0 text-sm leading-5 font-semibold after:absolute after:inset-x-0 after:-inset-y-0.5 after:content-[''] hover:no-underline" onClick={rename.start}>
            <span className="truncate">{shownName(name)}</span>
          </Button>
        </h2>
      ) : (
        <h2 className="min-w-0 truncate text-sm leading-5 font-semibold text-foreground">{shownName(name)}</h2>
      )}
    </TruncateTip>
  );
  return (
    // One 48px row (its least height; the name and its line are 36px). Where the line has presses the name and its
    // line keep 16rem: past that the presses take a second row at the end, as the Beside seat's bar does, so the name
    // and the line are read whole, not cut to stubs.
    <header ref={head} data-files-header className={`@container/file-head relative flex min-h-12 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-border py-1 pe-2 ${leave ? "ps-20" : "ps-3"}`}>
      <div data-files-head-name className={`flex min-w-0 items-center gap-2.5 ${actions || end ? "flex-[1_1_16rem]" : "flex-1"}`}>
        <KindGlyph kind={kindOfEntry(name).kind} />
        <div className="@container/files-bar flex min-w-0 flex-1 flex-col">
          {crumbs ? (
            // The trail's first press stands out of the column by its own padding, so its words start over the line's.
            <div className="-ms-2 flex min-w-0">
              <Trail trail={trail!.steps} name={name} file={title} onGo={trail!.onGo} />
            </div>
          ) : (
            title
          )}
          {note ? (
            <p className="min-w-0 truncate text-xs leading-4 text-muted-foreground">{note}</p>
          ) : line ? (
            // The trail names the folder: the line says only how the file stands.
            <SaveLine line={line} where={crumbs ? null : where} onShowFolder={crumbs ? undefined : onShowFolder} />
          ) : where && !crumbs ? (
            // With no save line the folder is still the way back to it, as in "Saved … in Events".
            <p className={`min-w-0 truncate text-xs leading-4 text-muted-foreground ${onShowFolder ? LINK_ROOM : ""}`}>
              In {onShowFolder ? <FolderLink place={where} onShow={onShowFolder} /> : where}
            </p>
          ) : null}
        </div>
      </div>
      <div data-files-head-presses className="ms-auto flex shrink-0 items-center gap-2.5">
        {actions ? <SaveActions actions={actions} busy={running} onRun={onRun} tuck /> : null}
        {end}
        <RowsMenu
          label="File"
          align="end"
          rows={menuRows}
          onPick={pick}
          tip={{ label: "More" }}
          trigger={
            <Button variant="ghost" size="icon-sm" aria-label={`More for ${name}`} className="shrink-0 text-muted-foreground">
              <MoreHorizontal />
            </Button>
          }
        />
        {leave ? (
          <Tip label="Leave Full Window" shortcut={shortcutFor("Files (Work)", "Leave full window")}>
            <Button variant="ghost" size="icon-sm" aria-label="Leave Full Window" className="shrink-0 text-muted-foreground" onClick={leave}>
              <Minimize2 />
            </Button>
          </Tip>
        ) : null}
        {/* A pressed toggle is `muted` and flat: the raised button's own layer would hide a fill under it. Under 480px of
            header Ask is its glyph alone, so the file's name and its line keep room beside the line's presses. */}
        <Button variant={ask.pressed ? "ghost" : "secondary"} size="sm" aria-label="Ask" className="shrink-0 aria-pressed:bg-muted" aria-pressed={ask.pressed} disabled={ask.disabled} onClick={ask.run}>
          <Ask />
          <span className="hidden @[480px]/file-head:inline">Ask</span>
        </Button>
      </div>
      {progress != null ? <Progress aria-label={note ?? "Loading"} value={progress} className="absolute inset-x-0 -bottom-px gap-0 [&_[data-slot=progress-track]]:rounded-none" /> : null}
    </header>
  );
}

export function FileTabView({
  tab,
  item,
  panelId,
  workspace,
  where,
  trail,
  copy,
  manage,
  sideItem = null,
  onCloseSide,
  historyItem = null,
  onCloseHistory,
  onClose,
  onShowFolder,
  kinds,
  dockPreset,
  desktopsOf,
  exportAs,
}: {
  tab: FileTab;
  /** the tab's item; null until the pane's list has come */
  item: CanvasItem | null;
  panelId: string;
  workspace: Pick<WorkspaceMeta, "id" | "environmentId" | "path">;
  /** the folder the file is kept in, as the trail names it */
  where: string | null;
  /** the folders the file lies in, each a press back to that folder (FileHeader) */
  trail?: { steps: readonly FileCrumb[]; onGo(page: FilePage): void };
  /** the tab shows a copy of a file on another computer */
  copy: CopyWords | null;
  /** the verbs for the file, as its row's menu has them (`actsFor`); absent where nothing here changes it */
  manage?: FileManage;
  /** the item of the file at the tab's side (`tab.side`); null until the pane's list has come */
  sideItem?: CanvasItem | null;
  /** closes the file at the side alone */
  onCloseSide?(): void;
  /** the file's History, open in the pane (`historyBeside`): it shows at the side, over any second file */
  historyItem?: CanvasItem | null;
  onCloseHistory?(): void;
  onClose(): void;
  /** shows the folder the file is kept in, in a page tab */
  onShowFolder?(): void;
  /** Export as for the file: the formats its host makes of it for this window, and the press that makes one; absent where none is */
  exportAs?: { formats: readonly ExportFormat[]; run(format: string): void };
  /** a preview's kinds and docked thread (Dock.preview.tsx); the app passes neither */
  kinds?: Record<CanvasKind, CanvasKindDef>;
  dockPreset?: DockThread;
  /** the computers whose desktop app opens a shared Office file, from the host's answer, as he names them */
  desktopsOf?(of: OfficeLiveOf): LiveDesktop[];
}) {
  const owner = filesPaneOf(workspace.id);
  const [docked, setDocked] = useDock(workspace.id, tab.id);
  // What a selection's (or a kind's own) Ask hands the dock, until its thread is known and the chip is in.
  const [chip, setChip] = useState<ContextChip | null>(null);
  const takeChip = useCallback(() => setChip(null), []);
  // The composer takes the caret when he opens the dock, never when the window brings it back open.
  const [focus, setFocus] = useState(false);
  const ask = (): void => {
    if (!item) return;
    setFocus(!docked);
    setDocked(!docked);
  };
  const askWith = (next: ContextChip): void => {
    setFocus(true);
    setChip(next);
    setDocked(true);
  };
  const { feeds, shell } = useFrame(workspace.environmentId, owner, item, askWith);
  const body = useRef<HTMLDivElement>(null);
  const room = useWidth(body);
  const [kept, keep] = useDockWidth();
  const [dragged, setDragged] = useState<number | null>(null);
  const shape = dockShape(room, dragged ?? kept);
  // A second file at the side shares what the dock leaves, half each to start; with no room for two it lies over the tab's own.
  const [sideKept, setSideKept] = useState<number | null>(null);
  const filesRoom = room - (docked && !shape.over ? shape.width + 1 : 0);
  // History takes the side's seat while it is open; the second file comes back when it closes.
  const beside = historyItem
    ? { side: { itemId: historyItem.id, key: `history:${historyItem.id}`, name: "History" }, item: historyItem, close: () => onCloseHistory?.(), glyph: <History aria-hidden className="size-4 shrink-0 text-muted-foreground" /> }
    : tab.side
      ? { side: tab.side, item: sideItem, close: () => onCloseSide?.(), glyph: undefined }
      : null;
  const sideW = beside ? sideWidth(filesRoom, sideKept) : 0;
  const sideOver = !!beside && sideW === 0 && room > 0;
  const main = useRef<HTMLDivElement>(null);
  const dropSide = useSideOver() === tab.id;
  const name = tab.name || item?.title || "File";
  // Reload read the file into the copy: the kind draws it again from the start.
  const [fresh, setFresh] = useState(0);
  // What saved means: the kind's own word where it says one; else the frame's, for a copy and a mail's file. A copy's
  // kind saves into the copy: for one that saves back the line says where its file stands; for one that does not,
  // its saving and saved say nothing of the file, and the frame's line says the changes stay here.
  const kindLine = feeds.saved;
  // His window's own ask for a send: under way until the host answers, or refused in the host's words.
  // With the host's answer to it, which may know of a write of the copy the tab's own word does not yet.
  const [sendAsk, setSendAsk] = useState<CopyAsk & { got?: CopyBack }>({});
  const copySend = copy?.send;
  const sendBack = useCallback(
    async (base?: number): Promise<void> => {
      setSendAsk({ owed: true, base });
      try {
        // The copy's own send where the frame gives one (FilesView: the same ask on the workspace's link).
        const got = await (copySend ? copySend() : sendCopyBack(workspace.environmentId, workspace.id, tab.id));
        setSendAsk({ base, ...(isCopyBack(got) ? { got } : {}) });
      } catch (err: unknown) {
        setSendAsk({ failed: err instanceof Error ? err.message : String(err) });
      }
    },
    [copySend, workspace.environmentId, workspace.id, tab.id],
  );
  const back = tab.back ? newestBack(tab.back, sendAsk.got) : undefined;
  // A Word file opened as its document: whether the Word file holds his changes, and Save to Teams (wordSave.ts). Its
  // question names only what this file loses: what its import did not keep, and what Preview counts for Word.
  const word = tab.word;
  // One save for every press on the Word file, so Replace always goes over the change it was asked about.
  const saveTo: WordSave = (keep, replace, version) => saveWordFile(workspace.environmentId, workspace.id, tab.id, keep, replace, version);
  const saveWord = (): Promise<void> =>
    saveAsWord(tab, {
      choose: confirmChoice,
      confirm: confirmAction,
      save: saveTo,
      said: (text) => void loadToast().then((toast) => toast.message(text)),
      losses: wordLosses(item),
      ...(word && word.auto === undefined ? { first: { set: (on: boolean) => setWordAuto(workspace.environmentId, workspace.id, tab.id, on) } } : {}),
    }).then(() => undefined);
  // Nothing asks while he types (decision 4). A file with no choice of its own takes Settings → Work's, once, when that
  // is not to ask: saved as he works, or on his press alone.
  const defaulted = useRef(false);
  useEffect(() => {
    if (!copy || !word || word.auto !== undefined || defaulted.current) return;
    const chosen = wordDefault();
    if (chosen === "ask") return;
    defaulted.current = true;
    setWordAuto(workspace.environmentId, workspace.id, tab.id, chosen === "auto").catch((err: unknown) => sayError(err, "The choice was not kept", workspace.environmentId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copy, word?.auto]);
  // A Word file that changed there: the compare of that change (WordChanges.tsx), their version in the document's
  // place, and the review of their changes as suggestions, which is History's own beside the file.
  const [changes, setChanges] = useState(false);
  const say = (text: string): void => void loadToast().then((toast) => toast.message(text));
  const takeTheirs = async (version?: string): Promise<void> => {
    const service = serviceOf(tab);
    if (!(await confirmAction({ title: `Use the version in ${service}?`, body: "Your document becomes that file. Your version stays in History.", action: "Use Theirs" }))) return;
    const got = await wordTheirs(workspace.environmentId, workspace.id, tab.id, "use", version);
    if ("used" in got) say(`This is the version in ${service} now`);
    else if ("moved" in got) say(`It changed again in ${service}. Nothing was replaced`);
    else if ("gone" in got) say(`${wordName(tab)} was moved or deleted in ${service}`);
  };
  const openReview = async (branchId: string): Promise<void> => {
    if (!item) return;
    const history = await openItem(workspace.environmentId, owner, { kind: "history", source: item.source, title: item.title });
    keepState(history.id, { view: "review", branchId, current: 0 });
  };
  const wordActions = (w: NonNullable<typeof word>): SavedAction[] => {
    const save = (keep: boolean, replace = false, version?: string): Promise<void> => saveTo(keep, replace, version).then(() => undefined);
    // His review of the change there: the save goes over the version he reviewed, once each suggestion is decided.
    if (w.stopped && w.reviewing) {
      const branchId = w.reviewing;
      return [
        { id: "reviewed", label: wordPress(tab), run: () => saveWordReviewed(workspace.environmentId, workspace.id, tab.id).then(() => undefined) },
        { id: "review", label: "Review Changes", run: () => openReview(branchId) },
      ];
    }
    // It changed there: he can read the change (and take it in from there), take their version, or put his over or
    // beside it. Each names the change the line names (its version); a newer one there is said on the line again.
    if (w.stopped) {
      const hints = changedHints(serviceOf(tab));
      return [
        { id: "see", label: "See Changes", run: () => setChanges(true) },
        { id: "theirs", label: "Use Theirs", hint: hints.theirs, run: () => takeTheirs(w.stoppedVersion) },
        { id: "replace", label: "Replace", hint: hints.replace, run: () => save(false, true, w.stoppedVersion) },
        { id: "keep", label: "Keep Both", hint: hints.keep, run: () => save(true) },
      ];
    }
    return w.auto || !w.since ? [] : [{ id: "word", label: wordPress(tab), run: saveWord }];
  };
  // ⌘S on a Word file whose save is his press: the document takes his edits, and the toast says the Word file waits.
  // On one that saves by itself, ⌘S sends at once (decision 11): the document takes his edits, then the Word file the
  // save its pause would have made; its line says how that went.
  const waitsPress = !!(copy && word && !word.auto && !word.stopped);
  const savesNow = !!(copy && word?.auto && !word.stopped);
  const itemId = item?.id;
  const waitsWords = wordWaitsWords(tab);
  useEffect(() => {
    if ((!waitsPress && !savesNow) || !itemId) return;
    return saveKeyPort.set(itemId, async () => {
      await canvasFlushPort.get(itemId)?.()?.catch(() => undefined);
      if (savesNow) await saveWordNow(workspace.environmentId, workspace.id, tab.id).catch((err: unknown) => sayError(err, "Not saved", workspace.environmentId));
      else void loadToast().then((toast) => toast.message(waitsWords));
    });
  }, [waitsPress, savesNow, itemId, waitsWords, workspace.environmentId, workspace.id, tab.id]);
  // The workspace as this window knows it: Save As… needs it (SaveAs.tsx).
  const meta = useWorkspaceOf(workspace.environmentId, workspace.id);
  // A Word file saves after Word's pause in his typing (canvas/calm.ts), counted from his last edit as the document tells
  // it; nothing typed in this tab, nothing is said to be saving.
  const [edited, setEdited] = useState<number | null>(null);
  if (kindLine?.edited !== undefined && kindLine.edited !== edited) setEdited(kindLine.edited);
  const wordSaving = useSaving({ edited: word?.auto && word.since ? edited : null, pause: PAUSE_MS.word, sent: null });
  const wordSaid: HeaderLine | null =
    copy && word && (!kindLine || kindLine.state === "saved" || kindLine.state === "saving")
      ? { ...wordLine(word, serviceOf(tab), copy.host, Date.now(), wordSaving), ...(wordActions(word).length ? { actions: wordActions(word) } : {}) }
      : null;
  // A kind's Offline is the workspace's computer not answering: the line names it.
  const rawSaid: HeaderLine | null = offlineNamed(
    wordSaid
      ? wordSaid
      : copy && back
      ? savingCopyLine(kindLine, tab, back, copy, sendAsk, () => setFresh((n) => n + 1), () => sendBack())
      : copy
        ? kindLine && kindLine.state !== "saved" && kindLine.state !== "saving"
          ? kindLine
          : frameLine(copy, item, workspace.environmentId, tab.stays ? { ...(item?.kind === "document" && meta ? { saveAs: () => openSaveAs(item.id) } : {}) } : undefined)
        : (kindLine ?? frameLine(null, item, workspace.environmentId)),
    hostInLine(workspace.environmentId),
  );
  // A stage the frame says itself (a copy's send to its computer) shows only once it has lasted 600 ms (canvas/calm.ts);
  // until then the line keeps the save last confirmed. The kind's own Saving… and Word's are already timed.
  const frameSaving = rawSaid?.state === "saving" && kindLine?.state !== "saving" && !wordSaid;
  const savingShown = useStage(useSince(frameSaving));
  const steady = useLast(rawSaid, rawSaid?.state === "saved", (l) => `${l.words ?? ""}|${l.at ?? ""}|${l.where ?? ""}`);
  const said = frameSaving && !savingShown && steady ? steady : rawSaid;
  // A save into a Teams or OneDrive library says what OneDrive has done with it, never Saved to Teams before it uploads;
  // its upload is said once it has lasted 600 ms, the computer's own receipt until then.
  const cloud = cloudOfBack(tab, back);
  const uploadShown = useStage(useSince(cloud?.is === "uploading"));
  const line = said && copy ? cloudLine(said, cloud?.is === "uploading" && !uploadShown ? undefined : cloud, serviceOf(tab), copy.host) : said;
  // Once a copy's kind has saved, the host sends the copy to its file (one send at a time there, the newest bytes).
  const saving = !!(copy && tab.back);
  const lastLine = useRef<SavedLine | null>(null);
  // The copy's writes as known when the kind began saving: the send it asks for must hold a write made after them.
  const baseRef = useRef<number | undefined>(undefined);
  const knownWrites = back?.writes;
  useEffect(() => {
    const was = lastLine.current;
    lastLine.current = kindLine;
    if (kindLine?.state === "saving" && was?.state !== "saving") baseRef.current = knownWrites;
    if (!saving || !copyBackDue(was, kindLine)) return;
    const base = was?.state === "saving" ? baseRef.current : undefined;
    baseRef.current = undefined;
    void sendBack(base);
  }, [kindLine, saving, sendBack, knownWrites]);
  const [running, setRunning] = useState<string | null>(null);
  const runAction = (action: SavedAction): void => {
    if (running) return;
    setRunning(action.id);
    void Promise.resolve()
      .then(() => action.run())
      .catch((err: unknown) => sayError(err, `${action.label} did not work`, workspace.environmentId))
      .finally(() => setRunning(null));
  };
  // Full window: the file fills the app's window, the rail and the tabs gone; Escape returns.
  const [full, setFull] = useState(false);
  // The file's menu: the verbs its row has, less Open (it is open), then Download, Full Window and Close Tab.
  const verbs = (manage?.rows ?? []).filter((row) => row.act !== "open" && row.act !== "open-tab" && row.act !== "export");
  // Save As…: any document of a Work workspace, in a format and a folder of his places (SaveAs.tsx). Its button and the
  // linked files stand in the document's own bar (DocLinks.tsx), under this header; the document's body draws the sheet.
  const wordable = !!meta && item?.kind === "document";
  // Save as Template…: a file the shelf can keep (Word, Excel, PowerPoint, our own document or sheet as a file) that lies on
  // the workspace's own host, where the shelf copies it; judged by the file itself, since a Word file opened as a document
  // wears the document's name. A copy of a file from elsewhere is not offered: its file is not here.
  const mayTemplate = useLinkMay(workspace.environmentId, "work.templates.save");
  const template = meta && item && !copy && item.source.at === "file" && templateFormOf(item.source.path) && mayTemplate && workTemplatePort.get() ? item.source : null;
  const wordAuto = copy && tab.word ? tab.word : null;
  // A shared Office file opens here or in Office for the web (docs/agents/work-office-live.md): the header's control
  // switches it, the line says how far Word has come, and the body is the guest's place (LiveBody).
  const live = liveSourceOf(item);
  // Export…: the kind's own Preview, asked of this tab's editor (which answers once its file is open); Office for the web has none.
  const exports = !live && !!item && (item.kind === "document" || item.kind === "sheet" || item.kind === "slides");
  // Tidied: the first verb kept may carry its row's rule (Share…, Download or Rename), which must not lead the menu.
  const rows: MenuRow[] = tidy([
    ...verbs.flatMap((row): MenuRow[] => [
      ...(row.rule ? ([{ kind: "sep" }] satisfies MenuRow[]) : []),
      { kind: "item", id: row.act, label: row.label, ...(row.refused ? { disabled: true, reason: row.refused } : {}), ...(row.danger ? { danger: true } : {}) },
    ]),
    ...fileMenuEnd({ download: !!manage?.download, exports, ...(exportAs && !live ? { formats: exportAs.formats } : {}), saveAs: wordable, template: !!template, wordAuto: wordAuto ? !!wordAuto.auto : null, full }),
  ]);
  const liveState = useLiveState(live && item ? item.id : null);
  const link = workspace.environmentId;
  // Only the four forms Office for the web edits are asked about (the host's `LIVE_FORMS`).
  const asksLive = offersLive(tab, !!live);
  const liveOf = useLiveOf(
    () => registry.linkOf(link).request<OfficeLiveOf>("work.office.live.of", { workspaceId: workspace.id, tabId: tab.id }),
    asksLive ? (item?.id ?? null) : null,
    (fn) => registry.linkOf(link).onOpen(fn),
  );
  // The app the file is, before the host says: the control's place is kept for it, so its answer moves nothing.
  const liveApp = live?.app ?? liveOf?.app ?? appOfName(tab.copyOf?.path ?? tab.name);
  // The kind's own switch in the header, as beside a thread (CanvasSeat): the sheet's Excel or Full editor, a deck's PowerPoint.
  const module = useKindModule(kindDefOf(kinds ?? CANVAS, item?.kind ?? "document").chunk);
  const KindEnd = item && !live ? module?.TabEnd : undefined;
  const [kindState, setKindState] = useKeptState(item?.id ?? "");
  const [switching, setSwitching] = useState<string | null>(null);
  const [switchBusy, setSwitchBusy] = useState(false);
  const runSwitch = (to: "here" | "live"): void => {
    if (switchBusy || !item || !liveApp) return;
    setSwitchBusy(true);
    void switchTo(
      to,
      { name, service: serviceOf(tab), sending: !!(copy && tab.back), app: liveApp },
      {
        set: (params) => registry.linkOf(link).request<LiveSetAnswer>("work.office.live.set", { workspaceId: workspace.id, tabId: tab.id, ...params }, { timeoutMs: 120_000, lane: "ui" }),
        flush: () => flushedItem(item.id),
        leave: () => leaveForSwitch(item.id, name, liveApp),
        back: () => liveLayer.back(item.id),
        typed: () => liveLayer.typed(item.id),
        confirm: confirmAction,
        quiet: () => liveLayer.quiet(item.id),
        saveWord: () => saveForLive(tab, saveTo, { choose: confirmChoice, confirm: confirmAction, said: (text) => void loadToast().then((toast) => toast.message(text)) }),
        busy: setSwitching,
      },
    )
      .catch((err: unknown) => sayError(err, "The file did not switch", workspace.environmentId))
      .finally(() => setSwitchBusy(false));
  };
  const liveNote = live && liveState ? liveLine(liveState, live.app) : null;
  const note = switching ?? liveNote;
  // A switch says its own wait; the guest's bar is not drawn over a body it is leaving or has not reached.
  const liveProgress = live && liveState && !switching && liveState.stage !== "ready" && !liveState.failed ? STAGE_SHARE[liveState.stage] : null;
  const [renaming, setRenaming] = useState(false);
  // History or a second file lying over the file (no room for the two side by side) is what Escape closes first.
  const sideOnTop = sideOver && !(docked && shape.over);
  useEscapeOver({ full, onTop: sideOnTop, close: beside?.close, leaveFull: () => setFull(false), main });
  const canRename = !!manage && verbs.some((row) => row.act === "rename" && !row.refused);
  return (
    <div
      role="tabpanel"
      id={panelId}
      data-files-file
      data-files-full={full || undefined}
      className={full ? "fixed inset-0 z-(--layer-dialog) flex min-h-0 min-w-0 flex-col bg-background" : "flex min-h-0 min-w-0 flex-1 flex-col bg-background"}
    >
      {changes ? (
        <Suspense fallback={null}>
          <WordChanges env={workspace.environmentId} workspaceId={workspace.id} tabId={tab.id} name={wordName(tab)} service={serviceOf(tab)} onClose={() => setChanges(false)} onReview={(branchId) => (setChanges(false), void openReview(branchId).catch((err: unknown) => sayError(err, "Couldn't open the review", workspace.environmentId)))} />
        </Suspense>
      ) : null}
      <FileHeader
        name={name}
        line={line}
        where={where}
        {...(trail ? { trail } : {})}
        running={running}
        onRun={runAction}
        onShowFolder={onShowFolder}
        rows={rows}
        onPick={(id) => {
          if (id === "close") return onClose();
          if (id === "word-auto") return void setWordAuto(workspace.environmentId, workspace.id, tab.id, !tab.word?.auto).catch((err: unknown) => sayError(err, "The choice was not kept", workspace.environmentId));
          if (id === "full") return setFull(!full);
          if (id === "download") return manage?.download?.();
          if (id === "export") return askWithin("export", (root) => !!main.current?.contains(root));
          if (id.startsWith(EXPORT_AS)) return exportAs?.run(id.slice(EXPORT_AS.length));
          if (id === "save-as" && item) return openSaveAs(item.id);
          if (id === "save-template" && template) return void saveAsTemplate({ workspaceId: workspace.id, source: template });
          if (id === "rename") return setRenaming(true);
          manage?.run(id as EntryAct);
        }}
        {...(canRename
          ? {
              rename: {
                on: renaming,
                start: () => setRenaming(true),
                done: (next) => {
                  setRenaming(false);
                  if (next !== null) manage!.rename(next);
                },
              },
            }
          : {})}
        ask={{ disabled: !item, pressed: docked, run: ask }}
        {...(full ? { leave: () => setFull(false) } : {})}
        note={note}
        progress={liveProgress}
        end={
          <>
            {KindEnd && item ? <KindEnd item={item} source={item.source} env={link} state={kindState} setState={setKindState} shell={shell} /> : null}
            {asksLive && registry.has(link) ? (
              <LiveControl
                inTab={liveLayer.can()}
                of={liveOf}
                app={liveApp}
                live={!!live}
                busy={switchBusy}
                desktops={liveOf && desktopsOf ? desktopsOf(liveOf) : []}
                onSwitch={runSwitch}
                onNoAddress={(why) =>
                  void loadToast().then((toast) => toast.message(why, { action: { label: "Open Settings", onClick: () => appShell.openSettings("work") } }))
                }
              />
            ) : null}
          </>
        }
      />
      <div ref={body} data-files-body className="relative flex min-h-0 min-w-0 flex-1">
        {/* Under the chat that lies over it, the file takes no focus. */}
        <div ref={main} data-files-main={tab.id} tabIndex={-1} inert={(docked && shape.over) || sideOver || undefined} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
          {item && live ? (
            <LiveBody itemId={item.id} ask={live.url} app={live.app} covered={(docked && shape.over) || sideOver || dropSide} full={full} />
          ) : item ? (
            // A kind that mounts its own guest (a Microsoft form) is told whether the chat lies over the tab, as a live file is.
            <LiveCover.Provider value={{ covered: (docked && shape.over) || sideOver || dropSide, full }}>
              <CanvasPane
                key={`${item.id}:${fresh}`}
                item={item}
                environmentId={workspace.environmentId}
                feeds={feeds}
                shell={shell}
                {...(kinds ? { kinds } : {})}
                historyOpen={!!historyItem}
                saveLine
                onAsk={(selection: CanvasSelection) => {
                  shell.selection(null);
                  window.getSelection()?.removeAllRanges();
                  askWith(selection.chip);
                }}
              />
            </LiveCover.Provider>
          ) : (
            <ItemSkeleton />
          )}
        </div>
        {/* A tab dragged down onto the right half goes to the side: the half takes the fill until the drop. */}
        {dropSide ? <div data-files-side-drop aria-hidden className="pointer-events-none absolute inset-y-0 end-0 z-30 w-1/2 bg-muted/80" /> : null}
        {beside ? (
          sideOver ? (
            <div inert={(docked && shape.over) || undefined} className="absolute inset-0 z-10 flex">
              <SidePane key={beside.side.key} workspace={workspace} side={beside.side} item={beside.item} width={0} glyph={beside.glyph} onClose={beside.close} onAsk={(selection) => askWith(selection.chip)} {...(kinds ? { kinds } : {})} />
            </div>
          ) : (
            <>
              <SideSash width={sideW} body={filesRoom} onWidth={setSideKept} />
              <SidePane key={beside.side.key} workspace={workspace} side={beside.side} item={beside.item} width={sideW} glyph={beside.glyph} onClose={beside.close} onAsk={(selection) => askWith(selection.chip)} {...(kinds ? { kinds } : {})} />
            </>
          )
        ) : null}
        {docked && !shape.over ? (
          <DockSash
            width={shape.width}
            body={room}
            onWidth={(width, done) => {
              if (!done) return setDragged(width);
              setDragged(null);
              keep(width);
            }}
          />
        ) : null}
        {docked ? (
          <div data-files-dock-seat={shape.over ? "over" : "beside"} className={shape.over ? "absolute inset-0 z-20 flex" : "flex shrink-0"} style={shape.over ? undefined : { width: shape.width }}>
            <ItemBeside value={!shape.over}>
              <Dock key={tab.id} workspace={workspace} tab={tab} item={item} chip={chip} focus={focus} preset={dockPreset} onChipTaken={takeChip} onClose={() => setDocked(false)} />
            </ItemBeside>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** An element's width, kept as it changes; 0 until measured. */
function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = (): void => setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return width;
}

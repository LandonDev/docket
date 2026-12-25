import type { ServersState, ServerTransfer, TransferPlace } from "@shared/contract-servers";
import { DEFAULT_SORT, FILE_SORTS, freeName, UNTITLED, type FileSort } from "@shared/work/files";
import { loadToast } from "../../../components/ui/toaster";
import { confirmAction } from "../../../chrome/confirmQueue";
import { holdTab } from "../holds";
import { endOf, faultOf, sameEnd, serverFiles, type Call, type Change, type End, type EndFiles } from "./ends";
import { OpenFile } from "./openFile";
import { Pane } from "./pane";
import { isIn, joinPath, nameFault, nameOf, parentOf } from "./paths";
import type { Row } from "./rows";
import { Store } from "./store";
import { watchCopy } from "./watch";

/** A computer a pane can show, as the window knows it. `here`: this window runs on it, so its files are on its desktop. */
export interface Computer {
  files: EndFiles;
  /** as a list names it: "This Mac" */
  label: string;
  here: boolean;
}

export type Side = "left" | "right";
export const otherSide = (side: Side): Side => (side === "left" ? "right" : "left");

/** Something that can be put back, and how it is said: "Undo rename". */
interface Undo {
  words: string;
  run(): Promise<void>;
}
interface DeskNow {
  /** false: one pane */
  two: boolean;
  active: Side;
  undo: string | null;
  /** the things whose rights he is asked for */
  rights: { side: Side; rows: readonly Row[] } | null;
}

/** What he copied or cut, for the whole window: a paste may be in another tab. */
interface Clip {
  end: End;
  files: readonly string[];
  cut: boolean;
  /** what went to the system's clipboard with it: when that holds something else by now, that is what he pastes */
  text: string;
}
export const clips = new Store<{ held: Clip | null }>({ held: null });

const count = (n: number, one: string): string => (n === 1 ? one : `${n} items`);
const said = (names: readonly string[]): string => count(names.length, `“${names[0]}”`);

const say = (words: string): void => void loadToast().then((toast) => toast.error(words));
const sayFault = (err: unknown): void => say(faultOf(err).words);

/** One tab of files: its two panes, what they share, and what he does in them. */
export class Desk extends Store<DeskNow> {
  readonly left: Pane;
  readonly right: Pane;
  private call: Call = () => Promise.reject(new Error("Servers is not answering."));
  private servers: ServersState["servers"] = [];
  computers: readonly Computer[] = [];
  private undos: Undo[] = [];
  /** copies seen under way, so the folder one lands in is read again when it ends */
  private live = new Map<string, TransferPlace>();

  constructor(
    readonly seat: string,
    kept: KeptDesk,
  ) {
    super({ two: kept.two, active: "left", undo: null, rights: null });
    const files = (end: End): EndFiles | null => this.filesOf(end);
    this.left = new Pane(kept.left, files);
    this.right = new Pane(kept.right, files);
  }

  /** What the page gives it at each draw. */
  use(call: Call, state: ServersState, computers: readonly Computer[]): void {
    this.call = call;
    this.servers = state.servers;
    this.computers = computers;
    for (const t of state.transfers) {
      const going = t.state === "running" || t.state === "queued" || t.state === "waiting";
      if (going) this.live.set(t.id, t.to);
      else if (this.live.delete(t.id)) this.touched(t.to);
    }
  }
  filesOf(end: End): EndFiles | null {
    if (end.at === "computer") return this.computers.find((c) => c.files.end.at === "computer" && c.files.end.link === end.link)?.files ?? null;
    const server = this.servers.find((s) => s.id === end.serverId);
    return server ? serverFiles((method, params) => this.call(method, params), server) : null;
  }
  pane(side: Side): Pane {
    return side === "left" ? this.left : this.right;
  }
  get panes(): readonly Pane[] {
    return this.now.two ? [this.left, this.right] : [this.left];
  }
  /** Reads what has not been read yet: once it is drawn. */
  start(): void {
    for (const pane of this.panes) if (!pane.listed && pane.now.waiting && pane.files) void pane.load(pane.now.folder);
  }
  /** He is back: folders, and open files he has not touched, are shown as they are now. */
  revisit(): void {
    for (const pane of this.panes) {
      if (pane.now.open) void pane.now.open.revisit();
      else pane.revisit();
    }
  }
  activate(side: Side): void {
    if (this.now.active !== side) this.set({ active: side });
  }
  setTwo(two: boolean): void {
    this.set({ two, active: two ? this.now.active : "left" });
    this.start();
  }

  // ── changes ──────────────────────────────────────────────────────────

  /** A folder's things changed: every pane that shows it reads it again. */
  refresh(end: End, folder: string, land?: { pane: Pane; name: string }): void {
    for (const pane of this.panes) if (pane.shows(end, folder)) void pane.refresh(land?.pane === pane ? land.name : undefined);
  }
  private touched(to: TransferPlace): void {
    for (const pane of this.panes) {
      const at = pane.files?.place(pane.now.folder);
      if (at && JSON.stringify(at) === JSON.stringify(to)) void pane.refresh();
    }
  }
  private done(undo: Undo | null, words?: string): void {
    if (undo) {
      this.undos = [...this.undos.slice(-49), undo];
      this.set({ undo: undo.words });
    }
    if (words) void loadToast().then((toast) => toast(words, undo ? { action: { label: "Undo", onClick: () => void this.undo(undo) } } : undefined));
  }
  /** The last thing that can be put back, or the one named. */
  async undo(which = this.undos.at(-1)): Promise<void> {
    if (!which || !this.undos.includes(which)) return;
    this.undos = this.undos.filter((u) => u !== which);
    this.set({ undo: this.undos.at(-1)?.words ?? null });
    await which.run().catch(sayFault);
  }

  async make(pane: Pane, what: "folder" | "text"): Promise<void> {
    const { end, folder } = pane.now;
    const files = pane.files;
    if (!files) return;
    // it is made in the folder he looks through: that is what he sees next
    if (pane.now.search) await pane.load(folder);
    const name = freeName(what === "folder" ? UNTITLED.folder : `${UNTITLED.text}.txt`, (n) => pane.has(n));
    const at = joinPath(folder, name);
    try {
      if (what === "folder") await files.makeFolder(at);
      else await files.save(at, new Uint8Array(), null);
    } catch (err) {
      return sayFault(err);
    }
    // a folder that holds something by then is not taken away with it
    if (what === "folder") this.done({ words: "Undo new folder", run: async () => (await files.remove([at], false), this.refresh(end, folder)) });
    await pane.refresh(name);
    if (pane.shows(end, folder)) pane.set({ naming: name });
    for (const other of this.panes) if (other !== pane && other.shows(end, folder)) void other.refresh();
  }

  async rename(pane: Pane, row: Row, next: string | null): Promise<void> {
    pane.set({ naming: null });
    const name = next?.trim();
    const { end, folder } = pane.now;
    const files = pane.files;
    if (!files || !name || name === row.name) return;
    const fault = nameFault(name);
    if (fault) return say(fault);
    const [from, to] = [joinPath(folder, row.name), joinPath(folder, name)];
    try {
      await files.move(from, to);
    } catch (err) {
      return sayFault(err);
    }
    this.done({
      words: "Undo rename",
      run: async () => {
        await files.move(to, from);
        this.refresh(end, folder, { pane, name: row.name });
      },
    });
    this.refresh(end, folder, { pane, name });
  }

  /** Copies, or moves within one machine. */
  async carry(files: EndFiles, from: readonly string[], to: EndFiles, folder: string, verb: "copy" | "move"): Promise<void> {
    const inside = from.find((f) => isIn(folder, f));
    if (inside !== undefined && !(verb === "copy" && parentOf(inside) === folder)) return say(`“${nameOf(inside)}” cannot go into itself.`);
    if (verb === "move" && sameEnd(files.end, to.end)) return this.move(files, from.filter((f) => parentOf(f) !== folder), folder);
    if (files.end.at === "computer" && to.end.at === "computer") {
      if (!sameEnd(files.end, to.end)) return say("Between two computers, copy in Files.");
      try {
        for (const f of from) await files.copyHere?.(f, folder);
      } catch (err) {
        sayFault(err);
      }
      return this.refresh(to.end, folder);
    }
    const ends = from.map((f) => files.place(f));
    const end = to.place(folder);
    if (!end || ends.some((e) => !e)) return say("That computer is not answering.");
    // a copy into its own folder is a second one beside it
    const twin = sameEnd(files.end, to.end) && from.every((f) => parentOf(f) === folder);
    try {
      const t = await this.call("servers.transfers.start", { from: ends as TransferPlace[], to: end, ...(twin ? { clash: "both" as const } : {}) });
      if (t) this.follow(t);
    } catch (err) {
      sayFault(err);
    }
  }
  private follow(t: ServerTransfer): void {
    const going = t.state === "running" || t.state === "queued" || t.state === "clash" || t.state === "waiting";
    if (going) this.live.set(t.id, t.to);
    else this.touched(t.to);
    watchCopy((method, params) => this.call(method, params), t);
  }
  private async move(files: EndFiles, from: readonly string[], folder: string): Promise<void> {
    if (!from.length) return;
    const moved: [string, string][] = [];
    let fault: unknown = null;
    for (const f of from) {
      const to = joinPath(folder, nameOf(f));
      try {
        await files.move(f, to);
        moved.push([f, to]);
      } catch (err) {
        fault ??= err;
      }
    }
    const folders = new Set([folder, ...from.map((f) => parentOf(f) ?? "/")]);
    const again = (): void => folders.forEach((f) => this.refresh(files.end, f));
    again();
    if (fault) sayFault(fault);
    if (!moved.length) return;
    this.done(
      {
        words: "Undo move",
        run: async () => {
          try {
            for (const [was, now] of [...moved].reverse()) await files.move(now, was);
          } finally {
            again();
          }
        },
      },
      `Moved ${said(moved.map(([f]) => nameOf(f)))} to “${nameOf(folder)}”`,
    );
  }

  async remove(pane: Pane): Promise<void> {
    const { end, folder } = pane.now;
    const files = pane.files;
    const rows = pane.chosen;
    if (!files || !rows.length) return;
    // a link to a folder goes alone: what it leads to stays
    const whole = rows.some((r) => r.file.kind === "folder");
    await confirmAction({
      title: `Delete ${said(rows.map((r) => r.name))} from ${files.name}?`,
      body: whole ? (rows.length === 1 ? "The folder and everything in it are deleted for good." : "They are deleted for good, the folders with everything in them.") : rows.length === 1 ? "It is deleted for good." : "They are deleted for good.",
      action: "Delete",
      danger: true,
      run: async () => {
        try {
          await files.remove(rows.map((r) => joinPath(folder, r.name)), whole);
        } catch (err) {
          throw new Error(faultOf(err).words);
        } finally {
          this.refresh(end, folder);
        }
      },
    });
  }

  askRights(side: Side): void {
    const rows = this.pane(side).chosen;
    if (rows.length && this.pane(side).files?.change) this.set({ rights: { side, rows } });
  }
  /** Sets rights and owner on what he chose; put back where only the things themselves were changed. */
  async setRights(pane: Pane, rows: readonly Row[], next: { mode: number | null; owner: string; group: string; all: boolean }): Promise<void> {
    const { end, folder } = pane.now;
    const change = pane.files?.change;
    if (!change) return;
    const changed: Row[] = [];
    try {
      for (const row of rows) {
        const at = joinPath(folder, row.name);
        if (next.owner || next.group) await change({ op: "owner", at, ...(next.owner ? { owner: next.owner } : {}), ...(next.group ? { group: next.group } : {}), all: next.all } as Change);
        if (next.mode !== null) {
          await change({ op: "mode", at, mode: next.mode, all: next.all });
          changed.push(row);
        }
      }
    } finally {
      this.refresh(end, folder);
    }
    if (changed.length && !next.all && !next.owner && !next.group)
      this.done({
        words: "Undo permissions",
        run: async () => {
          for (const row of changed) await change({ op: "mode", at: joinPath(folder, row.name), mode: row.file.mode, all: false });
          this.refresh(end, folder);
        },
      });
  }

  // ── files ────────────────────────────────────────────────────────────

  async open(pane: Pane, row: Row): Promise<void> {
    const at = joinPath(pane.now.folder, row.name);
    if (row.folder) return pane.go(at);
    if (!pane.files || !(await this.close(pane))) return;
    if (row.file.kind === "other" || row.file.leadsTo === "other") return say(`“${row.name}” is no file that opens.`);
    pane.set({ open: new OpenFile(pane.files, at, row.file.kind === "link" ? undefined : row.size) });
  }
  /** False: he keeps it open. */
  async close(pane: Pane): Promise<boolean> {
    const { open } = pane.now;
    if (!open) return true;
    const may = await open.mayClose().catch((err: unknown) => (sayFault(err), false));
    if (!may) return false;
    open.close();
    if (pane.now.open === open) pane.set({ open: null });
    pane.revisit(0);
    return true;
  }

  // ── the clipboard ────────────────────────────────────────────────────

  /** `write`: puts words on the system's clipboard, so a path pastes into a terminal or a message too. */
  copy(pane: Pane, cut: boolean, write: (text: string) => void): boolean {
    const { end, folder } = pane.now;
    const files = pane.chosen.map((r) => joinPath(folder, r.name));
    if (!files.length) return false;
    const text = files.join("\n");
    clips.set({ held: { end, files, cut, text } });
    write(text);
    return true;
  }
  /** `text`: what the system's clipboard holds now. */
  paste(pane: Pane, text: string | null): boolean {
    const { held } = clips.now;
    const from = held && this.filesOf(held.end);
    if (!held || !from || !pane.files || (text !== null && text.replaceAll("\r\n", "\n") !== held.text)) return false;
    const move = held.cut && sameEnd(held.end, pane.now.end);
    if (held.cut) clips.set({ held: null });
    void this.carry(from, held.files, pane.files, pane.now.folder, move ? "move" : "copy");
    return true;
  }
  /** Files of this computer's desktop, by the paths they have there. */
  bring(paths: readonly string[], to: EndFiles, folder: string): void {
    const here = this.computers.find((c) => c.here);
    if (!here || paths.some((p) => !p)) return say("Only files on this computer can be brought in, from Docket's own app.");
    void this.carry(here.files, paths, to, folder, "copy");
  }

  /** Before its tab closes: false while he keeps a file open. */
  async mayClose(): Promise<boolean> {
    return (await this.close(this.left)) && (await this.close(this.right));
  }
  get unsaved(): readonly string[] {
    return [this.left, this.right].flatMap((p) => (p.now.open?.now.dirty ? [p.now.open.name] : []));
  }
}

// ── what is kept ───────────────────────────────────────────────────────

interface KeptDesk {
  two: boolean;
  left: { end: End; folder: string; sort?: FileSort; hidden?: boolean };
  right: { end: End; folder: string; sort?: FileSort; hidden?: boolean };
}
const KEY = "docket.servers.files.";
const desks = new Map<string, Desk>();

function readKept(seat: string): Partial<Record<Side, KeptDesk["left"]>> & { two?: boolean } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY + seat) ?? "null") as { two?: unknown; left?: Record<string, unknown>; right?: Record<string, unknown> } | null;
    const side = (v?: Record<string, unknown>): KeptDesk["left"] | undefined => {
      const end = typeof v?.end === "string" ? endOf(v.end) : null;
      const sort = v?.sort as FileSort | undefined;
      return end && typeof v?.folder === "string" ? { end, folder: v.folder, hidden: v.hidden === true, sort: sort && FILE_SORTS.includes(sort.by) && (sort.dir === "asc" || sort.dir === "desc") ? sort : DEFAULT_SORT } : undefined;
    };
    return { two: raw?.two !== false, left: side(raw?.left), right: side(raw?.right) };
  } catch {
    return {};
  }
}
function keep(desk: Desk): void {
  try {
    localStorage.setItem(KEY + desk.seat, JSON.stringify({ two: desk.now.two, left: desk.left.kept, right: desk.right.kept }));
  } catch {
    // a full store: the tab opens where the server starts next time
  }
}

/**
 * The tab's desk, made at its first draw and kept while the app runs, so his place, his unsaved words and his undo
 * outlive the part that draws them.
 */
export function deskOf(seat: string, given: { serverId: string | null; folder?: string | null; state: ServersState; computers: readonly Computer[] }): Desk {
  const had = desks.get(seat);
  if (had) return had;
  const kept = readKept(seat);
  const { servers } = given.state;
  const start = (id: string): string => servers.find((s) => s.id === id)?.startIn ?? "~";
  const known = (side: KeptDesk["left"] | undefined): KeptDesk["left"] | undefined => {
    const end = side?.end;
    if (!end) return undefined;
    return (end.at === "server" ? servers.some((s) => s.id === end.serverId) : given.computers.some((c) => sameEnd(c.files.end, end))) ? side : undefined;
  };
  const computer = given.computers.find((c) => c.here) ?? given.computers[0];
  const first = given.serverId ?? servers[0]?.id;
  let left = known(kept.left);
  // another server than the one it was left at: his press names this one
  if (given.serverId && !(left?.end.at === "server" && left.end.serverId === given.serverId)) left = undefined;
  if (given.serverId && given.folder) left ??= { end: { at: "server", serverId: given.serverId }, folder: given.folder };
  left ??= first ? { end: { at: "server", serverId: first }, folder: start(first) } : { end: computer?.files.end ?? { at: "computer", link: "local" }, folder: "~" };
  const right = known(kept.right) ?? (computer ? { end: computer.files.end, folder: "~" } : { ...left });
  const desk = new Desk(seat, { two: kept.two ?? true, left, right });
  desk.computers = given.computers;
  desks.set(seat, desk);
  holdTab(seat, { mayClose: () => desk.mayClose(), drop: () => dropDesk(seat) });
  for (const store of [desk, desk.left, desk.right]) store.hear(() => keep(desk));
  return desk;
}
/** A closed tab's desk goes, once what he has not saved in it may go (holds.ts). */
function dropDesk(seat: string): void {
  desks.delete(seat);
  try {
    localStorage.removeItem(KEY + seat);
  } catch {
    // nothing was kept
  }
}
/** For a test: as at the app's start. */
export function resetDesks(): void {
  desks.clear();
  clips.set({ held: null });
}

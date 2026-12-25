import { DEFAULT_SORT, sortEntries, type FileSort } from "@shared/work/files";
import { NOTHING_PICKED, pick, type Picked, type PickHow } from "../../../work/files/model";
import { endKey, faultOf, sameEnd, type End, type EndFiles } from "./ends";
import type { OpenFile } from "./openFile";
import { hiddenName, mergeRows, rowOf, type Row } from "./rows";
import { nameOf, parentOf, typedPath } from "./paths";
import { Store } from "./store";

/** Where a pane is and what it shows of it. */
export interface PaneNow {
  end: End;
  folder: string;
  /** in order, without the hidden ones he does not see */
  rows: readonly Row[];
  /** the first rows of this folder are not here yet */
  waiting: boolean;
  /** some are, and more come */
  filling: boolean;
  fault: { code: string; words: string } | null;
  sort: FileSort;
  hidden: boolean;
  picked: Picked;
  back: readonly string[];
  forward: readonly string[];
  /** the row whose name is typed in place */
  naming: string | null;
  /** brings a row on screen; a new object asks again */
  reveal: { index: number } | null;
  /** what he looks for here, `text` as typed: the rows are then what was found, each named by its way down from the folder */
  search: { text: string; more: boolean } | null;
  /** a file open in this pane, over its folder */
  open: OpenFile | null;
}
export type PaneStart = { end: End; folder: string; sort?: FileSort; hidden?: boolean };

/** One side of the screen: a folder of a machine, his way through it, and what he picked. */
export class Pane extends Store<PaneNow> {
  /** every row that came, the hidden ones too, in order */
  private all: readonly Row[] = [];
  private run = 0;
  private listedAt = 0;

  constructor(
    start: PaneStart,
    private readonly filesOf: (end: End) => EndFiles | null,
  ) {
    super({ end: start.end, folder: start.folder, rows: [], waiting: true, filling: false, fault: null, sort: start.sort ?? DEFAULT_SORT, hidden: start.hidden ?? false, picked: NOTHING_PICKED, back: [], forward: [], naming: null, reveal: null, search: null, open: null });
  }

  get files(): EndFiles | null {
    return this.filesOf(this.now.end);
  }
  get chosen(): readonly Row[] {
    const { rows, picked } = this.now;
    return picked.keys.size ? rows.filter((r) => picked.keys.has(r.name)) : [];
  }
  has(name: string): boolean {
    return this.all.some((r) => r.name === name);
  }
  /** Nothing at all is in it, hidden or not, but the parts of what is being copied there (service.ts `partOf`). */
  get empty(): boolean {
    return this.all.every((r) => r.name.endsWith(".docket-part"));
  }
  /** Rows were read here at some time: a pane that comes back shows them at once. */
  get listed(): boolean {
    return this.listedAt > 0;
  }

  // ── where ────────────────────────────────────────────────────────────

  /** Another machine: its own way through starts anew. */
  to(end: End, folder = "~"): Promise<void> {
    this.set({ end, back: [], forward: [], open: null });
    return this.load(folder);
  }
  go(folder: string, land?: string): Promise<void> {
    const { folder: from, back, fault } = this.now;
    if (folder !== from) this.set({ back: fault ? back : [...back.slice(-99), from], forward: [] });
    return this.load(folder, land);
  }
  step(way: "back" | "forward"): void {
    const { folder, back, forward } = this.now;
    const to = (way === "back" ? back : forward).at(-1);
    if (to === undefined) return;
    this.set(way === "back" ? { back: back.slice(0, -1), forward: [...forward, folder] } : { forward: forward.slice(0, -1), back: [...back, folder] });
    // going up a way he came down, the folder he was in is the one picked
    void this.load(to, parentOf(folder) === to ? nameOf(folder) : undefined);
  }
  up(): void {
    const { folder } = this.now;
    const to = parentOf(folder);
    if (to !== null) void this.go(to, nameOf(folder));
  }
  /** The path he typed: a folder opens, a file's own folder does with the file picked. */
  async type(text: string): Promise<void> {
    const to = typedPath(text, this.now.folder);
    await this.go(to);
    const up = parentOf(to);
    if (!this.now.fault || this.now.folder !== to || up === null || !this.files) return;
    const there = await this.files.stat(to).catch(() => null);
    if (there && there.kind !== "folder" && this.now.folder === to) await this.load(up, nameOf(to));
  }

  /** `land`: the name picked once it is there. */
  async load(folder: string, land?: string): Promise<void> {
    const run = ++this.run;
    this.all = [];
    this.set({ folder, rows: [], waiting: true, filling: false, fault: null, picked: NOTHING_PICKED, naming: null, reveal: null, search: null });
    await this.list(run, folder, land);
  }
  /** What is there now, behind the rows he sees: they change at once and whole. */
  async refresh(land?: string): Promise<void> {
    const { folder, fault, waiting, search } = this.now;
    if (search?.text.trim()) return this.seek(search.text);
    if (waiting || (fault && !this.all.length)) return this.load(folder, land);
    await this.list(++this.run, folder, land, true);
  }
  /** On his return to the window: a folder others write to is read again, a moment after the last time at the soonest. */
  revisit(after = 5_000): void {
    if (this.listed && !this.now.search && !this.now.filling && !this.now.naming && Date.now() - this.listedAt > after) void this.refresh();
  }

  /** Looks for a name in this folder and all under it. Blank: the folder itself, with the field still there. */
  async seek(text: string): Promise<void> {
    const { folder, search, end } = this.now;
    const run = ++this.run;
    const find = this.files?.find;
    if (!find) return;
    if (!text.trim()) {
      const had = search?.text.trim();
      this.set({ search: { text, more: false }, filling: false, picked: NOTHING_PICKED, ...(had ? { rows: [], waiting: true } : {}) });
      return had ? this.list(run, folder) : undefined;
    }
    this.set({ search: { text, more: search?.more ?? false }, filling: true, naming: null });
    try {
      const got = await find(folder, text.trim());
      if (run !== this.run || !sameEnd(this.now.end, end)) return;
      const under = got.folder.endsWith("/") ? got.folder : `${got.folder}/`;
      this.all = sortEntries(got.files.filter((f) => f.file.startsWith(under)).map((f) => ({ ...rowOf(f), name: f.file.slice(under.length) })), this.now.sort);
      this.set({ folder: got.folder, rows: this.seen(), waiting: false, filling: false, fault: null, picked: NOTHING_PICKED, search: { text, more: got.more } });
    } catch (err) {
      if (run === this.run) this.set({ filling: false, waiting: false, fault: faultOf(err) });
    }
  }
  /** Back to the folder as it is. */
  endSeek(): void {
    if (this.now.search?.text.trim()) void this.load(this.now.folder);
    else this.set({ search: null });
  }

  private async list(run: number, folder: string, land?: string, quiet = false): Promise<void> {
    const files = this.files;
    if (!files) return this.set({ waiting: false, fault: { code: "not-found", words: "It is not in the list any more." } });
    let all: readonly Row[] = [];
    let real = folder;
    const { picked: before } = this.now;
    const show = (filling: boolean): void => {
      this.all = all;
      this.set({ folder: real, rows: this.seen(), waiting: false, filling, fault: null });
      // what he picked while this was read stays his
      if (land !== undefined && !filling && this.now.picked === before) this.land(land);
    };
    try {
      await files.list(folder, (came, at) => {
        if (run !== this.run) return false;
        real = at;
        all = mergeRows(all, came.map(rowOf), this.now.sort);
        if (!quiet) show(true);
        return true;
      });
      if (run !== this.run) return;
      show(false);
      this.listedAt = Date.now();
      const { picked } = this.now;
      if (quiet && [...picked.keys].some((name) => !this.has(name))) this.set({ picked: { ...picked, keys: new Set([...picked.keys].filter((name) => this.has(name))) } });
    } catch (err) {
      if (run !== this.run) return;
      this.set({ waiting: false, filling: false, fault: faultOf(err) });
    }
  }

  // ── how it is shown ──────────────────────────────────────────────────

  private seen(): readonly Row[] {
    return this.now.hidden ? this.all : this.all.filter((r) => !r.name.split("/").some(hiddenName));
  }
  sortBy(by: FileSort["by"]): void {
    const { sort } = this.now;
    // sizes and times are looked at from the large and the new end first
    const next: FileSort = sort.by === by ? { by, dir: sort.dir === "asc" ? "desc" : "asc" } : { by, dir: by === "name" || by === "kind" ? "asc" : "desc" };
    this.all = sortEntries(this.all, next);
    this.set({ sort: next, rows: this.seen() });
  }
  showHidden(hidden: boolean): void {
    this.set({ hidden });
    this.set({ rows: this.seen() });
  }

  // ── what he picked ───────────────────────────────────────────────────

  pick(name: string | null, how: PickHow = "one"): void {
    const { rows, picked } = this.now;
    if (name === null) return this.set({ picked: NOTHING_PICKED });
    this.set({ picked: pick(picked, rows.map((r) => r.name), name, how) });
  }
  pickAll(): void {
    const { rows } = this.now;
    this.set({ picked: { keys: new Set(rows.map((r) => r.name)), cursor: rows.at(-1)?.name ?? null, anchor: rows[0]?.name ?? null } });
  }
  /** Moves the cursor and brings it on screen. */
  moveTo(index: number, how: PickHow): void {
    const { rows } = this.now;
    const row = rows[Math.max(0, Math.min(index, rows.length - 1))];
    if (!row) return;
    this.pick(row.name, how);
    this.set({ reveal: { index: rows.indexOf(row) } });
  }
  get cursor(): number {
    const { rows, picked } = this.now;
    return picked.cursor === null ? -1 : rows.findIndex((r) => r.name === picked.cursor);
  }
  land(name: string): void {
    const at = this.now.rows.findIndex((r) => r.name === name);
    if (at >= 0) this.moveTo(at, "one");
  }
  /** The first name with these letters at its head, from the cursor on. */
  find(letters: string): void {
    const { rows } = this.now;
    const want = letters.toLocaleLowerCase();
    const from = Math.max(0, this.cursor);
    const at = [...rows.keys()].map((i) => (i + from) % rows.length).find((i) => rows[i]!.name.toLocaleLowerCase().startsWith(want));
    if (at !== undefined) this.moveTo(at, "one");
  }

  shows(end: End, folder: string): boolean {
    return sameEnd(this.now.end, end) && this.now.folder === folder;
  }
  /** What a relaunch opens it with. */
  get kept(): { end: string; folder: string; sort: FileSort; hidden: boolean } {
    const { end, folder, sort, hidden } = this.now;
    return { end: endKey(end), folder, sort, hidden };
  }
}

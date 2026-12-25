import { bytesOf, textOf, type FileText } from "@shared/servers/text";
import { confirmChoice } from "../../../chrome/confirmQueue";
import { formatBytes } from "../../../lib/attachmentUpload";
import type { TextReader } from "../../../work/files/fileSession";
import type { TextPlace } from "../../../work/files/textPlace";
import { faultOf, wholeOf, type EndFiles } from "./ends";
import { nameOf } from "./paths";
import { kindOf, LOG } from "./rows";
import { Store } from "./store";

/** The most of a picture or a PDF that is read into the window. */
const LOOK_MOST = 64 * 1024 * 1024;
const PIECE = 1024 * 1024;
const PICTURE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", svg: "image/svg+xml", ico: "image/x-icon" };
const pictureType = (name: string): string | undefined => PICTURE[name.split(".").at(-1)!.toLowerCase()];

export type FileFace =
  | { is: "waiting" }
  /** `at` counts the texts put in the editor: a new one is a new editor */
  | { is: "text"; text: FileText; version: string; at: number }
  | { is: "log"; size: number; editable: boolean }
  | { is: "picture"; url: string }
  | { is: "pdf"; bytes: Uint8Array }
  | { is: "none"; why: string }
  | { is: "fault"; code: string; words: string };

export interface OpenNow {
  face: FileFace;
  dirty: boolean;
  saving: boolean;
}

/** A file open in a pane: his edits are kept here, so another tab or page and back loses none. */
export class OpenFile extends Store<OpenNow> {
  readonly name: string;
  /** where he stands in the text */
  readonly place: { current: TextPlace | null } = { current: null };
  private typed: TextReader | null = null;
  private texts = 0;
  private over = false;

  constructor(
    readonly files: EndFiles,
    readonly file: string,
    private readonly size: number | undefined,
  ) {
    super({ face: { is: "waiting" }, dirty: false, saving: false });
    this.name = nameOf(file);
    void this.load();
  }

  private show(face: FileFace): void {
    const { face: was } = this.now;
    if (was.is === "picture") URL.revokeObjectURL(was.url);
    if (this.over) return void (face.is === "picture" && URL.revokeObjectURL(face.url));
    this.set({ face, dirty: false });
  }

  async load(as?: "text"): Promise<void> {
    const kind = kindOf(this.name);
    const { files, file, size = 0 } = this;
    try {
      if (!as && LOG.test(this.name)) return this.show({ is: "log", size, editable: true });
      const type = pictureType(this.name);
      if (type || kind === "pdf") {
        if (size > LOOK_MOST) return this.show({ is: "none", why: `It is ${formatBytes(size)}: too large to show here.` });
        const { bytes } = await wholeOf(await files.piece(file, 0, PIECE), (offset) => files.piece(file, offset, PIECE));
        return this.show(type ? { is: "picture", url: URL.createObjectURL(new Blob([bytes.slice().buffer], { type })) } : { is: "pdf", bytes });
      }
      if (kind !== "text" && kind !== "other" && !as) return this.show({ is: "none", why: "Docket has no view for it here." });
      await this.readText();
    } catch (err) {
      const { code, words } = faultOf(err);
      if (code === "too-large" && (kind === "text" || kind === "other")) return this.show({ is: "log", size, editable: false });
      this.show({ is: "fault", code, words });
    }
  }
  private async readText(): Promise<void> {
    const got = await this.files.open(this.file);
    const text = textOf(got.bytes);
    this.typed = null;
    this.show(text ? { is: "text", text, version: got.version, at: ++this.texts } : { is: "none", why: "It is not text." });
  }

  typedNow(text: TextReader): void {
    this.typed = text;
    if (!this.now.dirty) this.set({ dirty: true });
  }
  /** Undo changes: the text as it was opened or last saved. */
  revert(): void {
    const { face } = this.now;
    if (face.is !== "text") return;
    this.typed = null;
    this.show({ ...face, at: ++this.texts });
  }

  /** Saves what he typed; asks first where the file is another by now. False: not saved. Throws what else went wrong. */
  async save(): Promise<boolean> {
    const { face, saving, dirty } = this.now;
    if (face.is !== "text" || saving || !dirty) return !dirty;
    const reader = this.typed;
    const text = reader?.read() ?? face.text.text;
    this.set({ saving: true });
    try {
      let base: string | null = face.version;
      for (;;) {
        try {
          const version = await this.files.save(this.file, bytesOf(text, face.text), base);
          // what he typed while it was on its way is still to save
          const later = this.typed !== reader;
          this.set({ face: { ...face, text: { ...face.text, text }, version }, dirty: later });
          if (!later) this.typed = null;
          return true;
        } catch (err) {
          if (faultOf(err).code !== "changed-since") throw err;
        }
        const answer = await confirmChoice({ title: `“${this.name}” changed on ${this.files.name}`, body: "Somebody saved it after you opened it. Replace puts your text in place of theirs.", action: "Replace", danger: true, other: "Open theirs", focusOther: true });
        if (answer === null) return false;
        if (answer === "other") return await this.readText(), false;
        // theirs may be gone altogether: then this is a new file
        base = await this.files.open(this.file).then(
          (theirs) => theirs.version,
          (err) => {
            if (faultOf(err).code === "no-file") return null;
            throw err;
          },
        );
      }
    } finally {
      this.set({ saving: false });
    }
  }

  /** Before it closes: unsaved words are saved, dropped or kept open. */
  async mayClose(): Promise<boolean> {
    if (!this.now.dirty) return true;
    const answer = await confirmChoice({ title: `Save your changes to “${this.name}”?`, body: `It is on ${this.files.name}. Without a save they are lost.`, action: "Save", other: "Don't save" });
    return answer === "other" ? true : answer === "action" ? this.save() : false;
  }
  /** On his return: a file he has not touched is shown as it is now. */
  async revisit(): Promise<void> {
    const { face, dirty, saving } = this.now;
    if (face.is !== "text" || dirty || saving) return;
    const got = await this.files.open(this.file).catch(() => null);
    const text = got && got.version !== face.version && !this.now.dirty ? textOf(got.bytes) : null;
    if (got && text) this.show({ is: "text", text, version: got.version, at: ++this.texts });
  }
  close(): void {
    this.over = true;
    if (this.now.face.is === "picture") URL.revokeObjectURL(this.now.face.url);
  }
}

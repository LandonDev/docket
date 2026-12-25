import type { EndFiles } from "./ends";
import { faultOf } from "./ends";
import { Store } from "./store";

const TAIL = 256 * 1024;
const PIECE = 1024 * 1024;
/** What the window keeps of a log he follows; the start goes first. */
const KEEP = 4 * 1024 * 1024;
export const FOLLOW_MS = 1_000;

/** A terminal's colours and moves, which a log file often holds, are no words. */
// eslint-disable-next-line no-control-regex
const plain = (text: string): string => text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\r(?=\n)/g, "");

export interface LogNow {
  /** what is shown, in the parts it came in */
  parts: readonly { id: number; text: string; bytes: number }[];
  /** bytes of the file before the first part */
  before: number;
  following: boolean;
  waiting: boolean;
  /** the file was cut or began anew while he followed it */
  anew: boolean;
  fault: string | null;
}

/** The end of a log, and what is added to it while he looks. */
export class LogTail extends Store<LogNow> {
  private end = 0;
  private ids = 0;
  private words = new TextDecoder();
  private busy = false;

  constructor(
    private readonly files: EndFiles,
    private readonly file: string,
  ) {
    super({ parts: [], before: 0, following: true, waiting: true, anew: false, fault: null });
  }

  /** The newest of it: from its end at the first, then all that was added since. */
  async more(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (this.now.waiting) await this.open();
      for (let got = PIECE; got === PIECE; ) {
        const piece = await this.files.piece(this.file, this.end, PIECE, true);
        if (piece.size < this.end) {
          this.set({ parts: [], before: 0, anew: true });
          await this.open(piece.size);
          break;
        }
        got = piece.bytes.length;
        this.add(piece.bytes);
      }
      if (this.now.fault) this.set({ fault: null });
    } catch (err) {
      this.set({ fault: faultOf(err).words, waiting: false });
    } finally {
      this.busy = false;
    }
  }
  private async open(known?: number): Promise<void> {
    const size = known ?? (await this.files.piece(this.file, 0, 1, true)).size;
    this.end = Math.max(0, size - TAIL);
    this.words = new TextDecoder();
    const piece = await this.files.piece(this.file, this.end, PIECE, true);
    // from the start of a line, where it does not start with the file
    const cut = this.end > 0 ? piece.bytes.indexOf(10) + 1 : 0;
    this.set({ waiting: false, before: this.end + cut });
    this.end += cut;
    this.add(piece.bytes.subarray(cut));
  }
  private add(bytes: Uint8Array): void {
    if (!bytes.length) return;
    this.end += bytes.length;
    const text = plain(this.words.decode(bytes, { stream: true }));
    const parts = [...this.now.parts, { id: ++this.ids, text, bytes: bytes.length }];
    let { before } = this.now;
    for (let kept = this.end - before; parts.length > 1 && kept > KEEP; ) {
      const gone = parts.shift()!.bytes;
      kept -= gone;
      before += gone;
    }
    this.set({ parts, before });
  }
  /** The part before what is shown, up to where he can see it. */
  async earlier(): Promise<void> {
    const { before, parts } = this.now;
    if (this.busy || before <= 0) return;
    this.busy = true;
    try {
      const from = Math.max(0, before - TAIL);
      const { bytes } = await this.files.piece(this.file, from, before - from, true);
      const cut = from > 0 ? bytes.indexOf(10) + 1 : 0;
      this.set({ before: from + cut, parts: [{ id: ++this.ids, text: plain(new TextDecoder().decode(bytes.subarray(cut))), bytes: bytes.length - cut }, ...parts] });
    } catch (err) {
      this.set({ fault: faultOf(err).words });
    } finally {
      this.busy = false;
    }
  }
}

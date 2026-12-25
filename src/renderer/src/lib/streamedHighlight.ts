import { highlightGrown } from "./highlight";

let fences = 0;
const newKey = () => `fence:${++fences}`;

/**
 * One streaming fence's colours, kept as its lines: each answer adds the lines the fence gained (highlight.ts
 * `highlightGrown`). One ask is out at a time; a text that comes meanwhile waits, the newest alone. An ask that got
 * nothing (the worker threw, or died) keeps the lines there are, and the next starts from the fence's top.
 */
export class StreamedHighlight {
  private key = newKey();
  private asking = false;
  private next: { code: string; lang: string } | null = null;
  /** The text the lines colour, in its language; null before the first answer. */
  code: string | null = null;
  private lang = "";
  /** The markup shiki opens the block with, and each line's inner HTML. */
  open = "";
  lines: string[] = [];

  /** `onAnswer` hears each ask end, with lines or with none; `last` when no text waits. */
  constructor(private readonly onAnswer: (last: boolean) => void) {}

  /** Whether the lines are this text's. */
  has(code: string, lang: string): boolean {
    return this.code === code && this.lang === lang;
  }

  ask(code: string, lang: string): void {
    if (this.asking) {
      this.next = { code, lang };
      return;
    }
    this.asking = true;
    void highlightGrown(this.key, code, lang).then((grown) => {
      this.asking = false;
      if (grown && grown.from <= this.lines.length) {
        this.code = code;
        this.lang = lang;
        this.open = grown.open;
        this.lines = this.lines.slice(0, grown.from).concat(grown.lines);
      } else this.key = newKey();
      const next = this.next && !this.has(this.next.code, this.next.lang) ? this.next : null;
      this.next = null;
      this.onAnswer(next === null);
      if (next) this.ask(next.code, next.lang);
    });
  }
}

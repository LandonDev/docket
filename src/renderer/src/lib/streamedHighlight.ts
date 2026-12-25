import { highlightGrown } from "./highlight";

let fences = 0;

/**
 * One streaming fence's colours, kept as its lines: each answer adds the lines the fence gained (highlight.ts
 * `highlightGrown`). One ask is out at a time; a text that comes meanwhile waits, the newest alone.
 */
export class StreamedHighlight {
  private readonly key = `fence:${++fences}`;
  private asking = false;
  private next: { code: string; lang: string } | null = null;
  /** The text the lines colour, in its language; null before the first answer. */
  code: string | null = null;
  private lang = "";
  /** The markup shiki opens the block with, and each line's inner HTML. */
  open = "";
  lines: string[] = [];

  /** `onAnswer` hears each answer, before a waiting text is asked for. */
  constructor(private readonly onAnswer: () => void) {}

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
        this.onAnswer();
      }
      const next = this.next;
      this.next = null;
      if (next && !this.has(next.code, next.lang)) this.ask(next.code, next.lang);
    });
  }

  /** The block's markup, as a whole run writes it. */
  html(): string {
    return `${this.open}${this.lines.map((line) => `<span class="line">${line}</span>`).join("")}</code></pre>`;
  }
}

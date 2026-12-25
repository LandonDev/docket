import type { IParser } from "@xterm/xterm";
import type { RunOutput, ServerRun } from "@shared/contract-servers";

/**
 * The commands an agent ran on a server, read as one console: each command, its output as it comes, and how it ended.
 * Pure of the screen: `RunSink` writes (surfaces/servers/RunsConsole.tsx).
 */
export interface RunSink {
  /** a command starts; the line before it is closed */
  begin(run: ServerRun): void;
  text(run: ServerRun, text: string): void;
  end(run: ServerRun): void;
}

/** Commands read back when the console first shows; older ones come only when one of them is asked for. */
export const RUNS_SHOWN = 40;
/** Of a command that has ended, this much of the end of its output. */
export const TAIL_BYTES = 128 * 1024;
const WAIT_MS = 25_000;
const RETRY_MS = 2_000;
const live = (run: ServerRun): boolean => run.state === "running";

export class RunReader {
  private known = new Map<string, ServerRun>();
  private order: string[] = [];
  private at = 0;
  private reading = false;
  private over = false;

  constructor(
    private readonly ask: (p: { runId: string; after: number; waitMs?: number }) => Promise<RunOutput>,
    private readonly out: RunSink,
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** The thread's commands there as they stand, the oldest first. `first`: the oldest one to show. */
  set(runs: readonly ServerRun[], first: string | null = null): void {
    const from = this.order.length ? 0 : Math.min(Math.max(0, runs.length - RUNS_SHOWN), first ? Math.max(0, runs.findIndex((r) => r.id === first)) : runs.length);
    for (const run of runs.slice(from)) {
      if (!this.known.has(run.id)) this.order.push(run.id);
      this.known.set(run.id, run);
    }
    if (!this.reading) void this.read();
  }
  /** Whether a command stands in this console, or will. */
  has(runId: string): boolean {
    return this.known.has(runId);
  }
  close(): void {
    this.over = true;
  }

  /** One after another; one that still runs is followed beside those that come after it. */
  private async read(): Promise<void> {
    this.reading = true;
    while (!this.over && this.at < this.order.length) {
      const run = this.known.get(this.order[this.at++])!;
      this.out.begin(run);
      const all = this.follow(run);
      if (!live(run)) await all;
    }
    this.reading = false;
  }

  private async follow(run: ServerRun): Promise<void> {
    let after = live(run) ? 0 : Math.max(0, run.bytes - TAIL_BYTES);
    for (let gone = false; !this.over; ) {
      let got: RunOutput;
      try {
        got = await this.ask({ runId: run.id, after, ...(live(this.known.get(run.id)!) ? { waitMs: WAIT_MS } : {}) });
      } catch {
        // home is away, or the command is no longer kept: it is asked for again only while it may still be running
        if (gone || !live(this.known.get(run.id)!)) return this.over ? undefined : this.out.end(this.known.get(run.id)!);
        await this.wait(RETRY_MS);
        gone = !live(this.known.get(run.id)!);
        continue;
      }
      if (this.over) return;
      this.known.set(run.id, got.run);
      if (got.text) this.out.text(got.run, got.text);
      const more = got.next > after;
      after = got.next;
      if (!live(got.run) && (!more || after >= got.run.bytes)) return this.out.end(got.run);
    }
  }
}

/** The codes that move the cursor off its line, clear or scroll the screen, or open another one; and the modes a program sets. */
const MOVES = [..."ABEFHJLMSTdfrsu"].map((final) => ({ final })).concat([..."hlJsr"].map((final) => ({ prefix: "?", final })), [{ final: "h" }, { final: "l" }]);
/**
 * Commands share one console, so what one prints stays below what was printed before: a server can colour its words and
 * draw over its own line, and can not reach an earlier command's record. For good: the console never needs these itself.
 */
export function onlyForward(term: { parser: Pick<IParser, "registerCsiHandler" | "registerEscHandler"> }): void {
  const taken = (): boolean => true;
  for (const code of MOVES) term.parser.registerCsiHandler(code, taken);
  // back to a kept place, one line up, start afresh
  for (const final of "78Mc") term.parser.registerEscHandler({ final }, taken);
}

const plain = (text: string): string => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
const RESET = "\x1b[0m";

/** The line a command stands on, in the shape of the shell's own prompt. */
export function promptLine(run: ServerRun, server: { user: string; name: string; startIn: string | null } | null): string {
  const folder = run.folder ?? server?.startIn ?? "~";
  const at = server ? `\x1b[32m${plain(server.user)}@${plain(server.name)}${RESET}:\x1b[34m${plain(folder)}${RESET}$ ` : "$ ";
  return at + plain(run.command.replace(/\n(?!$)/g, "\n> ")).replace(/\n$/, "").replace(/\n/g, "\r\n");
}

/** How it ended, in a word. */
export function endLine(run: ServerRun): string {
  if (run.state === "stopped") return run.error ? `stopped. ${run.error}` : "stopped";
  if (run.state === "refused") return "denied";
  if (run.signal) return `ended by ${run.signal}`;
  if (run.exit !== null) return `exit ${run.exit}`;
  return run.error ?? "did not finish";
}
export const endedWell = (run: ServerRun): boolean => run.exit === 0 && !run.signal;

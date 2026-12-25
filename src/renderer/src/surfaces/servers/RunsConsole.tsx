import type { IMarker, Terminal } from "@xterm/xterm";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Server, ServerRun } from "@shared/contract-servers";
import { useDocumentVisible, usePaneVisible } from "../../hooks/paneVisibility";
import { SCHEME_CHANGE_EVENT } from "../../lib/appearance";
import { endedWell, endLine, onlyForward, promptLine, RunReader } from "../../lib/serverRuns";
import { servers } from "../../lib/servers";
import { cellSize, terminalScrollbarWidth } from "../../lib/terminalLayout";
import { consoleScheme } from "../TerminalView";
import { TerminalFind } from "./ServerTerminal";
import { serverXterm } from "./serverXterm";
import { watchSelection, type TerminalSelection } from "./terminalQuote";
import "@xterm/xterm/css/xterm.css";

const nothing = (): void => {};

/**
 * The commands a thread ran on one server, as a shell would show them: the prompt and the command, its output as it
 * comes, and its exit code (docs/agents/servers.md "9. Terminals in threads"). Read only: a command has no keyboard.
 */
export function RunsConsole({ runs, server, goto, label, onSelect }: { runs: readonly ServerRun[]; server: Server | null; goto: { id: string; press: number } | null; label: string; onSelect?: (selection: TerminalSelection | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const console_ = useRef<RunsScreen | null>(null);
  const selected = useRef(onSelect);
  useEffect(() => {
    selected.current = onSelect;
  });
  const visible = [usePaneVisible(), useDocumentVisible()].every(Boolean);
  const [link, setLink] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const findField = useRef<HTMLInputElement>(null);
  const termNow = useCallback(() => console_.current?.term ?? null, []);
  // a command older than those read back when it first showed: the console starts again from it
  const [first, setFirst] = useState<string | null>(null);
  const named = useRef(server);
  useEffect(() => {
    named.current = server;
  });

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const made = serverXterm(el, null, {
      type: nothing,
      mine: () => false,
      find: () => {
        setFinding(true);
        requestAnimationFrame(() => findField.current?.select());
      },
      link: setLink,
    });
    Object.assign(made.term.options, { ...consoleScheme(), cursorBlink: false, cursorInactiveStyle: "none", cursorStyle: "bar", cursorWidth: 1, disableStdin: true });
    made.term.write("\x1b[?25l", () => onlyForward(made.term));
    const screen = new RunsScreen(made.term, () => named.current);
    const reader = new RunReader((p) => servers.call("servers.run.output", p), screen);
    screen.reader = reader;
    console_.current = screen;
    const fit = (): void => {
      const cell = cellSize(made.term);
      const width = el.clientWidth - terminalScrollbarWidth(made.term.options.overviewRuler);
      if (cell && width > 8 && el.clientHeight > 8) made.term.resize(Math.max(2, Math.floor(width / cell.width)), Math.max(1, Math.floor(el.clientHeight / cell.height)));
    };
    const observer = new ResizeObserver(() => fit());
    observer.observe(el);
    const painted = made.term.onRender(() => {
      painted.dispose();
      fit();
    });
    const scheme = (): void => void Object.assign(made.term.options, consoleScheme());
    window.addEventListener(SCHEME_CHANGE_EVENT, scheme);
    const quote = watchSelection(made.term, el, selected);
    return () => {
      reader.close();
      quote();
      observer.disconnect();
      window.removeEventListener(SCHEME_CHANGE_EVENT, scheme);
      console_.current = null;
      made.dispose();
    };
  }, [first]);

  useEffect(() => {
    if (visible) console_.current?.reader?.set(runs, first);
  }, [runs, first, visible]);

  const id = goto?.id ?? null;
  const press = goto?.press ?? 0;
  const there = !!id && runs.some((r) => r.id === id);
  useEffect(() => {
    if (!id || !there) return;
    if (console_.current?.reader?.has(id)) console_.current.show(id);
    else setFirst(id);
  }, [id, press, there, first]);

  return (
    <div role="group" aria-label={label} data-slot="runs-console" className="docket-terminal relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={host} className="docket-terminal-host min-h-0 min-w-0 flex-1 overflow-hidden" />
      {finding ? <TerminalFind find={termNow} field={findField} onClose={() => setFinding(false)} /> : null}
      {link ? <div className="pointer-events-none absolute start-2 bottom-2 z-10 max-w-[min(36rem,calc(100%-1rem))] truncate rounded-md border border-border bg-popover px-2 py-1 text-xs leading-4 text-muted-foreground">{link}</div> : null}
    </div>
  );
}

const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const RESET = "\x1b[0m";

/** Where the commands are written, and which line each starts on. */
class RunsScreen {
  reader: RunReader | null = null;
  private readonly lines = new Map<string, IMarker>();
  private wanted: string | null = null;
  /** the command whose words came last */
  private last: string | null = null;
  private atStart = true;

  constructor(
    readonly term: Terminal,
    private readonly server: () => Server | null,
  ) {}

  begin(run: ServerRun): void {
    this.open(run.id);
    // where the cursor stands once all before it is drawn
    this.term.write("", () => {
      const line = this.term.registerMarker(0);
      if (line) this.lines.set(run.id, line);
    });
    this.term.write(`${promptLine(run, this.server())}\r\n`, () => this.wanted === run.id && this.show(run.id));
    this.atStart = true;
  }
  text(run: ServerRun, text: string): void {
    if (this.last !== run.id) this.again(run);
    // a command has no terminal, so its lines end in a line feed alone
    this.term.write(text.replace(/\r?\n/g, "\r\n"));
    this.atStart = text.endsWith("\n");
  }
  end(run: ServerRun): void {
    if (this.last !== run.id) this.again(run);
    this.open(run.id);
    // RESET: whatever colour it left on
    this.term.write(`${RESET}${endedWell(run) ? DIM : RED}${endLine(run)}${RESET}\r\n`, () => this.wanted === run.id && this.show(run.id));
    this.atStart = true;
  }
  /** Brings a command's line to the top. */
  show(id: string): void {
    const line = this.lines.get(id);
    if (!line || line.isDisposed) return void (this.wanted = id);
    this.wanted = null;
    this.term.scrollToLine(line.line);
  }

  private open(id: string): void {
    if (!this.atStart) this.term.write("\r\n");
    this.last = id;
  }
  /** Two run at once: whose words these are is said again, as `tail` does for its files. */
  private again(run: ServerRun): void {
    this.open(run.id);
    this.term.write(`${DIM}$ ${run.command.split("\n")[0].slice(0, 80).replace(/[\u0000-\u001f\u007f-\u009f]/g, "")}${RESET}\r\n`);
  }
}

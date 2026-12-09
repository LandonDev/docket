import { Terminal } from "@xterm/xterm";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { TaskLog } from "@server/shared/contract";
import { ArrowDownLong, Check, ChevronDown, ChevronUp, Copy, Search, X } from "../chrome/icons";
import { Tip } from "../components/tip";
import { Button } from "../components/ui/button";
import { GroupInput, InputGroup } from "../components/ui/input";
import { SCHEME_CHANGE_EVENT } from "../lib/appearance";
import { COPIED_MS, copyText } from "../lib/clipboard";
import { dayTime } from "../lib/duration";
import { FRESH_MS } from "@server/shared/runWords";
import { keyHint, modOrCtrl } from "../lib/keys";
import { cellAt, consoleText, findCount, findHits, stepHit, type ConsoleCell, type ConsoleLine, type FindHit } from "../lib/runConsole";
import { taskLog } from "../lib/tcserver/commands";
import { fitTerminal } from "../lib/terminalLayout";
import { SwapIcon } from "../motion/IconSwap";
import { consoleScheme, monoFont } from "./TerminalView";
import "@xterm/xterm/css/xterm.css";

/** How often the output is read again while the console is on screen. */
export const RUN_POLL_MS = 1_000;
/** Lines kept to scroll back through. */
const SCROLLBACK = 20_000;

const dim = (text: string) => `\x1b[2m${text}\x1b[0m\r\n`;

/** Which output a console reads: a running item of a thread, and which of its sources. */
export interface RunConsoleSource {
  sessionId: string;
  taskId: string;
  /** An index into the item's sources (a log its command names); absent reads its own output. */
  source?: number;
  /** Its command, the first line of its own output (a log does not repeat it). */
  command?: string | null;
}

/**
 * The live output of one thing a thread runs (the Activity section's console):
 * xterm, read-only, with the command's own colours, read through
 * `session.taskLog` from the offset it last read, once a second while it is
 * on screen. It follows the end as the command prints; a reader who scrolls
 * up stays where they are, and "Latest" brings them back. Find (⌘F with the
 * console focused) steps through every place a word stands, newest first;
 * Copy takes the whole output as printed (a selection copies with ⌘C).
 *
 * Its row above the output carries what the caller puts there (`lead`: the
 * item's one fact, its sources; `trailing`: its Stop) with Find and Copy
 * between them; with Find open the field takes the lead's place in the same
 * row, so the output never moves. The read falls from the item's file to the call's output in
 * the transcript when the file goes (a command of the open turn ends): the
 * console starts over on the new source, reads it once and stops asking.
 */
export function RunConsole({
  source,
  active,
  lead,
  trailing,
  read = taskLog,
  onOwn,
  dated,
  datedFrom,
  named = false,
  lineWords,
}: {
  source: RunConsoleSource;
  /** On screen: the output is read only then. */
  active: boolean;
  lead?: ReactNode;
  trailing?: ReactNode;
  read?: (sessionId: string, taskId: string, from?: number, source?: number) => Promise<TaskLog>;
  /** The host read the item's own output in place of the source asked for (that log is gone, or cannot be read):
   *  the caller shows "Output" as the place read. */
  onOwn?: () => void;
  /** The last output a line near the console says for this item, as a time (its life's `lastOutputAt`, on its row
   *  or the thread's line), and the source it is of (`datedFrom`, `lastFrom`); absent once it has ended, or where
   *  the line says no time (a count). A named log's last write is left out only when that line dates this same log
   *  at that time: another source's time, a source not known (an older host), an older write is said. */
  dated?: number;
  datedFrom?: string;
  /** No tab names the log here (the console under the thread's line): the console says its name, unless the line's
   *  own words (`lineWords`) say it already. */
  named?: boolean;
  lineWords?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<() => void>(() => {});
  const [behind, setBehind] = useState(false);
  const [failed, setFailed] = useState(false);
  /** A read came back with nothing to show: the console says so until the first output. Before any read has come
   *  back it says nothing, which is no fact yet. */
  const [empty, setEmpty] = useState(false);
  /** The named log on screen as itself: its name where no tab says it, and when it was last written unless a nearby
   *  line says that time already. Set only when it changes, so a log that grows re-renders nothing. */
  const [stamp, setStamp] = useState<{ name: string | null; at: number | null }>({ name: null, at: null });
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState<{ at: number; count: number }>({ at: -1, count: 0 });
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  const findField = useRef<HTMLInputElement>(null);

  const { sessionId, taskId, source: index, command } = source;
  const ownRef = useRef(onOwn);
  const datedRef = useRef({ at: dated, from: datedFrom, words: lineWords });
  useEffect(() => {
    ownRef.current = onOwn;
    datedRef.current = { at: dated, from: datedFrom, words: lineWords };
  }, [onOwn, dated, datedFrom, lineWords]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const term = new Terminal({
      disableStdin: true,
      convertEol: true,
      cursorBlink: false,
      cursorInactiveStyle: "none",
      cursorStyle: "bar",
      fontFamily: monoFont(),
      fontSize: 12,
      lineHeight: 1.3,
      scrollback: SCROLLBACK,
      allowTransparency: true,
      smoothScrollDuration: 0,
      ...consoleScheme(),
    });
    term.open(host);
    termRef.current = term;
    let closed = false;

    const onCopy = (event: ClipboardEvent) => {
      const text = term.getSelection();
      if (!text) return;
      event.clipboardData?.setData("text/plain", text);
      event.preventDefault();
    };
    host.addEventListener("copy", onCopy);
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown" || !modOrCtrl(e)) return true;
      const key = e.key.toLowerCase();
      // ⌘C with a selection goes to the copy event above; ⌘F opens Find here, never the window's.
      if (key === "c" && term.hasSelection()) return false;
      if (key === "f") {
        e.preventDefault();
        e.stopPropagation();
        setFinding(true);
        requestAnimationFrame(() => findField.current?.select());
        return false;
      }
      return true;
    });

    const onScheme = () => void Object.assign(term.options, consoleScheme());
    window.addEventListener(SCHEME_CHANGE_EVENT, onScheme);

    // Behind: the reader has scrolled up from the end, so new output no longer moves what they read.
    const place = () => {
      if (closed) return;
      const buffer = term.buffer.active;
      setBehind(buffer.viewportY < buffer.baseY);
    };
    const scrolled = term.onScroll(place);
    let placeFrame = 0;
    const onWheel = () => {
      if (placeFrame) return;
      placeFrame = requestAnimationFrame(() => {
        placeFrame = 0;
        place();
      });
    };
    host.addEventListener("wheel", onWheel, { passive: true });

    let raf = 0;
    const fit = () => {
      if (!closed) fitTerminal(term, host, "shell");
    };
    fitRef.current = fit;
    const observer = new ResizeObserver(() => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        fit();
      });
    });
    observer.observe(host);
    requestAnimationFrame(fit);

    return () => {
      closed = true;
      if (raf) cancelAnimationFrame(raf);
      if (placeFrame) cancelAnimationFrame(placeFrame);
      observer.disconnect();
      scrolled.dispose();
      fitRef.current = () => {};
      host.removeEventListener("copy", onCopy);
      host.removeEventListener("wheel", onWheel);
      window.removeEventListener(SCHEME_CHANGE_EVENT, onScheme);
      term.dispose();
      termRef.current = null;
    };
    // One terminal per item and source: another starts clean.
  }, [sessionId, taskId, index]);

  // The read: from the offset last read, once a second while on screen. A hidden console keeps what it has and
  // catches up from its offset when it shows again.
  // `blank`: null until a read comes back, then whether nothing has been written. `mark`: the last file read's mark of
  // the bytes just before `from`, which the next read's `seam` must match for its text to follow on.
  const offset = useRef<{ key: string; from: number | undefined; shown: TaskLog["source"] | null; blank: boolean | null; file?: string; mark?: string }>({ key: "", from: undefined, shown: null, blank: null });
  useEffect(() => {
    const term = termRef.current;
    if (!term || !active) return;
    const key = `${sessionId}\n${taskId}\n${index ?? ""}`;
    if (offset.current.key !== key) offset.current = { key, from: undefined, shown: null, blank: null };
    const state = offset.current;
    setEmpty(state.blank === true);
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const head = () => {
      if (command && index === undefined) term.write(dim(`$ ${command.split("\n")[0]}`));
    };
    if (state.shown === null) head();
    const again = () => {
      if (alive) timer = setTimeout(poll, RUN_POLL_MS);
    };
    // Start over: the terminal and its head line cleared, nothing said until the next read, read again at once.
    const restart = () => {
      term.reset();
      head();
      state.from = undefined;
      state.mark = undefined;
      state.blank = null;
      setEmpty(false);
      timer = setTimeout(poll, 0);
    };
    const took = (log: TaskLog) => {
      if (!alive) return;
      setFailed(false);
      if (index !== undefined && log.own) {
        // Not the place asked for: the caller moves to "Output", which starts a console of its own.
        ownRef.current?.();
        return;
      }
      if (state.shown !== null && log.source !== state.shown && log.source !== "none" && state.from !== undefined) {
        // The output moved (the item's file gave way to the call's result): start over on it.
        state.shown = log.source;
        restart();
        return;
      }
      if (log.source === "file" && state.from !== undefined) {
        // The path holds another file now (the log was removed and made again), or the bytes before the place read
        // are not the ones read there (written over in place, and maybe grown past that place since): start over,
        // from its tail. A host that sends no `file` or `seam` is read on as before.
        const other = state.file !== undefined && log.file !== undefined && log.file !== state.file;
        const over = state.mark !== undefined && log.seam !== undefined && log.seam !== state.mark;
        if (other || over) {
          if (log.file !== undefined) state.file = log.file;
          restart();
          return;
        }
      }
      if (log.file !== undefined) state.file = log.file;
      if (state.from !== undefined && log.source !== "none" && log.next < state.from) {
        // The file was written over (a command run again into the same log): what was read is no longer in it.
        term.reset();
        head();
      }
      if (log.data) term.write(log.data);
      if (index !== undefined && log.source === "file") {
        const said = datedRef.current;
        const same = said.at !== undefined && said.from !== undefined && said.from === log.name && log.lastAt !== undefined && Math.abs(log.lastAt - said.at) < FRESH_MS;
        const at = log.lastAt !== undefined && !same ? log.lastAt : null;
        const name = named && log.name && !said.words?.includes(log.name) ? log.name : null;
        setStamp((prev) => (prev.at === at && prev.name === name ? prev : { name, at }));
      }
      const blank = state.blank !== false && !log.data;
      if (blank !== state.blank) {
        state.blank = blank;
        setEmpty(blank);
      }
      if (log.source !== "none") {
        state.from = log.next;
        state.shown = log.source;
        state.mark = log.source === "file" ? log.mark : undefined;
      } else if (state.shown === null) state.shown = "none";
      // A call's result in the transcript is the whole of its output: nothing more will come.
      if (log.source !== "transcript") again();
    };
    const failedRead = () => {
      if (!alive) return;
      // The host is out of reach or the read failed: say so, keep what was read.
      setFailed(true);
      again();
    };
    function poll(): void {
      read(sessionId, taskId, state.from, index).then(took, failedRead);
    }
    poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [active, sessionId, taskId, index, command, read, named]);

  useEffect(() => {
    if (active) fitRef.current();
  }, [active]);

  useEffect(
    () => () => {
      if (copiedTimer.current != null) window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  /** The buffer's rows as text, top to bottom. */
  const lines = useCallback((): ConsoleLine[] => {
    const buffer = termRef.current?.buffer.active;
    if (!buffer) return [];
    const out: ConsoleLine[] = [];
    for (let i = 0; i < buffer.length; i++) {
      const line = buffer.getLine(i);
      // A row the next one continues is kept whole, a printed blank at its end with it; a cell left unused there (a
      // wide character that did not fit went to the next row) was never printed and is cut.
      const continued = !!buffer.getLine(i + 1)?.isWrapped;
      let text = line?.translateToString(!continued) ?? "";
      if (line && continued) {
        let unused = 0;
        for (let x = line.length - 1; x >= 0 && line.getCell(x)?.getChars() === "" && line.getCell(x)?.getWidth() === 1; x--) unused++;
        if (unused) text = text.slice(0, text.length - unused);
      }
      out.push({ text, wrapped: !!line?.isWrapped });
    }
    return out;
  }, []);

  /** Select a hit, from its first cell to its last (a wide character is two; a hit may run on to the next row), and
   *  bring it to the middle of the console. */
  const show = useCallback((found: FindHit) => {
    const term = termRef.current;
    if (!term) return;
    const cell = (row: number, offset: number): number => {
      const line = term.buffer.active.getLine(row);
      const cells: ConsoleCell[] = [];
      for (let x = 0; line && x < term.cols; x++) {
        const c = line.getCell(x);
        cells.push({ chars: c?.getChars() ?? "", width: c?.getWidth() ?? 1 });
      }
      return cellAt(cells, offset);
    };
    const from = cell(found.row, found.col);
    const to = cell(found.endRow, found.endCol);
    term.select(from, found.row, (found.endRow - found.row) * term.cols + to - from);
    term.scrollToLine(Math.max(0, found.row - Math.floor(term.rows / 2)));
    const buffer = term.buffer.active;
    setBehind(buffer.viewportY < buffer.baseY);
  }, []);

  /** Step to the next hit (or the one before): the output may have grown since the last step, so it is read again. */
  const step = useCallback(
    (back: boolean, word?: string, start?: number) => {
      const text = word ?? query;
      const hits = findHits(lines(), text);
      const at = stepHit(hits.length, start ?? hit.at, back);
      setHit({ at, count: hits.length });
      if (at >= 0) show(hits[at]);
      else termRef.current?.clearSelection();
    },
    [hit.at, lines, query, show],
  );

  const closeFind = () => {
    setFinding(false);
    setQuery("");
    setHit({ at: -1, count: 0 });
    termRef.current?.clearSelection();
    termRef.current?.focus();
  };

  const copyAll = () => {
    void copyText(consoleText(lines())).then(() => {
      setCopied(true);
      if (copiedTimer.current != null) window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
    });
  };

  const latest = () => {
    termRef.current?.scrollToBottom();
    setBehind(false);
  };

  return (
    <div data-slot="run-console" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* One row, the same height with Find open or closed: the field takes the lead's place, so the output under it
          never moves or changes size (a resize would drop the hit's selection). */}
      <div className="flex h-8 shrink-0 items-center gap-1 ps-3 pe-2 text-xs text-muted-foreground">
        {finding ? (
          <InputGroup
            className="-ms-1 h-7 min-w-0 flex-1"
            leading={<Search className="size-3.5 text-muted-foreground" />}
            trailing={
              <>
                <span aria-live="polite" className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {findCount(hit.count, hit.at, query)}
                </span>
                <Button variant="ghost" size="icon-xs" aria-label="Previous match" disabled={hit.count === 0} onClick={() => step(true)}>
                  <ChevronUp />
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label="Next match" disabled={hit.count === 0} onClick={() => step(false)}>
                  <ChevronDown />
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label="Close Find" onClick={closeFind}>
                  <X />
                </Button>
              </>
            }
          >
            <GroupInput
              ref={findField}
              aria-label="Find in the output"
              placeholder="Find"
              value={query}
              spellCheck={false}
              onChange={(e) => {
                const text = e.target.value;
                setQuery(text);
                // A new word starts from the newest output, which is what a reader looks for first.
                step(true, text, -1);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  step(!e.shiftKey);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  closeFind();
                }
              }}
            />
          </InputGroup>
        ) : (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
              {lead}
              {stamp.name !== null || stamp.at !== null ? (
                <span className="min-w-0 truncate tabular-nums">
                  {stamp.name !== null
                    ? stamp.at !== null
                      ? `${stamp.name}, written ${dayTime(stamp.at)}`
                      : stamp.name
                    : `Written ${dayTime(stamp.at as number)}`}
                </span>
              ) : null}
            </div>
            <Tip label="Find" shortcut={keyHint("mod+f")}>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Find in the output"
                className="text-muted-foreground"
                onClick={() => {
                  setFinding(true);
                  requestAnimationFrame(() => findField.current?.focus());
                }}
              >
                <Search />
              </Button>
            </Tip>
          </>
        )}
        <Tip label={copied ? "Copied" : "Copy the output"}>
          <Button variant="ghost" size="icon-xs" aria-label={copied ? "Copied" : "Copy the output"} className="text-muted-foreground" onClick={copyAll}>
            <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
          </Button>
        </Tip>
        {trailing}
      </div>
      <div className="relative min-h-0 min-w-0 flex-1">
        <div className="docket-terminal flex h-full w-full min-h-0 min-w-0 flex-col">
          <div ref={hostRef} role="log" aria-label="Output" tabIndex={-1} className="docket-terminal-host min-h-0 min-w-0 flex-1 overflow-hidden" />
        </div>
        {behind ? (
          <Button variant="secondary" size="xs" className="absolute end-4 bottom-3" onClick={latest}>
            <ArrowDownLong />
            Latest
          </Button>
        ) : null}
        {empty && !failed && !(command && index === undefined) ? (
          <p className="pointer-events-none absolute start-3 top-2 text-xs leading-5 text-muted-foreground">No output yet</p>
        ) : null}
        {failed ? (
          <p role="status" className="absolute start-3 bottom-3 rounded-md bg-card px-2 py-1 text-xs text-muted-foreground">
            Couldn't read the output
          </p>
        ) : null}
      </div>
    </div>
  );
}

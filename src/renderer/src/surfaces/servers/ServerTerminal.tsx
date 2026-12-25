import type { Terminal } from "@xterm/xterm";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { serversErrorOf } from "@shared/servers/words";
import { BusyLabel, Button } from "../../components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { Spinner } from "../../components/ui/spinner";
import { loadToast } from "../../components/ui/toaster";
import { useDocumentVisible, usePaneVisible } from "../../hooks/paneVisibility";
import { SCHEME_CHANGE_EVENT } from "../../lib/appearance";
import { cn } from "../../lib/cn";
import { findHits, stepHit } from "../../lib/runConsole";
import { serverTerminals, terminalFinders } from "../../lib/serverTerminals";
import { endWords, type TerminalStream, type TerminalView as StreamView } from "../../lib/serverStream";
import { selectHit, terminalLines } from "../../lib/terminalFind";
import { cellSize, terminalScrollbarWidth } from "../../lib/terminalLayout";
import { FindField } from "../FindField";
import { consoleScheme, terminalScheme } from "../TerminalView";
import { FONT_SIZE, serverXterm } from "./serverXterm";
import { watchSelection, type TerminalSelection } from "./terminalQuote";
import "@xterm/xterm/css/xterm.css";

/** A terminal nobody has looked at for this long lets its xterm go; its stream stays, and gives the screen back when it shows. */
const PARK_MS = 60_000;
/** A wait or a drop shorter than this is not spoken of. */
const QUIET_MS = 400;
const DROPPED_MS = 1_000;
/** The smallest a watched screen is drawn, for a window much smaller than the one that drives. */
const FONT_LEAST = 5;

const NONE: StreamView = { status: { at: "opening" }, mine: false, driver: null, taking: true, size: null };
/** Made here, not where it is set: a function made beside an xterm keeps the whole of it, 8 MB, for as long as it lives. */
const nothing = (): void => {};
const never = (): (() => void) => () => {};
const useStream = (stream: TerminalStream | null): StreamView => useSyncExternalStore(stream?.subscribe ?? never, stream?.read ?? (() => NONE));

/** `on`, once it has held for `ms`; off at once. `first`: it counts as held already when it is on from the start. */
function useHeld(on: boolean, ms: number, first = false): boolean {
  const [held, setHeld] = useState(first && on);
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => setHeld(true), ms);
    return () => {
      clearTimeout(t);
      setHeld(false);
    };
  }, [on, ms]);
  return on && held;
}

/**
 * A terminal on a server, live in this window (docs/agents/servers.md "4. Terminal stream"). Its driver's window gives
 * it its size; any other shows that whole screen, drawn smaller when it must be. Take over and Hand back stand in the
 * bar above it (`TerminalVerb`). Off screen it draws nothing and asks for nothing.
 */
export function ServerTerminal({
  env,
  terminalId,
  drive = true,
  shown = true,
  focus = false,
  looks = 0,
  label = "Terminal",
  onFocus,
  onType,
  onSelect,
  after,
}: {
  /** home, whose host answers for every server, those another computer reaches too */
  env: string;
  terminalId: string;
  /** takes the keyboard while nobody has it; a thread's terminal is watched until he takes over */
  drive?: boolean;
  /** false for one behind another tab */
  shown?: boolean;
  /** has the caret as it shows */
  focus?: boolean;
  /** and again as this changes */
  looks?: number;
  label?: string;
  onFocus?: () => void;
  /** hears his keys too, once they are on their way */
  onType?: (data: string | Uint8Array) => void;
  /** the text he selected and where it stands; null once it is let go (terminalQuote.ts) */
  onSelect?: (selection: TerminalSelection | null) => void;
  /** what can be done about one that ended: open it again, close it */
  after?: ReactNode;
}) {
  const [stream, setStream] = useState<TerminalStream | null>(null);
  const view = useStream(stream);
  const pane = usePaneVisible();
  const page = useDocumentVisible();
  const visible = shown && pane && page;
  // one that opens behind another tab has no xterm until it shows
  const parked = useHeld(!visible, PARK_MS, true);
  const host = useRef<HTMLDivElement>(null);
  const xterm = useRef<{ term: Terminal; blank: boolean } | null>(null);
  const layout = useRef<() => void>(nothing);
  const findField = useRef<HTMLInputElement>(null);
  const termNow = useCallback(() => xterm.current?.term ?? null, []);
  const [link, setLink] = useState<string | null>(null);
  const selected = useRef(onSelect);
  useEffect(() => {
    selected.current = onSelect;
  });
  const [finding, setFinding] = useState(false);
  const heard = useRef(onType);
  useEffect(() => {
    heard.current = onType;
  }, [onType]);

  const openFind = useCallback(() => {
    setFinding(true);
    requestAnimationFrame(() => findField.current?.select());
  }, []);
  useEffect(() => (visible && !parked ? terminalFinders.add(terminalId, openFind) : undefined), [terminalId, visible, parked, openFind]);

  useEffect(() => {
    const held = serverTerminals.take(env, terminalId, drive);
    setStream(held.stream);
    return held.release;
  }, [env, terminalId, drive]);

  useEffect(() => {
    const el = host.current;
    if (!stream || parked || !el) return;
    const made = serverXterm(el, stream.read().size, {
      type: (data) => {
        stream.type(data);
        heard.current?.(data);
      },
      mine: () => stream.read().mine,
      link: setLink,
      find: openFind,
    });
    const { term } = made;
    xterm.current = { term, blank: true };
    const quote = watchSelection(term, el, selected);
    const fit = (): void => {
      const cell = cellSize(term);
      const width = el.clientWidth - terminalScrollbarWidth(term.options.overviewRuler);
      const height = el.clientHeight;
      const drawn = term.options.fontSize ?? FONT_SIZE;
      if (!cell || width < 8 || height < 8) return;
      if (stream.read().status.at !== "live") {
        // the line under it covers the rows past the cursor first, and only then the oldest ones
        el.scrollTop = Math.max(0, Math.ceil((term.buffer.active.cursorY + 1) * cell.height - height));
        return;
      }
      el.scrollTop = 0;
      const full = { width: (cell.width * FONT_SIZE) / drawn, height: (cell.height * FONT_SIZE) / drawn };
      const { mine, size } = stream.read();
      if (drawn === FONT_SIZE) stream.fit(Math.max(2, Math.floor(width / cell.width)), Math.max(1, Math.floor(height / cell.height)));
      const scale = mine || !size ? 1 : Math.min(1, width / (size.cols * full.width), height / (size.rows * full.height));
      let want = Math.max(FONT_LEAST, Math.floor(FONT_SIZE * scale * 2) / 2);
      if (want !== term.options.fontSize) term.options.fontSize = want;
      // a cell is drawn in whole pixels, so the last rows may still not fit
      for (let now = cellSize(term); size && !mine && now && want > FONT_LEAST && (size.cols * now.width > width || size.rows * now.height > height); now = cellSize(term)) term.options.fontSize = want -= 0.5;
      // back at full size after a while of watching: the room is measured in cells of that size
      if (mine && drawn !== FONT_SIZE) fit();
    };
    let frame = 0;
    const soon = (): void => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        fit();
      });
    };
    layout.current = soon;
    const observer = new ResizeObserver(soon);
    observer.observe(el);
    // the first paint measures the letters
    const first = term.onRender(() => {
      first.dispose();
      soon();
    });
    const scheme = (): void => void Object.assign(term.options, terminalScheme());
    window.addEventListener(SCHEME_CHANGE_EVENT, scheme);
    const taken = stream.onTaken(() => term.focus());
    soon();
    return () => {
      cancelAnimationFrame(frame);
      layout.current = nothing;
      observer.disconnect();
      window.removeEventListener(SCHEME_CHANGE_EVENT, scheme);
      taken();
      quote();
      stream.hide(true);
      xterm.current = null;
      setFinding(false);
      setLink(null);
      made.dispose();
    };
  }, [stream, parked, openFind]);

  useEffect(() => {
    const at = xterm.current;
    if (!stream || parked || !visible || !at) return;
    const { term } = at;
    stream.show({ write: (bytes, done) => term.write(bytes, done), resize: (cols, rows) => term.resize(cols, rows) }, at.blank);
    at.blank = false;
    return () => stream.hide(false);
  }, [stream, parked, visible]);

  const { cols, rows } = view.size ?? { cols: 0, rows: 0 };
  const live = view.status.at === "live";
  useEffect(() => {
    const term = xterm.current?.term;
    if (term) Object.assign(term.options, { cursorBlink: view.mine, cursorInactiveStyle: view.mine ? "outline" : "none" });
    layout.current();
  }, [view.mine, live, cols, rows, parked]);

  // nothing can be typed there any more
  const over = view.status.at === "ended";
  useEffect(() => {
    if (over) xterm.current?.term.write("\x1b[?25l");
  }, [over, parked]);

  useEffect(() => {
    if (focus && visible && !parked) xterm.current?.term.focus();
  }, [focus, visible, parked, stream, looks]);

  const { status } = view;
  const again = useHeld(status.at === "again", DROPPED_MS);
  const opening = useHeld(status.at === "opening", QUIET_MS);
  const line = view.size !== null && (again ? "Reconnecting" : status.at === "ended" ? endWords(status.end) : status.at === "refused" ? status.words : null);
  // with nothing to show under it, why there is nothing stands in its place
  const alone = view.size === null && (status.at === "ended" ? endWords(status.end) : status.at === "refused" ? status.words : null);
  const retry = again || status.at === "refused" ? (
    <Button variant="secondary" size="xs" onClick={() => stream?.retry()}>
      Retry
    </Button>
  ) : null;

  return (
    <div
      data-slot="server-terminal"
      role="group"
      aria-label={label}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onFocusCapture={(e) => {
        if (host.current?.contains(e.target)) stream?.focus(true);
        onFocus?.();
      }}
      onBlurCapture={() => stream?.focus(false)}
    >
      {alone ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{alone}</EmptyTitle>
          </EmptyHeader>
          {retry || after ? <EmptyContent>{retry ?? after}</EmptyContent> : null}
        </Empty>
      ) : null}
      {opening ? (
        <div role="status" className="absolute inset-0 grid place-items-center text-muted-foreground">
          <Spinner aria-label="Opening the terminal" />
        </div>
      ) : null}
      <div className={cn("docket-terminal flex min-h-0 min-w-0 flex-1 flex-col", alone && "hidden")} onMouseDown={() => xterm.current?.term.focus()}>
        <div ref={host} className="docket-terminal-host min-h-0 min-w-0 flex-1 overflow-hidden" />
      </div>
      {finding ? <TerminalFind find={termNow} field={findField} onClose={() => setFinding(false)} /> : null}
      {link && !line ? (
        <div className="pointer-events-none absolute start-2 bottom-2 z-10 max-w-[min(36rem,calc(100%-1rem))] truncate rounded-md border border-border bg-popover px-2 py-1 text-xs leading-4 text-muted-foreground">{link}</div>
      ) : null}
      {line ? (
        <div role="status" className="flex h-9 shrink-0 items-center gap-3 border-t border-border px-3 text-[13px] leading-5 text-foreground">
          <span className="min-w-0 flex-1 truncate">{line}</span>
          {status.at === "ended" ? after : retry}
        </div>
      ) : null}
    </div>
  );
}

/** Find over the terminal's corner: the screen under it keeps its size, so nothing on the server is told to redraw. */
export function TerminalFind({ find, field, onClose }: { find: () => Terminal | null; field: React.Ref<HTMLInputElement>; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState({ at: -1, count: 0 });
  // the hit is a selection made while the field has the focus: it is drawn as a console's
  useEffect(() => {
    const term = find();
    if (!term) return;
    Object.assign(term.options, consoleScheme());
    return () => void Object.assign(term.options, terminalScheme());
  }, [find]);
  const step = useCallback(
    (back: boolean, word: string, from: number) => {
      const term = find();
      if (!term) return;
      const hits = findHits(terminalLines(term), word);
      const at = stepHit(hits.length, from, back);
      setHit({ at, count: hits.length });
      if (at >= 0) selectHit(term, hits[at]);
      else term.clearSelection();
    },
    [find],
  );
  return (
    <div className="absolute end-4 top-2 z-10 w-72 max-w-[calc(100%-2rem)] rounded-lg bg-popover shadow-overlay">
      <FindField
        ref={field}
        className="h-8"
        label="Find in the terminal"
        query={query}
        hit={hit}
        onQuery={(text) => {
          setQuery(text);
          step(true, text, -1);
        }}
        onStep={(back) => step(back, query, hit.at)}
        onClose={() => {
          find()?.clearSelection();
          find()?.focus();
          onClose();
        }}
      />
    </div>
  );
}

/**
 * The one press beside a terminal, for the bar that holds its name: Take over while someone else has the keyboard, Hand
 * back on a thread's terminal while he has it. Nothing where neither can be pressed.
 */
export function TerminalVerb({ env, terminalId, agent }: { env: string; terminalId: string; /** a thread opened it */ agent: boolean }) {
  const stream = useSyncExternalStore(serverTerminals.subscribe, () => serverTerminals.of(env, terminalId));
  const { status, mine, taking } = useStream(stream);
  const [busy, setBusy] = useState(false);
  if (!stream || status.at !== "live" || taking || (mine && !agent)) return null;
  const press = (): void => {
    setBusy(true);
    void stream
      .press(!mine)
      .catch((err: unknown) => loadToast().then((toast) => toast.error(mine ? "Couldn't hand it back" : "Couldn't take over", { description: serversErrorOf(err instanceof Error ? err.message : "")?.words })))
      .finally(() => setBusy(false));
  };
  return (
    <Button data-terminal-verb variant={mine ? "default" : "secondary"} size="xs" disabled={busy} onClick={press}>
      <BusyLabel busy={busy} label={mine ? "Hand back" : "Take over"} />
    </Button>
  );
}

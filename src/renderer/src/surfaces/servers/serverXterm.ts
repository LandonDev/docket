import { Terminal, type IDisposable, type ILink } from "@xterm/xterm";
import { macCommand, modOrCtrl } from "../../lib/keys";
import { openUrl } from "../../lib/native";
import { IS_MAC } from "../../lib/platform";
import { isOscColorQuery, oscColorReply } from "../../lib/terminalChrome";
import { terminalCell } from "../../lib/terminalFind";
import { keepScrollbarTrue } from "../../lib/terminalLayout";
import { monoFont, oscColors, terminalScheme } from "../TerminalView";
import { blinkByTimer } from "./cursorBlink";

/**
 * The xterm of a server's terminal: the look and the keys of the app's own terminal (surfaces/TerminalView.tsx), with
 * a stranger at the other end. What a server prints is drawn and does nothing else here: it sets no title, reaches no
 * clipboard and answers no question of its own (the service answers those, once, for every window). A link opens on his
 * own press with the command key, a web address alone, and shows where it really goes first.
 */
export const FONT_SIZE = 13;

export interface ServerXtermOptions {
  /** his keys, pastes and mouse */
  type(data: string | Uint8Array): void;
  /** whether this window has the keyboard: only then is a program told the colours on this screen */
  mine(): boolean;
  find(): void;
  /** the address under the pointer; null when it leaves */
  link(uri: string | null): void;
}

/** A web address as the browser reads it, or null: what is shown and opened is the same, spelled out. */
export function webAddress(text: string): string | null {
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** What he pastes, with no control character in it: one could end the paste early and run the rest. */
// eslint-disable-next-line no-control-regex
export const cleanPaste = (text: string): string => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");

const ADDRESS = /https?:\/\/[^\s"'<>`{}|\\^]+/gi;
/** Rows a printed line is read over for its links. */
const LINK_ROWS = 20;

export function serverXterm(host: HTMLElement, size: { cols: number; rows: number } | null, o: ServerXtermOptions): { term: Terminal; dispose(): void } {
  const open = (event: MouseEvent, uri: string): void => {
    const address = webAddress(uri);
    if (address && modOrCtrl(event)) void openUrl(address);
  };
  const over = (uri: string): void => o.link(webAddress(uri));
  const term = new Terminal({
    ...(size ?? {}),
    cursorBlink: true,
    cursorStyle: "bar",
    fontFamily: monoFont(),
    fontSize: FONT_SIZE,
    lineHeight: 1,
    letterSpacing: 0,
    scrollback: 5000,
    allowTransparency: true,
    smoothScrollDuration: 0,
    ...terminalScheme(),
    macOptionIsMeta: IS_MAC,
    // xterm's own asks with the browser's dialog and opens a window
    linkHandler: { activate: (event, uri) => open(event, uri), hover: (_event, uri) => over(uri), leave: () => o.link(null) },
  });
  term.open(host);
  keepScrollbarTrue(term);
  const blink = blinkByTimer(term);

  const taken = (): boolean => true;
  const off: IDisposable[] = [
    term.onData((data) => o.type(data)),
    term.onBinary((data) => o.type(Uint8Array.from(data, (c) => c.charCodeAt(0)))),
    // Questions a program asks its terminal: what it is, where the cursor stands, which modes are on.
    term.parser.registerCsiHandler({ final: "c" }, taken),
    term.parser.registerCsiHandler({ prefix: ">", final: "c" }, taken),
    term.parser.registerCsiHandler({ prefix: "=", final: "c" }, taken),
    term.parser.registerCsiHandler({ final: "n" }, taken),
    term.parser.registerCsiHandler({ prefix: "?", final: "n" }, taken),
    term.parser.registerCsiHandler({ intermediates: "$", final: "p" }, taken),
    term.parser.registerCsiHandler({ prefix: "?", intermediates: "$", final: "p" }, taken),
    term.parser.registerCsiHandler({ final: "t" }, taken),
    term.parser.registerDcsHandler({ intermediates: "$", final: "q" }, taken),
    // The window's title, its icon, his clipboard, a notice on his desktop: not a server's to set or read.
    ...[0, 1, 2, 9, 52, 777].map((code) => term.parser.registerOscHandler(code, taken)),
    // The sixteen colours are the app's; a question about one of them goes unanswered.
    term.parser.registerOscHandler(4, taken),
    ...([10, 11, 12] as const).map((code) =>
      term.parser.registerOscHandler(code, (data) => {
        if (isOscColorQuery(data) && o.mine()) {
          const { fg, bg, cursor } = oscColors();
          o.type(oscColorReply(code, code === 10 ? fg : code === 11 ? bg : cursor));
        }
        return true;
      }),
    ),
    term.registerLinkProvider({ provideLinks: (y, answer) => answer(linksOn(term, y - 1, open, over, () => o.link(null))) }),
  ];

  term.attachCustomKeyEventHandler((event) => {
    if (!modOrCtrl(event) || event.altKey) return true;
    const key = event.key.toLowerCase();
    // ⌘F, and Ctrl+Shift+F where Ctrl+F is the shell's own
    if (key === "f" && (macCommand(event) || event.shiftKey)) {
      if (event.type === "keydown") {
        event.preventDefault();
        event.stopPropagation();
        o.find();
      }
      return false;
    }
    if (key === "c") return !term.hasSelection() && !macCommand(event);
    return key !== "v";
  });
  // in a full-screen program with no use for the mouse the wheel is not turned into arrow keys
  term.attachCustomWheelEventHandler(() => term.element?.classList.contains("enable-mouse-events") || term.buffer.active.type !== "alternate");

  const onCopy = (event: ClipboardEvent): void => {
    const text = term.getSelection();
    if (!text) return;
    event.clipboardData?.setData("text/plain", text);
    event.preventDefault();
  };
  // before xterm's own, which sends the text as it is
  const onPaste = (event: ClipboardEvent): void => {
    const text = event.clipboardData?.getData("text/plain");
    event.preventDefault();
    event.stopPropagation();
    if (text) term.paste(cleanPaste(text));
  };
  host.addEventListener("copy", onCopy);
  host.addEventListener("paste", onPaste, true);

  return {
    term,
    dispose: () => {
      host.removeEventListener("copy", onCopy);
      host.removeEventListener("paste", onPaste, true);
      for (const d of off) d.dispose();
      blink();
      term.dispose();
    },
  };
}

/** The web addresses printed on the line a row is part of, however many rows it wraps over. */
function linksOn(term: Terminal, row: number, activate: (event: MouseEvent, uri: string) => void, hover: (uri: string) => void, leave: () => void): ILink[] | undefined {
  const buffer = term.buffer.active;
  let first = row;
  while (first > 0 && row - first < LINK_ROWS && buffer.getLine(first)?.isWrapped) first--;
  const rows: { y: number; from: number }[] = [];
  let line = "";
  for (let y = first; y === first || (buffer.getLine(y)?.isWrapped && y - first < LINK_ROWS); y++) {
    rows.push({ y, from: line.length });
    line += buffer.getLine(y)?.translateToString(false) ?? "";
  }
  const cell = (at: number): { x: number; y: number } => {
    const r = rows.findLast((x) => x.from <= at)!;
    return { x: terminalCell(term, r.y, at - r.from) + 1, y: r.y + 1 };
  };
  const links: ILink[] = [];
  for (const m of line.matchAll(ADDRESS)) {
    const text = m[0].replace(/[)\].,;:!?]+$/, (end) => (end.includes(")") && m[0].includes("(") ? ")" : ""));
    if (!webAddress(text)) continue;
    links.push({ text, range: { start: cell(m.index), end: cell(m.index + text.length - 1) }, activate, hover: (_event, uri) => hover(uri), leave });
  }
  return links.length ? links : undefined;
}

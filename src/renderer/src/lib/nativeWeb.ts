/**
 * The bundle served at `/ui` by the fixed port runs in a plain browser:
 * there is no preload, so `window.api` is absent. This object has the same
 * shape and gives every Electron-only command a browser answer: an ask is
 * the app's own confirm dialog and a message a toast (never the browser's
 * confirm or alert), links open in a tab, the terminal says it needs the
 * desktop app, and window chrome, updates and appshots are inert. Those
 * refusals are the last resort: the controls that would reach them are not
 * drawn (`desktopOnly`), and a desktop-only surface reached anyway says
 * `DESKTOP_ONLY_LINE`. The slot is `web`, so the browser keeps its own
 * workspace snapshot and never overwrites the desktop layout.
 */
import { logoAssetUrl } from "@server/shared/assets";
import { confirmAction, type ConfirmRequest } from "../chrome/confirmQueue";

type Api = typeof window.api;

const DESKTOP_ONLY = "needs the desktop app";
const needsDesktop = (what: string) => Promise.reject(new Error(`${what} ${DESKTOP_ONLY}`));
const noop = () => {};
const done = () => Promise.resolve();

/** sonner rides the toast chunk, out of the first paint; loaded once, on the first message. */
let sonner: Promise<typeof import("sonner")> | undefined;

/** A dialog's text as a title and the rest: its first line, then what follows the blank line. */
function splitText(text: string): { title: string; body?: string } {
  const [first, ...rest] = text.split("\n");
  const body = rest.join("\n").trim();
  return { title: first.trim(), ...(body ? { body } : {}) };
}

/** The desktop's native ask as the app's confirm: its title (else the
 *  text's first line), the text, the OK label as the verb; a warning asks
 *  in red. */
export function askRequest(
  text: string,
  options?: { title?: string; kind?: "info" | "warning" | "error"; okLabel?: string },
): ConfirmRequest {
  const split = options?.title ? { title: options.title, body: text } : splitText(text);
  return {
    title: split.title,
    ...(split.body ? { body: split.body } : {}),
    action: options?.okLabel ?? "OK",
    ...(options?.kind === "warning" || options?.kind === "error" ? { danger: true } : {}),
  };
}

/** True when this page is served by the fixed port rather than Electron. */
export function isWebMode(): boolean {
  return typeof window !== "undefined" && typeof (window as { api?: unknown }).api === "undefined";
}

/** What a desktop-only surface says when the browser reaches it anyway. */
export const DESKTOP_ONLY_LINE = "Available in the desktop app";

/** The handler on the desktop, undefined at /ui: a menu row or button whose
 *  handler is undefined is not drawn, so web mode shows no dead control. */
export function desktopOnly<T>(handler: T): T | undefined {
  return isWebMode() ? undefined : handler;
}

/** `wss://host/ws` (or ws:// on plain http) on this page's own origin. */
export function webSocketUrl(): string {
  return `${location.origin.replace(/^http/, "ws")}/ws`;
}

/** A `tempcode-asset://host/path` URL as this page can load it: unchanged in
 *  Electron, `/asset/host/path` on the fixed port's origin in a browser. */
export function assetHref(url: string): string {
  if (!isWebMode()) return url;
  const m = /^tempcode-asset:\/\/([^/?#]+)(.*)$/.exec(url);
  return m ? `/asset/${m[1]}${m[2].startsWith("/") ? "" : "/"}${m[2]}` : url;
}

let version: Promise<string> | null = null;

export const webApi: Api = {
  // The page's one host says its platform in its hello; nothing is known before it.
  platform: "",
  getServerPort: () => Promise.resolve(null),
  // A browser's page is no window of the host's own: its key says who it is.
  getWindowSecret: () => Promise.resolve(null),
  // Print… in a browser opens the PDF in a tab on his press (work/formats/printOut.ts): nothing is handed to main.
  printPdf: () => Promise.resolve({ ok: false as const, error: "desktop only" }),
  // The capture key is the desktop's (src/main/capture.ts): a browser holds no key over other apps.
  captureKey: { get: () => Promise.reject(new Error("desktop only")), set: () => Promise.reject(new Error("desktop only")) },
  // The page at /ui has one host and no main process: nothing to paint from before its socket.
  launchMirror: { read: () => Promise.resolve(null), write: noop },
  launchSnapshot: { read: () => Promise.resolve(null), firstPaint: noop, touch: noop },
  // No main process here to keep his drafts: a browser keeps none, and says nothing of keeping them.
  drafts: undefined,
  appshots: {
    onCapture: () => noop,
    onError: () => noop,
    permissions: () => Promise.resolve({ available: false, screen: false, ax: false }),
    aim: () => Promise.resolve(false),
    front: noop,
    key: {
      get: () => Promise.resolve({ key: null, held: false, error: null, available: false }),
      set: () => Promise.resolve({ key: null, held: false, error: null, available: false }),
    },
  },
  updates: {
    get: () => Promise.resolve(IDLE_UPDATE),
    check: () => Promise.resolve(IDLE_UPDATE),
    apply: () => Promise.resolve(IDLE_UPDATE),
    onStatus: () => noop,
  },
  pickDirectory: () => Promise.resolve(null),
  revealInFinder: () => done(),
  dragFilesOut: async () => false,
  editor: {
    config: () => Promise.resolve(null),
    setChoice: () => done(),
    open: () => needsDesktop("Opening a file in an editor"),
  },
  getPathForFile: () => {
    throw new Error(`Dropping files from disk ${DESKTOP_ONLY}`);
  },
  pty: {
    spawn: () => needsDesktop("Terminal"),
    write: () => needsDesktop("Terminal"),
    resize: () => done(),
    status: () => Promise.resolve({ foreground: null }),
    kill: () => done(),
    killAll: () => done(),
    ack: noop,
    onData: () => noop,
    onExit: () => noop,
  },
  win: {
    slot: "web",
    layoutLaunch: null,
    restart: async () => false,
    minimize: done,
    fullScreen: () => Promise.resolve(false),
    onFullScreen: () => noop,
    keyboardHold: () => Promise.resolve(false),
    onHeldKey: () => noop,
    toggleMaximize: done,
    close: done,
    isMaximized: () => Promise.resolve(false),
    isFocused: () => Promise.resolve(document.hasFocus()),
    // A browser's page has no window watch: nothing pulses it.
    pulseWords: () => {},
    setTitle: (title) => {
      document.title = title;
      return done();
    },
    setAppearance: noop,
    hide: done,
    destroy: done,
    create: () => {
      window.open(location.href, "_blank", "noopener");
      return done();
    },
    stageTransfer: () => done(),
    takeTransfer: () => Promise.resolve(null),
    setButtonsVisible: () => done(),
    setZoom: () => done(),
    onResized: (cb) => {
      window.addEventListener("resize", cb);
      return () => window.removeEventListener("resize", cb);
    },
    onCloseRequested: () => noop,
    onPersistRequested: () => noop,
    persisted: noop,
  },
  menu: { onCommand: () => noop, setState: noop, run: noop },
  dialog: {
    open: () => needsDesktop("The file picker"),
    ask: (text, options) => confirmAction(askRequest(text, options)),
    message: (text, options) => {
      const { title, body } = splitText(text);
      void (sonner ??= import("sonner")).then(({ toast }) =>
        (options?.kind === "error" ? toast.error : toast)(title, body ? { description: body } : undefined),
      );
      return done();
    },
  },
  app: {
    version: () =>
      (version ??= fetch("/api/hello")
        .then((r) => r.json() as Promise<{ version?: string }>)
        .then((j) => j.version ?? "")
        .catch(() => "")),
    homeDir: () => Promise.resolve(""),
    defaultCwd: () => Promise.resolve(""),
    onReveal: () => noop,
    // A browser tab raises no system notification of ours: the toast in the page says it.
    notice: { show: () => Promise.resolve(), close: () => Promise.resolve(), onOpen: () => () => {} },
    // In a browser the save is the browser's own download, which lands in its Downloads.
    saveDownload: async (name, bytes) => {
      const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return name;
    },
    // A browser keeps the parts and hands them over whole as its own download at the end.
    download: (() => {
      const held = new Map<string, { name: string; parts: BlobPart[] }>();
      return {
        begin: async (name: string) => {
          const id = `web-${held.size}-${Date.now()}`;
          held.set(id, { name, parts: [] });
          return id;
        },
        part: async (id: string, bytes: Uint8Array) => void held.get(id)?.parts.push(bytes as BlobPart),
        end: async (id: string, keep: boolean) => {
          const one = held.get(id);
          held.delete(id);
          if (!one || !keep) return null;
          const url = URL.createObjectURL(new Blob(one.parts));
          const link = document.createElement("a");
          link.href = url;
          link.download = one.name;
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
          return one.name;
        },
      };
    })(),
    // A browser opens nothing on his computer: a linked file is its own download, and a folder is only looked at.
    links: {
      open: async () => "opened" as const,
      kept: async () => null,
      begin: (of) => (of.folder ? needsDesktop("Copying a folder") : webApi.app.download.begin(of.name)),
      folder: () => needsDesktop("Copying a folder"),
      part: (id, _relative, bytes) => webApi.app.download.part(id, bytes),
      end: (id, keep) => webApi.app.download.end(id, keep),
    },
    openSaved: () => needsDesktop("Opening a file"),
    openUrl: (url) => {
      window.open(url, "_blank", "noopener");
      return done();
    },
    // The full editor is carried by the desktop app alone: a browser is never offered it (work/sheets/fullHere.ts).
    openFullEditor: () => needsDesktop("The full editor"),
    dockBadge: () => done(),
    confirmQuit: done,
    declineQuit: noop,
    onQuitRequested: () => noop,
    onLeaveRequested: () => noop,
    logoUrl: (absolutePath) => assetHref(logoAssetUrl(absolutePath)),
    // A browser tab cannot tell whether its person is there: always present.
    attention: () => Promise.resolve(true),
    onAttention: () => noop,
    onWake: () => noop,
  },
  // The menu bar item is the desktop app's (src/main/tray.ts).
  tray: { get: () => Promise.resolve({ supported: false, on: false }), set: () => needsDesktop("The menu bar item"), onOpen: () => noop, onOpenFile: () => noop },
  // The Masters page reads the desktop app's own links (src/main/mastersIpc.ts): at /ui its row is absent.
  masters: { watch: () => undefined, ack: () => undefined },
  debug: {
    tray: () => needsDesktop("Debug"),
    trayOpen: () => needsDesktop("Debug"),
    menuClick: () => needsDesktop("Debug"),
    dockBadge: () => needsDesktop("Debug"),
    windowTitle: () => needsDesktop("Debug"),
    ptyFlow: () => needsDesktop("Debug"),
    nextPick: () => needsDesktop("Debug"),
    assetFetch: () => needsDesktop("Debug"),
    windows: () => needsDesktop("Debug"),
    ptys: () => needsDesktop("Debug"),
    aliaxCalls: () => needsDesktop("Debug"),
    appshot: () => needsDesktop("Debug"),
  },
};

const IDLE_UPDATE: Awaited<ReturnType<Api["updates"]["get"]>> = {
  current: "",
  latest: null,
  notes: "",
  canApply: false,
  checked: true,
  phase: "idle",
};

import { contextBridge, ipcRenderer as bootIpc, webUtils } from 'electron'
import { ipc as ipcRenderer } from './ipc'
import { electronAPI } from '@electron-toolkit/preload'
// Mirrors the main-process asset URL builder so the renderer can turn a
// logo path into a URL without a round trip.
import { logoAssetUrl } from '../shared/assets'
import type { FsPagePart } from '../shared/contract-fsgit'
import type { HtmlPageAnswer, HtmlPageAsk, HtmlPageEvent } from '../shared/htmlPage'
import type { LaunchMirrorSnapshot, MirrorWrite } from '../shared/launchMirror'
import type { LaunchSnapshot } from '../shared/launchSnapshot'
import { LAUNCH_FIRST_PAINT, LAUNCH_SNAPSHOT_READ, LAUNCH_SNAPSHOT_TOUCH, WINDOW_SECRET } from '../shared/bootChannels'
import { aliaxApi } from './aliax'
import { PULSE_WORDS_MAX, WINDOW_PULSE, WINDOW_PULSE_ACK } from '../shared/windowWatch'
import type { RevealNavigation } from '@shared/contract-work-reveal'
import type { EditorChoice, EditorConfig, EditorId, EditorTarget } from '../shared/editor'
import type { ShowAsk, ShowDisplay, ShowFrames } from '../shared/slidesShow'
import type { LiveTicketAsk } from '../shared/work/officeLive'
import { BROWSER_VIEW, type BrowserBounds, type BrowserNotice, type BrowserPage, type BrowserViewState } from '../shared/browserPane'
import { KEYS_VIEW, type KeyAnswer, type KeyAsk } from '../shared/keys'
import type { CodeUpdateStatus } from '../shared/codeUpdate'
import type { Draft, DraftKey } from '../shared/work/drafts'
import type { MastersState } from '../shared/mastersRules'

type DialogKind = 'info' | 'warning' | 'error'

interface OpenOptions {
  title?: string
  defaultPath?: string
  multiple?: boolean
  directory?: boolean
  filters?: { name: string; extensions: string[] }[]
}

interface AskOptions {
  title?: string
  kind?: DialogKind
  okLabel?: string
  cancelLabel?: string
}

interface MessageOptions {
  title?: string
  kind?: DialogKind
}

interface DraftsApi {
  put(draft: Draft): void
  drop(key: DraftKey): void
  release(key: DraftKey): void
  list(key: Omit<DraftKey, 'base'>): Promise<Draft[]>
}

interface PtySpawnArgs {
  id: string
  cwd: string
  cols: number
  rows: number
}

/** Subscribes to an IPC channel and hands back the unsubscribe. */
function on<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const listener = (_e: unknown, ...args: unknown[]): void => cb(...(args as A))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

/**
 * The window watch's pulse (main's windowRescue.ts): answered here, so the answer needs no script of the page's and a
 * page that stops running any stops answering. What the page says of itself rides on it (`win.pulseWords`). Main
 * hears it from its first window on, so it never waits for `boot:handlers`.
 */
let pulseWords: (() => string) | null = null
bootIpc.on(WINDOW_PULSE, (_e, seq: number) => {
  let said = ''
  try {
    said = String(pulseWords?.() ?? '').slice(0, PULSE_WORDS_MAX)
  } catch {
    // the answer matters, not its words
  }
  bootIpc.send(WINDOW_PULSE_ACK, seq, said)
})

interface UpdateStatus {
  current: string
  latest: string | null
  notes: string
  canApply: boolean
  checked: boolean
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'error'
  percent?: number
  error?: string
  /** A release this app handed to Squirrel's installer that did not land. */
  installFailure?: { version: string; reason: string }
  /** Code-only updates: the staged code that runs, one on its way or waiting for the restart, a line to say once. */
  code?: CodeUpdateStatus
}

interface AppshotAttachment {
  path: string
  name: string
  mime?: string
  kind: 'appshot'
  textPath?: string
}

interface CaptureKeyState {
  key: string | null
  defaultKey: string
  held: boolean
  error: string | null
  workOn: boolean
}

/** Capture's settable key as main holds it (src/main/aim/triggers.ts). */
interface AimKeyState {
  key: string | null
  held: boolean
  error: string | null
  /** capture runs on this computer */
  available: boolean
}

interface AppshotPermissions {
  available: boolean
  screen: boolean
  ax: boolean
}

const api = {
  /** This machine's `process.platform`, for its host glyph before the local hello. */
  platform: process.platform as string,
  getServerPort: (): Promise<number | null> => ipcRenderer.invoke('server-port'),
  /** This boot's secret for the window's socket to that port (src/shared/windowProof.ts); null from a main that has none. */
  getWindowSecret: (): Promise<string | null> => ipcRenderer.invoke(WINDOW_SECRET).then((secret) => (typeof secret === 'string' ? secret : null), () => null),
  /** Print… (src/main/printOut.ts): a PDF's bytes to the system's print dialog (macOS) or this computer's own PDF viewer. */
  printPdf: (name: string, bytes: Uint8Array): Promise<{ ok: true; via: 'dialog' | 'viewer'; refused?: true } | { ok: false; error: string }> => ipcRenderer.invoke('print:pdf', name, bytes),
  /** The capture key (src/main/capture.ts): the one set, the default, and whether it is held; `set(null)` turns it off. */
  captureKey: {
    get: (): Promise<CaptureKeyState> => ipcRenderer.invoke('capture:key:get'),
    set: (key: string | null): Promise<CaptureKeyState> => ipcRenderer.invoke('capture:key:set', key)
  },
  /** The launch mirror (src/shared/launchMirror.ts): what every host last
   *  showed, asked once at module top so the rail paints before any socket is
   *  up (main answers it from its own read while the server boots); never a
   *  synchronous IPC. Writes are fire-and-forget, coalesced by the renderer. */
  launchMirror: {
    read: (): Promise<LaunchMirrorSnapshot | null> =>
      ipcRenderer.invoke('launch-mirror:read').then((snapshot: LaunchMirrorSnapshot | null) => snapshot ?? null),
    write: (write: MirrorWrite | string): void => ipcRenderer.send('launch-mirror:write', write)
  },
  /** The launch snapshot (src/shared/launchSnapshot.ts): the window paints the thread he left from it before the
   *  server's half of main has loaded. `firstPaint` tells main the first frame is up, so it loads that half now;
   *  `touch` asks for a fresh write after a layout save or as the window goes out of sight. */
  launchSnapshot: {
    read: (): Promise<LaunchSnapshot | null> => ipcRenderer.invoke(LAUNCH_SNAPSHOT_READ).then((snapshot: LaunchSnapshot | null) => snapshot ?? null),
    firstPaint: (): void => ipcRenderer.send(LAUNCH_FIRST_PAINT),
    touch: (): void => ipcRenderer.send(LAUNCH_SNAPSHOT_TOUCH)
  },
  /** His unacknowledged edits, kept by this computer's main process (src/main/drafts.ts); writes are fire-and-forget. Absent in a browser, which keeps none. */
  drafts: {
    put: (draft: Draft): void => ipcRenderer.send('drafts:put', draft),
    drop: (key: DraftKey): void => ipcRenderer.send('drafts:drop', key),
    release: (key: DraftKey): void => ipcRenderer.send('drafts:release', key),
    list: (key: Omit<DraftKey, 'base'>): Promise<Draft[]> => ipcRenderer.invoke('drafts:list', key)
  } as DraftsApi | undefined,
  appshots: {
    /** Mounts the capture listener and flushes any queued captures. */
    onCapture: (cb: (a: AppshotAttachment) => void): (() => void) => {
      const listener = (_e: unknown, a: AppshotAttachment): void => cb(a)
      ipcRenderer.on('appshot', listener)
      ipcRenderer.send('appshot-ready')
      return () => ipcRenderer.removeListener('appshot', listener)
    },
    onError: (cb: (e: { code: string }) => void): (() => void) => {
      const listener = (_e: unknown, err: { code: string }): void => cb(err)
      ipcRenderer.on('appshot-error', listener)
      return () => ipcRenderer.removeListener('appshot-error', listener)
    },
    permissions: (prompt?: boolean): Promise<AppshotPermissions> =>
      ipcRenderer.invoke('appshot-permissions', prompt),
    /** Capture's door (src/main/aim): aim now, as the double ⌘ does. False where capture is not on this computer. */
    aim: (): Promise<boolean> => ipcRenderer.invoke('aim:begin'),
    /** The thread this window has in front, for capture's target rule; null for none. `fenced`: the computers no
     *  capture goes to (given or managed), from the box's hello. */
    front: (front: { environmentId: string; sessionId: string; reportTo?: { environmentId: string; sessionId: string } | null } | null, fenced?: string[]): void =>
      ipcRenderer.send('aim:front', front, fenced ?? []),
    /** The key of his own that starts an aim: what is saved, whether this computer holds it, and why not. */
    key: {
      get: (): Promise<AimKeyState> => ipcRenderer.invoke('aim:key:get'),
      set: (key: string | null): Promise<AimKeyState> => ipcRenderer.invoke('aim:key:set', key)
    }
  },
  updates: {
    get: (): Promise<UpdateStatus> => ipcRenderer.invoke('update-get'),
    check: (): Promise<UpdateStatus> => ipcRenderer.invoke('update-check'),
    apply: (): Promise<UpdateStatus> => ipcRenderer.invoke('update-apply'),
    onStatus: (cb: (s: UpdateStatus) => void): (() => void) => {
      const listener = (_e: unknown, s: UpdateStatus): void => cb(s)
      ipcRenderer.on('update-status', listener)
      return () => ipcRenderer.removeListener('update-status', listener)
    }
  },
  pickDirectory: (defaultPath?: string): Promise<string | null> =>
    ipcRenderer.invoke('pick-directory', defaultPath),
  revealInFinder: (path: string): Promise<void> => ipcRenderer.invoke('reveal-in-finder', path),
  /** Files dragged out to the desktop (src/main/dragOut.ts): true once the system carries them. It answers when the drag ends on Windows and Linux, at once on a Mac. */
  dragFilesOut: (paths: string[]): Promise<boolean> => ipcRenderer.invoke('drag-files-out', paths),
  /** The user's editor (src/main/editorLaunch.ts): IDEA, VS Code or Xcode on this machine. */
  editor: {
    /** Null where no editor can run (a box with no display). */
    config: (): Promise<EditorConfig | null> => ipcRenderer.invoke('editor-config'),
    setChoice: (choice: EditorChoice): Promise<void> => ipcRenderer.invoke('editor-set', choice),
    /** Resolves to the editor used; rejects when none is installed. */
    open: (target: EditorTarget): Promise<{ editor: EditorId }> => ipcRenderer.invoke('editor-open', target)
  },
  /** Real disk path of a dropped File (File.path is gone in Electron ≥32). */
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),

  pty: {
    /** Resolves to the requested directory when it was missing and the
     *  shell fell back to $HOME, else null. */
    spawn: (args: PtySpawnArgs): Promise<string | null> => ipcRenderer.invoke('pty-spawn', args),
    write: (id: string, data: string): Promise<void> => ipcRenderer.invoke('pty-write', id, data),
    resize: (id: string, cols: number, rows: number): Promise<void> =>
      ipcRenderer.invoke('pty-resize', id, cols, rows),
    status: (id: string): Promise<{ foreground: string | null }> =>
      ipcRenderer.invoke('pty-status', id),
    kill: (id: string): Promise<void> => ipcRenderer.invoke('pty-kill', id),
    killAll: (): Promise<void> => ipcRenderer.invoke('pty-kill-all'),
    /** Pay back the bytes xterm has written, so main can unpause the shell. */
    ack: (id: string, bytes: number): void => ipcRenderer.send('pty-ack', id, bytes),
    onData: (cb: (id: string, data: Uint8Array) => void): (() => void) =>
      on<[string, Uint8Array]>('pty-data', (id, data) => cb(id, new Uint8Array(data))),
    onExit: (cb: (id: string, code: number | null) => void): (() => void) =>
      on<[string, number | null]>('pty-exit', cb)
  },

  win: {
    /** Shared with every other window of this launch, absent while layout choice is disabled. */
    layoutLaunch: process.argv.find((a) => a.startsWith('--tc-layout-launch='))?.slice('--tc-layout-launch='.length) ?? null,
    restart: (): Promise<boolean> => ipcRenderer.invoke('app:restart'),
    /** This window's slot: names its bounds and its workspace snapshot. */
    slot: process.argv.find((a) => a.startsWith('--tc-window-slot='))?.slice(17) ?? 'main',
    minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
    /** This window's pop-out keeps a picture of this width over height, with its bar under it. */
    /** This window, or its pop-out, over its whole display or back (main's fullScreen.ts); answers whether it was full before. */
    fullScreen: (ask: { on: boolean; popOut?: boolean }): Promise<boolean> => ipcRenderer.invoke('window:fullScreen', ask),
    /** This window's full screen, or its pop-out's, as it changes. */
    onFullScreen: (cb: (state: { on: boolean; popOut: boolean }) => void): (() => void) =>
      on<[{ on: boolean; popOut: boolean }]>('window:fullScreenChanged', cb),
    /** This window's picture holds the keyboard in full screen, or no longer does (main's keyboardHold.ts); answers whether main holds it. */
    keyboardHold: (on: boolean): Promise<boolean> => ipcRenderer.invoke('window:keyboardHold', on),
    /** What main says while it holds the keyboard: it let go, or ⌘Q was pressed (Alt+F4 for the picture). */
    onHeldKey: (cb: (key: 'freed' | 'closeWindow') => void): (() => void) => on<['freed' | 'closeWindow']>('window:heldKey', cb),
    toggleMaximize: (): Promise<void> => ipcRenderer.invoke('window:toggle-maximize'),
    close: (): Promise<void> => ipcRenderer.invoke('window:close'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:is-maximized'),
    isFocused: (): Promise<boolean> => ipcRenderer.invoke('window:is-focused'),
    /** What this page says of itself with each pulse of the window watch: asked every few seconds, never on a push or a key. */
    pulseWords: (say: () => string): void => {
      pulseWords = say
    },
    setTitle: (title: string): Promise<void> => ipcRenderer.invoke('window:set-title', title),
    /** The theme this window wears; main keeps it with the window's bounds. */
    setAppearance: (appearance: { scheme: 'dark' | 'light' }): void =>
      ipcRenderer.send('appearance:scheme', appearance),
    hide: (): Promise<void> => ipcRenderer.invoke('window:hide'),
    destroy: (): Promise<void> => ipcRenderer.invoke('window:destroy'),
    create: (): Promise<void> => ipcRenderer.invoke('window:new'),
    stageTransfer: (payload: unknown): Promise<void> =>
      ipcRenderer.invoke('window:stage-transfer', payload),
    takeTransfer: <T>(): Promise<T | null> => ipcRenderer.invoke('window:take-transfer'),
    setButtonsVisible: (visible: boolean): Promise<void> =>
      ipcRenderer.invoke('window:buttons-visible', visible),
    setZoom: (factor: number): Promise<void> => ipcRenderer.invoke('window:set-zoom', factor),
    onResized: (cb: () => void): (() => void) => on('window:resized', cb),
    /** Subscribing makes main defer the close to you: answer with hide() or
     *  destroy(). Without a subscriber the window closes by itself. */
    onCloseRequested: (cb: () => void): (() => void) => {
      ipcRenderer.send('window:close-subscribe')
      return on('window:close-requested', cb)
    },
    /** Quit was confirmed in another window; write your snapshot now and
     *  call persisted() so the exit can go on. */
    onPersistRequested: (cb: () => void): (() => void) => on('window:persist-requested', cb),
    persisted: (): void => ipcRenderer.send('window:persisted')
  },

  menu: {
    onCommand: (cb: (id: string) => void): (() => void) =>
      on<[string]>('native:menu', (id) => cb(id)),
    /** What this window shows: main relabels the toggles and greys the idle rows. */
    setState: (state: { open: string[]; disabled: string[]; editing?: string[] }): void => ipcRenderer.send('menu:state', state),
    /** One of main's own rows (Show Logs, Force Reload, the profile), picked in the window's in-app bar on Windows. */
    run: (id: string): void => ipcRenderer.send('menu:run', id)
  },

  dialog: {
    open: (options?: OpenOptions): Promise<string | string[] | null> =>
      ipcRenderer.invoke('dialog:open', options ?? {}),
    ask: (text: string, options?: AskOptions): Promise<boolean> =>
      ipcRenderer.invoke('dialog:ask', text, options ?? {}),
    message: (text: string, options?: MessageOptions): Promise<void> =>
      ipcRenderer.invoke('dialog:message', text, options ?? {})
  },

  app: {
    version: (): Promise<string> => ipcRenderer.invoke('app:version'),
    homeDir: (): Promise<string> => ipcRenderer.invoke('app:home-dir'),
    defaultCwd: (): Promise<string> => ipcRenderer.invoke('app:default-cwd'),
    openUrl: (url: string): Promise<void> => ipcRenderer.invoke('shell:open-url', url),
    /** The box's full editor, carried on a loopback origin of this app's own, in a window with a session of its own (src/main/fullEditorCarry.ts). */
    openFullEditor: (address: string): Promise<void> => ipcRenderer.invoke('full-editor:open', address),
    /** Writes bytes the window holds into Downloads under a safe, free name; answers the path. */
    saveDownload: (name: string, bytes: Uint8Array): Promise<string> => ipcRenderer.invoke('files:save-download', name, bytes),
    /** A download written part by part into Downloads (the Files place's Download): begun, each part added, ended kept (its path) or taken away. */
    download: {
      begin: (name: string): Promise<string> => ipcRenderer.invoke('files:download-begin', name),
      part: (id: string, bytes: Uint8Array): Promise<void> => ipcRenderer.invoke('files:download-part', id, bytes),
      end: (id: string, keep: boolean): Promise<string | null> => ipcRenderer.invoke('files:download-end', id, keep),
    },
    /** What a thread's links name (src/main/linkCopies.ts): a thing of this computer opened or shown in its folder, and one of another computer copied into Downloads/Docket part by part. */
    links: {
      open: (path: string): Promise<'opened' | 'shown'> => ipcRenderer.invoke('links:open', path),
      kept: (of: { host: string; path: string; version: string }): Promise<string | null> => ipcRenderer.invoke('links:kept', of),
      begin: (of: { host: string; path: string; version: string; name: string; folder: boolean; bytes: number }): Promise<string> => ipcRenderer.invoke('links:begin', of),
      folder: (id: string, relative: string): Promise<void> => ipcRenderer.invoke('links:folder', id, relative),
      part: (id: string, relative: string, bytes: Uint8Array, mtimeMs?: number): Promise<void> => ipcRenderer.invoke('links:part', id, relative, bytes, mtimeMs),
      end: (id: string, keep: boolean): Promise<string | null> => ipcRenderer.invoke('links:end', id, keep),
    },
    /** Opens a file `download` saved in this run, in the system's program for it; a kind that can run is refused. */
    openSaved: (path: string): Promise<void> => ipcRenderer.invoke('files:open-saved', path),
    dockBadge: (count: number): Promise<void> => ipcRenderer.invoke('app:dock-badge', count),
    /** Main's navigation-only request for this window. */
    onReveal: (prepare: (token: string) => void, open: (token: string, navigation: RevealNavigation) => void, cancel: (token: string) => void): (() => void) => {
      const arm = (_e: unknown, token: string): void => {
        prepare(token)
        ipcRenderer.send('app:reveal-prepared', token)
      }
      const navigate = (_e: unknown, token: string, navigation: RevealNavigation): void => open(token, navigation)
      const cancelled = (_e: unknown, token: string): void => cancel(token)
      ipcRenderer.on('app:reveal-prepare', arm)
      ipcRenderer.on('app:reveal-open', navigate)
      ipcRenderer.on('app:reveal-cancel', cancelled)
      ipcRenderer.send('app:reveal-ready')
      return () => {
        ipcRenderer.removeListener('app:reveal-prepare', arm)
        ipcRenderer.removeListener('app:reveal-open', navigate)
        ipcRenderer.removeListener('app:reveal-cancel', cancelled)
      }
    },
    /** A system notification while no window is in front, once per key (src/main/notice.ts); `onOpen` hears the key of the one he clicked. */
    notice: {
      show: (ask: { key: string; title: string; body: string; silent?: boolean; telling?: string }): Promise<void> => ipcRenderer.invoke('app:notice', ask),
      close: (key: string): Promise<void> => ipcRenderer.invoke('app:notice-close', key),
      onOpen: (cb: (key: string) => void): (() => void) => {
        const listener = (_e: unknown, key: string): void => cb(key)
        ipcRenderer.on('app:notice-open', listener)
        return () => void ipcRenderer.removeListener('app:notice-open', listener)
      }
    },
    confirmQuit: (): Promise<void> => ipcRenderer.invoke('app:confirm-quit'),
    /** The user said no to the quit dialog; a restart armed behind it is dropped. */
    declineQuit: (): void => ipcRenderer.send('app:quit-declined'),
    /** Subscribing makes main ask you before it exits. */
    onQuitRequested: (cb: () => void): (() => void) => {
      ipcRenderer.send('app:quit-subscribe')
      return on('app:quit-requested', cb)
    },
    /** This window holds words saved nowhere: main asks it before a quit that another window confirmed. */
    onLeaveRequested: (cb: () => Promise<boolean>): (() => void) => {
      ipcRenderer.send('app:holds-words')
      return on('app:leave-requested', () => void cb().then((may) => ipcRenderer.send('app:may-leave', may), () => ipcRenderer.send('app:may-leave', true)))
    },
    logoUrl: (absolutePath: string): string => logoAssetUrl(absolutePath),
    /** Whether the person is at this machine: unlocked, awake, input in the last two minutes. */
    attention: (): Promise<boolean> => ipcRenderer.invoke('app:attention'),
    onAttention: (cb: (present: boolean) => void): (() => void) => on('app:attention', cb),
    /** This machine woke, or its screen was unlocked (src/main/wakeNotice.ts). */
    onWake: (cb: (notice: 'resume' | 'unlock') => void): (() => void) => on('app:wake', cb)
  },

  /** The menu bar item (src/main/tray.ts): its setting, and the master a press on one of its rows asks this window to open. */
  tray: {
    get: (): Promise<{ supported: boolean; on: boolean }> => ipcRenderer.invoke('tray:get'),
    set: (on: boolean): Promise<{ supported: boolean; on: boolean }> => ipcRenderer.invoke('tray:set', on),
    /** Subscribing tells main this window can open a master: a press made with no window open waits for it. */
    onOpen: (cb: (sessionId: string, hostId: string) => void): (() => void) => {
      const off = on<[string, string]>('tray:open', (sessionId, hostId) => cb(sessionId, hostId))
      ipcRenderer.send('tray:ready')
      return off
    },
    /** A file another of his computers asked this one to open (`ui.open`, lane N6): in the app's own viewer. */
    onOpenFile: (cb: (path: string) => void): (() => void) => on<[string]>('tray:open-file', (path) => cb(path))
  },

  /** Every linked host's masters as the main process holds them (src/main/mastersIpc.ts): the Masters page and the rail's mark. */
  masters: {
    /** The state now, then each change, for as long as the window lives: main lets go of it when the window closes. */
    watch: (cb: (state: MastersState) => void): void => {
      on<[MastersState]>('masters:state', cb)
      void ipcRenderer.invoke('masters:watch').then(cb, () => undefined)
    },
    /** He pressed a master's row: a failure it holds is seen, here and in the menu bar item. `step`: Run again, the failed step alone. */
    ack: (hostId: string, id: string, only?: 'step'): void => ipcRenderer.send('masters:ack', hostId, id, only)
  },

  /** Dev builds only; the handlers are not registered in a packaged app. */
  debug: {
    tray: (): Promise<unknown> => ipcRenderer.invoke('debug:tray'),
    trayOpen: (sessionId: string | null, hostId?: string): Promise<void> => ipcRenderer.invoke('debug:tray-open', sessionId, hostId),
    menuClick: (id: string): Promise<boolean> => ipcRenderer.invoke('debug:menu-click', id),
    dockBadge: (): Promise<string | null> => ipcRenderer.invoke('debug:dock-badge'),
    windowTitle: (): Promise<string | undefined> => ipcRenderer.invoke('debug:window-title'),
    ptyFlow: (): Promise<{ pauses: number; resumes: number }> =>
      ipcRenderer.invoke('debug:pty-flow'),
    nextPick: (paths: string[]): Promise<void> => ipcRenderer.invoke('debug:next-pick', paths),
    assetFetch: (url: string): Promise<{ status: number; body: string }> =>
      ipcRenderer.invoke('debug:asset-fetch', url),
    windows: (): Promise<unknown[]> => ipcRenderer.invoke('debug:windows'),
    ptys: (): Promise<unknown[]> => ipcRenderer.invoke('debug:ptys'),
    aliaxCalls: (): Promise<Record<string, number>> => ipcRenderer.invoke('debug:aliax-calls'),
    appshot: (): Promise<number | null> => ipcRenderer.invoke('debug:appshot')
  }
}

export type TempCodeApi = typeof api

/**
 * A show's windows (src/main/present.ts), under a name of its own: the slides canvas reads it in its own chunk, so
 * the app's first paint and the browser's stand-in (nativeWeb.ts) carry nothing of it.
 */
const show = {
  displays: (): Promise<ShowDisplay[]> => ipcRenderer.invoke('show:displays'),
  /** Asks for a show; answers the frame name to open each of its windows under (null: no such window this time). */
  begin: (ask: ShowAsk): Promise<ShowFrames> => ipcRenderer.invoke('show:begin', ask),
  end: (): Promise<void> => ipcRenderer.invoke('show:end'),
  onDisplayGone: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('show:display-gone', listener)
    return () => void ipcRenderer.removeListener('show:display-gone', listener)
  }
}
export type ShowApi = typeof show

/**
 * A live Office file's or Microsoft form's guest (src/main/officeLive.ts): the ticket its `<webview>` attaches on,
 * asked by this page alone, with a file's web address or `{forms: {tenant, formId, page}}` (main makes a form's address).
 */
const live = {
  ticket: (ask: LiveTicketAsk): Promise<{ ok: true; src: string; partition: string } | { ok: false; error: string }> =>
    ipcRenderer.invoke('office-live:ticket', ask),
  /** Escape is TempCode's while the tab fills the window (main's `forwardedKey`). */
  fullWindow: (guestId: number, on: boolean): Promise<void> => ipcRenderer.invoke('office-live:full-window', guestId, on),
  typed: (guestId: number): Promise<number> => ipcRenderer.invoke('office-live:typed', guestId),
  /** ms since his last key in the file, null before he typed. */
  quiet: (guestId: number): Promise<number | null> => ipcRenderer.invoke('office-live:quiet', guestId),
  /** Leaves the file: 'holding' while Word is still saving, until `force`. */
  unload: (guestId: number, force: boolean): Promise<'unloaded' | 'holding' | 'gone'> => ipcRenderer.invoke('office-live:unload', guestId, force),
  /** A key of TempCode's pressed in the guest, played to this page. */
  onKey: (cb: (init: KeyboardEventInit) => void): (() => void) => {
    const listener = (_e: unknown, init: KeyboardEventInit): void => cb(init)
    ipcRenderer.on('office-live:key', listener)
    return () => void ipcRenderer.removeListener('office-live:key', listener)
  }
}
export type LiveOfficeApi = typeof live

/**
 * A prototype look that runs live (src/main/lookLive.ts): the ticket its `<webview>` attaches on, asked by this page
 * alone with the look's address on this computer, and the theme its page is told to prefer.
 */
const look = {
  ticket: (url: string, scheme: 'light' | 'dark', sessionId: string): Promise<{ ok: true; src: string; partition: string } | { ok: false; error: string }> =>
    ipcRenderer.invoke('look-live:ticket', url, scheme, sessionId),
  scheme: (guestId: number, scheme: 'light' | 'dark'): Promise<void> => ipcRenderer.invoke('look-live:scheme', guestId, scheme),
  /** Whether the address is live at the look's own thread's endpoint now (Open live's press). */
  reachable: (url: string, sessionId: string): Promise<boolean> => ipcRenderer.invoke('look-live:reachable', url, sessionId)
}
export type LiveLookApi = typeof look

/**
 * An HTML file's live page (src/main/htmlPage.ts): a view of it opened by this page alone, the address its `<webview>`
 * attaches on, his unsaved text shown in the file's place, and its end.
 */
const page = {
  open: (ask: HtmlPageAsk, draft: string | null): Promise<HtmlPageAnswer> => ipcRenderer.invoke('html-page:open', ask, draft),
  draft: (id: string, draft: string | null): Promise<void> => ipcRenderer.invoke('html-page:draft', id, draft),
  close: (id: string): Promise<void> => ipcRenderer.invoke('html-page:close', id),
  /** What a `read` asked for: the part, null where there is none, false where the computer did not answer. */
  part: (read: number, part: FsPagePart | null | false): Promise<void> => ipcRenderer.invoke('html-page:part', read, part),
  /** The file in his own browser, where it lies on this computer. */
  browser: (id: string): Promise<void> => ipcRenderer.invoke('html-page:browser', id),
  onEvent: (cb: (id: string, event: HtmlPageEvent) => void): (() => void) => {
    const listener = (_e: unknown, id: string, event: HtmlPageEvent): void => cb(id, event)
    ipcRenderer.on('html-page:event', listener)
    return () => void ipcRenderer.removeListener('html-page:event', listener)
  }
}
export type HtmlPageApi = typeof page

/**
 * The in-app browser's pane (src/main/browserViews.ts): a thread's pages, drawn by main as views over this window at
 * the rectangle the pane reports. Every channel answers this page's own top frame alone.
 */
const browser = {
  /** One Docket's pane is bound in this window: from here on this launch has a browser. */
  bind: (): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.bind),
  state: (threadId: string): Promise<BrowserViewState> => ipcRenderer.invoke(BROWSER_VIEW.state, threadId),
  open: (threadId: string, port: number, path?: string): Promise<{ ok: true; pageId: string } | { ok: false; error: string }> => ipcRenderer.invoke(BROWSER_VIEW.open, threadId, port, path),
  /** His address from the bar: the page in view goes there (or a new page opens when `pageId` is null). */
  go: (threadId: string, pageId: string | null, text: string): Promise<{ ok: true; pageId: string } | { ok: false; error: string }> => ipcRenderer.invoke(BROWSER_VIEW.go, threadId, pageId, text),
  /** A file a page saved, shown in its folder. */
  reveal: (pageId: string, path: string): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.reveal, pageId, path),
  /** A page that does not open here, in his own browser. */
  external: (pageId: string): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.external, pageId),
  /** What a page he holds did (a dialog, a download), for one toast. */
  onNotice: (cb: (pageId: string, notice: BrowserNotice) => void): (() => void) => {
    const listener = (_e: unknown, pageId: string, notice: BrowserNotice): void => cb(pageId, notice)
    ipcRenderer.on(BROWSER_VIEW.notice, listener)
    return () => void ipcRenderer.removeListener(BROWSER_VIEW.notice, listener)
  },
  show: (pageId: string, bounds: BrowserBounds): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.show, pageId, bounds),
  hide: (pageId: string): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.hide, pageId),
  /** A still of the page for a layer to draw over; the view stays until `hide`. */
  freeze: (pageId: string): Promise<string | null> => ipcRenderer.invoke(BROWSER_VIEW.freeze, pageId),
  navigate: (pageId: string, how: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.navigate, pageId, how),
  close: (pageId: string): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.close, pageId),
  take: (pageId: string): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.take, pageId),
  handBack: (pageId: string): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.handBack, pageId),
  scheme: (scheme: 'light' | 'dark'): Promise<void> => ipcRenderer.invoke(BROWSER_VIEW.scheme, scheme),
  onPages: (cb: (threadId: string, pages: BrowserPage[]) => void): (() => void) => {
    const listener = (_e: unknown, threadId: string, pages: BrowserPage[]): void => cb(threadId, pages)
    ipcRenderer.on(BROWSER_VIEW.pages, listener)
    return () => void ipcRenderer.removeListener(BROWSER_VIEW.pages, listener)
  },
  onOpened: (cb: (threadId: string, pageId: string) => void): (() => void) => {
    const listener = (_e: unknown, threadId: string, pageId: string): void => cb(threadId, pageId)
    ipcRenderer.on(BROWSER_VIEW.opened, listener)
    return () => void ipcRenderer.removeListener(BROWSER_VIEW.opened, listener)
  },
  /** The page took or lost the keyboard: main sees it, the window cannot. */
  onFocus: (cb: (pageId: string, focused: boolean, left: boolean) => void): (() => void) => {
    const listener = (_e: unknown, pageId: string, focused: boolean, left?: boolean): void => cb(pageId, focused, left === true)
    ipcRenderer.on(BROWSER_VIEW.focus, listener)
    return () => void ipcRenderer.removeListener(BROWSER_VIEW.focus, listener)
  },
  /** His switch for sign-in with 1Password on this computer (src/main/keys/setting.ts). */
  signInSetting: (): Promise<{ on: boolean; available: boolean } | null> => ipcRenderer.invoke(KEYS_VIEW.setting),
  setSignInSetting: (on: boolean): Promise<{ on: boolean; available: boolean } | null> => ipcRenderer.invoke(KEYS_VIEW.setSetting, on),
  /** His sign-in card's asks on this computer (src/main/keys/asks.ts). */
  signInAsks: (): Promise<KeyAsk[]> => ipcRenderer.invoke(KEYS_VIEW.asks),
  /** His press on the card: null when it took, else why not. */
  answerSignIn: (askId: string, answer: KeyAnswer): Promise<string | null> => ipcRenderer.invoke(KEYS_VIEW.answer, askId, answer),
  onSignInAsks: (cb: (asks: KeyAsk[]) => void): (() => void) => {
    const listener = (_e: unknown, asks: KeyAsk[]): void => cb(asks)
    ipcRenderer.on(KEYS_VIEW.changed, listener)
    return () => void ipcRenderer.removeListener(KEYS_VIEW.changed, listener)
  },
  /** A key of Docket's pressed in a page, played to this window. */
  onKey: (cb: (init: KeyboardEventInit) => void): (() => void) => {
    const listener = (_e: unknown, init: KeyboardEventInit): void => cb(init)
    ipcRenderer.on(BROWSER_VIEW.key, listener)
    return () => void ipcRenderer.removeListener(BROWSER_VIEW.key, listener)
  }
}
export type BrowserViewApi = typeof browser

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('aliax', aliaxApi)
    contextBridge.exposeInMainWorld('tcShow', show)
    contextBridge.exposeInMainWorld('tcLive', live)
    contextBridge.exposeInMainWorld('tcLook', look)
    contextBridge.exposeInMainWorld('tcPage', page)
    contextBridge.exposeInMainWorld('tcBrowser', browser)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
  // @ts-ignore (define in dts)
  window.tcShow = show
  // @ts-ignore (define in dts)
  window.tcLive = live
  // @ts-ignore (define in dts)
  window.tcLook = look
  // @ts-ignore (define in dts)
  window.tcPage = page
  // @ts-ignore (define in dts)
  window.tcBrowser = browser
}

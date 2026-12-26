/**
 * The one renderer module that touches `window.api`. It keeps the donor's
 * Tauri names (`invoke`, `listen`, `getCurrentWindow`, `convertFileSrc`,
 * `open`, `ask`, `message`, `getVersion`, …) so call sites change imports
 * only. `invoke` is a closed command map: every command routes to the
 * in-process server of one environment (`invokeOn`, over the connection
 * registry's link) or to the main process (`invoke`, over preload); nothing
 * fakes success.
 */

import { isWebMode, webApi } from "./nativeWeb";
import type { EditorChoice, EditorConfig, EditorId, EditorTarget } from "@shared/editor";
import type { LaunchMirrorSnapshot, MirrorWrite } from "@server/shared/launchMirror";
import type { LaunchSnapshot } from "@server/shared/launchSnapshot";
import type { MastersState } from "@shared/mastersRules";

export type UnlistenFn = () => void;
export type NativeEvent<T> = { payload: T };

/** Preload's bridge in the desktop window; the browser stand-in at `/ui`
 *  (nativeWeb.ts). Looked up per call so a test may install `window.api`
 *  after this module loads. */
const api = (): typeof window.api => (isWebMode() ? webApi : window.api);
export { isWebMode };

/** Server commands: files, git, GitHub, notes, search, checkpoints, Linear.
 *  Each runs on ONE environment, named by the caller (`invokeOn`). */
export type ServerCommand =
  | "clone_repo"
  | "copy_path"
  | "create_path"
  | "delete_path"
  | "file_digest"
  | "file_media"
  | "file_page"
  | "file_page_part"
  | "media_read"
  | "git_branches"
  | "git_checkout"
  | "git_commit"
  | "git_create_branch"
  | "git_diff_index"
  | "git_diff_stats"
  | "git_discard_file"
  | "git_compare"
  | "git_file_diff"
  | "git_file_media"
  | "git_github_pr_diff"
  | "git_github_work_item_comment"
  | "git_github_work_item_details"
  | "git_github_work_item_thread"
  | "git_log"
  | "git_pr_create"
  | "git_pr_status"
  | "git_pull"
  | "git_push"
  | "git_range_context"
  | "git_stage_all"
  | "git_stage_contents"
  | "git_stage_file"
  | "git_staged_context"
  | "git_stash"
  | "git_sync"
  | "git_unstage_all"
  | "git_unstage_file"
  | "inspect_paths"
  | "linear_issue_comment"
  | "linear_issue_details"
  | "linear_issue_thread"
  | "linear_list_issues"
  | "linear_list_teams"
  | "linear_set_token"
  | "linear_status"
  | "list_dir"
  | "list_project_files"
  | "move_path"
  | "notes_delete"
  | "notes_get"
  | "notes_list"
  | "notes_search"
  | "notes_upsert"
  | "read_file_base64"
  | "read_file_part"
  | "read_file_preview"
  | "read_tree"
  | "read_text_file"
  | "remove_project_logo"
  | "rename_path"
  | "save_project_logo"
  | "search_project"
  | "search_sessions"
  | "session_checkpoint_keep"
  | "session_checkpoint_status"
  | "session_checkpoint_undo"
  | "stat_files"
  | "workspace_get_snapshot"
  | "workspace_set_snapshot"
  | "write_attachment"
  | "write_text_file";

/** Main-process commands: window chrome, dialogs, terminals, the dock.
 *  These belong to this window, not to any environment (`invoke`). */
export type LocalCommand =
  | "confirm_quit"
  | "decline_quit"
  | "default_cwd"
  | "destroy_window"
  | "hide_window"
  | "home_dir"
  | "open_new_window"
  | "pty_ack"
  | "pty_kill"
  | "pty_kill_all"
  | "pty_resize"
  | "pty_spawn"
  | "pty_status"
  | "pty_write"
  | "reveal_path"
  | "drag_files_out"
  | "set_dock_badge"
  | "set_traffic_lights_visible"
  | "set_zoom"
  | "sidecar_port"
  | "stage_window_transfer"
  | "take_window_transfer";

/** Every donor command that still has a call site. Retired with their call
 *  sites: `sidecar_restart`, `sidecar_logs`, `set_window_background_blur`. */
export type NativeCommand = ServerCommand | LocalCommand;

/** Events the donor listened for: the menu ids, `quit_requested`,
 *  `pty-data` (`{id, data: Uint8Array}`) and `pty-exit` (`{id, code}`). */
export type NativeEventName = string;

type Args = Record<string, unknown> | undefined;
type Backed = (args: Args) => Promise<unknown>;

const arg = <T>(args: Args, key: string): T => (args ?? {})[key] as T;
const thread = (args: Args) => ({ sessionId: arg<string>(args, "sessionId") });
const checkpoint = (args: Args) => ({ ...thread(args), ...(arg<boolean | undefined>(args, "repos") ? { repos: true } : {}) });

// ── Server dispatch ────────────────────────────────────────────────────────

/** What the bridge needs from one environment's link. The connection
 *  registry (`lib/connection`) is injected from `tcserver/link.ts` at boot,
 *  so this module stays free of the runtime's imports. */
export type ServerLink = {
  readonly connected: boolean;
  request<T>(method: string, params?: unknown, options?: CallOptions): Promise<T>;
  onOpen(listener: () => void): UnlistenFn;
};
export type ServerRouter = { linkOf(environmentId: string): ServerLink };

const SERVER_OPEN_TIMEOUT_MS = 15_000;
let router: ServerRouter | null = null;

export function bindServer(next: ServerRouter): void {
  router = next;
}

function whenServerOpen(link: ServerLink): Promise<void> {
  if (link.connected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error("server not connected"));
    }, SERVER_OPEN_TIMEOUT_MS);
    const off = link.onOpen(() => {
      clearTimeout(timer);
      off();
      resolve();
    });
  });
}

async function rpc<T>(environmentId: string, method: string, params?: unknown, options?: CallOptions): Promise<T> {
  if (!router) throw new Error(`server router not bound (${method})`);
  const link = router.linkOf(environmentId);
  await whenServerOpen(link);
  if (options?.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
  return link.request<T>(method, params, options?.signal ? { signal: options.signal } : undefined);
}

/** What a caller may add to a server command: a signal that drops a read a newer one replaced (transport.ts). */
export type CallOptions = { signal?: AbortSignal };

type PassthroughCommand = Exclude<
  ServerCommand,
  | "write_attachment"
  | "save_project_logo"
  | "remove_project_logo"
  | "session_checkpoint_keep"
  | "session_checkpoint_status"
  | "session_checkpoint_undo"
  | "linear_issue_comment"
  | "linear_issue_details"
  | "linear_issue_thread"
  | "linear_list_issues"
  | "linear_list_teams"
  | "linear_set_token"
  | "linear_status"
>;

/** Commands whose donor args are the server method's params unchanged. */
const serverMethods: Record<PassthroughCommand, string> = {
  clone_repo: "git.clone",
  copy_path: "fs.copyPath",
  create_path: "fs.createPath",
  delete_path: "fs.deletePath",
  git_branches: "git.branches",
  git_checkout: "git.checkout",
  git_commit: "git.commitStaged",
  git_create_branch: "git.createBranch",
  git_diff_index: "git.diffIndex",
  git_diff_stats: "git.diffStats",
  git_discard_file: "git.discardFile",
  git_compare: "git.compare",
  git_file_diff: "git.fileDiff",
  git_file_media: "git.fileMedia",
  git_github_pr_diff: "github.prDiff",
  git_github_work_item_comment: "github.comment",
  git_github_work_item_details: "github.details",
  git_github_work_item_thread: "github.thread",
  git_log: "git.log",
  git_pr_create: "github.createPr",
  git_pr_status: "github.prStatus",
  git_pull: "git.pull",
  git_push: "git.push",
  git_range_context: "git.rangeContext",
  git_stage_all: "git.stageAll",
  git_stage_contents: "git.stageContents",
  git_stage_file: "git.stageFile",
  git_staged_context: "git.stagedContext",
  git_stash: "git.stash",
  git_sync: "git.sync",
  git_unstage_all: "git.unstageAll",
  git_unstage_file: "git.unstageFile",
  inspect_paths: "fs.inspectPaths",
  list_dir: "fs.listPath",
  list_project_files: "fs.projectFiles",
  move_path: "fs.movePath",
  notes_delete: "notes.delete",
  notes_get: "notes.get",
  notes_list: "notes.list",
  notes_search: "notes.search",
  notes_upsert: "notes.upsert",
  read_file_base64: "fs.readBase64",
  read_file_part: "fs.readPart",
  read_file_preview: "fs.readPreview",
  read_tree: "fs.tree",
  read_text_file: "fs.readText",
  file_digest: "fs.digest",
  file_media: "fs.media",
  file_page: "fs.page",
  file_page_part: "fs.pagePart",
  media_read: "media.read",
  rename_path: "fs.renamePath",
  search_project: "search.project",
  search_sessions: "session.search",
  stat_files: "fs.statFiles",
  workspace_get_snapshot: "workspace.getSnapshot",
  workspace_set_snapshot: "workspace.setSnapshot",
  write_text_file: "fs.writeText",
};

// ── Command maps ───────────────────────────────────────────────────────────

type ServerBacked = (environmentId: string, args: Args, options?: CallOptions) => Promise<unknown>;

const serverBacked: Record<ServerCommand, ServerBacked> = {
  ...(Object.fromEntries(
    Object.entries(serverMethods).map(([command, method]) => [
      command,
      (environmentId: string, args: Args, options?: CallOptions) => rpc(environmentId, method, args, options),
    ]),
  ) as Record<ServerCommand, ServerBacked>),

  // Server commands whose params or result differ from the donor's.
  write_attachment: async (env, args) => {
    const saved = await rpc<{ path: string }>(env, "attachment.save", {
      name: arg<string>(args, "name"),
      dataBase64: arg<string>(args, "data"),
    });
    return saved.path;
  },
  save_project_logo: (env, args) =>
    rpc(env, "projectLogo.save", {
      projectPath: arg<string>(args, "project"),
      sourcePath: arg<string>(args, "sourcePath"),
    }),
  remove_project_logo: (env, args) =>
    rpc(env, "projectLogo.remove", { projectPath: arg<string>(args, "project") }),

  // Checkpoints (M9) and Linear (M11): params shaped here, not passed through.
  session_checkpoint_status: (env, args) => rpc(env, "checkpoint.status", checkpoint(args)),
  session_checkpoint_undo: (env, args) =>
    rpc(env, "checkpoint.undo", { ...checkpoint(args), relative: arg<string | null>(args, "relative") ?? null }),
  session_checkpoint_keep: (env, args) =>
    rpc(env, "checkpoint.keep", { ...checkpoint(args), relative: arg<string | null>(args, "relative") ?? null }),
  // Linear (M11): server-owned token, GraphQL in the server.
  linear_status: (env) => rpc(env, "linear.status"),
  linear_set_token: (env, args) => rpc(env, "linear.setToken", { token: arg<string>(args, "token") }),
  linear_list_teams: (env) => rpc(env, "linear.teams"),
  linear_list_issues: (env, args) =>
    rpc(env, "linear.issues", {
      assignedToMe: arg<boolean>(args, "assignedToMe"),
      state: arg<string>(args, "state"),
      teamIds: arg<string[]>(args, "teamIds"),
    }),
  linear_issue_details: (env, args) => rpc(env, "linear.details", { id: arg<string>(args, "id") }),
  linear_issue_thread: (env, args) => rpc(env, "linear.thread", { id: arg<string>(args, "id") }),
  linear_issue_comment: (env, args) =>
    rpc(env, "linear.comment", {
      id: arg<string>(args, "id"),
      body: arg<string>(args, "body"),
      parentId: arg<string>(args, "parentId"),
    }),
};

const localBacked: Record<LocalCommand, Backed> = {
  sidecar_port: () => getServerPort(),
  reveal_path: (args) => api().revealInFinder(arg<string>(args, "path")),
  drag_files_out: (args) => api().dragFilesOut(arg<string[]>(args, "paths")),
  default_cwd: () => api().app.defaultCwd(),
  home_dir: () => api().app.homeDir(),
  confirm_quit: () => api().app.confirmQuit(),
  decline_quit: async () => api().app.declineQuit(),
  set_dock_badge: (args) => api().app.dockBadge(arg<number>(args, "count")),
  hide_window: () => api().win.hide(),
  destroy_window: () => api().win.destroy(),
  open_new_window: () => api().win.create(),
  stage_window_transfer: (args) =>
    api().win.stageTransfer(arg<unknown>(args, "payload")),
  take_window_transfer: () => api().win.takeTransfer<string>(),
  set_traffic_lights_visible: (args) =>
    api().win.setButtonsVisible(arg<boolean>(args, "visible")),
  set_zoom: (args) => api().win.setZoom(arg<number>(args, "level")),
  pty_spawn: (args) =>
    api().pty.spawn({
      id: arg<string>(args, "id"),
      cwd: arg<string>(args, "cwd"),
      cols: arg<number>(args, "cols"),
      rows: arg<number>(args, "rows"),
    }),
  pty_write: (args) =>
    api().pty.write(arg<string>(args, "id"), arg<string>(args, "data")),
  pty_resize: (args) =>
    api().pty.resize(
      arg<string>(args, "id"),
      arg<number>(args, "cols"),
      arg<number>(args, "rows"),
    ),
  pty_status: (args) => api().pty.status(arg<string>(args, "id")),
  pty_kill: (args) => api().pty.kill(arg<string>(args, "id")),
  pty_kill_all: () => api().pty.killAll(),
  pty_ack: async (args) =>
    api().pty.ack(arg<string>(args, "id"), arg<number>(args, "bytes")),
};

export function notPorted(name: string): Error {
  return new Error(`not ported: ${name}`);
}

/** A main-process command: this window's chrome, dialogs, terminals, dock. */
export async function invoke<T = unknown>(
  command: LocalCommand,
  args?: Record<string, unknown>,
): Promise<T> {
  const impl = localBacked[command];
  if (!impl) throw notPorted(command);
  return (await impl(args)) as T;
}

/** A server command on one environment: files, git, notes, checkpoints, Linear. */
export async function invokeOn<T = unknown>(
  environmentId: string,
  command: ServerCommand,
  args?: Record<string, unknown>,
  options?: CallOptions,
): Promise<T> {
  const impl = serverBacked[command];
  if (!impl) throw notPorted(command);
  return (await impl(environmentId, args, options)) as T;
}

/** The user's editor on this machine (null where none can run: web mode, a headless host). */
export function editorConfig(): Promise<EditorConfig | null> {
  return api().editor.config();
}

export function setEditorChoice(choice: EditorChoice): Promise<void> {
  return api().editor.setChoice(choice);
}

/** Open a local file in the editor; rejects when no editor is installed. */
export function openWithEditor(target: EditorTarget): Promise<{ editor: EditorId }> {
  return api().editor.open(target);
}

/** This machine's `process.platform` from preload; "" at /ui or in a test without one. */
export function nativePlatform(): string {
  return api()?.platform ?? "";
}

/** What this desktop is called where it names itself: "This PC" on Windows, "This Mac" otherwise (and at /ui or in a test). */
export function thisDesktopName(): "This PC" | "This Mac" {
  // The registry builds environment zero in node tests too, where there is no window.
  if (typeof window === "undefined") return "This Mac";
  return nativePlatform() === "win32" ? "This PC" : "This Mac";
}

/** The same name inside a sentence: "this PC" on Windows, "this Mac" elsewhere. */
export function thisDesktopInLine(): "this PC" | "this Mac" {
  return thisDesktopName() === "This PC" ? "this PC" : "this Mac";
}

let portAsk: Promise<number> | null = null;

/** The in-process server's port, straight from preload; never opens a socket. One ask a window: main answers it
 *  once the server is up (src/main/index.ts `server-port`), and every caller shares it. */
export function getServerPort(): Promise<number> {
  portAsk ??= api()
    .getServerPort()
    .then((port) => {
      if (port == null) throw new Error("server port unavailable");
      return port;
    })
    .catch((err: unknown) => {
      portAsk = null;
      throw err;
    });
  return portAsk;
}

/** This boot's secret for the window's own socket (src/shared/windowProof.ts), asked beside the port and never
 *  kept outside memory. Null from a preload or a main process that has none (an older half of a code-only update):
 *  the socket opens as before and the host refuses only what asks for the window. */
export function getWindowSecret(): Promise<string | null> {
  const ask = (api() as Partial<ReturnType<typeof api>>).getWindowSecret;
  return ask ? ask().catch(() => null) : Promise.resolve(null);
}

/** This machine's server is up: its port has answered. At /ui there is no such wait. */
export function whenServerPort(): Promise<void> {
  if (isWebMode()) return Promise.resolve();
  return getServerPort().then(() => undefined);
}

/** The launch mirror at boot (src/shared/launchMirror.ts), one async ask (never a
 *  synchronous IPC); null at /ui, where there is no main process to paint from. */
export function readLaunchMirror(): Promise<LaunchMirrorSnapshot | null> {
  return api().launchMirror.read();
}

/** The launch snapshot (src/shared/launchSnapshot.ts): what this window paints from before the server answers.
 *  Null at /ui, in a window made after the server is up, and where a test's bridge has none. */
export function readLaunchSnapshot(): Promise<LaunchSnapshot | null> {
  return api().launchSnapshot?.read() ?? Promise.resolve(null);
}

/** The first frame is on screen: main loads the server's half now. */
export function sendLaunchFirstPaint(): void {
  api().launchSnapshot?.firstPaint();
}

/** A layout was saved: the next launch's snapshot should hold it. */
export function touchLaunchSnapshot(): void {
  api().launchSnapshot?.touch();
}

/** Threshold above which a launch-mirror write crosses contextBridge as JSON:
 *  structured-cloning nested session, workspace, or project arrays across Electron's
 *  bridge blocks the renderer main thread, whereas JSON.stringify takes a few
 *  milliseconds. Full host writes always cross as JSON. */
const MIRROR_STRINGIFY_MIN_ROWS = 32;

/** One coalesced launch-mirror write; fire and forget. */
export function writeLaunchMirror(write: MirrorWrite): void {
  const rows =
    (write.upserts?.length ?? 0) +
    (write.workspaces?.length ?? 0) +
    (write.projects?.length ?? 0) +
    (write.removed?.length ?? 0);
  const payload = write.full || rows >= MIRROR_STRINGIFY_MIN_ROWS ? JSON.stringify(write) : write;
  api().launchMirror.write(payload);
}

// ── Events ─────────────────────────────────────────────────────────────────

/** Menu ids share one `native:menu` subscription; it is held only while a
 *  listener exists, so StrictMode's double effects leave no duplicates. */
const menuHandlers = new Map<string, Set<(event: NativeEvent<string>) => void>>();
let menuOff: UnlistenFn | null = null;

function listenMenu(
  id: string,
  handler: (event: NativeEvent<string>) => void,
): UnlistenFn {
  let set = menuHandlers.get(id);
  if (!set) {
    set = new Set();
    menuHandlers.set(id, set);
  }
  set.add(handler);
  menuOff ??= api().menu.onCommand((command) => {
    const handlers = menuHandlers.get(command);
    if (!handlers) return;
    for (const h of [...handlers]) h({ payload: command });
  });
  return () => {
    set.delete(handler);
    if (set.size === 0) menuHandlers.delete(id);
    if (menuHandlers.size === 0 && menuOff) {
      menuOff();
      menuOff = null;
    }
  };
}

/** What the window's menu bar shows (`menu:state`), sent to main; undefined
 *  at /ui, where there is no native menu bar. */
export function menuStateSender(): ((state: { open: string[]; disabled: string[]; editing?: string[] }) => void) | undefined {
  return isWebMode() ? undefined : window.api?.menu?.setState;
}

/** Asks main to run one of its own menu rows (src/shared/menuTree.ts `runsInMain`), from a desktop window's in-app bar. */
export function runMainMenu(id: string): void {
  if (!isWebMode()) window.api?.menu?.run(id);
}

export type PtyDataPayload = { id: string; data: Uint8Array };
export type PtyExitPayload = { id: string; code: number | null };

export function listen<T = unknown>(
  event: NativeEventName,
  handler: (event: NativeEvent<T>) => void,
): Promise<UnlistenFn> {
  const emit = (payload: unknown) => handler({ payload: payload as T });
  switch (event) {
    case "quit_requested":
      return Promise.resolve(api().app.onQuitRequested(() => emit(null)));
    case "persist_requested":
      return Promise.resolve(api().win.onPersistRequested(() => emit(null)));
    case "pty-data":
      return Promise.resolve(
        api().pty.onData((id, data) => emit({ id, data })),
      );
    case "pty-exit":
      return Promise.resolve(
        api().pty.onExit((id, code) => emit({ id, code })),
      );
    default:
      return Promise.resolve(
        listenMenu(event, handler as (event: NativeEvent<string>) => void),
      );
  }
}

// ── Window ─────────────────────────────────────────────────────────────────

/** Absent on the web and when this launch holds the layout switch off. */
export function layoutLaunch(): string | null {
  return typeof window === "undefined" ? null : api()?.win?.layoutLaunch ?? null;
}

export function restartApp(): Promise<boolean> {
  return api().win.restart();
}

/** The slot this window lives in; its workspace snapshot is keyed by it. */
export function windowSlot(): string {
  return api().win.slot;
}

/** What this page says of itself with each pulse to main's window watch (src/main/windowRescue.ts). A browser has no such watch. */
export function pulseWords(say: () => string): void {
  if (typeof window !== "undefined") window.api?.win?.pulseWords?.(say);
}

/** Tell main this window's snapshot is on disk (after `persist_requested`). */
export function windowPersisted(): void {
  api().win.persisted();
}

/** Hears that another window confirmed a quit, and answers whether this one lets it go on (main's lastWord.ts). */
export function onLeaveRequested(ask: () => Promise<boolean>): void {
  api().app.onLeaveRequested(ask);
}

/** This window, or its pop-out, over its whole display or back (main's fullScreen.ts); answers whether it was full before. */
export function setWindowFullScreen(ask: { on: boolean; popOut?: boolean }): Promise<boolean> {
  return api().win.fullScreen(ask).catch(() => false);
}

/** This window's full screen, or its pop-out's, as it changes. */
export function onWindowFullScreen(handler: (state: { on: boolean; popOut: boolean }) => void): () => void {
  return api().win.onFullScreen(handler);
}

/** This window's picture holds the keyboard in full screen, or no longer does (main's keyboardHold.ts); answers whether main holds it. */
export function holdKeyboard(on: boolean): Promise<boolean> {
  return api().win.keyboardHold(on).catch(() => false);
}

/** What main says while it holds the keyboard: it let go (`freed`), or ⌘Q was pressed (`closeWindow`, Alt+F4 for the picture). */
export function onHeldKey(handler: (key: "freed" | "closeWindow") => void): () => void {
  return api().win.onHeldKey(handler);
}

export type NativeWindow = {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  isFocused(): Promise<boolean>;
  setTitle(title: string): Promise<void>;
  onResized(handler: () => void): Promise<UnlistenFn>;
  onCloseRequested(
    handler: (event: { preventDefault(): void }) => void,
  ): Promise<UnlistenFn>;
};

export function getCurrentWindow(): NativeWindow {
  const win = api().win;
  return {
    minimize: () => win.minimize(),
    toggleMaximize: () => win.toggleMaximize(),
    close: () => win.close(),
    isMaximized: () => win.isMaximized(),
    isFocused: () => win.isFocused(),
    setTitle: (title) => win.setTitle(title),
    onResized: (handler) => Promise.resolve(win.onResized(handler)),
    // Subscribing makes main defer every close to us. A handler that does
    // not prevent the default gets the donor's default: the window goes.
    onCloseRequested: (handler) =>
      Promise.resolve(
        win.onCloseRequested(() => {
          let prevented = false;
          handler({ preventDefault: () => (prevented = true) });
          if (!prevented) void win.destroy();
        }),
      ),
  };
}

// ── Files, dialogs, app ────────────────────────────────────────────────────

/** URL a saved project logo is served from (scoped custom protocol). */
export function convertFileSrc(path: string): string {
  return api().app.logoUrl(path);
}

/** Disk path of a dropped File (File.path is gone in Electron ≥32). */
export function getPathForFile(file: File): string {
  return api().getPathForFile(file);
}

export type OpenDialogOptions = {
  title?: string;
  defaultPath?: string;
  multiple?: boolean;
  directory?: boolean;
  filters?: { name: string; extensions: string[] }[];
};

export function open(options: OpenDialogOptions): Promise<string | string[] | null> {
  return api().dialog.open(options);
}

export type DialogKind = "info" | "warning" | "error";
export type AskOptions = {
  title?: string;
  kind?: DialogKind;
  okLabel?: string;
  cancelLabel?: string;
};
export type MessageOptions = { title?: string; kind?: DialogKind };

export function ask(text: string, options?: AskOptions): Promise<boolean> {
  return api().dialog.ask(text, options);
}

export function message(text: string, options?: MessageOptions): Promise<void> {
  return api().dialog.message(text, options);
}

export function getVersion(): Promise<string> {
  return api().app.version();
}

/** Saves bytes the window holds into the person's Downloads folder; a name already there gets a number. */
export function saveDownload(name: string, bytes: Uint8Array): Promise<string> {
  return api().app.saveDownload(name, bytes);
}

/** A download written part by part into this computer's Downloads (src/main/downloads.ts `partWriter`); a browser's is its own download. */
export function downloadParts(): typeof window.api.app.download {
  return api().app.download;
}

/** What a thread's links name, on this computer (src/main/linkCopies.ts): opened, or copied here from where they lie. */
export function linkedFiles(): typeof window.api.app.links {
  return api().app.links;
}

/** Opens a file `downloadParts` saved, in the system's program for it; one whose kind can run is refused (src/main/downloads.ts `openSaved`). */
export function openSaved(path: string): Promise<void> {
  return api().app.openSaved(path);
}

/** Hands a PDF to this computer's own PDF viewer to print (src/main/printOut.ts); a browser has none and answers so. */
export function printPdfFile(name: string, bytes: Uint8Array): ReturnType<typeof window.api.printPdf> {
  return api().printPdf(name, bytes);
}

export function openUrl(url: string): Promise<void> {
  return api().app.openUrl(url);
}

/** The box's full editor at the address it answered, carried on a loopback origin of this app's own, in a window with a session of its own (src/main/fullEditorCarry.ts). */
export function openFullEditor(address: string): Promise<void> {
  return api().app.openFullEditor(address);
}

// ── Updates ────────────────────────────────────────────────────────────────

/** Main's update status: release numbers, not semver; the app relaunches
 *  itself after `apply`, so there is no renderer-side relaunch. */
export type UpdateStatus = Awaited<ReturnType<typeof window.api.updates.get>>;

/**
 * Whether the person is at this machine (src/main/attention.ts). A window
 * without the bridge (a test, an older preload) is always present.
 */
export const attention = {
  present: (): Promise<boolean> => api()?.app?.attention?.() ?? Promise.resolve(true),
  onChange: (cb: (present: boolean) => void): (() => void) => api()?.app?.onAttention?.(cb) ?? (() => {}),
};

/** This machine woke, or its screen was unlocked (src/main/wakeNotice.ts); a window without the bridge hears nothing. */
export const onWakeNotice = (cb: (notice: "resume" | "unlock") => void): UnlistenFn => api()?.app?.onWake?.(cb) ?? (() => {});

/** Navigation requests from main reach only a desktop shell. */
export function listenForReveal(...handlers: Parameters<typeof window.api.app.onReveal>): UnlistenFn {
  return api()?.app?.onReveal?.(...handlers) ?? (() => {});
}

export const updates = {
  get: (): Promise<UpdateStatus> => api().updates.get(),
  check: (): Promise<UpdateStatus> => api().updates.check(),
  apply: (): Promise<UpdateStatus> => api().updates.apply(),
  onStatus: (cb: (status: UpdateStatus) => void): UnlistenFn =>
    api().updates.onStatus(cb),
};

/** Main's appshot push: the capture it wrote to disk, and the permission
 *  state behind the double-⌘ monitor. */
export type AppshotCapture = Parameters<Parameters<typeof window.api.appshots.onCapture>[0]>[0];
export type AppshotPermissions = Awaited<ReturnType<typeof window.api.appshots.permissions>>;

export const appshots = {
  onCapture: (cb: (capture: AppshotCapture) => void): UnlistenFn =>
    api().appshots.onCapture(cb),
  onError: (cb: (error: { code: string }) => void): UnlistenFn =>
    api().appshots.onError(cb),
  permissions: (prompt?: boolean): Promise<AppshotPermissions> =>
    api().appshots.permissions(prompt),
  /** Capture's door (src/main/aim): aim now, as the double ⌘ does. */
  aim: (): Promise<boolean> => api().appshots.aim(),
  /** The thread this window has in front, for capture's target rule. */
  front: (front: Parameters<typeof window.api.appshots.front>[0], fenced: string[]): void => api().appshots.front?.(front, fenced),
  /** The key of his own that starts an aim, as this computer holds it; a preload with no key bridge says none is held here. */
  key: {
    get: (): Promise<AimKeyState> => api().appshots.key?.get() ?? Promise.resolve(NO_AIM_KEY),
    set: (key: string | null): Promise<AimKeyState> => api().appshots.key?.set(key) ?? Promise.resolve(NO_AIM_KEY),
  },
};
export type AimKeyState = Awaited<ReturnType<typeof window.api.appshots.key.get>>;
const NO_AIM_KEY: AimKeyState = { key: null, held: false, error: null, available: false };

/** The menu bar item (src/main/tray.ts): its setting on this Mac, and the master a press on a row asks this window to open. */
export type TrayState = Awaited<ReturnType<typeof window.api.tray.get>>;

export const tray = {
  get: (): Promise<TrayState> => api().tray.get(),
  set: (on: boolean): Promise<TrayState> => api().tray.set(on),
  onOpen: (cb: (sessionId: string, hostId: string) => void): UnlistenFn => api().tray.onOpen(cb),
  /** A copied file another of his computers asked this one to open (`ui.open`, lane N6). */
  onOpenFile: (cb: (path: string) => void): UnlistenFn => api().tray.onOpenFile(cb),
};

/** Every linked host's masters as the main process holds them (src/main/mastersIpc.ts): the Masters page's feed. */
export const masters = {
  watch: (cb: (state: MastersState) => void): void => api().masters.watch(cb),
  ack: (hostId: string, id: string, only?: "step"): void => api().masters.ack(hostId, id, only),
};

/** His unacknowledged edits, kept by this computer's main process (src/main/drafts.ts); none in a browser, which keeps no draft. */
export function draftStore(): typeof window.api.drafts | undefined {
  return isWebMode() ? undefined : window.api?.drafts;
}

/** System notifications while no app window is in front (src/main/notice.ts): Work's digest, and a thing that cannot
 *  wait. `onOpen` hears the key of the one he clicked. A browser at /ui raises none. */
export const systemNotice = {
  show: (ask: { key: string; title: string; body: string; silent?: boolean; telling?: string }): Promise<void> => api()?.app?.notice?.show(ask) ?? Promise.resolve(),
  close: (key: string): Promise<void> => api()?.app?.notice?.close(key) ?? Promise.resolve(),
  onOpen: (cb: (key: string) => void): (() => void) => api()?.app?.notice?.onOpen(cb) ?? (() => {}),
};

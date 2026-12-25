/**
 * The command map. Every app-level command has one id here, and both
 * routes into the app resolve to that id:
 *
 *   - DOM: App.tsx's window-capture keydown calls `createKeyResolver()`
 *     and dispatches whatever it returns.
 *   - Native menu: `src/shared/menuTree.ts` items carry the same ids and
 *     arrive over `native:menu` (`listen(id)` in lib/native.ts), and the
 *     in-app bar of a browser on /ui (chrome/MenuBarView.tsx) reads the same
 *     table; `menuCommandAllowed` applies the same overlay guard.
 *
 * Handlers live in App.tsx (they close over its state); `window.__app`
 * (lib/appFacade.ts, dev builds) exposes `run(id)` for CDP tests, so a
 * command added here is reachable from all three routes at once.
 *
 * Guards, in order:
 *   1. Lightbox open: Escape / ← / → become the lightbox commands and
 *      nothing else fires but zoom.
 *   2. Inside a dialog (`role="dialog"` or `"alertdialog"`): only
 *      DIALOG_SAFE commands (zoom, Save, update check) fire.
 *   3. A focused Monaco keeps its own chords (⌘P parameter info, ⌃T, ⌃D,
 *      ⌃H, ⌃⌥H); lib/editorKeys.ts stops ⌘P before we see it.
 *   4. A focused terminal keeps every ctrl-only chord for the shell.
 *   5. Double Shift is dropped in the terminal and inside CodeMirror.
 *   6. A Work editor holding the caret (a kind's Body marked
 *      `data-editor-keys`, docs/agents/work-editors.md "Who hears a key")
 *      owns ⌘B and ⌘K, and ⌘P (Print) and ⌘F (its find) once that editor
 *      answers them (`data-editor-answers`); a read-only one
 *      (`data-editor-keys="read"`) and a plain text file's (`="text"`, which
 *      has no bold and no link) own only the last two, and a document
 *      (`="document"`) also ⌥⌘0 to ⌥⌘3.
 *   7. Focus inside a mounted Files view (lib/filesKeys.ts): its tab chords
 *      (⌘T ⌘W ⌘[ ⌘] ⌃Tab ⌃⇧Tab ⌘⇧[ ⌘⇧]) become `files_command` with the
 *      Files command they name, which runs the view's port. The menu route reads the same overlay through
 *      `filesOverlay`, so Close Tab there closes a Files tab, never the thread. With the view on screen and the
 *      focus on nothing (`filesPort.idle`), ⌘P alone is still its Go to.
 *   8. A place that names a chord in `data-own-keys` answers it itself.
 *
 * Keys:
 *   Shift Shift (400 ms)  go_to_file        ⌘P        go_to_file
 *   ⌘O                    open_project      ⌘T        show_hierarchy
 *   ⌘S                    save_all (what holds the focus, lib/saveKey.ts)   ⌘N new_tab
 *   ⌘K open_search  ⌘B toggle_sidebar  ⌘⇧R toggle_panel  ⌘, open_settings
 *   ⌘⇧F find_in_project  ⌘⇧N new_window  ⌘⇧O go_to_symbol  ⌘= / ⌘- / ⌘0 zoom
 *   ⌘⇧M toggle_message_list
 *   ⌘⌥] next_environment  ⌘⌥[ prev_environment  ⌘⌥1–9 activate_environment
 *   Tab and pane chords: lib/tabKeys.ts (⌘W ⌘D ⌘⇧D ⌘J ⌘[ ⌘] ⌘1–9 ⌃` …)
 *   In Files (guard 7), files_command with: ⌘T new-tab  ⌘W close-tab  ⌘[ back
 *   ⌘] forward  ⌃Tab / ⌘⇧] next-tab  ⌃⇧Tab / ⌘⇧[ prev-tab
 *   ⌘P go-to  ⌘F search  ⌘⇧T reopen-tab
 */

import { chordKey, ctrlOnly, macCommand, modOrCtrl } from "./keys";
import { insideMonaco, isEditorChord } from "./editorKeys";
import { tabCommand, type TabCommand } from "./tabKeys";
import { filesPort, type FilesCommand } from "./filesKeys";
import { workSwitch } from "./workSwitch";

export const APP_COMMANDS = [
  "new_tab",
  "close_tab",
  "next_tab",
  "prev_tab",
  "back_tab",
  "forward_tab",
  "activate_tab",
  "split_right",
  "split_down",
  "new_terminal",
  "new_terminal_tab",
  "toggle_terminal",
  "focus_left",
  "focus_right",
  "focus_up",
  "focus_down",
  "toggle_sidebar",
  "toggle_panel",
  "toggle_message_list",
  "open_project",
  "open_file",
  "go_to_file",
  "go_to_symbol",
  "show_hierarchy",
  "save_all",
  "open_search",
  "search_work",
  "open_beside",
  "open_inbox",
  "open_computers",
  "open_screens",
  "open_servers",
  "open_load",
  "open_masters",
  "open_today",
  "open_notes",
  "open_digest",
  "open_settings",
  "check_for_updates",
  "whats_new",
  "find_in_project",
  "new_window",
  "find",
  "open_model_picker",
  "zoom_in",
  "zoom_out",
  "zoom_reset",
  "full_screen",
  "lightbox_close",
  "lightbox_prev",
  "lightbox_next",
  "next_environment",
  "prev_environment",
  "activate_environment",
  "mark_all_read",
  "pause_all_threads",
  "resume_all_threads",
  "stop_all_threads",
  "archive_done_threads",
  "away",
  "away_all",
  "print",
  "export",
  "save_word",
  "share",
  "files_command",
] as const;

export type AppCommandId = (typeof APP_COMMANDS)[number];

/** `index` rides along with `activate_tab` and `activate_environment` (0-based; -1 = last). */
/** `files`: the Files place's command, for `files_command` (lib/filesKeys.ts). */
export type AppCommand = { id: AppCommandId; index?: number; files?: FilesCommand };

export function isAppCommandId(id: string): id is AppCommandId {
  return (APP_COMMANDS as readonly string[]).includes(id);
}

/** Commands that touch nothing under an open dialog or lightbox. */
export const DIALOG_SAFE: ReadonlySet<AppCommandId> = new Set<AppCommandId>([
  "zoom_in",
  "zoom_out",
  "zoom_reset",
  "save_all",
  "check_for_updates",
]);

export const DOUBLE_SHIFT_MS = 400;

const DIALOG = '[role="dialog"], [role="alertdialog"]';
const TERMINAL = ".docket-terminal";
const CODEMIRROR = ".cm-editor";
const PICKER =
  "[data-model-picker], [data-file-picker], [data-symbol-picker], [data-branch-picker], [data-command-popover], [data-app-search]";

export type KeyContext = {
  lightboxOpen: boolean;
  /** Toggle Terminal only exists in the deck layout. */
  terminalToggle?: boolean;
};

/**
 * What the Work editors on screen answer: `print`, `export`, `find`. A
 * kind's Body offers each while it is mounted (work/formats/command.ts), so
 * first paint holds only the count; the menu greys a row nobody answers, and
 * a key nobody answers stays the app's.
 */
export type WorkCommandId = "print" | "export" | "find" | "save_word" | "share";
const offered = new Map<WorkCommandId, number>();
const offerListeners = new Set<() => void>();
export const workCommands = {
  offer(id: WorkCommandId): () => void {
    offered.set(id, (offered.get(id) ?? 0) + 1);
    for (const l of offerListeners) l();
    return () => {
      offered.set(id, (offered.get(id) ?? 1) - 1);
      for (const l of offerListeners) l();
    };
  },
  has: (id: WorkCommandId): boolean => (offered.get(id) ?? 0) > 0,
  subscribe(listener: () => void): () => void {
    offerListeners.add(listener);
    return () => void offerListeners.delete(listener);
  },
  /** Hands the command to the editor on screen (a `work:command` window event); false when none answers it. */
  run(id: WorkCommandId): boolean {
    if (!workCommands.has(id)) return false;
    window.dispatchEvent(new CustomEvent("work:command", { detail: { id } }));
    return true;
  },
};

/** The Work editor a key or the caret is in: `""` one he can edit, `"document"` a document, `"text"` a plain text file, `"read"` one he can only read; null outside any. */
export function editorKeys(target: unknown): string | null {
  const el = target as { closest?: (selector: string) => { getAttribute(name: string): string | null } | null } | null;
  const root = typeof el?.closest === "function" ? el.closest("[data-editor-keys]") : null;
  return root ? (root.getAttribute("data-editor-keys") ?? "") : null;
}

/**
 * Whether the editor holding `target` answers a command itself: its Body's
 * root lists what it answers in `data-editor-answers` (`useWorkCommands`
 * writes it). A sheet beside a document answering Print does not make ⌘P
 * Print while the caret is in the document.
 */
export function editorAnswers(target: unknown, id: WorkCommandId): boolean {
  const el = target as { closest?: (selector: string) => { getAttribute(name: string): string | null } | null } | null;
  const root = typeof el?.closest === "function" ? el.closest("[data-editor-answers]") : null;
  return !!root && (root.getAttribute("data-editor-answers") ?? "").split(" ").includes(id);
}

/** Whether an editor's ⌘B and ⌘K are its own (bold, a link): not a read-only one's, nor a plain text file's. */
const styles = (editor: string): boolean => editor !== "read" && editor !== "text";

/** The menu rows whose keys the editor holding `target` owns now (`MenuState.editing`). */
export function editorHeld(target: unknown): string[] {
  const editor = editorKeys(target);
  if (editor === null) return [];
  return [
    ...(styles(editor) ? ["toggle_sidebar", "open_search"] : []),
    ...(editorAnswers(target, "print") ? ["go_to_file"] : []),
    ...(editorAnswers(target, "find") ? ["find"] : []),
    // A deck he edits by hand duplicates the picked shape on ⌘D, PowerPoint's own key: Split Right gives it up there.
    ...(editor === "slides" ? ["split_right"] : []),
  ];
}

/**
 * A chord the place that holds the focus answers itself, where the app has another use for it: its root names them in
 * `data-own-keys`, by code, `shift+` first (a server's folder: back, forward and New folder).
 */
function ownsKey(e: KeyboardEvent): boolean {
  const el = e.target as { closest?: (selector: string) => { getAttribute(name: string): string | null } | null } | null;
  const own = typeof el?.closest === "function" ? el.closest("[data-own-keys]")?.getAttribute("data-own-keys") : null;
  return !!own && modOrCtrl(e) && !e.altKey && own.split(" ").includes(`${e.shiftKey ? "shift+" : ""}${e.code}`);
}

type Closest = { closest?: (selector: string) => unknown };
const within = (target: EventTarget | null, selector: string): boolean => {
  const el = target as Closest | null;
  return typeof el?.closest === "function" && !!el.closest(selector);
};

/**
 * The key is the page's: its target is a live picture he drives
 * (lib/video/videoInput.ts), which holds the keyboard. Every key goes to the
 * page there, Escape, the arrows and the Ctrl chords among them; only a Mac's
 * ⌘ chords stay the app's. Ctrl+Alt alone takes the keyboard back out.
 */
export function pageOwnsKey(e: KeyboardEvent): boolean {
  return within(e.target, "[data-driving]") && !macCommand(e);
}

const isMac = (): boolean =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Chords a focused Monaco runs itself (see MonacoPane.tsx addCommand). */
function monacoOwns(e: KeyboardEvent): boolean {
  if (isEditorChord(e)) return true;
  if (!ctrlOnly(e)) return false;
  const key = e.key.toLowerCase();
  return key === "t" || key === "d" || key === "h";
}

/**
 * What a menu command runs: while focus is inside a mounted Files view, the
 * rows whose keys are the Files place's chords run the Files command instead
 * (Close Tab closes the Files tab, never the thread or the pane under it).
 * The native menu and the in-app bar both go through it.
 */
export function filesOverlay(id: AppCommandId, focusInFiles: boolean, idle = false): AppCommand {
  const files = focusInFiles ? filesPort.menu(id) : idle && filesPort.menu(id) === "go-to" ? "go-to" : undefined;
  return files ? { id: "files_command", files } : { id };
}

function fromTabCommand(cmd: TabCommand): AppCommand {
  if (typeof cmd === "object") {
    if ("focus" in cmd) return { id: `focus_${cmd.focus}` as AppCommandId };
    return { id: "activate_tab", index: cmd.activate };
  }
  const map: Record<Exclude<TabCommand, object>, AppCommandId> = {
    new: "new_tab",
    close: "close_tab",
    next: "next_tab",
    prev: "prev_tab",
    back: "back_tab",
    forward: "forward_tab",
    "split-right": "split_right",
    "split-down": "split_down",
    "new-terminal": "new_terminal",
    "new-terminal-tab": "new_terminal_tab",
    "toggle-terminal": "toggle_terminal",
  };
  return { id: map[cmd] };
}

/** ⌘⌥] / ⌘⌥[ step through the environments; ⌘⌥1–9 jump to one (9 is the last). */
function environmentChord(code: string): AppCommand | null {
  if (code === "BracketRight") return { id: "next_environment" };
  if (code === "BracketLeft") return { id: "prev_environment" };
  const digit = /^Digit([1-9])$/.exec(code);
  if (!digit) return null;
  const n = Number(digit[1]);
  return { id: "activate_environment", index: n === 9 ? -1 : n - 1 };
}

function zoomChord(e: KeyboardEvent): AppCommandId | null {
  if (!modOrCtrl(e) || e.altKey) return null;
  if (e.key === "=" || e.key === "+" || e.code === "Equal") return "zoom_in";
  if (e.key === "-" || e.code === "Minus") return "zoom_out";
  if (e.key === "0" || e.code === "Digit0") return "zoom_reset";
  return null;
}

/**
 * Resolve keydowns to commands. Stateful for the double-Shift timer, so
 * build one per listener. Returns null when the key is not ours or a
 * guard says the focused surface owns it.
 */
export function createKeyResolver(now: () => number = () => performance.now()) {
  let lastShift = -Infinity;

  return function keyCommand(e: KeyboardEvent, ctx: KeyContext): AppCommand | null {
    if (e.isComposing || e.repeat) return null;
    const target = e.target;
    if (pageOwnsKey(e)) {
      lastShift = -Infinity;
      return null;
    }

    const zoom = zoomChord(e);

    if (ctx.lightboxOpen) {
      lastShift = -Infinity;
      if (chordKey(e)) return zoom ? { id: zoom } : null;
      if (e.key === "Escape") return { id: "lightbox_close" };
      if (e.key === "ArrowLeft") return { id: "lightbox_prev" };
      if (e.key === "ArrowRight") return { id: "lightbox_next" };
      return null;
    }

    // Double Shift: two bare Shift presses with nothing between them.
    if (e.key === "Shift") {
      if (chordKey(e)) {
        lastShift = -Infinity;
        return null;
      }
      const t = now();
      const doubled = t - lastShift < DOUBLE_SHIFT_MS;
      lastShift = doubled ? -Infinity : t;
      if (!doubled) return null;
      if (within(target, DIALOG) || within(target, TERMINAL) || within(target, CODEMIRROR)) {
        return null;
      }
      return { id: "go_to_file" };
    }
    lastShift = -Infinity;

    if (within(target, DIALOG)) {
      if (zoom) return { id: zoom };
      if (modOrCtrl(e) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
        return { id: "save_all" };
      }
      return null;
    }

    if (insideMonaco(target) && monacoOwns(e)) return null;

    // A Work editor holding the caret: its own keys never reach the app's map.
    const editor = editorKeys(target);
    if (editor !== null && modOrCtrl(e) && !e.shiftKey) {
      const k = e.key.toLowerCase();
      if (e.altKey) {
        if (editor === "document" && /^Digit[0-3]$/.test(e.code)) return null;
      } else {
        if (styles(editor) && (k === "b" || k === "k")) return null;
        if (k === "p" && editorAnswers(target, "print")) return { id: "print" };
        if (k === "f" && editorAnswers(target, "find")) return { id: "find" };
        // A deck he edits by hand: ⌘D duplicates the picked shape and ⌘M adds a slide, as in PowerPoint (SlidesCanvas.tsx).
        if (editor === "slides" && (k === "d" || k === "m")) return null;
      }
    }

    const inTerminal = within(target, TERMINAL);
    if (inTerminal && ctrlOnly(e) && isMac()) return null;

    if (!(inTerminal && ctrlOnly(e)) && filesPort.owns(target)) {
      // One app command carries every Files command (App.tsx runs it through `filesPort.run`).
      const files = filesPort.chord(e);
      if (files) return { id: "files_command", files };
    }
    // The Files view on screen with the focus on nothing: ⌘P is still its Go to (decision 11), its other chords the app's.
    if (filesPort.idle(target) && filesPort.chord(e) === "go-to") return { id: "files_command", files: "go-to" };

    if (ownsKey(e)) return null;

    const tab = tabCommand(e);
    if (tab) {
      if (inTerminal && ctrlOnly(e)) return null;
      if ((tab === "split-right" || tab === "split-down") && within(target, CODEMIRROR)) {
        return null;
      }
      if (typeof tab === "object" && "activate" in tab && within(target, PICKER)) return null;
      if (tab === "toggle-terminal" && (ctx.terminalToggle === false || within(target, "[data-chat-footer]"))) return null;
      return fromTabCommand(tab);
    }

    if (zoom) return { id: zoom };

    const mod = modOrCtrl(e);
    if (!mod) return null;
    const key = e.key.toLowerCase();

    if (e.altKey && !e.shiftKey) {
      // Option changes `key` on macOS ("‘" for ]), so these match the code.
      const environment = environmentChord(e.code);
      if (environment) return environment;
    }
    // Open beside chat… (lib/besidePort.ts): Work's, and nothing while Work is off. By the code: Option changes `key` on macOS.
    if (e.altKey && !e.shiftKey && e.code === "KeyO" && workSwitch.anyOn()) return { id: "open_beside" };
    if (e.altKey) return null;

    if (e.shiftKey) {
      if (key === "f") return { id: "find_in_project" };
      if (key === "n") return { id: "new_window" };
      if (key === "r") return { id: "toggle_panel" };
      if (key === "o") return { id: "go_to_symbol" };
      if (key === "m") return { id: "toggle_message_list" };
      // Work search (lib/workSearchPort.ts). In a code editor the key stays the editor's delete-line.
      if (key === "k") return within(target, CODEMIRROR) || insideMonaco(target) ? null : { id: "search_work" };
      // Today, the page above the Work workspaces: the key is Work's, and does nothing while Work is off.
      if (key === "t" && workSwitch.anyOn()) return { id: "open_today" };
      if (key === "e" && workCommands.has("export")) return { id: "export" };
      return null;
    }

    switch (key) {
      case "b":
        return { id: "toggle_sidebar" };
      case "p":
        return { id: "go_to_file" };
      case "o":
        return { id: "open_project" };
      case "t":
        return { id: "show_hierarchy" };
      case "s":
        return { id: "save_all" };
      case "k":
        return { id: "open_search" };
      case ",":
        return { id: "open_settings" };
      default:
        return null;
    }
  };
}

/** The menu route's overlay guard, mirroring the DOM one. */
export function menuCommandAllowed(
  id: AppCommandId,
  ctx: { dialogOpen: boolean; lightboxOpen: boolean; workSearchOpen?: boolean; fullScreenOpen?: boolean },
): boolean {
  // Work search's own key, pressed again inside it, flips its scope: the one dialog that hears its command.
  if (id === "search_work" && ctx.workSearchOpen && !ctx.lightboxOpen) return true;
  // Full screen is a dialog over the app, and its own key leaves it.
  if (id === "full_screen" && ctx.fullScreenOpen) return true;
  if (ctx.dialogOpen || ctx.lightboxOpen) return DIALOG_SAFE.has(id);
  return true;
}

export function dialogOpen(doc: Pick<Document, "querySelector"> = document): boolean {
  return !!doc.querySelector(DIALOG);
}

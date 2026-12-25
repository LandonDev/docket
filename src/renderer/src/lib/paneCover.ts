import type { AppCommandId } from "./appCommands";

/** Overview and the compact navigation obscure the native pane without unmounting it.
 * The native read tracker and both keyboard and menu commands need the same answer. */
let reveal: (() => void) | null = null;
const listeners = new Set<() => void>();
export const frameCovered = () => !!reveal;
export function coverFrame(uncover: () => void) {
  reveal = uncover;
  listeners.forEach((notify) => notify());
  return () => {
    if (reveal !== uncover) return;
    reveal = null;
    listeners.forEach((notify) => notify());
  };
}
export function onCoverChange(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

// Window controls, zoom and background actions leave the current view in place.
const needsPane = new Set<AppCommandId>([
  "close_tab",
  "new_tab",
  "prev_tab",
  "next_tab",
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
  "find_in_project",
  "find",
  "open_model_picker",
  "next_environment",
  "prev_environment",
  "activate_environment",
  "files_command",
  "print",
  "export",
  "save_word",
  "share",
]);

/** Closing a cover must never close its hidden tab. Reveal before other pane commands. */
export function consumeCoveredCommand(command: AppCommandId) {
  if (!reveal || !needsPane.has(command)) return false;
  reveal();
  return command === "close_tab";
}

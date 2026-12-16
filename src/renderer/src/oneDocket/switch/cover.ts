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

/** Closing a cover must never close its hidden tab. Reveal before other pane commands. */
export function consumeCoveredCommand(command: string) {
  if (!reveal || command === "back_tab") return false;
  reveal();
  return command === "close_tab";
}

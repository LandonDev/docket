import { shell } from "../../../stores/shell";

// AppShell captures one bound action for both the native menu and the key.
// Bind before it mounts. A phone press never reaches the storage-backed
// desktop reducer, even during the transition out of a covered pane.
let drawer: (() => void) | undefined;

export function registerDrawer(toggle: () => void) {
  drawer = toggle;
  return () => { if (drawer === toggle) drawer = undefined; };
}

export function bindActivityCommand() {
  const desktop = shell.toggleProjectRail;
  const toggle = () => {
    if (window.matchMedia?.("(max-width: 760px)").matches) drawer?.();
    else desktop();
  };
  shell.toggleProjectRail = toggle;
  return () => {
    if (shell.toggleProjectRail === toggle) shell.toggleProjectRail = desktop;
  };
}

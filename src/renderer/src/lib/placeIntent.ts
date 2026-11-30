/**
 * The press warms the place (docs/agents/work-return.md "Entering from the
 * rail"). A workspace row acts on release (it drags), so its hover of
 * `DWELL_MS`, its focus and its press start what the visit will read: the
 * landing thread's rows (`sessionPrefetch`, two in flight at most), and for a
 * Work job its saved view's chunk and (on focus or a press) its LifeOS session. A hover's chunk waits
 * its turn in the one preload queue; a press's goes at once. One workspace at
 * a time: a newer intent or the pointer leaving before the dwell cancels.
 * Off the first paint: the rail imports this on the first intent.
 */
import { landingOf, seenNow } from "./projectLanding";
import { sessionPrefetch } from "./sessionPrefetch";
import { preloadWhenIdle } from "./lazyChunk";
import { returnOf } from "./workReturn";
import { sessionStore } from "./tcserver/store";
import { workspaceByPath, workspaceStore } from "./tcserver/workspaces";
import { WORK_VIEWS } from "../work/views/registry";
import { startLifeosSession } from "../work/shell/lifeos";

/** How long the pointer rests on a row before its place is warmed. */
export const DWELL_MS = 150;

let timer: ReturnType<typeof setTimeout> | null = null;
let hovered: string | null = null;

/** What the visit to `path` will read, started now; `pressed` lets the view's chunk skip the queue. A job's LifeOS
 *  session (a token and a socket, kept 15 minutes) is opened on focus, a press or the idle warm, never by a hover:
 *  a pointer swept down the rail would open one a job. */
export function warmPlace(path: string, pressed = false, session = true): void {
  const catalog = workspaceStore.getSnapshot();
  const workspace = workspaceByPath(catalog.workspaces, path);
  const spot = workspace?.kind === "work" ? returnOf(workspace.id) : {};
  const landing = landingOf({ workspacePath: path }, sessionStore.metas(), catalog, seenNow(), spot.thread)?.id;
  if (landing) sessionPrefetch.request(landing);
  if (workspace?.kind !== "work") return;
  const view = spot.view ? WORK_VIEWS[spot.view as keyof typeof WORK_VIEWS] : undefined;
  if (view) {
    if (pressed) view.chunk.preload();
    else preloadWhenIdle(view.chunk);
  }
  if (session) startLifeosSession(workspace.environmentId, workspace.sector ?? null);
}

function cancel(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  hovered = null;
}

/** The pointer rests on a row: its place warms after `DWELL_MS`. */
export function hoverPlace(path: string): void {
  if (hovered === path) return;
  cancel();
  hovered = path;
  timer = setTimeout(() => {
    timer = null;
    warmPlace(path, false, false);
  }, DWELL_MS);
}

/** The pointer left the row before the dwell: nothing is warmed. */
export function leavePlace(path: string): void {
  if (hovered === path) cancel();
}

/** Focus on a row warms at once, as a hover that has rested. */
export function focusPlace(path: string): void {
  cancel();
  warmPlace(path);
}

/** The press: warmed at once, the view's chunk ahead of the queue. The release still opens the place. */
export function pressPlace(path: string): void {
  cancel();
  warmPlace(path, true);
}

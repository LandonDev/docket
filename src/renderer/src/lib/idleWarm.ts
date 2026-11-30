/**
 * The idle warm, once a launch (plan-WKqleZ88hQFM M9): after the first paint,
 * in an idle slot, Settings' chunk and the last Work job he was in that is not
 * on screen (its saved view's chunk, its LifeOS session and its landing
 * thread's rows, lib/placeIntent.ts), so a first visit after a launch reads as
 * a seen one. The chunks wait their turn in the one preload queue; the LifeOS
 * session is the one a visit would open, inside its 8-session cap, closed by its
 * own 15-minute idle rule. One import is the exception, made at once with the
 * module: the press through a dissolve (lib/pressThrough.ts), so a dissolve in
 * the launch's first seconds hears its presses.
 */
import { projectStore } from "../stores/project";
import { settingsChunk } from "../surfaces/chunks";
import { preloadWhenIdle } from "./lazyChunk";
import { normalizeProjectPath } from "./recents";
import { workspaceByPath, workspaceStore } from "./tcserver/workspaces";

/** How long after the first paint the warm waits before it asks for an idle slot. */
export const IDLE_WARM_AFTER_MS = 3000;

let done = false;

/** The Work job to warm: the most recently opened one that is not the place on screen, or null. */
export function jobToWarm(): string | null {
  const { recents, projectCwd } = projectStore.getState();
  const here = normalizeProjectPath(projectCwd);
  const catalog = workspaceStore.getSnapshot();
  const latest = [...recents].sort((a, b) => b.openedAt - a.openedAt);
  for (const recent of latest) {
    const path = normalizeProjectPath(recent.path);
    if (path === here) continue;
    if (workspaceByPath(catalog.workspaces, path)?.kind === "work") return path;
  }
  return null;
}

/** Once a launch: Settings' chunk, then the last Work job's place. */
export function warmAtIdle(): void {
  if (done) return;
  done = true;
  // The press through a dissolve, at once: the first dissolve's presses are heard from its start.
  void import("./pressThrough").catch(() => {});
  setTimeout(() => {
    preloadWhenIdle(settingsChunk);
    // The place-switch stamp's module, so the first change of kind is timed from its press.
    void import("./placeSwitchStamp").catch(() => {});
    const job = jobToWarm();
    if (job) void import("./placeIntent").then((m) => m.warmPlace(job), () => {});
  }, IDLE_WARM_AFTER_MS);
}

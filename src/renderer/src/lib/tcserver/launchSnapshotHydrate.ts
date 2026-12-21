import { screenThreadIds, type LaunchSnapshot } from "@server/shared/launchSnapshot";
import { isWebMode, readLaunchSnapshot } from "../native";
import { threadViewsChunk, workCanvasChunk } from "../../surfaces/chunks";
import { masterFacesPort } from "../threads/masterFacesPort";
import { markdownBodyReady } from "../../surfaces/markdownBody";
import { LOCAL_ENVIRONMENT_ID } from "../connection/registry";
import { sessionStore } from "./store";
import type { EventRow, SessionMeta } from "./types";

/**
 * The launch snapshot on the renderer side (docs/agents/launch-mirror.md "The launch snapshot"). main.tsx asks
 * for it once, beside the launch mirror and before any socket: after the mirror has painted the rail, the threads
 * on screen get their newest rows, and this window's saved layout answers the boot's layout read
 * (sessionStore.ts `loadWorkspaceSnapshot`), so the first frame shows the thread he left while main is still
 * loading the server.
 */

/** This window's saved layout from the snapshot, until the boot takes it. */
let layout: { slot: string; value: unknown } | null = null;
/** The boot paints from the snapshot: nothing before the first frame waits for the server. */
let painting = false;

/** Whether this window's boot paints from the launch snapshot (its layout came from it). */
export function paintsFromLaunch(): boolean {
  return painting;
}

/** The one ask; null at /ui, after the server is up, or when the read fails. */
export function askLaunchSnapshot(): Promise<LaunchSnapshot | null> {
  if (isWebMode() || typeof window === "undefined") return Promise.resolve(null);
  return readLaunchSnapshot().catch((err: unknown) => {
    console.error("[launch-snapshot] read failed", err);
    return null;
  });
}

/** Paint from the snapshot, after the mirror: the rows of this host's threads on screen, and `slot`'s layout. */
export function hydrateFromLaunchSnapshot(snapshot: LaunchSnapshot | null, slot: string): void {
  layout = null;
  painting = false;
  if (!snapshot) return;
  for (const thread of snapshot.threads) {
    const meta = { ...thread.meta, environmentId: LOCAL_ENVIRONMENT_ID } as unknown as SessionMeta;
    sessionStore.paintFromLaunch(meta, thread.rows as EventRow[], thread.moreBefore);
  }
  const value = snapshot.windows[slot];
  if (value) layout = { slot, value };
  painting = !!value;
}

/** Thread types drawn by the thread-views chunk (surfaces/threads/ThreadView.tsx `typeView`); a master is one too. */
const VIEW_TYPES = new Set(["planning", "project-plan", "implementation", "research", "prototype", "orchestration"]);

/** The longest the first render waits for the panes' chunks: a slow fetch shows the pane's skeleton, as before. */
export const LAUNCH_PANES_WAIT_MS = 600;

/** The lazy chunks `slot`'s panes on screen draw with: the thread views for a master or a non-chat thread, the
 *  master page chunks for a master, the canvas seat for a Work thread, the markdown renderer for any rows. */
export function launchPaneNeeds(snapshot: LaunchSnapshot | null, slot: string): { views: boolean; master: boolean; work: boolean; markdown: boolean } {
  const needs = { views: false, master: false, work: false, markdown: false };
  const layout = snapshot?.windows[slot];
  if (!snapshot || !layout) return needs;
  const shown = new Set(screenThreadIds({ [slot]: layout }, slot));
  for (const { meta, rows } of snapshot.threads) {
    if (!shown.has(meta.id)) continue;
    if (meta.isMaster === true) {
      needs.views = true;
      needs.master = true;
    } else if (VIEW_TYPES.has(meta.threadType as string)) {
      needs.views = true;
    }
    if (meta.scope === "work") needs.work = true;
    if (rows.length > 0) needs.markdown = true;
  }
  return needs;
}

/**
 * The chunks `slot`'s panes need, loaded while main is idle (before the first render, so before the first paint
 * lets main load the server's half): a chunk asked for after that waits behind serverMain on `tempcode-app://`, and
 * the pane shows its skeleton for the length of it. Settles when they are in, or after `capMs`; never rejects.
 */
export function launchPanesReady(
  snapshot: LaunchSnapshot | null,
  slot: string,
  capMs = LAUNCH_PANES_WAIT_MS,
  extra?: Promise<unknown>,
): Promise<void> {
  const needs = launchPaneNeeds(snapshot, slot);
  const loads: Promise<unknown>[] = [];
  if (needs.views) loads.push(threadViewsChunk.load());
  if (needs.master) {
    if (masterFacesPort.preload) loads.push(masterFacesPort.preload());
    else if (extra) loads.push(extra.then(() => masterFacesPort.preload?.()));
  }
  if (needs.work) loads.push(workCanvasChunk.load());
  if (needs.markdown) loads.push(markdownBodyReady());
  if (loads.length === 0) return Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => (timer = setTimeout(resolve, capMs)));
  const all = Promise.all(loads.map((load) => load.catch(() => undefined))).then(() => undefined);
  return Promise.race([all, cap]).finally(() => clearTimeout(timer));
}

/** `slot`'s layout from the snapshot, once; undefined when the snapshot had none for it. */
export function takeLaunchLayout(slot: string): unknown {
  if (!layout || layout.slot !== slot) return undefined;
  const { value } = layout;
  layout = null;
  return value;
}

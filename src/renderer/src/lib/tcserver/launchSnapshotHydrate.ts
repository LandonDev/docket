import type { LaunchSnapshot } from "@server/shared/launchSnapshot";
import { isWebMode, readLaunchSnapshot } from "../native";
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

/** `slot`'s layout from the snapshot, once; undefined when the snapshot had none for it. */
export function takeLaunchLayout(slot: string): unknown {
  if (!layout || layout.slot !== slot) return undefined;
  const { value } = layout;
  layout = null;
  return value;
}

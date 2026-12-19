import { returnWindow, windowSpots } from "../../lib/workReturn";
import { keepPlace } from "../../work/shell/place";
import { moveSavedState, type MemberRef, type WorkspaceIdentity, type WorkspaceKey, type WorkspaceTab } from "../identity";
import type { NativeTarget, ThreadRef } from "./routes";

/**
 * The pane last shown in a workspace, for the window: a thread or a draft by
 * its address, a file or terminal by its native tab. Neither means the
 * workspace's own start, where Work return (a job's view, its thread, each
 * view's place) or the landing rule decides.
 *
 * It lives in the window's return record (lib/workReturn.ts) under the
 * workspace's key, so a reload keeps it and a relaunch takes the last
 * window's. There is no second store.
 */
export type LastPlace = { at: number; thread?: ThreadRef; target?: NativeTarget; tabId?: string };

const PLACE = "last";
const text = (value: unknown): value is string => typeof value === "string" && value !== "";

function read(raw: unknown): LastPlace | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { at, thread, target, tabId } = raw as { at?: unknown; thread?: Partial<ThreadRef>; target?: Partial<NativeTarget>; tabId?: unknown };
  if (typeof at !== "number") return undefined;
  if (thread && typeof thread === "object" && text(thread.host) && text(thread.sessionId)) {
    const kept = target && typeof target === "object" && text(target.host) && text(target.workspaceId) ? target as NativeTarget : undefined;
    return { at, thread: { host: thread.host, sessionId: thread.sessionId }, ...(kept ? { target: kept } : {}) };
  }
  return text(tabId) ? { at, tabId } : { at };
}

/** The key a place is kept under: the repo's or the job's own, so it follows the repo into a job and out again. */
export function placeKey(identity: WorkspaceIdentity, tab: WorkspaceTab, shown: MemberRef): WorkspaceKey {
  const key = identity.groupFor(shown)?.key;
  return key && tab.code.some(code => code.key === key) ? key : tab.key;
}

export function keepLast(key: WorkspaceKey, place: Omit<LastPlace, "at">): void {
  keepPlace(key, PLACE, { ...place, at: Date.now() });
}

/** The newest place among the tab's members, read through the keys' moves as the layout record is. */
export function lastPlace(identity: WorkspaceIdentity, tab: WorkspaceTab): LastPlace | undefined {
  const saved = new Map<WorkspaceKey, LastPlace>();
  for (const [key, spot] of Object.entries(windowSpots(returnWindow()))) {
    const place = read(spot.places?.[PLACE]);
    if (place) saved.set(key as WorkspaceKey, place);
  }
  const newer = (a: LastPlace, b: LastPlace) => (b.at > a.at ? b : a);
  const moved = moveSavedState(saved, identity.moves, newer);
  let last: LastPlace | undefined;
  for (const key of new Set<WorkspaceKey>([tab.key, ...tab.code.map(code => code.key)])) {
    const place = moved.get(key);
    if (place) last = last ? newer(last, place) : place;
  }
  return last;
}

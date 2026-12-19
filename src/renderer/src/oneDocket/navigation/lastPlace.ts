import { focusedFileTab, leafIds, type WorkspaceTab as NativeTab } from "../../lib/layout";
import { sessionStore, type SessionShell } from "../../lib/tcserver/store";
import type { ProjectMeta, WorkspaceMeta } from "../../lib/tcserver/types";
import { workspaceByPath, workspaceIdOf, workspaceStore } from "../../lib/tcserver/workspaces";
import { returnWindow, windowSpots } from "../../lib/workReturn";
import { workspaceTabsStore } from "../../stores/workspace";
import { keepPlace } from "../../work/shell/place";
import { moveSavedState, type WorkspaceIdentity, type WorkspaceKey, type WorkspaceTab } from "../identity";
import type { NativeTarget, ThreadRef } from "./routes";

/**
 * The pane last shown in a workspace, for the window: a thread or a draft by
 * its address, a file or terminal by its native tab. Neither means the
 * workspace's own start, where Work return (a job's view, its thread, each
 * view's place) or the landing rule decides.
 *
 * It lives in the window's return record (lib/workReturn.ts) under the
 * tab's key, so a reload keeps it and a relaunch takes the last window's.
 * There is no second store. `of` names the repo it shows when that is not the
 * tab itself: a repo linked into two jobs is in both tabs, and each keeps its
 * own pane.
 */
export type LastPlace = { at: number; of?: WorkspaceKey; thread?: ThreadRef; target?: NativeTarget; tabId?: string };

const PLACE = "last";
const text = (value: unknown): value is string => typeof value === "string" && value !== "";

function read(raw: unknown): LastPlace | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { at, of, thread, target, tabId } = raw as { at?: unknown; of?: unknown; thread?: Partial<ThreadRef>; target?: Partial<NativeTarget>; tabId?: unknown };
  if (typeof at !== "number") return undefined;
  const seen = text(of) ? { at, of: of as WorkspaceKey } : { at };
  if (thread && typeof thread === "object" && text(thread.host) && text(thread.sessionId)) {
    const kept = target && typeof target === "object" && text(target.host) && text(target.workspaceId) ? target as NativeTarget : undefined;
    return { ...seen, thread: { host: thread.host, sessionId: thread.sessionId }, ...(kept ? { target: kept } : {}) };
  }
  return text(tabId) ? { ...seen, tabId } : seen;
}

/** The repo of the tab that a pane shows, or nothing for the tab's own. */
export function repoOf(tab: WorkspaceTab, shown: WorkspaceKey | undefined): WorkspaceKey | undefined {
  return shown !== tab.key && tab.code.some(code => code.key === shown) ? shown : undefined;
}

export function keepLast(tab: WorkspaceKey, place: Omit<LastPlace, "at">): void {
  keepPlace(tab, PLACE, { ...place, at: Date.now() });
}

/** The workspace a native tab with no thread in focus stands in: its lead thread's, else its file's folder. */
export function tabWorkspace(
  tab: NativeTab,
  shells: readonly SessionShell[],
  catalog: { projects: readonly ProjectMeta[]; workspaces: readonly WorkspaceMeta[] },
): WorkspaceMeta | undefined {
  const ids = leafIds(tab.layout);
  const lead = shells.find(s => ids.includes(s.id));
  if (!lead) return workspaceByPath(catalog.workspaces, focusedFileTab(tab)?.cwd);
  const id = workspaceIdOf(lead, catalog.projects, catalog.workspaces);
  return catalog.workspaces.find(w => w.environmentId === lead.environmentId && w.id === id);
}

const holds = (owner: WorkspaceTab | undefined, member?: WorkspaceKey) =>
  !!owner && (owner.key === member || owner.code.some(code => code.key === member));

/** Whether a remembered native tab still shows a file or terminal of this workspace: tabs are reused. */
export function tabStands(identity: WorkspaceIdentity, tab: WorkspaceTab, tabId: string): boolean {
  const native = workspaceTabsStore.getState().tabs.find(entry => entry.id === tabId);
  const shells = sessionStore.getShells();
  if (!native || shells.some(s => s.id === native.focusedId)) return false;
  const row = tabWorkspace(native, shells, workspaceStore.getSnapshot());
  return holds(tab, row && identity.groupFor({ host: row.environmentId, workspaceId: row.id })?.key);
}

/**
 * The tab's place, read through the keys' moves as the layout record is. A
 * place stays with the tab it was seen in while that tab holds its repo; once
 * it does not (a link, an unlink), the repo's first owner takes it.
 */
export function lastPlace(identity: WorkspaceIdentity, tab: WorkspaceTab): LastPlace | undefined {
  const saved = new Map<WorkspaceKey, LastPlace>();
  for (const [key, spot] of Object.entries(windowSpots(returnWindow()))) {
    const place = read(spot.places?.[PLACE]);
    if (place) saved.set(key as WorkspaceKey, place);
  }
  const newer = (a: LastPlace, b: LastPlace) => (b.at > a.at ? b : a);
  const first = (member: WorkspaceKey) => {
    const leader = tab.code.find(code => code.key === member)?.leader;
    return !leader || identity.tabsFor({ host: leader.environmentId, workspaceId: leader.id })[0]?.key === tab.key;
  };
  let last: LastPlace | undefined;
  for (const [key, place] of moveSavedState(saved, identity.moves, newer)) {
    const member = place.of ? identity.moves.get(place.of) ?? place.of : key;
    const kept = holds(identity.tabs.find(other => other.key === key), member);
    if (kept ? key === tab.key : holds(tab, member) && first(member)) last = last ? newer(last, place) : place;
  }
  return last;
}

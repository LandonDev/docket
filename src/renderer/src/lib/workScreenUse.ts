import type { ScreenKind } from "@shared/contract-work";
import { registry } from "./connection";
import { workspaceStore } from "./tcserver/workspaces";
import { workHome, workSwitch, workViewNow } from "./workSwitch";

/**
 * Which Work screens he opens (docs/agents/work.md "Screen use"): one call a column view, a place or the Digest
 * sheet opened, sent and never awaited, so nothing on the paint path waits on it. A view goes to its workspace's
 * host; a place and the Digest, which have no workspace, to the Work home alone, so each open is one row. The host
 * reads the device kind from this window's key. A refusal (a read-only key) or a host that is not there is dropped.
 */
export function screenOpened(kind: ScreenKind, what: string, workspaceId?: string): void {
  try {
    const environmentId = workspaceId ? workspaceStore.workspace(workspaceId)?.environmentId : workHome(registry.environments(), registry.primaryEnvironmentId);
    if (!environmentId) return;
    void registry
      .linkOf(environmentId)
      .request("work.use.opened", { kind, what, ...(workspaceId ? { workspaceId } : {}) })
      .catch(() => {});
  } catch {
    // That host not linked: nothing is counted, and the open goes on.
  }
}

/** A row that brings back a view a page covered: the view he opens again, counted though it never closed. */
export function countWorkView(workspaceId: string, view: string): void {
  const open = workViewNow();
  if (open?.workspaceId === workspaceId && open.view === view) screenOpened("view", view, workspaceId);
}

/**
 * The view open, counted when it changes, once the moment's moves settle: a view passed on the way (a workspace's
 * saved view before the one asked for) is gone by then and is not counted. It follows the switch from here, so the
 * first paint carries nothing of it; the view open when this loads (a restore) counts then.
 */
let counted: string | null = null;
let settling = false;
function settle(): void {
  settling = false;
  const open = workViewNow();
  const key = open ? `${open.workspaceId}\0${open.view}` : null;
  if (key === counted) return;
  counted = key;
  if (open) screenOpened("view", open.view, open.workspaceId);
}
function soon(): void {
  if (settling) return;
  settling = true;
  queueMicrotask(settle);
}
workSwitch.subscribe(soon);
soon();

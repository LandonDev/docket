import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { threadOwner, threadWorkspace } from "./paneOwnership";

/** Work links have a thread ID, but no route. Resolve the owner before the
 * history opener takes the pane, then use its usual commit-time check. */
export async function openWorkLink(
  id: string,
  open: (id: string, seq: undefined, options: { frameChoice: number; owner?: WorkspaceMeta }) => Promise<void>,
  failed: () => void,
  frameChoice: number,
  current: () => boolean,
) {
  if (!current()) return;
  const session = sessionStore.metaOf(id) ?? sessionStore.get(id) ?? await sessionStore.ensureMeta(id).catch(() => null);
  if (!current()) return;
  const owner = session && threadWorkspace(session, workspaceStore.getSnapshot());
  if (!session || owner === null || !threadOwner(id, owner)()) return failed();
  await open(id, undefined, { frameChoice, ...(owner && { owner }) }).catch(() => {
    if (current()) failed();
  });
}

import { archive } from "./tcserver/commands";
import { sessionStore } from "./tcserver/store";
import type { SessionMeta } from "./tcserver/types";
import { batchHome, dormantThreads, focusedTree, railMasters } from "./threadStripModel";

import { actionFailed } from "./threadActionToast";

/** Send only the roots. The host takes each master's settled batch, so a
 * restore knows which rows went with it. It checks again before each flip. */
export function archiveDormant(roots: readonly { id: string }[], activeSessionId: string | null | undefined): void {
  const metas = sessionStore.metas();
  const exclude = focusedTree(metas, activeSessionId);
  const masters = railMasters(metas);
  const picked = new Set(roots.map(r => r.id));
  const visible = metas.filter(m => picked.has(m.id) && !m.archived && !m.parentId && !batchHome(m, masters));
  for (const root of dormantThreads(visible, {}, Number.POSITIVE_INFINITY, exclude)) {
    void archive(root.id, true, [...exclude]).catch(err => actionFailed("archive it", root.title, err));
  }
}

/** The settled threads of the batches of the masters among `roots`. A
 *  batch lives inside its master as subagents live inside a root, so it
 *  goes with it instead of standing as plain roots once the master is
 *  gone. A batch thread is never unread (the person reads the master): its
 *  state, pin, held plan and `exclude` (the focused tree) are what keep
 *  it; one that works, waits or failed stays, an ordinary root from then on. */
export function settledBatchOf(
  metas: readonly SessionMeta[],
  roots: readonly { id: string }[],
  exclude: ReadonlySet<string>,
): SessionMeta[] {
  const masters = railMasters(metas);
  const picked = new Set(roots.map((r) => r.id));
  const batch = metas.filter((m) => {
    const home = batchHome(m, masters);
    return home !== null && picked.has(home);
  });
  return dormantThreads(batch, {}, Number.POSITIVE_INFINITY, exclude);
}

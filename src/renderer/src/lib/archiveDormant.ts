import { archive } from "./tcserver/commands";
import { sessionStore } from "./tcserver/store";
import { batchHome, dormantThreads, dormantExclusions, railMasters } from "./threadStripModel";

import { actionFailed } from "./threadActionToast";

/** Send only the roots. The host takes each master's settled batch, so a
 * restore knows which rows went with it. It checks again before each flip. */
export function archiveDormant(roots: readonly { id: string }[], activeSessionId: string | null | undefined): void {
  const metas = sessionStore.metas();
  const exclude = dormantExclusions(metas, activeSessionId);
  const masters = railMasters(metas);
  const picked = new Set(roots.map(r => r.id));
  const visible = metas.filter(m => picked.has(m.id) && !m.archived && !m.parentId && !batchHome(m, masters));
  for (const root of dormantThreads(visible, {}, Number.POSITIVE_INFINITY, exclude)) {
    void archive(root.id, true, [...exclude]).catch(err => actionFailed("archive it", root.title, err));
  }
}

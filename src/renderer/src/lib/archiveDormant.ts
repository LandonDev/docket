import { archive } from "./tcserver/commands";
import { sessionStore } from "./tcserver/store";
import { batchHome, dormantThreads, dormantExclusions, railMasters } from "./threadStripModel";

import { actionFailed } from "./threadActionToast";

/** Send only the roots. The host takes each master's settled batch, so a
 * restore knows which rows went with it. It checks again before each flip. */
export async function archiveDormant(roots: readonly { id: string }[], activeSessionId: string | null | undefined): Promise<void> {
  const metas = sessionStore.metas();
  const exclude = dormantExclusions(metas, activeSessionId);
  const masters = railMasters(metas);
  const picked = new Set(roots.map(r => r.id));
  const visible = metas.filter(m => picked.has(m.id) && !m.archived && !m.parentId && !batchHome(m, masters));
  const eligible = dormantThreads(visible, {}, Number.POSITIVE_INFINITY, exclude);
  const results = await Promise.all(eligible.map(root =>
    archive(root.id, true, [...exclude]).catch(err => {
      actionFailed("archive it", root.title, err);
      return false;
    }),
  ));
  const stayed = picked.size - eligible.length + results.filter(result => result === false).length;
  if (stayed) {
    const { loadToast } = await import("../components/ui/toaster");
    const toast = await loadToast();
    toast(stayed === 1 ? "1 thread stayed in the workspace." : `${stayed} threads stayed in the workspace.`);
  }
}

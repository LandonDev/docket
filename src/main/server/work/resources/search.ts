import { fileKey, inReach, type SearchHit } from '@shared/work/search'
import { refKey } from '@shared/work/files'
import type { WorkCtx } from '../modules'
import type { SearchSource } from '../search/source'
import { fileRef, madeFor, Store } from './store'

/** Rows read from the index for one search, before the fence: a job's own are never crowded out by many of another's. */
const FOUND_MAX = 200
const stores = new WeakMap<WorkCtx, Store>()
const storeOf = (ctx: WorkCtx) => stores.get(ctx) ?? stores.set(ctx, new Store(ctx)).get(ctx)!

/**
 * `resources.made` (docs/agents/resources.md "Find"): what was made on purpose for him (`madeFor`), by their title and the words inside, from
 * `resource_words` on this host. A hit stands in its job (`house.job`) and of its sector alone; a private or trashed
 * one has no words to find; it opens in its job's Files.
 */
export const resourceSearch: SearchSource = {
  kind: 'made',
  label: 'Resources',
  tier: 'instant',
  async search(ask, ctx) {
    const store = storeOf(ctx)
    const out: SearchHit[] = []
    for (const [id, snippet] of store.find(ask.text, FOUND_MAX)) {
      const r = store.get(id)
      if (!r || !madeFor(r) || r.row.private || !inReach(ask.reach, r.house.job)) continue
      const job = ask.reach.workspaces.find((w) => w.id === r.house.job)
      if (job?.sector !== (r.house.sector ?? null) || !store.visible(r)) continue
      const name = r.path.slice(r.path.lastIndexOf('/') + 1)
      const ref = fileRef(ctx, r.path)
      out.push({
        // Files' own key: the same file found by its name in Files is one row.
        key: fileKey(refKey(ref)),
        kind: 'made',
        title: r.row.title,
        detail: r.row.by.title,
        ...(snippet && snippet !== r.row.title ? { snippet } : {}),
        at: r.row.changedAt,
        workspaceId: r.house.job,
        open: { to: 'file', ref, name }
      })
      if (out.length > ask.limit) break
    }
    return out
  }
}

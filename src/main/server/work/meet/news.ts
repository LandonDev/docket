import type { SectorKey } from '@shared/work'
import type { WorkCtx } from '../modules'

/**
 * A poll or a page changed in LifeOS: the windows on that job are told, and read again (docs/agents/work-meet.md
 * "News"). LifeOS answers one number a sector, which moves on any change he should see (`meet:news`); the host
 * watches it as the owner and pushes `work.meet` for the job whose number moved. Nothing of a poll crosses here.
 */

/** Each sector's Work workspace on this host: the first made, as the other pillars pick one. */
export function homesOf(ctx: Pick<WorkCtx, 'db'>): Map<SectorKey, string> {
  const rows = ctx.db.prepare("SELECT id, sector FROM workspaces WHERE kind = 'work' AND sector IS NOT NULL ORDER BY created_at").all() as { id: string; sector: string }[]
  const homes = new Map<SectorKey, string>()
  for (const row of rows) if (!homes.has(row.sector)) homes.set(row.sector, row.id)
  return homes
}

export function watchNews(ctx: Pick<WorkCtx, 'db' | 'lifeos' | 'push' | 'log'>): () => void {
  let last: Record<string, number> | null = null
  return ctx.lifeos.subscribe<{ sectors?: Record<string, unknown> } | null>('meet:news', {}, (got) => {
    const now: Record<string, number> = {}
    // An answer that is not one (a fault's shape, a LifeOS a build behind) moves nothing.
    if (!got || typeof got.sectors !== 'object' || got.sectors === null) return
    for (const [sector, rev] of Object.entries(got.sectors)) if (typeof rev === 'number') now[sector] = rev
    const before = last
    last = now
    // The first answer, and the same one again after a reconnect, are no news: a window read for itself when it opened.
    if (!before) return
    const homes = homesOf(ctx)
    for (const sector of new Set([...Object.keys(before), ...Object.keys(now)])) {
      if (before[sector] === now[sector]) continue
      const workspaceId = homes.get(sector)
      if (workspaceId) ctx.push({ push: 'work.meet', workspaceId })
    }
  })
}

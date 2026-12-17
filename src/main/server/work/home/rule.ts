import type { WorkspaceMeta } from '@shared/domain'
import { builtInSector } from '@shared/work/ids'
import type { Claim, Copy, Home, Job } from '@shared/contract-work-home'

export function sameJob(a: Job, b: Job): boolean {
  return a.sector === b.sector && (builtInSector(a.sector) || (!!a.sectorOwner && a.sectorOwner === b.sectorOwner))
}

/** Only a repeat at the very same home can finish a create whose reply was lost. */
export function claim(existing: Home | undefined, next: Home): Claim {
  if (!sameJob(next, existing ?? next)) return { ok: false, error: 'Review the LifeOS sector on its host first.' }
  if (existing && existing.home !== next.home) {
    return { ok: false, error: `refused: the job for ${next.sector} already lives on ${existing.name}.` }
  }
  return { ok: true, row: existing ?? next }
}

/** Ignore code (even with a sector), Work Chats and stand-ins. Never follow a link, name or path. */
export function jobsOn(computer: string, rows: readonly WorkspaceMeta[], owner: (id: string, sector: string) => string | undefined): Copy[] {
  return rows.flatMap(({ id, kind, sector, home }) => {
    if (kind !== 'work' || !sector || home) return []
    return [{ computer, workspaceId: id, sector, ...(builtInSector(sector) ? {} : { sectorOwner: owner(id, sector) }) }]
  })
}

/** Only the box seeds the map. A scan elsewhere can report a second copy but cannot promote it. */
export function claimPass(box: string, name: string, held: readonly Home[], jobs: readonly Copy[]) {
  const homes = new Map(held.map(row => [row.sector, row]))
  const seeds: Home[] = []
  for (const { computer, sector, sectorOwner } of jobs) {
    if (computer !== box || homes.has(sector)) continue
    const row = { sector, home: box, name, ...(sectorOwner ? { sectorOwner } : {}) }
    seeds.push(row)
    homes.set(sector, row)
  }
  return { seeds, copies: secondCopies([...homes.values()], jobs) }
}

export function secondCopies(homes: readonly Home[], jobs: readonly Copy[]) {
  return jobs.flatMap(job => {
    const row = homes.find(h => h.home !== job.computer && sameJob(h, job))
    return row ? [{ ...job, home: row.home }] : []
  })
}

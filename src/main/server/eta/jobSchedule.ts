import type { SessionMeta } from '@shared/events'
import { roleOfStart, type RolePick } from '@shared/standingRules'
import { hasTable, type Jobs, type ReadDb } from './jobs'
import { whoOf } from './kinds'
import { SHRINK, type Model, type Stat } from './model'
import type { Length } from './outlook'

/** A master inherits any recipe rows it did not set itself. */
export function recipeFor(
  type: string,
  master: SessionMeta | null,
  get: (id: string) => SessionMeta | null
): RolePick | undefined {
  const role = roleOfStart(type)
  if (!role) return
  const seen = new Set<string>()
  while (master && !seen.has(master.id)) {
    seen.add(master.id)
    const recipe = master.threadRules?.standing?.recipe
    if (recipe === null) return
    if (recipe?.[role] !== undefined) return recipe[role] ?? undefined
    master = master.masterId && !master.parentId ? get(master.masterId) : null
  }
  return undefined
}

/** Do not borrow a build's length for a type with no job history. */
export function jobLength(
  model: Model,
  type: string,
  pick?: Pick<RolePick, 'model' | 'reasoning'>
): Length | null {
  let key = 'job/' + type
  if (!model.get(key)) return null
  if (pick?.model) {
    const { family, tier } = whoOf(pick)
    key += '/' + family + (tier ? '/' + tier : '')
  }
  return model.read(key)
}

/** The parent also holds legacy turn ratios. Read only the exact job key. */
export const ratioKey = (type: string) => 'planRatio/' + type + '/job'

/** The turn learner drops its minutes when the first turn ends. Retain a
 * separate copy until acceptance, including returns on a later turn. */
export class PlanJudgments {
  private readonly pending = new Map<string, number>()

  watch(jobs: Jobs, sample: (key: string, value: number) => void) {
    const off = jobs.onEnd((j) => {
      const minutes = this.pending.get(j.session_id)
      if (!minutes) return
      this.pending.delete(j.session_id)
      if (j.worked > 0 && (j.scope === 'lands' || j.scope === 'batch'))
        sample(ratioKey(j.type), j.worked / (minutes * 60_000))
    })
    return () => {
      off()
      this.pending.clear()
    }
  }

  remember(id: string, minutes: number) {
    this.pending.set(id, minutes)
    if (this.pending.size > 2048) this.pending.delete(this.pending.keys().next().value!)
  }
}

/** Project threads normally carry only the project id on their meta. */
export function stepWorkspace(
  db: ReadDb,
  master: Pick<SessionMeta, 'projectId' | 'workspaceId'> | null
) {
  if (master?.workspaceId || !master?.projectId || !hasTable(db, 'projects'))
    return master?.workspaceId
  const project = db
    .prepare('SELECT workspace_id FROM projects WHERE id=?')
    .all(master.projectId)[0] as { workspace_id: string } | undefined
  return project?.workspace_id
}

export function stepKey(kind: string, workspace?: string | null, name?: string) {
  const parent = 'bstep/' + kind
  return workspace && name
    ? parent + '/' + encodeURIComponent(workspace) + '/' + encodeURIComponent(name)
    : parent
}

/** Shrink within the kind only. A deploy says nothing about a gate. */
export function stepLength(
  model: Model,
  kind: string,
  workspace?: string | null,
  name?: string
): Length | null {
  const parent = model.get(stepKey(kind))
  if (!parent?.n) return null
  const own = workspace && name ? model.get(stepKey(kind, workspace, name)) : undefined
  const weight = own ? own.n / (own.n + SHRINK) : 0
  const mean = parent.mean + weight * ((own?.mean ?? parent.mean) - parent.mean)
  const variance = parent.n >= 2 ? parent.m2 / (parent.n - 1) : 0.25
  const spread =
    own && own.n >= 2 ? variance + weight * (own.m2 / (own.n - 1) - variance) : variance
  return {
    median: Math.exp(mean),
    sd: Math.min(Math.max(Math.sqrt(spread), 0.2), 1),
    n: own?.n ?? parent.n
  }
}

/** Each job already includes its own merge. Reserve its last check and add
 * only overlap with earlier reservations. A later slot can fit in a gap. */
export function mergeQueue(each: number) {
  const ends: number[] = []
  return (due: number, commit = true) => {
    if (!(each > 0)) return 0
    let end = due
    let i = 0
    for (const taken of ends) {
      if (end <= taken - each) break
      end = Math.max(end, taken + each)
      i++
    }
    if (commit) ends.splice(i, 0, end)
    return end - due
  }
}

/** The spread taken for a master's minutes before any have been judged (of logs: about half as long to twice as long, 8 times in 10). */
const MASTER_SD = 0.6

/** Correct the master's size by completed jobs, with equal weight for
 * the class and corrected size until there are three judgments. */
export function masterEstimate(
  minutes: number,
  history: Length | null,
  ratio: Stat | undefined,
  count: number
): Length {
  const corrected = minutes * 60_000 * Math.exp(ratio?.mean ?? 0)
  const sd =
    ratio && ratio.n > 1.5
      ? Math.min(Math.max(Math.sqrt(ratio.m2 / (ratio.n - 1)), 0.3), 1)
      : MASTER_SD
  if (count < 3 && history)
    return {
      median: Math.sqrt(corrected * history.median),
      sd: Math.max(sd, history.sd),
      n: history.n
    }
  return { median: corrected, sd, n: count }
}

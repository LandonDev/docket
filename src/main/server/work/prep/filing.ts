import type { PrepSuggestion } from '@shared/contract-work-prep'
import type { SectorKey } from '@shared/work'
import type { WorkCtx } from '../modules'
import type { PageRow } from './store'
import { hisZone } from '../clock'

/** File one accepted suggestion in the page’s sector, with a key that survives a retry. */
export async function fileTask(ctx: WorkCtx, sector: SectorKey, page: Pick<PageRow, 'id' | 'title' | 'startsAt'>, task: PrepSuggestion): Promise<string> {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: hisZone(ctx), weekday: 'short', month: 'short', day: 'numeric' }).format(page.startsAt).replace(/,/g, '')
  const where = `From “${page.title}”, ${day}.`
  const key = `prep:${page.id}:${task.id}`
  const id = await ctx.lifeos.owner().mutation<string>('tasks:create', {
    sector,
    title: task.title,
    description: task.quote ? `${where}\n“${task.quote}”` : where,
    ...(task.due !== undefined ? { dueAt: task.due, ...(task.dueTimed ? { dueTimed: true } : {}) } : {}),
    key,
    // LifeOS takes a key only as a quick add's own (`createTask`: "a keyed task carries its key as a quick add's source"),
    // as capture's filing does; the channel says where it came from.
    source: { kind: 'manual', container: 'quick-add', channel: 'Meeting', messageId: key, sentAt: Date.now() }
  })
  if (typeof id !== 'string' || !id) throw new Error('LifeOS did not answer with the task it made.')
  return id
}

import type { MeetOrigin } from '@shared/contract-work-meet'
import type { WorkCtx } from '../modules'
import { originOf } from '../guests/links'
import { MEET_ORIGIN_SETTING } from '../service/config'
import { serviceOf } from '../service/ctx'
import type { ServiceSupervisor } from '../service/supervisor'

/**
 * Where the public meeting pages are served (docs/agents/work-meet.md "The origin"): one host setting,
 * `work.meet.origin`, written by `work.meet.setOrigin` alone. Unset, no public name reaches the pages; an isolated
 * instance still serves them on loopback, for a proof.
 */

type Service = Partial<Pick<ServiceSupervisor, 'mark' | 'refreshOrigins'>>

export function meetOrigin(db: WorkCtx['db']): string | null {
  try {
    return (db.prepare('SELECT value FROM settings WHERE key = ?').get(MEET_ORIGIN_SETTING) as { value?: string } | undefined)?.value?.trim() || null
  } catch {
    return null
  }
}

/**
 * The origin set, or put back to none (null). A name is taken only once it has answered `/w/healthz` with this
 * very service's start mark: one that reaches nothing, or another machine, cannot be set. The running service is
 * told at once, so the routes close by the new host before this answers.
 */
export async function setMeetOrigin(
  ctx: Pick<WorkCtx, 'db' | 'push'>,
  asked: string | null,
  seams: { service?: () => Service | undefined; fetchFn?: typeof fetch } = {}
): Promise<MeetOrigin> {
  const supervisor = (seams.service ?? (() => serviceOf(ctx as WorkCtx)))()
  if (asked === null) {
    ctx.db.prepare('DELETE FROM settings WHERE key = ?').run(MEET_ORIGIN_SETTING)
    supervisor?.refreshOrigins?.()
    ctx.push({ push: 'work.meet', workspaceId: null })
    return { origin: null }
  }
  const origin = originOf(asked)
  if (!origin) throw new Error('An origin is https:// and a name, with nothing after it. Nothing changed.')
  const mark = supervisor?.mark?.() ?? null
  if (!mark) throw new Error('The Work service is not running on this computer. Nothing changed.')
  let answer: string | null = null
  try {
    const res = await (seams.fetchFn ?? fetch)(`${origin}/w/healthz`, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
    answer = res.ok ? (await res.text()).trim() : null
  } catch {
    answer = null
  }
  if (answer !== mark) throw new Error(`${origin} does not reach this computer's Work service. Nothing changed.`)
  ctx.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(MEET_ORIGIN_SETTING, origin)
  supervisor?.refreshOrigins?.()
  ctx.push({ push: 'work.meet', workspaceId: null })
  return { origin }
}

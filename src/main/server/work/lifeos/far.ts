import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { AddonRow } from '@shared/contract-addons'
import type { WorkspaceMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import { errorText, ONE_KIND_WITHHELD, sessionScopeOf } from '@shared/work'
import type { AddonCallOpts, AddonCarrier, AddonHost } from '../../addons/addonHost'
import { errorResult, type AddonCallResult, type DownstreamTool } from '../../addons/addonWire'
import type { AddonStore } from '../../addonStore'
import { jobName } from '../../jobAuthority'
import type { WorkPartDeps } from '../ctx'
import { jobLinkOf, LifeosAway, type LifeosAsk } from '../files/jobLink'
import { codeSideIs } from '../links/rule'
import { allLinks } from '../links/rows'
import type { WorkCtx } from '../modules'
import { LIFEOS_ORIGIN_TOOLS } from '../outbox/catch'
import { outboxHostOf } from '../outbox/ctx'
import { ROUTINE_UNKNOWN, routineRunUp, scopeFactsOf, workHomeOfSession, workspaceOfSession } from '../scope'
import { rowOf } from '../sessionRow'

/**
 * A job's LifeOS on a computer that can make no key (docs/agents/work-lifeos.md "A computer with no key of its own").
 * LifeOS lets a computer signed in by a setup link mint nothing, and a key never crosses to another computer. So the
 * job's LifeOS row stands there with no key, its tools are the ones the job's home lists, and each call is carried to
 * that home over the job link (files/jobLink.ts) and run there under the job's own key.
 */

/** How long a pass waits for a job's home to list its tools; the answer is still taken when it comes later. */
export const FAR_LIST_WAIT_MS = 5_000
/** A list this fresh is not asked for again. */
export const FAR_LIST_FRESH_MS = 60_000
/** The home's own limit on a carried call, inside the link's (`CROSS_HOST_CALL_MS`). */
export const FAR_CALL_MS = 100_000

const DENIED = 'This thread no longer has this job, so it cannot use its LifeOS.'
const id = z.string().min(1).max(200)
const request = z.discriminatedUnion('op', [
  z.object({ op: z.literal('tools'), have: z.string().max(64).optional() }).strict(),
  z
    .object({
      op: z.literal('call'),
      tool: id,
      args: z.record(z.string(), z.unknown()),
      /** The repo the thread works in, for one that is not in the job's own folder: the home finds it in its own links. */
      repo: z.object({ workspaceId: id, linkId: id.nullable() }).strict().optional(),
      routine: z.boolean()
    })
    .strict()
])
type Request = z.infer<typeof request>
type Answer = { tools: DownstreamTool[] } | { same: true } | { refused: string } | { result: AddonCallResult }

type Lists = Pick<AddonStore, 'tools' | 'toolHints'>
/** A row's tools as its server listed them, from the store's cache: the same on both computers, so one digest tells whether they agree. */
function listOf(addons: Lists, addonId: string): DownstreamTool[] {
  const hints = addons.toolHints(addonId)
  return (addons.tools(addonId)?.tools ?? []).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
    ...(t.readOnly !== undefined ? { readOnly: t.readOnly } : {}),
    ...(hints[t.name] ? { hints: hints[t.name] } : {})
  }))
}
const digestOf = (tools: DownstreamTool[]): string => createHash('sha256').update(JSON.stringify(tools)).digest('hex')

export interface FarLifeosDeps {
  ctx: WorkCtx
  registry: WorkPartDeps['registry']
  addons: AddonStore
  host: AddonHost
  /** whether this computer holds a key for the row */
  hasGrant(addonId: string): boolean
}

/** The asking side: the rows this computer has no key for, their tools and their calls. */
export class FarLifeos implements AddonCarrier {
  private readonly asked = new Map<string, { at: number; run: Promise<void> }>()

  constructor(private readonly deps: FarLifeosDeps) {}

  private jobOf(row: AddonRow): WorkspaceMeta | undefined {
    return row.workspaceId ? this.deps.registry.listWorkspaces().find((w) => w.id === row.workspaceId && w.kind === 'work' && !!w.home) : undefined
  }

  /** The LifeOS row of a job another computer keeps, while this one holds no key for it. */
  carries(row: AddonRow): boolean {
    return row.workspaceId !== null && this.deps.addons.workMarks(row.id)?.role === 'lifeos' && !!this.jobOf(row) && !this.deps.hasGrant(row.id)
  }

  private home(job: WorkspaceMeta): string {
    return jobName(this.deps.ctx.db, job.home!)
  }

  /** Asks the job's home for its tools, unless it just did. Waits `FAR_LIST_WAIT_MS` at most and never throws. */
  async refresh(addonId: string): Promise<void> {
    const last = this.asked.get(addonId)
    const ready = this.deps.addons.status()[addonId]?.state === 'ready'
    let run = last && ready && Date.now() - last.at < FAR_LIST_FRESH_MS ? last.run : null
    if (!run) {
      run = this.list(addonId)
      this.asked.set(addonId, { at: Date.now(), run })
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([run, new Promise<void>((resolve) => (timer = setTimeout(resolve, FAR_LIST_WAIT_MS)))])
    clearTimeout(timer)
  }

  /** A home came within reach: each row still without its tools is asked for now. */
  retry(): void {
    for (const row of this.deps.addons.list()) {
      if (this.carries(row) && this.deps.addons.status()[row.id]?.state !== 'ready') void this.refresh(row.id)
    }
  }

  private async list(addonId: string): Promise<void> {
    const { addons, host } = this.deps
    const row = addons.get(addonId)
    const job = row && this.jobOf(row)
    if (!job) return
    try {
      const have = listOf(addons, addonId)
      const answer = await this.send(() => ({ job, session: 'tools', request: { op: 'tools', ...(have.length ? { have: digestOf(have) } : {}) } satisfies Request }))
      host.carriedTools(addonId, 'tools' in answer ? answer.tools : 'same' in answer ? have : { refused: 'refused' in answer ? answer.refused : 'It gave no tools.' })
    } catch (err) {
      this.asked.delete(addonId)
      host.carriedTools(addonId, { away: `${this.home(job)} keeps this job's LifeOS and did not answer. ${errorText(err)}`.trim() })
    }
  }

  private async send(ask: () => LifeosAsk, signal?: AbortSignal): Promise<Answer> {
    const link = jobLinkOf(this.deps.ctx)
    if (!link) throw new LifeosAway('', false)
    const answer = link.lifeos(ask, signal) as Promise<Answer>
    if (!signal) return answer
    let stop = (): void => {}
    const cancelled = new Promise<never>((_, reject) => signal.addEventListener('abort', (stop = () => reject(new Error('Cancelled.'))), { once: true }))
    return Promise.race([answer, cancelled]).finally(() => signal.removeEventListener('abort', stop))
  }

  /** The thread's call as its row says it now: its job is this row's, and a thread in a repo names that repo. */
  private ask(row: AddonRow, sessionId: string, tool: string, args: Record<string, unknown>): LifeosAsk {
    const { registry } = this.deps
    const at = (key: string): SessionMeta | null => rowOf(registry, key)
    const facts = scopeFactsOf(registry)
    const session = at(sessionId)
    const job = this.jobOf(row)
    if (!job || !session || session.archived || session.agentType === 'reviewer') throw new Error(DENIED)
    const work = sessionScopeOf(session) === 'work'
    const own = work ? workHomeOfSession(facts, session) : workspaceOfSession(facts, session)
    if (!own || typeof own === 'string' || (work ? own.id !== job.id : own.kind === 'work')) throw new Error(DENIED)
    let root = session
    for (let hops = 0; root.parentId && hops < 32; hops++) root = at(root.parentId) ?? { ...root, parentId: null }
    return {
      job,
      session: root.id,
      request: { op: 'call', tool, args, ...(work ? {} : { repo: { workspaceId: own.id, linkId: own.linkId ?? null } }), routine: routineRunUp(at, sessionId) !== null } satisfies Request
    }
  }

  async call(row: AddonRow, tool: string, args: Record<string, unknown>, opts: AddonCallOpts): Promise<AddonCallResult> {
    const job = this.jobOf(row)
    const sessionId = opts.sessionId
    if (!job || !sessionId) return errorResult(DENIED)
    const name = this.home(job)
    try {
      const answer = await this.send(() => this.ask(row, sessionId, tool, args), opts.signal)
      if ('refused' in answer) return errorResult(answer.refused)
      if (!('result' in answer)) return errorResult(`${name} gave no answer to ${tool}.`)
      // Its draft waits where the key is, so this computer's Outbox does not list it.
      if (answer.result.isError || !(LIFEOS_ORIGIN_TOOLS as readonly string[]).includes(tool)) return answer.result
      return { ...answer.result, content: [...answer.result.content, { type: 'text', text: `It waits for the owner's press in the Outbox on ${name}, which keeps this job. outbox_list and outbox_request here do not reach it.` }] }
    } catch (err) {
      if (!(err instanceof LifeosAway)) return errorResult(errorText(err))
      const reads = this.deps.addons.tools(row.id)?.tools.find((t) => t.name === tool)?.readOnly === true
      const what = !err.sent ? 'so nothing was read or changed' : reads ? 'so nothing came back' : 'and it may have made the change: look before you try again'
      return errorResult(`${name} keeps this job's LifeOS and did not answer, ${what}. Other work here can go on.${err.message && ` ${err.message}`}`)
    }
  }
}

/**
 * The home's side: LifeOS for a thread of this job on another of his computers. The job link has checked that the
 * computer is his, that the job lives here and that both are one LifeOS account (files/jobLink.ts `receive`). Which
 * thread asks is what that computer's own row says, fetched over its registered link. A thread in a repo is this job's
 * only while this home's own rows link that repo to it, whatever the asking computer holds. The call runs under the
 * job's own key, past the origin stamp every LifeOS call here gets, and a draft is held here for his press alone.
 */
export async function serveLifeos(ctx: WorkCtx, deps: Pick<WorkPartDeps, 'addons' | 'addonHost'>, job: WorkspaceMeta, from: { source: string; session: string }, raw: unknown): Promise<Answer> {
  const got = request.safeParse(raw)
  if (!got.success) return { refused: 'That computer needs an update to use this job’s LifeOS.' }
  const ask = got.data
  const outbox = outboxHostOf(ctx)
  const { addons, addonHost } = deps
  const row = addons?.list().find((r) => r.workspaceId === job.id && r.enabled && outbox?.isLifeosRow(r))
  if (!outbox?.farLifeos || !addons || !row || !addonHost) return { refused: `This job has no LifeOS key on ${jobName(ctx.db, ctx.host)}.` }
  const status = addons.status()[row.id]
  if (status?.state !== 'ready') return { refused: `This job's LifeOS on ${jobName(ctx.db, ctx.host)} is ${status?.state ?? 'starting'}${status?.detail ? `: ${status.detail}` : ''}` }
  if (ask.op === 'tools') {
    const tools = listOf(addons, row.id)
    return ask.have === digestOf(tools) ? { same: true } : { tools }
  }
  const { repo } = ask
  if (repo) {
    const linked = allLinks(ctx.db).some((l) => l.workHost === ctx.host && l.workWorkspaceId === job.id && l.workSector === job.sector && codeSideIs(l, { host: from.source, ...repo }))
    if (!linked || ONE_KIND_WITHHELD.includes(job.sector ?? '')) return { refused: 'This repo is not linked to this job, so its threads cannot use the job’s LifeOS.' }
  }
  if (!addons.tools(row.id)?.tools.some((t) => t.name === ask.tool)) return { refused: `LifeOS has no tool ${ask.tool} here.` }
  ctx.log(`lifeos: ${ask.tool} for thread ${from.session} on ${from.source}`)
  // Named with its computer, so it is never taken for a thread of this one.
  const origin = { app: 'tempcode' as const, threadId: `${from.source}:${from.session}`, host: ctx.host, workspaceId: job.id, ...(ask.routine ? { routineRunId: ROUTINE_UNKNOWN } : {}) }
  return { result: await outbox.farLifeos(row, ask.tool, ask.args, origin, AbortSignal.timeout(FAR_CALL_MS)).catch((err) => errorResult(errorText(err))) }
}

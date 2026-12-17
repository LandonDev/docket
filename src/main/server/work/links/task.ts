import { createHash } from 'node:crypto'
import { nanoid } from 'nanoid'
import { LinkedTaskSchema, type LinkedTarget, type LinkedTask, type LinkedTaskReceipt } from '@shared/contract-work-links'
import type { ThreadStartArgs } from '@shared/contract-crosshost'
import { sessionScopeOf, workspaceKindOf } from '@shared/work/ids'
import type { StartThreadArgs } from '../../apptools'
import type { SessionRegistry } from '../../sessions'
import type { WorkCtx } from '../modules'
import { scopeFactsOf, workHomeOfSession } from '../scope'
import { codeSideIs, briefAllowed } from './rule'
import { scopeLinks, taskAccess } from './rows'

type Settings = { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
type Host = { registry: SessionRegistry; store: Settings; ctx: Pick<WorkCtx, 'enabled' | 'lifeos' | 'host' | 'db'> }
const hosts = new WeakMap<object, Host>()

// The tool and the batch reader must consult this job host's own rows, even when another registry is open.
export function mountLinkedTasks(host: Host): void {
  hosts.set(host.registry, host)
  hosts.set(host.store, host)
  const access = {
    stillLinked: (entry: TaskBinding) => stillLinked(host.store, entry),
    confirm: async (entry: TaskBinding) => withTaskLinks(
      { registry: host.registry, sessionId: entry.master.sessionId }, () => stillLinked(host.store, entry)
    ),
    refused: (entry: TaskBinding, reason: string) => refuseTask(host.store, entry, reason),
    local: (id: string) => localTask(host.registry, id),
    firstReport: (id: string, seq?: number) => firstLocalReport(host.registry, id, seq)
  }
  taskAccess.set(host.registry, access)
  taskAccess.set(host.store, access)
}

const unavailable = 'refused: choose a code workspace linked to this Work master’s job.'
const conflict = 'refused: this task operation already names a different request.'
const digest = (fields: unknown): string => createHash('sha256').update(JSON.stringify(fields)).digest('hex')

interface Caller { registry: SessionRegistry; sessionId: string }
// A stand-in has no local grant. Read the home for the operation, and
// again at reservation after the LifeOS round trip.
function withTaskLinks<T>(caller: Caller, run: () => T | Promise<T>): T | Promise<T> {
  const { registry, sessionId } = caller
  const master = registry.get(sessionId)
  const job = master && sessionScopeOf(master) === 'work' && workHomeOfSession(scopeFactsOf(registry), master)
  return job && typeof job !== 'string' && job.home && registry.withJobLinks ? registry.withJobLinks(job, run) : run()
}

export function resolveLinkedTarget(caller: Caller, target: LinkedTarget) {
  const { registry, sessionId } = caller
  const mounted = hosts.get(registry)
  const master = registry.get(sessionId)
  if (!mounted?.ctx.enabled() || !master?.isMaster || master.archived || sessionScopeOf(master) !== 'work') return null
  const { ctx } = mounted
  const home = workHomeOfSession(scopeFactsOf(registry), master)
  if (typeof home === 'string' || !home.sector || !ctx.host || ctx.host === 'local') return null
  const here = target.host === ctx.host
  const code = here ? registry.listWorkspaces().find((w) => w.id === target.workspaceId) : null
  if (here && (!code || workspaceKindOf(code) === 'work')) return null
  const row = scopeLinks(ctx.db).find((r) => r.workHost === ctx.host && r.workWorkspaceId === home.id &&
    codeSideIs(r, { ...target, linkId: code?.linkId }))
  if (!row) return null
  if (here && target.projectId !== null) {
    const project = registry.getProject(target.projectId)
    if (!project || project.workspaceId !== target.workspaceId || project.archived) return null
  }
  return { job: home.id, sector: home.sector, grant: row.id, host: ctx.host }
}

export interface TaskBinding {
  task: LinkedTask
  target: LinkedTarget
  master: { host: string; sessionId: string }
  childId: string
  grant: string
  job: string
  sector: string
  fingerprint: string
  refused?: string
}

export function stillLinked(store: Settings, entry: TaskBinding): boolean {
  const host = hosts.get(store)
  if (!host) return false
  const current = resolveLinkedTarget({ registry: host.registry, sessionId: entry.master.sessionId }, entry.target)
  return !!current && current.grant === entry.grant && current.job === entry.job && current.host === entry.master.host && current.sector === entry.sector
}

const key = (id: string): string => 'work.linkedTask.v1:' + id
const localKey = (id: string): string => 'work.localTask.v1:' + id

function localTask(registry: SessionRegistry, id: string): TaskBinding | undefined {
  const store = hosts.get(registry)?.store
  const operation = store?.getSetting(localKey(id))
  const raw = operation && store?.getSetting(key(operation))
  return raw ? JSON.parse(raw) : undefined
}

function refuseTask(store: Settings, entry: TaskBinding, reason: string): void {
  store.setSetting(key(entry.task.operationId), JSON.stringify({ ...entry, refused: reason }))
}

// The receiver binds the operation as well as the batch id. A lost answer cannot substitute another
// project, starter, task, brief or model. Exclude the transport's timestamps and mutable master rules.
export function bindReceivedTask(store: Settings, args: ThreadStartArgs): void {
  const link = args.link
  if (link?.kind !== 'task') return
  const id = 'work.receivedTask.v1:' + JSON.stringify([link.from.host, link.task.operationId])
  const signature = digest([args.masterId, args.childId, link, args.provider, args.model, args.reasoning, args.context1m, args.threadType, args.title])
  const prior = store.getSetting(id)
  if (prior && prior !== signature) throw new Error(conflict)
  if (!prior) store.setSetting(id, signature)
}

export function receiptOf(entry: TaskBinding, state: LinkedTaskReceipt['state'], reason?: string): LinkedTaskReceipt {
  return {
    operationId: entry.task.operationId, taskId: entry.task.taskId, master: entry.master,
    child: { host: entry.target.host, sessionId: entry.childId }, state, ...(reason ? { reason } : {})
  }
}

export type TaskRequest = {
  caller: Caller
  task: LinkedTask
  target: LinkedTarget
  brief: string
  run: StartThreadArgs
}

const starts = new WeakMap<object, Set<string>>()

/** Only this tool creates a binding. A repeat reads the existing child, even if the model defaults changed. */
export async function startLinkedTask(
  request: TaskRequest,
  start: (entry: TaskBinding) => Promise<LinkedTaskReceipt>,
  reconcile: (entry: TaskBinding) => Promise<LinkedTaskReceipt>
): Promise<LinkedTaskReceipt | string> {
  return withTaskLinks(request.caller, () => startConfirmed(request, start, reconcile))
}

async function startConfirmed(
  request: TaskRequest,
  start: (entry: TaskBinding) => Promise<LinkedTaskReceipt>,
  reconcile: (entry: TaskBinding) => Promise<LinkedTaskReceipt>
): Promise<LinkedTaskReceipt | string> {
  const { caller, target, brief, run } = request
  const parsed = LinkedTaskSchema.safeParse(request.task)
  if (!parsed.success || !target.workspaceId || target.workspaceId.length > 200 ||
      !target.host || target.host.length > 200 || ['local', 'mac', 'box', 'any'].includes(target.host) ||
      (target.projectId !== null && (!target.projectId || target.projectId.length > 200)) ||
      run.master || run.from || run.needs || run.seedThreadIds || run.planPath ||
      !briefAllowed(brief, run.title))
    return 'refused: a linked task needs one explicit workspace, a host ID for remote work and a text brief without credentials, files or seeds.'
  const task = parsed.data
  const host = hosts.get(caller.registry)
  const source = resolveLinkedTarget(caller, target)
  if (!source || !host) return unavailable
  if (target.host !== source.host && run.after) return 'refused: after requires a sibling on this host.'
  const { store, ctx } = host
  const fingerprint = digest([source.host, caller.sessionId, source.job, source.sector, source.grant, task.taskId,
    target.host, target.workspaceId, target.projectId, brief, run.provider, run.model, run.reasoning, run.context1m,
    run.title, run.threadType, run.role, run.after])
  const id = task.operationId
  const previous = store.getSetting(key(id))
  if (previous) {
    const entry: TaskBinding = JSON.parse(previous)
    if (entry.fingerprint !== fingerprint) return conflict
    if (entry.refused) return receiptOf(entry, 'refused', entry.refused)
    if (starts.get(store)?.has(id)) return receiptOf(entry, 'pending', 'The first start has not answered yet.')
    return reconcile(entry)
  }
  // Read the task on the job's own LifeOS connection. Never forward its contents or the owner's client.
  try {
    const detail = await ctx.lifeos.owner().query<{ task: { sector: string } } | null>('tasks:get', { id: task.taskId })
    if (detail?.task.sector !== source.sector) return 'refused: that task is unavailable in this job.'
  } catch {
    return 'refused: LifeOS could not confirm this task. Nothing started.'
  }
  const entry: TaskBinding = {
    task, target, master: { host: source.host, sessionId: caller.sessionId },
    childId: nanoid(12), grant: source.grant, job: source.job, sector: source.sector, fingerprint
  }
  return withTaskLinks(caller, async () => {
    if (!stillLinked(store, entry)) return unavailable
    // No await between the last read and reservation. Two concurrent tool calls may both have asked LifeOS.
    if (store.getSetting(key(id))) return startLinkedTask(request, start, reconcile)
    const active = starts.get(store) ?? new Set<string>()
    starts.set(store, active)
    store.setSetting(key(id), JSON.stringify(entry))
    if (source.host === target.host) store.setSetting(localKey(entry.childId), id)
    active.add(id)
    try {
      const result = await start(entry)
      if (result.state === 'refused') refuseTask(store, entry, result.reason ?? unavailable)
      return result
    } finally {
      active.delete(id)
    }
  })
}

export function stillLinkedForRegistry(registry: SessionRegistry, entry: TaskBinding): boolean {
  const store = hosts.get(registry)?.store
  return !!store && stillLinked(store, entry)
}

export function taskStatus(entry: TaskBinding, status: string, seq?: number, words?: string): LinkedTaskReceipt {
  const state = status === 'starting' ? 'starting' : status === 'running' || status === 'queued' ? 'running' : 'settled'
  const result = state === 'settled' && seq !== undefined && words ? { sourceSeq: seq, material: words.slice(-4_000) } : undefined
  return { ...receiptOf(entry, state), status, ...(result ? { result } : {}) }
}

/** As on the remote path, identify a delivery by the child's status row, never by its words. */
function firstLocalReport(registry: SessionRegistry, childId: string, seq: number | undefined): boolean {
  const store = hosts.get(registry)?.store
  if (!store || seq === undefined) return true
  const told = 'work.localTaskReport.v1:' + childId
  if (Number(store.getSetting(told) ?? -1) >= seq) return false
  store.setSetting(told, String(seq))
  return true
}

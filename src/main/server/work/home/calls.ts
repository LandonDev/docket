import { shelfHeard } from '../shelf'
import { outboxHostOf } from '../outbox/ctx'
import { registerMoveModule } from '../../sessionMove'
import { StandInGuidance } from './guidance'
import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod'
import type { WorkspaceMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import type { WorkspaceLink } from '@shared/contract-work-links'
import { actingJob, asJob, isFarJob, plainJobsOf, scopeFactsOf } from '../scope'
import { withJob } from '../links/several'
import { UNANSWERED_WORKSPACE_WORK_SETTINGS } from '@shared/work'
import { withSettings } from './settings'
import type { Work, WorkDeps } from '../ctx'
import { JobRepos } from '../repoOpen'
import { oneKindOn } from '../oneKind'
import { standIns } from './standIn'
import { codeSideIs } from '../links/rule'
import { jobLinkReaders } from '../links/rows'
import { mountLateJobs } from './lateJob'
import { mountPlainHere } from './plainHere'

export function mountStandInCalls(work: Work, deps: WorkDeps): Work {
  if (!deps.homeRoute) return work
  const service = standIns(work.ctx)
  const links = new AsyncLocalStorage<{ rows: import('@shared/contract-work-links').WorkspaceLink[] }>()
  jobLinkReaders.set(deps.db, () => links.getStore()?.rows ?? [])
  const registry = deps.registry
  const repos = new JobRepos(work, deps, service)
  registry.projectSites = repos
  registry.jobWaits = () => service.waits()
  // MoveImports resolves this module before accepting the rows. Older hosts
  // refuse the unknown module even if the connection changes after the probe.
  registerMoveModule(deps.db, { id: 'project', land: () => {} })
  registry.prepareRepoTools = async id => {
    const row = registry.rowOf(id)
    const job = rowOf(row?.linkFrom?.projectSector ? row.linkFrom.workspaceId : work.ctx.scopeOf(id)?.workspaceId)
    await Promise.all([repos.prepare(id), job && outboxHostOf(work.ctx)?.servers.refresh(job)])
  }
  registry.checkOpenedRepo = session => repos.check(session)
  const rowOf = (id?: string | null) => id ? registry.listWorkspaces().find(w => w.id === id && w.kind === 'work' && w.home) : undefined
  const forThread = (id: string) => rowOf(work.ctx.scopeOf(id)?.workspaceId)
  /** The jobs a thread carries that another computer keeps: its one, or each of a plain thread's several. */
  const farJobs = (id: string): WorkspaceMeta[] => {
    const row = registry.rowOf(id)
    const several = row && !actingJob(id) ? plainJobsOf(scopeFactsOf(registry), row) : []
    return several.length > 1 ? several.filter(job => job.home) : [forThread(id) ?? []].flat()
  }
  const guidance = new StandInGuidance(deps, service, farJobs, async (id, job, asked) => {
    const thread = registry.rowOf(id)
    return !!thread && asJob([id], job, () => repos.stands(thread, asked))
  })
  registry.jobGuidance = guidance
  // Every answer the home gives is this stand-in's last word on one kind of thread (ctx.ts `oneKindHeard`).
  const answered = (row: WorkspaceMeta, settings: Parameters<typeof withSettings>[1]) => {
    registry.oneKindHeard?.(row.id, oneKindOn(settings))
    shelfHeard(row.id, settings)
    return settings
  }
  const settings = async <T>(row: WorkspaceMeta, run: () => T) =>
    withSettings(row.id, answered(row, (await service.read(row, 'settings')).settings!), run)

  registry.withJobLinks = async (row, run) => {
    const answer = await service.read(row, 'links')
    const held = { rows: answer.links!.map(l => ({ ...l, workHost: deps.environmentId, workWorkspaceId: row.id })) }
    try { return await links.run(held, run) }
    finally { held.rows = [] }
  }
  // A missing answer never grants use of another desktop or VM. Mask any
  // outer call's reply too, and never retry an action that already ran.
  const optionalSettings = async <T>(row: WorkspaceMeta, run: (missing?: Error) => T | Promise<T>, waitMs?: number) => {
    // A job with no row here is asked by this computer's copy of its link (scope.ts `FarJob`).
    const answer = await (isFarJob(row) ? service.linkRead(row.far, 'settings', waitMs) : service.read(row, 'settings', waitMs)).catch((err: Error) => err)
    return answer instanceof Error
      ? withSettings(row.id, { ...UNANSWERED_WORKSPACE_WORK_SETTINGS, mayUseDesktop: [] }, () => run(answer))
      // A job with no row here hears nothing for one kind of thread: that word is kept per row of this computer.
      : withSettings(row.id, isFarJob(row) ? answer.settings! : answered(row, answer.settings!), () => run())
  }
  // `run` hears a missing answer too: one kind of thread reads a silent home as its last word (ctx.ts `oneKindAt`).
  registry.withJobSettings = (row, run, waitMs) => optionalSettings(row, run, waitMs)
  // His "Keep work and code apart" as the home says it now. No answer is an error, never the last word heard.
  const hearKind = async (row: WorkspaceMeta): Promise<void> => void answered(row, (await service.read(row, 'settings')).settings!)
  const plainOff = mountPlainHere(work.ctx, deps, repos, hearKind)
  const lateOff = mountLateJobs(work.ctx, deps, repos, hearKind)

  // A code thread a job's thread started, whose job lives on another computer (scope.ts `markedJob`): a stand-in of
  // the job here, or a job this computer has no row of. Its mark outlives an unlink, so the job's home is asked
  // whether the repo is still linked, now. No answer, or no such link, reads as fenced: the start runs outside any settings.
  const repoOf = (meta: SessionMeta): WorkspaceMeta | undefined => {
    const id = (meta.projectId ? registry.getProject(meta.projectId)?.workspaceId : null) ?? meta.workspaceId
    return id ? registry.listWorkspaces().find(w => w.id === id && w.kind !== 'work') : undefined
  }
  const linkStands = async (meta: SessionMeta, job: WorkspaceMeta): Promise<boolean> => {
    const code = repoOf(meta)
    if (!code || !job.home) return false
    const live = await (isFarJob(job) ? service.linkRead(job.far, 'links').then(a => a.links ?? []) : service.repoLinks(job)).catch(() => [] as WorkspaceLink[])
    return live.some(l => l.workHost === job.home && codeSideIs(l, { host: deps.environmentId, workspaceId: code.id, linkId: code.linkId ?? null }))
  }
  registry.confirmMarked = linkStands
  registry.withMarkedJob = async (meta, job, run) => {
    if (!await linkStands(meta, job)) return run()
    return optionalSettings(job, async () => {
      // What the home says this job has, before the thread lists its add-ons (addons/scope.ts `granted`).
      await outboxHostOf(work.ctx)?.servers.refresh(job)
      return run()
    })
  }

  // Work settings and tool calls enter here on every harness, including
  // Claude's in-process mount. The token and narrowing checks still run.
  const { handle, tools } = work
  const { of, call } = tools
  tools.of = session => {
    const mounted = of(session)
    if (mounted?.several) {
      // repo_open and repo_list are a job's too: each call opens a repo of the job it names.
      const { jobs, ids } = mounted.several
      const opens = jobs.flatMap(choice => {
        const tool = choice.job && asJob(ids, choice.job, () => repos.tool(session.id))
        return tool ? [{ choice, tool }] : []
      })
      const offered = opens.map(o => o.choice)
      if (opens.length) mounted.tools.push(withJob(opens[0]!.tool, offered), withJob(repos.listTool(session.id), offered))
    }
    if (mounted && mounted.scope.workspaceId) {
      const open = repos.tool(session.id)
      if (open) {
        mounted.tools.push(open)
        if (session.scope !== 'work') mounted.tools.push(repos.listTool(session.id))
      }
    }
    const row = mounted && rowOf(mounted.scope.workspaceId)
    if (mounted && row && session.scope === 'work') mounted.tools.push({
      name: 'app_linked_workspaces', description: 'Ask the job’s home which repos this job can use.',
      readOnly: true, input: z.object({}).strict(),
      async run() {
        const rows = (await service.read(row, 'links')).links!
        const workspaces = rows.flatMap(l => {
          const local = registry.listWorkspaces().filter(w => w.kind !== 'work' &&
            codeSideIs(l, { host: deps.environmentId, workspaceId: w.id, linkId: w.linkId }))
          return [
            ...local.map(w => ({ kind: 'code', name: w.name, host: deps.environmentId, workspaceId: w.id,
              projects: registry.listProjects().filter(p => p.workspaceId === w.id).map(p => ({ projectId: p.id, name: p.name })) })),
            ...(l.codeHost === deps.environmentId ? [] : [{ kind: 'code', name: l.codeName, host: l.codeHost,
              workspaceId: l.codeWorkspaceId, start: 'Pass host as environmentId to app_start_thread.' }])
          ]
        })
        return { content: [{ type: 'text', text: JSON.stringify(workspaces) }], structuredContent: { workspaces } }
      }
    })
    return mounted
  }
  // The job a call is for is settled first (ctx.ts `inJob`): what follows asks that job's home, and no other.
  tools.call = (session, name, given, signal) => tools.inJob(session, name, given, async args => {
    const run = async () => {
      const live = registry.rowOf(session.id)
      if (!live) throw new Error('Cannot verify this thread for a Work call.')
      // A thread in a repo: the job's home says the repo is still the job's. His own plain thread hears his "Keep work
      // and code apart" there too, which takes the job's tools from it (`tools.of` reads the answer).
      const plain = row && live.scope !== 'work' && !live.linkFrom?.projectSector
      await Promise.all([repos.confirm(live), plain && hearKind(row)])
      // One without the job's tools hears here that he keeps the two apart no more, for its next turn.
      const repo = !row && live.scope !== 'work' ? repoOf(live) : undefined
      if (repo) void registry.plainJobHere?.(repo.id).catch(() => {})
      return call(session, name, args, signal)
    }
    const row = forThread(session.id)
    if (!row || !/^(files|office|windows|word|sheet|slides|excel|powerpoint)_/.test(name)) return run()
    if (name.startsWith('windows_')) return settings(row, run)
    return optionalSettings(row, async missing => {
      if (!missing) return run()
      try {
        const result = await run()
        if (result.isError) result.content.push({ type: 'text', text: missing.message })
        return result
      } catch (err) {
        if (signal.aborted) throw err
        throw new Error(`${err instanceof Error ? err.message : String(err)} ${missing.message}`)
      }
    })
  })
  return { ...work, close() {
    guidance.close()
    if (registry.jobGuidance === guidance) registry.jobGuidance = undefined
    service.cleanup.close()
    plainOff()
    lateOff()
    work.close()
  }, async handle(req, by, socket) {
    if (req.method === 'work.home.fold') {
      await service.fold(req.params, by)
      return { handled: true, result: { folded: true } }
    }
    if (req.method === 'work.home.removeAddon') {
      service.removeAddon(req.params.workspaceId, req.params.addonId, by)
      return { handled: true, result: { removed: true } }
    }
    if (req.method === 'work.home.previous')
      return { handled: true, result: service.previous(req.params.workspaceId, by) }
    if (req.method === 'work.standIn.remove') {
      await service.remove(req.params.workspaceId, by)
      return { handled: true, result: { removed: true } }
    }
    const run = () => handle(req, by, socket)
    if (req.method === 'work.workspace.get') {
      const row = rowOf(req.params.workspaceId)
      if (row) return settings(row, run)
    }
    if (req.method === 'app.workTools' && tools.checkToken(req.params.sessionId, req.params.token)) {
      // A home outage must not prevent the thread listing its other tools.
      const answers = await Promise.all(farJobs(req.params.sessionId).map(async row => ({ row, answer: await service.read(row, 'settings').catch(() => null) })))
      const listed = (left: typeof answers): ReturnType<typeof run> => {
        const [next, ...rest] = left
        return !next ? run() : next.answer ? withSettings(next.row.id, next.answer.settings!, () => listed(rest)) : listed(rest)
      }
      if (answers.length) return listed(answers)
    }
    return run()
  } }
}

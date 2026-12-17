import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod'
import type { WorkspaceMeta } from '@shared/domain'
import { withSettings } from './settings'
import type { Work, WorkDeps } from '../ctx'
import { standIns } from './standIn'
import { codeSideIs } from '../links/rule'
import { jobLinkReaders } from '../links/rows'

export function mountStandInCalls(work: Work, deps: WorkDeps): Work {
  if (!deps.homeRoute) return work
  const service = standIns(work.ctx)
  const links = new AsyncLocalStorage<{ rows: import('@shared/contract-work-links').WorkspaceLink[] }>()
  jobLinkReaders.set(deps.db, () => links.getStore()?.rows ?? [])
  const registry = deps.registry
  const rowOf = (id?: string | null) => id ? registry.listWorkspaces().find(w => w.id === id && w.kind === 'work' && w.home) : undefined
  const forThread = (id: string) => rowOf(work.ctx.scopeOf(id)?.workspaceId)
  const settings = async <T>(row: WorkspaceMeta, run: () => T) =>
    withSettings(row.id, (await service.read(row, 'settings')).settings!, run)

  registry.withJobLinks = async (row, run) => {
    const answer = await service.read(row, 'links')
    const held = { rows: answer.links!.map(l => ({ ...l, workHost: deps.environmentId, workWorkspaceId: row.id })) }
    try { return await links.run(held, run) }
    finally { held.rows = [] }
  }
  registry.withJobSettings = async (row, run) => {
    const answer = await service.read(row, 'settings').catch(() => null)
    return answer ? withSettings(row.id, answer.settings!, run) : run()
  }

  // Work settings and tool calls enter here on every harness, including
  // Claude's in-process mount. The token and narrowing checks still run.
  const { handle, tools } = work
  const { of, call } = tools
  tools.of = session => {
    const mounted = of(session)
    const row = mounted && rowOf(mounted.scope.workspaceId)
    if (mounted && row && session.scope === 'work') mounted.tools.push({
      name: 'app_linked_workspaces', description: 'Ask the job’s home which code workspaces this job can use.',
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
  tools.call = async (session, name, args, signal) => {
    const run = () => call(session, name, args, signal)
    const row = session.scope === 'work' && forThread(session.id)
    if (!row || !/^(files|office|windows|word|sheet|slides|excel|powerpoint)_/.test(name)) return run()
    return settings(row, run)
  }
  return { ...work, async handle(req, by, socket) {
    const run = () => handle(req, by, socket)
    if (req.method === 'work.workspace.get') {
      const row = rowOf(req.params.workspaceId)
      if (row) return settings(row, run)
    }
    if (req.method === 'app.workTools' && tools.checkToken(req.params.sessionId, req.params.token)) {
      const row = forThread(req.params.sessionId)
      if (row) {
        // A home outage must not prevent the thread listing its other tools.
        const answer = await service.read(row, 'settings').catch(() => null)
        if (answer) return withSettings(row.id, answer.settings!, run)
      }
    }
    return run()
  } }
}

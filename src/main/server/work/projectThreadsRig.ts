import { expect, onTestFinished, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { WORK_PROVIDERS } from '@shared/work/providers'
import { JobRepos } from './repoOpen'
import { files } from './files'
import { links } from './links'
import { addLink, allLinks } from './links/store'
import { mail } from './mail'
import { office } from './office'
import { outbox } from './outbox'
import { cast, makeRig } from './outbox/rig'

export const here = 'env_box'
export const pair = (job: string, code: string, sector = 'purdue') => ({
  workHost: here, workWorkspaceId: job, workName: job, workSector: sector,
  codeHost: here, codeWorkspaceId: code, codeLinkId: null, codeName: 'Site'
})

export async function linkedRig(withOffice = false) {
  const rig = await makeRig({ modules: [outbox, files, mail, links, ...(withOffice ? [office] : [])] })
  cast(rig)
  rig.workspace('other', { kind: 'work', sector: 'cosmic' })
  const db = rig.work.ctx.db
  addLink(db, pair('ws-purdue', 'ws-code'))
  addLink(db, pair('other', 'ws-code', 'cosmic'))
  // The mount and the add-on gate must see the same live rows. This rig owns
  // the job here, so its home reads the current links from this database.
  const registry = Object.assign(rig.deps.registry, { researchRootOf: () => null })
  registry.projectSites = new JobRepos(rig.work, rig.deps, {
    repoLinks: async job => allLinks(db).filter(l => l.workHost === here && l.workWorkspaceId === job.id && l.workSector === job.sector),
    projectJob: async () => { throw new Error('This test has no remote job.') }
  })
  const linkFrom = { host: here, workspaceId: 'ws-purdue', by: 'thread' as const, projectSector: 'purdue' }
  const thread = (provider: typeof WORK_PROVIDERS[number]) => rig.thread('project-' + provider, { provider, workspaceId: 'ws-code', linkFrom })
  return { rig, db, registry, thread }
}

// Start the real mount for the same session the driver receives. A legacy mark still
// fences the driver but cannot supply these tools or pin the mount to this one job.
export async function mountProjectDriver(provider: typeof WORK_PROVIDERS[number], session: Partial<SessionMeta> & { id: string }) {
  const app = await vi.importActual<typeof import('../apptools')>('../apptools')
  const { rig, registry } = await linkedRig()
  onTestFinished(async () => {
    app.setAppWork(null)
    app.setAppBridge(null)
    await rig.close()
  })
  const t = rig.thread(session.id, { ...session, provider, workspaceId: 'ws-code' })
  app.setAppToolsRegistry(registry)
  app.setAppWork(rig.work)
  app.setAppBridge({ port: 1, scriptPath: '/bridge', command: process.execPath, env: {} })
  expect(rig.work.tools.listing(t).map(tool => tool.name)).toContain('mail_offer')
  expect(rig.work.tools.of(t)?.scope).toMatchObject({ sessionId: t.id, sector: 'purdue', workspaceId: 'ws-purdue' })
  expect(app.appLinkedWorkspaces(registry, t).map(row => row.workspaceId)).toEqual(['ws-purdue'])
  const config = app.bridgeMcpConfig(t.id)!
  expect(config.env).toMatchObject({ TEMP_CODE_WORK_TOKEN: rig.work.tools.tokenFor(t.id), TEMP_CODE_SCOPE: 'marked' })
  return config
}

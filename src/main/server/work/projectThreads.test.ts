import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WORK_SETTING_KEY, fencedSession, projectThread } from '@shared/work'
import { WORK_PROVIDERS } from '@shared/work/providers'
import { visibleAddons, workspaceIdOf } from '../addons/scope'
import { appLinkedWorkspaces, bridgeMcpConfig, setAppBridge, setAppToolsRegistry, setAppWork, withWorkTools } from '../apptools'
import { loadClaudeSdk } from '../claudeSdk'
import { openDb, Store } from '../db'
import { cancelMirrors } from '../mirror'
import { SessionRegistry } from '../sessions'
import { files } from './files'
import { links, mustBeHim } from './links'
import { addLink, allLinks, dropLink, ensureLinksRows } from './links/store'
import { mail } from './mail'
import { WORK_MODULES } from './modules'
import { office, setCarrier } from './office'
import { FakeOffice } from './office/fake'
import { NOT_A_PERSON, outbox } from './outbox'
import { cast, makeRig } from './outbox/rig'
import { linkPreambleHead, PROJECT_MATERIAL_RULE } from './preamble'
import { setLinkSource } from './scope'

vi.mock('../drivers/title', () => ({ generateTitle: async () => null }))
vi.mock('../drivers', () => ({ BUILT_IN_DRIVERS: {} }))

const here = 'env_box'
const pair = (job: string, code: string, sector = 'purdue') => ({
  workHost: here, workWorkspaceId: job, workName: job, workSector: sector,
  codeHost: here, codeWorkspaceId: code, codeLinkId: null, codeName: 'Site'
})

it('stamps a private project tree only by request, and keeps children and later turns fenced', async () => {
  const root = mkdtempSync(join(tmpdir(), 'project-birth-'))
  vi.stubEnv('HOME', root)
  const db = openDb(join(root, 'test.db'))
  const store = new Store(db)
  store.setSetting('workspace.root', root)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  ensureLinksRows(db)
  setLinkSource({ host: here, rows: () => allLinks(db) })
  const registry = new SessionRegistry(store)
  const folder = (name: string) => {
    const path = join(root, name)
    mkdirSync(path, { recursive: true })
    return path
  }
  try {
    const job = await registry.createWorkspace(folder('Work/purdue'), 'Purdue', { kind: 'work', sector: 'purdue' })
    const path = folder('site')
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim()
    git(path, 'init', '-q', '-b', 'master')
    git(path, 'commit', '-qm', 'first', '--allow-empty')
    const code = await registry.createWorkspace(path, 'Site')
    const project = await registry.createProject(code.id, 'main', 'local')
    const spec = { threadType: 'chat' as const, projectId: project.id }
    const fromJob = { host: here, workspaceId: job.id }
    const requested = { ...spec, fromJob, scope: 'work' as const }
    const plain = await registry.create(spec)
    expect(fencedSession(plain)).toBe(false)
    await expect(registry.create(requested)).rejects.toThrow(/cannot confirm/)
    addLink(db, pair(job.id, code.id))
    const owner = await registry.create({ ...spec, fromJob })
    expect(owner.linkFrom).toEqual({ ...fromJob, by: 'owner' })
    expect(fencedSession(owner)).toBe(false)
    expect(fencedSession(store.getSession(plain.id)!)).toBe(false)
    await expect(registry.create({ ...requested, provider: 'cursor', model: 'composer-2.5' })).rejects.toThrow(/Cursor/i)
    const thread = await registry.create(requested)
    const stored = store.getSession(thread.id)!
    expect(stored.linkFrom).toEqual({ ...fromJob, by: 'thread', projectSector: 'purdue' })
    expect(projectThread(stored)).toBe(true)
    expect(fencedSession(stored)).toBe(true)
    const head = linkPreambleHead({ projectFolder: stored.cwd, starter: null, job: job.name })
    expect(head).toContain(PROJECT_MATERIAL_RULE)
    expect(head).toContain('Purdue')
    expect(head).toContain('merge_branch')
    expect(git(stored.cwd, 'branch', '--show-current')).toBe('tc/link-' + thread.id)
    const child = await registry.create({ ...spec, parentId: thread.id })
    expect(child.cwd).toBe(stored.cwd)
    expect(child.linkFrom).toEqual(stored.linkFrom)
    expect(fencedSession(child)).toBe(true)
    const next = await registry.create({ ...spec, startedBy: thread.id })
    expect(next.linkFrom).toEqual(stored.linkFrom)
    expect(next.cwd).not.toBe(stored.cwd)
    await expect(registry.create({ threadType: 'chat', scope: 'work', startedBy: thread.id })).rejects.toThrow(/own job/)
    await expect(registry.send(thread.id, 'no', { provider: 'cursor', model: 'composer-2.5' })).rejects.toThrow(/Cursor/i)
    const rootThread = await registry.create({ workspaceId: code.id, threadType: 'chat', scope: 'work', fromJob })
    const sub = await registry.create({ parentId: rootThread.id })
    expect(sub).toMatchObject({ workspaceId: code.id, cwd: rootThread.cwd, linkFrom: stored.linkFrom })
    dropLink(db, pair(job.id, code.id))
    expect(fencedSession(store.getSession(thread.id)!)).toBe(true)
    await expect(registry.create({ ...spec, parentId: thread.id })).rejects.toThrow(/no longer/)
  } finally {
    setLinkSource({ host: '', rows: () => [] })
    cancelMirrors()
    await registry.close()
    db.close()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  }
})

async function linkedRig(withOffice = false) {
  const rig = await makeRig({ modules: [outbox, files, mail, links, ...(withOffice ? [office] : [])] })
  cast(rig)
  rig.workspace('other', { kind: 'work', sector: 'cosmic' })
  const db = rig.work.ctx.db
  addLink(db, pair('ws-purdue', 'ws-code'))
  addLink(db, pair('other', 'ws-code', 'cosmic'))
  const registry = {
    get: (id: string) => rig.sessions.get(id) ?? null,
    getProject: () => null,
    listWorkspaces: () => [...rig.workspaces.values()],
    researchRootOf: () => null
  } as unknown as SessionRegistry
  const linkFrom = { host: here, workspaceId: 'ws-purdue', by: 'thread' as const, projectSector: 'purdue' }
  const thread = (provider: typeof WORK_PROVIDERS[number]) => rig.thread('project-' + provider, { provider, workspaceId: 'ws-code', linkFrom })
  return { rig, db, registry, thread }
}

describe('two jobs share a repo', () => {
  it.each(WORK_PROVIDERS)('%s mounts Work for the named job and keeps the marked code fence', async provider => {
    const { rig, registry, db, thread } = await linkedRig()
    try {
      const t = thread(provider)
      setAppToolsRegistry(registry)
      setAppWork(rig.work)
      setAppBridge({ port: 1, scriptPath: '/bridge', command: process.execPath, env: {} })
      expect(rig.work.tools.of(t)?.scope).toMatchObject({ sessionId: t.id, workspaceId: 'ws-purdue', sector: 'purdue' })
      expect(rig.work.tools.listing(t).map(tool => tool.name)).toEqual(expect.arrayContaining(['mail_offer', 'files_places', 'outbox_request']))
      expect(appLinkedWorkspaces(registry, t).map(row => row.workspaceId)).toEqual(['ws-purdue'])
      const key = rig.lifeosAddon('ws-purdue')
      rig.lifeosAddon('other')
      rig.lifeosAddon('ws-code')
      const addons = () => visibleAddons(rig.addons, workspaceIdOf(registry, t))
      expect(addons().map(row => row.id)).toEqual([key.id])
      if (provider === 'claude') {
        await loadClaudeSdk()
        expect(withWorkTools({}, t).allowedTools).toContain('mcp__work__mail_offer')
      } else {
        const env = bridgeMcpConfig(t.id)!.env as Record<string, string>
        expect(env.TEMP_CODE_SCOPE).toBe('marked')
        expect(env.TEMP_CODE_WORK_TOKEN).toBeTruthy()
        expect(env.TEMP_CODE_PROVIDERS).not.toContain('cursor')
        expect(env.TEMP_CODE_COMPUTER_TOKEN).toBeUndefined()
      }
      const job = rig.workspaces.get('ws-purdue')!
      rig.workspaces.set(job.id, { ...job, sector: 'cosmic' })
      expect(rig.work.tools.of(t)).toBeNull()
      expect(addons()).toEqual([])
      rig.workspaces.set(job.id, job)
      rig.work.settings.set({ enabled: false })
      expect(rig.work.tools.of(t)).toBeNull()
      expect(addons()).toEqual([])
      rig.work.settings.set({ enabled: true })
      dropLink(db, pair('ws-purdue', 'ws-code'))
      expect(rig.work.tools.of(t)).toBeNull()
      expect(addons()).toEqual([])
      expect(appLinkedWorkspaces(registry, t)).toEqual([])
      expect(fencedSession(t)).toBe(true)
    } finally {
      setAppWork(null)
      setAppBridge(null)
      await rig.close()
    }
  })

  it('holds an Outlook send in the named job without calling the carrier to send', async () => {
    const outlook = new FakeOffice()
    setCarrier(() => outlook)
    const { rig, thread } = await linkedRig(true)
    WORK_MODULES.push(office)
    try {
      const t = thread('codex')
      const result = await rig.work.tools.call(t, 'office_mail_send', {
        to: ['no-recipient@example.invalid'], subject: 'Test', html: '<p>Hold this</p>'
      }, new AbortController().signal)
      expect(result.content[0]).toMatchObject({ text: expect.stringMatching(/^Held/) })
      expect(await rig.waiting()).toMatchObject([{
        kind: 'office.mail.send', state: 'held', workspaceId: 'ws-purdue', sessionId: t.id, sector: 'purdue'
      }])
      expect(outlook.sent).toEqual([])
    } finally {
      await rig.close()
      WORK_MODULES.splice(WORK_MODULES.lastIndexOf(office), 1)
      setCarrier(() => null)
    }
  })

  it('holds writes and mail for the owner, and refuses a model approval or link', async () => {
    const { rig, thread } = await linkedRig()
    try {
      const t = thread('codex')
      await rig.addon('slack', null, { forWork: true })
      await rig.bridgeCall(t.id, 'slack__echo', { text: 'hold this' })
      expect(rig.downstream).toEqual([])
      expect(await rig.waiting()).toMatchObject([{ kind: 'addon.call', state: 'held', workspaceId: 'ws-purdue', sessionId: t.id }])
      rig.lifeos.draft({ threadId: t.id, sector: 'purdue', workspaceId: 'ws-purdue' })
      rig.lifeos.fire()
      await vi.waitFor(async () => expect(await rig.waiting()).toHaveLength(2))
      const item = (await rig.waiting()).find(row => row.kind === 'mail.send')!
      expect(item).toMatchObject({ state: 'held', workspaceId: 'ws-purdue', sector: 'purdue', sessionId: t.id })
      const caller = { kind: 'model' as const, sessionId: t.id, caps: [] }
      expect(() => mustBeHim(caller)).toThrow()
      await expect(outbox.handle!({ id: '1', method: 'work.outbox.send', params: { ref: item.ref } } as never, rig.work.ctx, caller)).rejects.toThrow(NOT_A_PERSON)
      expect(rig.lifeos.calls.filter(call => call.fn === 'compose:send')).toEqual([])
    } finally {
      await rig.close()
    }
  })
})

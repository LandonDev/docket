import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WORK_SETTING_KEY, fencedSession, projectThread } from '@shared/work'
import { SessionMetaSchema } from '@shared/wireSchemas'
import { WORK_PROVIDERS } from '@shared/work/providers'
import { visibleAddons, workspaceIdOf } from '../addons/scope'
import { appLinkedWorkspaces, bridgeMcpConfig, setAppBridge, setAppToolsRegistry, setAppWork, withWorkTools } from '../apptools'
import { loadClaudeSdk } from '../claudeSdk'
import { openDb, Store } from '../db'
import { cancelMirrors } from '../mirror'
import { SessionRegistry } from '../sessions'
import { mustBeHim } from './links'
import { addLink, allLinks, dropLink, ensureLinksRows } from './links/store'
import { WORK_MODULES } from './modules'
import { office, setCarrier } from './office'
import { FakeOffice } from './office/fake'
import { NOT_A_PERSON, outbox } from './outbox'
import { here, linkedRig, pair } from './projectThreadsRig'
import { linkPreambleHead, PROJECT_MATERIAL_RULE } from './preamble'
import { projectPressUp, setLinkSource } from './scope'

vi.mock('../drivers/title', () => ({ generateTitle: async () => null }))
vi.mock('../drivers', () => ({ BUILT_IN_DRIVERS: {} }))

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
    await expect(registry.create({ ...requested, startedBy: plain.id })).rejects.toThrow(/needs the job/)
    await expect(registry.create({ ...requested, parentId: plain.id })).rejects.toThrow(/needs the job/)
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
    await expect(registry.create({ threadType: 'chat', scope: 'work', startedBy: thread.id })).rejects.toThrow(/^refused: name Purdue \(workspaceId/)
    await expect(registry.send(thread.id, 'no', { provider: 'cursor', model: 'composer-2.5' })).rejects.toThrow(/Cursor/i)
    const farSpec = { workspaceId: job.id, threadType: 'chat' as const, startedBy: 'on-another-computer' }
    const far = await registry.create(farSpec, { farWork: true, farStarter: 'clean' })
    expect(SessionMetaSchema.parse(store.getSession(far.id))).toMatchObject({ farStarter: 'clean', startedBy: farSpec.startedBy })
    expect(projectPressUp(id => store.getSession(id), far.id)).toBe(false)
    const local = await registry.create({ ...farSpec, farStarter: 'clean' } as typeof farSpec)
    expect(store.getSession(local.id)?.farStarter).toBeUndefined()
    expect(projectPressUp(id => store.getSession(id), local.id)).toBeNull()
    const delegate = await registry.create({ workspaceId: job.id, threadType: 'chat', startedBy: thread.id })
    const grandchild = await registry.create({ parentId: delegate.id })
    const workLink = { host: here, workspaceId: code.id, by: 'thread', projectPress: true }
    for (const id of [delegate.id, grandchild.id]) {
      const row = store.getSession(id)!
      expect(row.scope).toBe('work')
      expect(projectThread(row)).toBe(false)
      expect(SessionMetaSchema.parse(row).linkFrom).toEqual(workLink)
      // No other row is available after the ancestor disappears.
      expect(projectPressUp(key => key === id ? row : null, id)).toBe(true)
    }
    const recipient = await registry.create({ workspaceId: job.id, threadType: 'chat' })
    registry.queueAdd(recipient.id, 'take a look', { by: { kind: 'thread', sessionId: thread.id } })
    expect(store.getSession(recipient.id)?.projectPress).toBe(true)
    const after = await registry.create({ parentId: recipient.id })
    expect(after.projectPress).toBe(true)
    expect(after.linkFrom).toBeFalsy()
    const back = await registry.create({ ...spec, startedBy: delegate.id })
    expect(back.linkFrom).toEqual({ ...fromJob, by: 'thread', projectPress: true })
    expect(projectThread(back)).toBe(false)
    const rootThread = await registry.create({ workspaceId: code.id, threadType: 'chat', scope: 'work', fromJob })
    const sub = await registry.create({ parentId: rootThread.id })
    expect(sub).toMatchObject({ workspaceId: code.id, cwd: rootThread.cwd, linkFrom: stored.linkFrom })
    const build = { ...spec, threadType: 'implementation' as const }
    const inherited = { linkFrom: stored.linkFrom! }
    await expect(registry.create(build, inherited)).resolves.toMatchObject(inherited)
    await expect(registry.create(build, { linkFrom: { ...stored.linkFrom!, projectSector: 'cosmic' } })).rejects.toThrow(/plan no longer/)
    dropLink(db, pair(job.id, code.id))
    await expect(registry.create(build, inherited)).rejects.toThrow(/plan no longer/)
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

describe('two jobs share a repo', () => {
  it("reach his computers by the job's own switches: every known one until he turns it off, none once he unlinks the repo", async () => {
    const { rig, db, registry, thread } = await linkedRig()
    try {
      const { confirmFarDesktop, mayUseFarDesktop } = await import('./scope')
      const owned = thread('claude')
      const older = rig.thread('older', { provider: 'claude', workspaceId: 'ws-code', linkFrom: { host: here, workspaceId: 'ws-purdue', by: 'thread' } })
      const lists: Record<string, string[]> = {}
      const settings = { set: (id: string, patch: { mayUseDesktop: string[] }) => void (lists[id] = patch.mayUseDesktop) }
      vi.spyOn(rig.work.ctx.settings, 'workspace').mockImplementation((id) => ({ mayUseDesktop: lists[id] ?? [], voice: false }))
      settings.set('ws-purdue', { mayUseDesktop: ['env_mac'] })
      settings.set('other', { mayUseDesktop: ['env_pc'] })
      for (const t of [owned, older]) {
        // its own job's list, never the other job's that shares the repo
        expect([mayUseFarDesktop(t, 'env_mac'), mayUseFarDesktop(t, null), mayUseFarDesktop(t, 'env_pc')]).toEqual([true, true, false])
        expect([await confirmFarDesktop(t, 'env_mac'), await confirmFarDesktop(t, 'env_pc')]).toEqual([true, false])
      }
      // this computer's own screen, by the same switch; a thread of no job has none
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      try {
        const work = rig.thread('in-job', { provider: 'claude', scope: 'work', workspaceId: 'ws-purdue' })
        for (const t of [owned, older, work]) expect(await registry.mayUseScreen!(t.id)).toMatch(/settings do not allow this computer’s screen\. He can turn it on there/)
        settings.set('ws-purdue', { mayUseDesktop: ['env_mac', here] })
        for (const t of [owned, older, work]) expect(await registry.mayUseScreen!(t.id)).toBeNull()
        expect(await registry.mayUseScreen!(rig.thread('plain', { provider: 'claude', workspaceId: 'ws-code' }).id)).toBeNull()
      } finally {
        Object.defineProperty(process, 'platform', platform)
      }
      // the app hands that switch to its computer sessions (index.ts), or no call would ask it
      expect(readFileSync(join(import.meta.dirname, '../index.ts'), 'utf8')).toMatch(/new ComputerSessions\(\{\s*service,\s*registry: \{[^\n]*mayUseScreen: async \(id\) =>/)
      // a job another computer keeps: its tools are offered, and its home answers at the call, never by a guess here
      const elsewhere = rig.thread('elsewhere', { provider: 'claude', workspaceId: 'ws-code', linkFrom: { host: 'env_home', workspaceId: 'job', by: 'thread' } })
      expect([mayUseFarDesktop(elsewhere, null), mayUseFarDesktop(elsewhere, 'env_mac')]).toEqual([true, false])
      await expect(confirmFarDesktop(elsewhere, 'env_mac')).rejects.toThrow(/no remote job/)
      settings.set('ws-purdue', { mayUseDesktop: [] })
      for (const t of [owned, older]) expect([mayUseFarDesktop(t, null), await confirmFarDesktop(t, 'env_mac')]).toEqual([false, false])
      settings.set('ws-purdue', { mayUseDesktop: ['env_mac'] })
      dropLink(db, pair('ws-purdue', 'ws-code'))
      for (const t of [owned, older]) expect([mayUseFarDesktop(t, 'env_mac'), await confirmFarDesktop(t, 'env_mac')]).toEqual([false, false])
    } finally {
      await rig.close()
    }
  })

  it('requires approval access for a project create, including a named parent or starter', async () => {
    const { rig, thread } = await linkedRig()
    try {
      const t = thread('codex')
      const fromJob = { host: here, workspaceId: 'ws-purdue' }
      const project = { fromJob, scope: 'work', workspaceId: 'ws-code' }
      const remote = { kind: 'remote' as const, caps: ['operate'] }
      const admit = (params: object, by: Parameters<typeof rig.work.admitSession>[1]) => () =>
        rig.work.admitSession(params as never, by)
      expect(admit(project, remote)).toThrow(/approval access/)
      expect(admit({ parentId: t.id }, remote)).toThrow(/approval access/)
      expect(admit({ startedBy: t.id }, remote)).toThrow(/approval access/)
      expect(admit(project, { kind: 'local', caps: [], fromThread: true })).toThrow(/approval access/)
      expect(admit(project, { kind: 'model', caps: ['approve'] })).toThrow(/approval access/)
      expect(admit(project, { ...remote, caps: ['operate', 'approve'] })).not.toThrow()
      expect(admit(project, { kind: 'local', caps: [] })).not.toThrow()
      expect(admit({ fromJob, workspaceId: 'ws-code' }, remote)).not.toThrow()
    } finally {
      await rig.close()
    }
  })

  it('keeps the diff reviewer fenced without a Work mount, bridge token or LifeOS key', async () => {
    const { rig, registry, thread } = await linkedRig()
    try {
      const t = thread('codex')
      const reviewer = rig.thread('reviewer', {
        workspaceId: t.workspaceId, parentId: t.id, linkFrom: t.linkFrom, agentType: 'reviewer', provider: t.provider
      })
      setAppToolsRegistry(registry)
      setAppWork(rig.work)
      setAppBridge({ port: 1, scriptPath: '/bridge', command: process.execPath, env: {} })
      rig.lifeosAddon('ws-purdue')
      expect(fencedSession(reviewer)).toBe(true)
      expect(rig.work.tools.of(reviewer)).toBeNull()
      expect(rig.work.tools.listing(reviewer)).toEqual([])
      expect(bridgeMcpConfig(reviewer.id)!.env).not.toHaveProperty('TEMP_CODE_WORK_TOKEN')
      expect(visibleAddons(rig.addons, workspaceIdOf(registry, reviewer))).toEqual([])
      expect(appLinkedWorkspaces(registry, reviewer)).toEqual([])
    } finally {
      setAppWork(null)
      setAppBridge(null)
      await rig.close()
    }
  })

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
      const legacy = rig.thread('marked-' + provider, {
        provider, workspaceId: t.workspaceId, linkFrom: { ...t.linkFrom!, projectSector: undefined }
      })
      expect(fencedSession(legacy)).toBe(true)
      expect(projectThread(legacy)).toBe(false)
      expect(rig.work.tools.listing(legacy).map(tool => tool.name)).not.toContain('mail_offer')
      expect(rig.work.tools.listing(legacy).map(tool => tool.name)).not.toContain('outbox_request')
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
      // Away on for every workspace, the job's and the repo's: it sends nothing for him.
      rig.away.enabled = true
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

  it.each(['grant', 'automatic approval'])('protects the next act of a message recipient under %s, here and on a far host', async mode => {
    const { rig, db, thread } = await linkedRig()
    const store = new Store(db)
    store.setSetting('workspace.root', rig.dir)
    const sessions = new SessionRegistry(store)
    // Give the real Outbox the same updated session rows as the queue.
    const stop = store.observeSessionRows(change => {
      if ('row' in change && change.row) rig.sessions.set(change.id, change.row)
    })
    try {
      const template = await sessions.create({ threadType: 'chat' })
      const writer = thread('codex')
      store.insertSession({ ...template, ...writer })
      const work = { ...template, workspaceId: 'ws-purdue', scope: 'work' as const }
      store.insertSession({ ...work, id: 'other' })
      store.insertSession({ ...work, id: 'recipient' })
      store.insertSession({ ...work, id: 'earlier', startedBy: 'recipient' })
      store.insertSession({ ...work, id: 'remote', farStarter: 'clean', startedBy: 'on-box' })
      const addon = await rig.addon('slack', null, { forWork: true })
      const call = (id: string) => rig.bridgeCall(id, 'slack__echo', { text: 'same act' })
      if (mode === 'grant') {
        await call('t-work')
        const [first] = await rig.waiting()
        await rig.rpc('work.outbox.grant', { from: first!.ref, matcher: { addonId: addon.id, tool: 'echo' } })
      } else await rig.rpc('work.outbox.setAuto', { workspaceId: 'ws-purdue', on: true, shown: [] })

      const message = (from: string, to: string) => sessions.queueAdd(to, 'please follow up', { by: { kind: 'thread', sessionId: from } })
      message('other', 'recipient')
      await call('recipient')
      await call('remote')
      expect(rig.downstream).toHaveLength(2)
      message(writer.id, 'recipient')
      message('recipient', 'other')
      sessions.admitThreadWrite('remote', true)
      sessions.queueAdd('remote', 'from a different computer', { by: { kind: 'thread', sessionId: 'on-box', environmentId: 'box' } })
      for (const id of ['recipient', 'earlier', 'other', 'remote']) {
        expect(new Store(db).getSession(id)?.projectPress).toBe(true)
        await call(id)
        expect(await rig.waiting()).toContainEqual(expect.objectContaining({ sessionId: id, state: 'held', pressOnly: true }))
      }
      expect(rig.downstream).toHaveLength(2)
    } finally {
      stop()
      await sessions.close()
      await rig.close()
    }
  })

  it.each(['grant', 'automatic approval'])('keeps project acts waiting under %s while the same job releases ordinary Work acts', async mode => {
    const { rig, thread } = await linkedRig()
    try {
      const t = thread('codex')
      const slack = await rig.addon('slack', null, { forWork: true })
      const call = (id: string) => rig.bridgeCall(id, 'slack__echo', { text: 'same act' })
      const draft = (id: string) => rig.lifeos.draft({ threadId: id, workspaceId: 'ws-purdue' })
      if (mode === 'grant') {
        await call('t-work')
        const [first] = await rig.waiting()
        await rig.rpc('work.outbox.grant', { from: first!.ref, matcher: { addonId: slack.id, tool: 'echo' } })
        const id = draft('t-work')
        rig.lifeos.fire()
        await vi.waitFor(async () => expect(await rig.waiting()).toHaveLength(2))
        await rig.rpc('work.outbox.grant', { from: { at: 'lifeos', table: 'outbox', id }, matcher: { recipients: ['dana@purdue.edu'] } })
      } else {
        // Switching on must leave the backlog waiting as well as new items.
        await call(t.id)
        draft(t.id)
        rig.lifeos.fire()
        await vi.waitFor(async () => expect(await rig.waiting()).toHaveLength(2))
        expect(await rig.rpc('work.outbox.setAuto', { workspaceId: 'ws-purdue', on: true, shown: [] })).toEqual({ on: true, released: 0 })
      }
      // Older Work rows have only their parent/starter chain. The new stamp also
      // survives deletion of the parent or starter, even on an otherwise ordinary row.
      const work = { scope: 'work' as const, workspaceId: 'ws-purdue' }
      const child = rig.thread('child', { ...work, startedBy: t.id })
      const grandchild = rig.thread('grandchild', { ...work, parentId: child.id })
      const orphan = rig.thread('orphan', {
        ...work, startedBy: 'gone', linkFrom: { host: here, workspaceId: 'ws-code', by: 'thread', projectPress: true }
      })
      const far = { ...work, startedBy: 'on-another-computer' }
      const delegated = rig.thread('far-project', { ...far, farStarter: 'project',
        linkFrom: { host: 'mac', workspaceId: 'code', by: 'thread', projectPress: true } })
      const unverified = rig.thread('far-unknown', { ...far, farStarter: 'unknown' })
      const opened = rig.thread('opened', { ...work, openedRepo: {
        linkId: 'live', workspaceId: 'ws-code', projectId: null, sector: 'purdue', base: '/base', target: 'main', cwd: '/private'
      } })
      const protectedRows = [t, child, grandchild, orphan, delegated, unverified, opened,
        rig.thread('opened-child', { ...work, parentId: opened.id }),
        rig.thread('opened-orphan', { ...work, projectPress: true }),
        rig.thread('far-child', { ...work, parentId: delegated.id }),
        rig.thread('unknown-child', { ...work, startedBy: unverified.id })]
      for (const row of protectedRows) {
        await call(row.id)
        draft(row.id)
      }
      const clean = rig.thread('far-work', { ...far, farStarter: 'clean' })
      const ordinary: string[] = []
      for (const id of ['t-work', clean.id, rig.thread('clean-child', { ...work, startedBy: clean.id }).id]) {
        await call(id)
        ordinary.push(draft(id))
      }
      rig.lifeos.fire()
      await vi.waitFor(() => expect(rig.lifeos.calls.filter(c => c.fn === 'compose:send').map(c => c.args.id).sort()).toEqual(ordinary.sort()))
      expect(rig.downstream.map(c => c.tool)).toEqual(['echo', 'echo', 'echo'])
      const waiting = await rig.waiting()
      for (const row of protectedRows) {
        const held = waiting.filter(item => item.sessionId === row.id)
        expect(held, row.id).toHaveLength(row === t && mode === 'automatic approval' ? 4 : 2)
        expect(held.every(item => item.pressOnly && item.state === 'held'), row.id).toBe(true)
        expect(new Set(held.map(item => item.kind))).toEqual(new Set(['addon.call', 'mail.send']))
      }
      const post = waiting.find(item => item.sessionId === grandchild.id && item.kind === 'addon.call')!
      await rig.rpc('work.outbox.send', { ref: post.ref, rev: post.updatedAt })
      expect(rig.downstream.map(c => c.tool)).toEqual(['echo', 'echo', 'echo', 'echo'])
    } finally {
      await rig.close()
    }
  })

  it('checks both parents and starters and bounds an unverified line', async () => {
    const { rig, thread } = await linkedRig()
    try {
      const t = thread('codex')
      rig.thread('both', { parentId: 't-work', startedBy: t.id })
      expect(projectPressUp(id => rig.sessions.get(id), 'both')).toBe(true)
      expect(projectPressUp(id => rig.sessions.get(id), 't-work')).toBe(false)
      // A far id can also exist locally. Neither host's answer can be replaced by that local row.
      rig.thread('unverified', { farStarter: 'unknown', startedBy: 't-work' })
      rig.thread('verified', { farStarter: 'clean', startedBy: t.id })
      expect(projectPressUp(id => rig.sessions.get(id), 'unverified')).toBeNull()
      expect(projectPressUp(id => rig.sessions.get(id), 'verified')).toBe(false)
      const loop = vi.fn((id: string) => ({ parentId: id }))
      expect(projectPressUp(loop, 'loop')).toBeNull()
      expect(loop).toHaveBeenCalledTimes(33)
      rig.thread('loop', { parentId: 'loop', scope: 'work', workspaceId: 'ws-purdue' })
      await rig.rpc('work.outbox.setAuto', { workspaceId: 'ws-purdue', on: true, shown: [] })
      rig.lifeos.draft({ threadId: 'loop', workspaceId: 'ws-purdue' })
      rig.lifeos.fire()
      await vi.waitFor(async () => expect(await rig.waiting()).toMatchObject([{ pressOnly: true, state: 'held' }]))
    } finally {
      await rig.close()
    }
  })

  it('keeps calendar replies and mail with a missing origin waiting even under automatic approval', async () => {
    const { rig, thread } = await linkedRig()
    try {
      const t = thread('codex')
      await rig.rpc('work.outbox.setAuto', { workspaceId: 'ws-purdue', on: true, shown: [] })
      rig.lifeos.missing.clear()
      const child = rig.thread('delegate', { scope: 'work', workspaceId: 'ws-purdue', startedBy: t.id })
      rig.lifeos.calendarOp({ threadId: child.id, kind: 'accept', eventId: 'ev_1' })
      rig.lifeos.draft({ threadId: 'moved-away', workspaceId: 'ws-purdue' })
      rig.lifeos.fire()
      await vi.waitFor(async () => expect(await rig.waiting()).toHaveLength(2))
      expect((await rig.waiting()).every(item => item.pressOnly && item.state === 'held')).toBe(true)
      expect(rig.lifeos.calls.filter(call => call.fn.endsWith(':send'))).toEqual([])
    } finally {
      await rig.close()
    }
  })

  it('holds writes and mail for the owner, and refuses a model approval or link', async () => {
    const { rig, thread } = await linkedRig()
    try {
      const t = thread('codex')
      // Away on for every workspace: a project thread's write and its mail still wait for his press.
      rig.away.enabled = true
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

import { describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { WorkspaceMeta } from '@shared/domain'
import { fencedSession } from '@shared/work'
import { ensureCanvasTables } from './canvas/store'
import { browser } from './browser'
import { docs } from './docs'
import { files } from './files'
import { links } from './links'
import { LINK_READ_TOOLS } from './links/reach'
import { addLink, dropLink } from './links/store'
import { mail } from './mail'
import { PLAIN_KEPT_TOOLS, PLAIN_WITHHELD_MODULES, WORK_MODULES, type WorkModule } from './modules'
import { office, setCarrier } from './office'
import { FakeOffice } from './office/fake'
import { outbox } from './outbox'
import { makeRig } from './outbox/rig'
import { jobOf, plainJobNow, pressOnlyLine, repoTextUp, scopeFactsOf } from './scope'

vi.mock('../drivers/title', () => ({ generateTitle: async () => null }))
vi.mock('../drivers', () => ({ BUILT_IN_DRIVERS: {} }))

/**
 * A plain thread has its job's things (docs/agents/workspace-links.md): his own unfenced thread in a repo he linked
 * to one job gets that job's tools, and every act they make for the job is held as it is for a thread of the job.
 * The Work mount, the Outbox and the canvas are real; the rows are made up.
 */

const here = 'env_box'
const pair = (job: string, code: string, sector: string) => ({ workHost: here, workWorkspaceId: job, workName: job, workSector: sector, codeHost: here, codeWorkspaceId: code, codeLinkId: null, codeName: 'Site' })

async function rigged() {
  const outlook = new FakeOffice()
  setCarrier(() => outlook)
  const rig = await makeRig({ modules: [outbox, files, mail, links, docs, office, browser] })
  WORK_MODULES.push(office)
  rig.workspace('ws-cosmic', { kind: 'work', sector: 'cosmic' } as Partial<WorkspaceMeta>)
  rig.workspace('ws-unify', { kind: 'work', sector: 'unify' } as Partial<WorkspaceMeta>)
  rig.workspace('ws-purdue', { kind: 'work', sector: 'purdue' } as Partial<WorkspaceMeta>)
  for (const id of ['ws-site', 'ws-shared', 'ws-school', 'ws-loose']) rig.workspace(id)
  const db = rig.work.ctx.db
  ensureCanvasTables(db)
  addLink(db, pair('ws-cosmic', 'ws-site', 'cosmic'))
  addLink(db, pair('ws-cosmic', 'ws-shared', 'cosmic'))
  addLink(db, pair('ws-unify', 'ws-shared', 'unify'))
  addLink(db, pair('ws-purdue', 'ws-school', 'purdue'))
  // The host's record of each plain thread's job (db.ts `session_job`), as the registry reads it for `scopeFactsOf`.
  const carried = new Map<string, string>()
  Object.assign(rig.deps.registry, { carriedJobId: (id: string) => carried.get(id) ?? null })
  const plain = (id: string, workspaceId: string, job: string | null, extra: Partial<SessionMeta> = {}): SessionMeta => {
    if (job) carried.set(id, job)
    return rig.thread(id, { workspaceId, provider: 'codex', ...extra } as Partial<SessionMeta>)
  }
  const names = (t: SessionMeta): string[] => rig.work.tools.listing(t).map((tool) => tool.name)
  const close = async (): Promise<void> => {
    await rig.close()
    WORK_MODULES.splice(WORK_MODULES.lastIndexOf(office), 1)
    setCarrier(() => null)
  }
  return { rig, db, outlook, carried, plain, names, close }
}
const signal = (): AbortSignal => new AbortController().signal

describe("a plain thread in a repo he linked to one job has that job's tools", () => {
  it('each family is listed, under the job, and nothing it had is gone; the screen families stay out', async () => {
    const { rig, plain, names, carried, close } = await rigged()
    try {
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      expect(fencedSession(t)).toBe(false)
      expect(rig.work.tools.of(t)?.scope).toMatchObject({ sessionId: t.id, workspaceId: 'ws-cosmic', sector: 'cosmic' })
      const now = names(t)
      // one of each family the job's own threads write with: files, documents, mail, Office, the Outbox
      for (const tool of ['files_make', 'files_move', 'doc_create', 'doc_write', 'mail_offer', 'mail_attach', 'office_mail_send', 'office_calendar_create', 'outbox_request', 'outbox_list']) expect(now, tool).toContain(tool)
      // what it had before, the reads of its job, it still has: every one by the same name
      carried.delete(t.id)
      const before = names(t)
      expect(before).not.toContain('outbox_request')
      expect(before.every((name) => LINK_READ_TOOLS.has(name) || name.startsWith('repo_'))).toBe(true)
      carried.set(t.id, 'ws-cosmic')
      expect(before.filter((name) => !now.includes(name))).toEqual([])
      // The modules that drive a screen signed in for the job are not given, whatever their tools are named (the
      // box's browser is `box_browser_*`): their sends are held by the fence's own check. One tool of them is no
      // screen and holds its own act, a Teams reply.
      expect([PLAIN_WITHHELD_MODULES, PLAIN_KEPT_TOOLS]).toEqual([['winvm', 'browser'], ['teams_reply']])
      const ofTheJob = rig.thread('w1', { scope: 'work', workspaceId: 'ws-cosmic', provider: 'codex' } as Partial<SessionMeta>)
      const screens = browser.tools!(rig.work.tools.of(ofTheJob)!.scope).map((tool) => tool.name)
      expect(screens.length).toBeGreaterThan(1)
      expect(screens.every((name) => names(ofTheJob).includes(name))).toBe(true)
      expect(now.filter((name) => screens.includes(name))).toEqual(screens.filter((name) => PLAIN_KEPT_TOOLS.includes(name)))
      expect(now.filter((name) => /^(windows_|browser_|box_browser_)/.test(name))).toEqual([])
      // and nothing of the thread itself changed
      expect([t.scope ?? 'code', t.linkFrom ?? null]).toEqual(['code', null])
      // its `@` and the job's mail and message tools reach the job's sector as a thread of the job does
      expect(rig.work.ctx.mentionReach(t.id)).toMatchObject({ work: true, workspaceId: 'ws-cosmic', sectors: ['cosmic'], sessionId: t.id })
      carried.delete(t.id)
      expect(rig.work.ctx.mentionReach(t.id)).toMatchObject({ work: false, workspaceId: 'ws-site' })
      carried.set(t.id, 'ws-cosmic')
    } finally {
      await close()
    }
  })

  it('nothing new where the rule says none: two jobs on the repo, Purdue, no record, a reviewer, a harness Work does not offer', async () => {
    const { rig, plain, names, close } = await rigged()
    try {
      const facts = scopeFactsOf(rig.deps.registry)
      const none = (t: SessionMeta): void => {
        expect(plainJobNow(facts, t), t.id).toBeNull()
        expect(jobOf(facts, t), t.id).toBeNull()
        expect(names(t), t.id).not.toContain('outbox_request')
        expect(names(t), t.id).not.toContain('files_make')
      }
      // born in Cosmic, then he linked a second job: it keeps the reads of both and gains nothing
      const shared = plain('p-shared', 'ws-shared', 'ws-cosmic')
      none(shared)
      expect(names(shared)).toContain('files_list')
      none(plain('p-school', 'ws-school', 'ws-purdue'))
      none(plain('p-unrecorded', 'ws-site', null))
      none(plain('p-loose', 'ws-loose', 'ws-cosmic'))
      none(plain('p-reviewer', 'ws-site', 'ws-cosmic', { agentType: 'reviewer' } as Partial<SessionMeta>))
      // a record that names a job the repo is not linked to is no job
      none(plain('p-wrong', 'ws-site', 'ws-unify'))
      expect(rig.work.tools.of(plain('p-cursor', 'ws-site', 'ws-cosmic', { provider: 'cursor' } as Partial<SessionMeta>))).toBeNull()
    } finally {
      await close()
    }
  })

  it('a link he removes takes the tools away at the next call, and Work off gives none', async () => {
    const { rig, db, plain, names, close } = await rigged()
    try {
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      expect(names(t)).toContain('files_make')
      rig.work.settings.set({ enabled: false })
      expect(rig.work.tools.of(t)).toBeNull()
      rig.work.settings.set({ enabled: true })
      dropLink(db, pair('ws-cosmic', 'ws-site', 'cosmic'))
      expect(rig.work.tools.of(t)).toBeNull()
      await expect(rig.work.tools.call(t, 'files_make', { place: 'folder', path: 'x.md', text: 'x' }, signal())).rejects.toThrow(/unknown tool/)
      await expect(rig.work.tools.call(t, 'office_mail_send', { to: ['a@example.invalid'], subject: 's', html: '<p>x</p>' }, signal())).rejects.toThrow(/unknown tool/)
      expect(await rig.waiting()).toEqual([])
    } finally {
      await close()
    }
  })
})

describe('every act it makes for the job is held', () => {
  it('a send waits for his press under the job, with Away on, and the carrier is never called', async () => {
    const { rig, outlook, plain, close } = await rigged()
    try {
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      rig.away.enabled = true
      const result = await rig.work.tools.call(t, 'office_mail_send', { to: ['no-recipient@example.invalid'], subject: 'Test', html: '<p>Hold this</p>' }, signal())
      expect(result.content[0]).toMatchObject({ text: expect.stringMatching(/^Held/) })
      expect(await rig.waiting()).toMatchObject([{ kind: 'office.mail.send', state: 'held', workspaceId: 'ws-cosmic', sessionId: t.id, sector: 'cosmic', pressOnly: true }])
      expect(outlook.sent).toEqual([])
    } finally {
      await close()
    }
  })

  it('a booking waits the same way', async () => {
    const { rig, plain, close } = await rigged()
    try {
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      const result = await rig.work.tools.call(t, 'office_calendar_create', { subject: 'Review', start: '2027-01-11T15:00:00Z', end: '2027-01-11T15:30:00Z', attendees: ['a@example.invalid'] }, signal())
      expect(result.isError ?? false, JSON.stringify(result.content)).toBe(false)
      expect(await rig.waiting()).toMatchObject([{ kind: 'office.calendar.op', state: 'held', workspaceId: 'ws-cosmic', sessionId: t.id, pressOnly: true }])
    } finally {
      await close()
    }
  })

  it('only his press on the item releases it: not "Approve everything automatically", which lets a thread of the job\'s own send go', async () => {
    const { rig, outlook, plain, close } = await rigged()
    try {
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      const ofTheJob = rig.thread('w1', { scope: 'work', workspaceId: 'ws-cosmic', provider: 'codex' } as Partial<SessionMeta>)
      const send = (who: SessionMeta, subject: string) => rig.work.tools.call(who, 'office_mail_send', { to: ['no-recipient@example.invalid'], subject, html: '<p>Hold this</p>' }, signal())
      await send(t, 'Before the switch')
      await rig.rpc('work.outbox.setAuto', { workspaceId: 'ws-cosmic', on: true, shown: [] })
      await send(t, 'After the switch')
      await send(ofTheJob, 'Own')
      // His switch let the job's own thread's send go, and neither of the plain thread's: the one held before it came
      // on, and the one made after. Both still wait for his press on the item.
      expect(outlook.sent.map((m) => m.subject)).toEqual(['Own'])
      expect((await rig.waiting()).map((i) => [i.sessionId, i.state, i.pressOnly ?? false])).toEqual([['p1', 'held', true], ['p1', 'held', true]])
      // and the rule follows what it makes: a thread of the job that the plain thread started, and that one's helper
      const started = rig.thread('w-started', { scope: 'work', workspaceId: 'ws-cosmic', provider: 'codex', startedBy: t.id } as Partial<SessionMeta>)
      const under = rig.thread('w-under', { scope: 'work', workspaceId: 'ws-cosmic', provider: 'codex', parentId: started.id } as Partial<SessionMeta>)
      await send(started, 'Started by it')
      await send(under, 'Under that one')
      expect(outlook.sent.map((m) => m.subject)).toEqual(['Own'])
      expect((await rig.waiting()).filter((i) => i.sessionId !== 'p1').map((i) => [i.sessionId, i.state, i.pressOnly ?? false])).toEqual([['w-started', 'held', true], ['w-under', 'held', true]])
    } finally {
      await close()
    }
  })

  it('a mail it drafts in LifeOS is press-only too: his switch sends the job thread\'s and not its own', async () => {
    const { rig, plain, close } = await rigged()
    try {
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      const ofTheJob = rig.thread('w1', { scope: 'work', workspaceId: 'ws-cosmic', provider: 'codex' } as Partial<SessionMeta>)
      await rig.rpc('work.outbox.setAuto', { workspaceId: 'ws-cosmic', on: true, shown: [] })
      const theirs = rig.lifeos.draft({ threadId: ofTheJob.id, workspaceId: 'ws-cosmic' })
      rig.lifeos.draft({ threadId: t.id, workspaceId: 'ws-cosmic' })
      rig.lifeos.fire()
      await vi.waitFor(() => expect(rig.lifeos.calls.filter((c) => c.fn === 'compose:send').map((c) => c.args.id)).toEqual([theirs]))
      const mine = (await rig.waiting()).filter((i) => i.sessionId === t.id)
      // (a calendar act held in LifeOS asks the same rule, `pressOnlyLine`, on the line below the mail's in lifeosHeld.ts)
      expect(mine.map((i) => [i.kind, i.state, i.pressOnly ?? false])).toEqual([['mail.send', 'held', true]])
    } finally {
      await close()
    }
  })

  it('the press-only line: a thread in a repo, what it made or started here, and never a start from another computer read as one', () => {
    const rows = new Map<string, Partial<SessionMeta>>([
      ['repo', { scope: 'code' }],
      ['plain-row', {}],
      ['job', { scope: 'work' }],
      ['started', { scope: 'work', startedBy: 'repo' }],
      ['under', { scope: 'work', parentId: 'started' }],
      ['far-clean', { scope: 'work', startedBy: 'on-another-computer', farStarter: 'clean' }],
      ['far-clean-same-name', { scope: 'work', startedBy: 'repo', farStarter: 'clean' }],
      ['orphan', { scope: 'work', startedBy: 'gone' }]
    ])
    const get = (id: string) => (rows.get(id) as SessionMeta | undefined) ?? null
    const repoText = Object.fromEntries([...rows.keys()].map((id) => [id, repoTextUp(get, id)]))
    // a far starter's id is its own host's: a local row of the same name is never read for it, and a missing row is no repo thread
    expect(repoText).toEqual({ repo: true, 'plain-row': true, job: false, started: true, under: true, 'far-clean': false, 'far-clean-same-name': false, orphan: false })
    // the whole rule: the unproven line still needs his press, by the older check
    expect(Object.fromEntries([...rows.keys()].map((id) => [id, pressOnlyLine(get, id)]))).toEqual({ repo: true, 'plain-row': true, job: false, started: true, under: true, 'far-clean': false, 'far-clean-same-name': false, orphan: true })
  })

  it("its first message says nothing of a module it has no tools of: the job's Windows PC and browser", async () => {
    const { rig, plain, close } = await rigged()
    // The registry's preamble reads the host's own module list, which a test fills itself.
    const fake = (id: 'winvm' | 'browser' | 'files', line: string): WorkModule => ({ id, preamble: () => line }) as unknown as WorkModule
    const added = [fake('winvm', 'This workspace may use the Windows PC with the windows_* tools.'), fake('browser', 'Open pages with browser_open.'), fake('files', 'Files live in places.')]
    WORK_MODULES.push(...added)
    try {
      const parts = (s: SessionMeta): string[] => (rig.deps.registry as unknown as { workPreambleParts(s: SessionMeta): string[] }).workPreambleParts(s)
      const ofTheJob = rig.thread('w1', { scope: 'work', workspaceId: 'ws-cosmic', provider: 'codex' } as Partial<SessionMeta>)
      expect(parts(ofTheJob).join('\n')).toMatch(/windows_\*[\s\S]*browser_open[\s\S]*Files live/)
      const mine = parts(plain('p1', 'ws-site', 'ws-cosmic')).join('\n')
      expect(mine).toMatch(/Files live in places/)
      expect(mine).not.toMatch(/windows_|browser_open/)
      expect(parts(plain('p-none', 'ws-site', null))).toEqual([])
    } finally {
      for (const m of added) WORK_MODULES.splice(WORK_MODULES.lastIndexOf(m), 1)
      await close()
    }
  })

  it("is told at its start which Microsoft sign-ins of the job need him, as a thread of the job is; a thread with no job is told nothing", async () => {
    const real = office.health
    office.health = { check: async () => [{ id: 'browser.site:outlook', title: 'Outlook on the web', state: 'needs-you' }] } as never
    const { rig, plain, close } = await rigged()
    try {
      const line = await rig.work.tools.firstNotice!(plain('p1', 'ws-site', 'ws-cosmic'))
      expect(line).toMatch(/Outlook on the web/)
      expect(await rig.work.tools.firstNotice!(plain('p-none', 'ws-site', null))).toBeNull()
      expect(await rig.work.tools.firstNotice!(plain('p-shared', 'ws-shared', 'ws-cosmic'))).toBeNull()
    } finally {
      office.health = real
      await close()
    }
  })

  it('a thing it opens beside itself is filed under the job, until its link is gone', async () => {
    const { rig, db, plain, close } = await rigged()
    try {
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      const { ctx } = rig.work
      const item = ctx.canvas.open(t.id, 'document', { at: 'lifeos', table: 'docs', id: 'd1' }, 'Plan')
      expect(item).toMatchObject({ sessionId: t.id, workspaceId: 'ws-cosmic', state: 'open' })
      expect(() => ctx.canvas.open(plain('p-none', 'ws-site', null).id, 'document', { at: 'lifeos', table: 'docs', id: 'd1' }, 'Plan')).toThrow(/carries no job/)
      dropLink(db, pair('ws-cosmic', 'ws-site', 'cosmic'))
      expect(() => ctx.canvas.open(t.id, 'document', { at: 'lifeos', table: 'docs', id: 'd2' }, 'Next')).toThrow(/carries no job/)
    } finally {
      await close()
    }
  })
})

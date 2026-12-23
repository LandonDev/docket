import { describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { WorkspaceMeta } from '@shared/domain'
import { fencedSession } from '@shared/work'
import { addonScopeOf, visibleAddons, visibleTools } from '../addons/scope'
import { ensureCanvasTables } from './canvas/store'
import { browser } from './browser'
import { docs } from './docs'
import { files } from './files'
import type { HomeRoute } from './home'
import { links } from './links'
import { LINK_READ_TOOLS } from './links/reach'
import { addLink, dropLink } from './links/store'
import { mail } from './mail'
import { PLAIN_KEPT_TOOLS, PLAIN_WITHHELD_MODULES, WORK_MODULES, type WorkModule } from './modules'
import { office, setCarrier } from './office'
import { FakeOffice } from './office/fake'
import { outbox } from './outbox'
import { makeRig } from './outbox/rig'
import { EVERY_JOB, jobOf, plainJobNow, pressOnlyLine, repoTextUp, scopeFactsOf } from './scope'

vi.mock('../drivers/title', () => ({ generateTitle: async () => null }))
vi.mock('../drivers', () => ({ BUILT_IN_DRIVERS: {} }))

/**
 * A plain thread has its job's things (docs/agents/workspace-links.md): his own unfenced thread in a repo he linked
 * to one job gets that job's tools, and every act they make for the job is held as it is for a thread of the job.
 * The Work mount, the Outbox and the canvas are real; the rows are made up.
 */

const here = 'env_box'
const pair = (job: string, code: string, sector: string) => ({ workHost: here, workWorkspaceId: job, workName: job, workSector: sector, codeHost: here, codeWorkspaceId: code, codeLinkId: null, codeName: 'Site' })

async function rigged(homeRoute?: HomeRoute) {
  const outlook = new FakeOffice()
  setCarrier(() => outlook)
  const rig = await makeRig({ modules: [outbox, files, mail, links, docs, office, browser], ...(homeRoute ? { homeRoute } : {}) })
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

  it('nothing new where the rule says none: Purdue, no record, a reviewer, a harness Work does not offer', async () => {
    const { rig, plain, names, close } = await rigged()
    try {
      const facts = scopeFactsOf(rig.deps.registry)
      const none = (t: SessionMeta): void => {
        expect(plainJobNow(facts, t), t.id).toBeNull()
        expect(jobOf(facts, t), t.id).toBeNull()
        expect(names(t), t.id).not.toContain('outbox_request')
        expect(names(t), t.id).not.toContain('files_make')
      }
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
      expect(await rig.work.tools.firstNotice!(plain('p-shared', 'ws-shared', EVERY_JOB))).toMatch(/Outlook on the web/)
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

describe('a repo he linked to two jobs', () => {
  const text = (r: { content: { type: string; text?: string }[] }): string => r.content.map((c) => c.text ?? '').join('\n')
  const mailTo = (job?: string) => ({ ...(job ? { job } : {}), to: ['no-recipient@example.invalid'], subject: `For ${job}`, html: '<p>Hold this</p>' })

  it("has both jobs' tools, each taking the job; one that names none is answered with the jobs, and nothing runs", async () => {
    const { rig, plain, names, close } = await rigged()
    try {
      const t = plain('p-shared', 'ws-shared', EVERY_JOB)
      for (const tool of ['files_make', 'doc_create', 'doc_write', 'mail_attach', 'office_mail_send', 'outbox_request', 'outbox_list']) expect(names(t), tool).toContain(tool)
      expect(new Set(names(t)).size).toBe(names(t).length)
      expect(names(t).filter((name) => /^(windows_|browser_|box_browser_)/.test(name))).toEqual([])
      const send = rig.work.tools.listing(t).find((tool) => tool.name === 'office_mail_send')!
      expect(send.inputSchema).toMatchObject({ properties: { job: { description: expect.stringContaining('"ws-cosmic", "ws-unify"') } }, required: expect.arrayContaining(['job']) })
      const none = await rig.work.tools.call(t, 'office_mail_send', mailTo(), signal())
      expect([none.isError, text(none)]).toEqual([true, 'name the job: pass job as one of "ws-cosmic", "ws-unify"'])
      const wrong = await rig.work.tools.call(t, 'office_mail_send', mailTo('ws-purdue'), signal())
      expect([wrong.isError, text(wrong)]).toEqual([true, 'no linked job "ws-purdue"; this repo is linked to "ws-cosmic", "ws-unify"'])
      expect(await rig.waiting()).toEqual([])
    } finally {
      await close()
    }
  })

  it('holds each send under the job it names, for his press alone, and each act sees that job\'s held items and no other\'s', async () => {
    const { rig, outlook, plain, close } = await rigged()
    try {
      const t = plain('p-shared', 'ws-shared', EVERY_JOB)
      rig.away.enabled = true
      await rig.rpc('work.outbox.setAuto', { workspaceId: 'ws-unify', on: true, shown: [] })
      for (const job of ['ws-cosmic', 'ws-unify']) expect(text(await rig.work.tools.call(t, 'office_mail_send', mailTo(job), signal()))).toMatch(/^Held/)
      const items = await rig.waiting()
      expect(items.map((i) => [i.workspaceId, i.sector, i.pressOnly, i.summary.includes(i.workspaceId!)]).sort()).toEqual([['ws-cosmic', 'cosmic', true, true], ['ws-unify', 'unify', true, true]])
      expect(outlook.sent).toEqual([])
      const seen = async (job: string): Promise<string> => text(await rig.work.tools.call(t, 'outbox_list', { job }, signal()))
      expect(await seen('ws-cosmic')).toContain('For ws-cosmic')
      expect(await seen('ws-cosmic')).not.toContain('For ws-unify')
      // his press on one sends that one, for its job
      const unify = items.find((i) => i.workspaceId === 'ws-unify')!
      await rig.rpc('work.outbox.send', { ref: unify.ref })
      await vi.waitFor(() => expect(outlook.sent.map((m) => m.subject)).toEqual(['For ws-unify']))
      expect((await rig.waiting()).map((i) => i.workspaceId)).toEqual(['ws-cosmic'])
    } finally {
      await close()
    }
  })

  it('never mixes: a thing says whose it is where no job is named, and a call that names another job\'s thing is refused', async () => {
    const { rig, plain, close } = await rigged()
    try {
      const t = plain('p-shared', 'ws-shared', EVERY_JOB)
      const { ctx, tools } = rig.work
      const ran: unknown[] = []
      const run = (args: unknown) => (ran.push([args, ctx.scopeOf(t.id)?.workspaceId]), Promise.resolve({ content: [] }))
      const item = await tools.inJob(t, 'doc_create', { job: 'ws-unify', title: 'x' }, async () => {
        const made = ctx.canvas.open(t.id, 'document', { at: 'lifeos', table: 'docs', id: 'd1' }, 'Plan')
        return { content: [{ type: 'text', text: made.id }] }
      }).then(text)
      expect(ctx.canvas.get(item)?.workspaceId).toBe('ws-unify')
      await tools.inJob(t, 'doc_write', { item }, run)
      await tools.inJob(t, 'doc_write', { file: `${rig.workspaces.get('ws-cosmic')!.path}/Plan.tcdoc` }, run)
      expect(ran).toEqual([[{ item }, 'ws-unify'], [{ file: `${rig.workspaces.get('ws-cosmic')!.path}/Plan.tcdoc` }, 'ws-cosmic']])
      const crossed = await tools.inJob(t, 'doc_write', { item, job: 'ws-cosmic' }, run)
      expect([crossed.isError, text(crossed)]).toEqual([true, 'refused: that names a thing of ws-unify, and this call is for ws-cosmic. One call is for one job.'])
      const both = await tools.inJob(t, 'doc_write', { item, file: `${rig.workspaces.get('ws-cosmic')!.path}/Plan.tcdoc` }, run)
      expect(text(both)).toMatch(/^refused: that names things of ws-(cosmic and ws-unify|unify and ws-cosmic)\./)
      expect(ran).toHaveLength(2)
      // a job that goes while its act runs leaves that act with none, not with the other
      await tools.inJob(t, 'doc_write', { job: 'ws-unify' }, async () => {
        dropLink(rig.work.ctx.db, pair('ws-unify', 'ws-shared', 'unify'))
        expect([ctx.scopeOf(t.id), ctx.scopeOf(t.id, { sector: 'unify' }), ctx.scopeOf(t.id, { sector: 'cosmic' })?.workspaceId]).toEqual([null, null, 'ws-cosmic'])
        return { content: [] }
      })
      addLink(rig.work.ctx.db, pair('ws-unify', 'ws-shared', 'unify'))
      // outside an act the thread stands for no one job, and a thing he opens beside it is filed under none
      expect([ctx.scopeOf(t.id), ctx.canvas.open(t.id, 'document', { at: 'lifeos', table: 'docs', id: 'd2' }, 'His').workspaceId]).toEqual([null, null])
    } finally {
      await close()
    }
  })

  it('a withheld job is read and never one of them: Purdue beside Cosmic gives Cosmic\'s tools with no job to name', async () => {
    const { rig, db, plain, names, close } = await rigged()
    try {
      addLink(db, pair('ws-purdue', 'ws-site', 'purdue'))
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      expect(text(await rig.work.tools.call(t, 'office_mail_send', mailTo(), signal()))).toMatch(/^Held/)
      expect((await rig.waiting()).map((i) => i.workspaceId)).toEqual(['ws-cosmic'])
      const refused = await rig.work.tools.call(t, 'office_mail_send', mailTo('ws-purdue'), signal())
      expect(text(refused)).toMatch(/^refused: this thread only reads ws-purdue/)
      // its reads of both stay as they were: they name the job
      expect(text(await rig.work.tools.call(t, 'files_list', {}, signal()))).toBe('name the job: pass job as one of "ws-cosmic", "ws-purdue"')
      expect(names(t)).toContain('files_make')
    } finally {
      await close()
    }
  })

  it('"Keep work and code apart" of one job takes that job\'s tools and leaves its reads and the other\'s tools', async () => {
    const { rig, plain, close } = await rigged()
    try {
      const t = plain('p-shared', 'ws-shared', EVERY_JOB)
      await rig.rpc('work.workspace.set', { workspaceId: 'ws-unify', patch: { oneKind: false } })
      expect(text(await rig.work.tools.call(t, 'office_mail_send', mailTo(), signal()))).toMatch(/^Held/)
      expect(text(await rig.work.tools.call(t, 'office_mail_send', mailTo('ws-unify'), signal()))).toMatch(/^refused: this thread only reads ws-unify/)
      await rig.rpc('work.workspace.set', { workspaceId: 'ws-unify', patch: { oneKind: true } })
      expect(text(await rig.work.tools.call(t, 'office_mail_send', mailTo('ws-unify'), signal()))).toMatch(/^Held/)
    } finally {
      await close()
    }
  })

  it('a call for the job he unlinked never runs for the other: a thread left with one job may name that one alone', async () => {
    const { rig, db, plain, close } = await rigged()
    try {
      const t = plain('p-shared', 'ws-shared', EVERY_JOB)
      dropLink(db, pair('ws-unify', 'ws-shared', 'unify'))
      expect(text(await rig.work.tools.call(t, 'office_mail_send', mailTo('ws-unify'), signal()))).toBe('no linked job "ws-unify"; this repo is linked to "ws-cosmic"')
      expect(await rig.waiting()).toEqual([])
      for (const job of ['ws-cosmic', undefined]) expect(text(await rig.work.tools.call(t, 'office_mail_send', mailTo(job), signal()))).toMatch(/^Held/)
      expect((await rig.waiting()).map((i) => i.workspaceId)).toEqual(['ws-cosmic', 'ws-cosmic'])
    } finally {
      await close()
    }
  })

  it('a mail it drafts in LifeOS waits under the job of the mail\'s own sector', async () => {
    const { rig, plain, close } = await rigged()
    try {
      const t = plain('p-shared', 'ws-shared', EVERY_JOB)
      for (const sector of ['cosmic', 'unify']) rig.lifeos.draft({ threadId: t.id, workspaceId: 'ws-shared', sector })
      rig.lifeos.fire()
      await vi.waitFor(async () => expect((await rig.waiting()).map((i) => [i.sector, i.workspaceId, i.pressOnly]).sort()).toEqual([['cosmic', 'ws-cosmic', true], ['unify', 'ws-unify', true]]))
    } finally {
      await close()
    }
  })
})

describe('its add-ons', () => {
  const text = (r: { content?: unknown[] }): string => ((r.content ?? []) as { text?: string }[]).map((c) => c.text ?? '').join('\n')

  it('every one is judged as in the job, his global ones too: a read runs, a send waits on both lanes, and a press sends that one once', async () => {
    const { rig, plain, close } = await rigged()
    try {
      const slack = await rig.addon('slack', null)
      const own = await rig.addon('mine', 'ws-site')
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      await rig.rpc('work.outbox.setAuto', { workspaceId: 'ws-cosmic', on: true, shown: [] })
      rig.away.enabled = true
      for (const name of ['slack', 'mine']) expect(text(await rig.bridgeCall(t.id, `${name}__read`, { key: 'k' }))).not.toMatch(/^Held/)
      const reads = rig.downstream.length
      expect(reads).toBe(2)
      expect(text(await rig.bridgeCall(t.id, 'slack__echo', { text: 'one' }))).toMatch(/^Held as item 1: Echo with Slack: “one”\./)
      expect(text(await rig.claudeCall(t.id, slack.id, 'echo', { text: 'two' }))).toMatch(/^Held/)
      expect(text(await rig.bridgeCall(t.id, 'mine__echo', { text: 'three' }))).toMatch(/^Held/)
      const waiting = await rig.waiting()
      expect(waiting.map((i) => [i.workspaceId, i.sector, i.sessionId, i.pressOnly])).toEqual(Array(3).fill(['ws-cosmic', 'cosmic', 'p1', true]))
      expect(rig.downstream).toHaveLength(reads)
      const two = waiting.find((i) => i.summary.includes('two'))!
      await Promise.all([rig.rpc('work.outbox.send', { ref: two.ref }), rig.rpc('work.outbox.send', { ref: two.ref })])
      await vi.waitFor(() => expect(rig.downstream).toHaveLength(reads + 1))
      expect((await rig.waiting()).map((i) => i.summary).sort()).toEqual(['Echo with Mine: “three”', 'Echo with Slack: “one”'])
      // his rule for the tool stands here as in the job: Off refuses, Runs runs, and the like call that waited is put away
      const rule = (rule: string) => rig.rpc('work.outbox.setRules', { addonId: slack.id, rules: { echo: rule } })
      await rule('off')
      expect(text(await rig.bridgeCall(t.id, 'slack__echo', { text: 'one' }))).toMatch(/turned this tool off/)
      await rule('runs')
      expect(text(await rig.bridgeCall(t.id, 'slack__echo', { text: 'one' }))).not.toMatch(/^Held/)
      expect((await rig.waiting()).map((i) => i.summary)).toEqual(['Echo with Mine: “three”'])
      // the repo's own is on the rules card with the rest
      expect((await rig.rpc<{ addons: { addonId: string }[] }>('work.outbox.rules')).addons.map((a) => a.addonId)).toEqual(expect.arrayContaining([slack.id, own.id]))
    } finally {
      await close()
    }
  })

  it('a repo of no job runs them as before, and so does a job he keeps apart, Purdue, and Work off', async () => {
    const { rig, plain, close } = await rigged()
    try {
      const slack = await rig.addon('slack', null)
      const runs = async (t: SessionMeta): Promise<void> => expect(text(await rig.claudeCall(t.id, slack.id, 'echo', { text: t.id })), t.id).toContain(t.id)
      await runs(plain('p-loose', 'ws-loose', null))
      await runs(plain('p-school', 'ws-school', 'ws-purdue'))
      await rig.rpc('work.workspace.set', { workspaceId: 'ws-cosmic', patch: { oneKind: false } })
      await runs(plain('p-apart', 'ws-site', 'ws-cosmic'))
      await runs(plain('p-rev-apart', 'ws-site', null, { agentType: 'reviewer' } as Partial<SessionMeta>))
      await rig.rpc('work.workspace.set', { workspaceId: 'ws-cosmic', patch: { oneKind: true } })
      rig.work.settings.set({ enabled: false })
      await runs(plain('p-off', 'ws-site', 'ws-cosmic'))
    } finally {
      await close()
    }
  })

  it("of two jobs a send waits under the job it names, else the one its thread was opened from, else the first by name; the item says which", async () => {
    const { rig, db, plain, close } = await rigged()
    try {
      const slack = await rig.addon('slack', null)
      const every = plain('p-every', 'ws-shared', EVERY_JOB)
      const from = plain('p-from', 'ws-shared', 'ws-unify')
      const said = text(await rig.bridgeCall(every.id, 'slack__echo', { text: 'none' }))
      expect(said).toMatch(/^Held as item 1: Echo with Slack for ws-cosmic: “none”\./)
      expect(said).toContain('pass job as "ws-cosmic" to outbox_request')
      await rig.bridgeCall(every.id, 'slack__echo', { text: 'named', workspace: 'Unify' })
      await rig.bridgeCall(from.id, 'slack__echo', { text: 'opened' })
      const waiting = await rig.waiting()
      expect(waiting.map((i) => [i.workspaceId, i.summary]).sort()).toEqual([
        ['ws-cosmic', 'Echo with Slack for ws-cosmic: “none”'], ['ws-unify', 'Echo with Slack for ws-unify: “named”'], ['ws-unify', 'Echo with Slack for ws-unify: “opened”']
      ])
      expect(rig.downstream).toEqual([])
      // it asks for his press with the job it was told
      expect((await rig.work.tools.call(every, 'outbox_request', { job: 'ws-cosmic', items: [{ ref: '#1', do: 'send' }] }, signal())).isError ?? false).toBe(false)
      // an edit keeps the job in its words
      const none = waiting.find((i) => i.summary.includes('none'))!
      expect((await rig.rpc<{ summary: string }>('work.outbox.edit', { ref: none.ref, payload: { ...(none.payload as object), arguments: { text: 'changed' } } })).summary).toBe('Echo with Slack for ws-cosmic: “changed”')
      // the job it was held under loses the repo: his press sends nothing, and never for the other job
      dropLink(db, pair('ws-unify', 'ws-shared', 'unify'))
      await rig.rpc('work.outbox.send', { ref: waiting.find((i) => i.summary.includes('named'))!.ref }).catch(() => {})
      expect(rig.downstream).toEqual([])
      expect(text(await rig.claudeCall(every.id, slack.id, 'echo', { text: 'after' }))).toMatch(/^Held as item \d+: Echo with Slack: “after”/)
    } finally {
      await close()
    }
  })

  it('a reviewer beside a job, and a helper of one, reads with them and sends nothing: there is no Outbox of its own to hold in', async () => {
    const { rig, plain, close } = await rigged()
    try {
      const slack = await rig.addon('slack', null)
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      const reviewer = plain('p-rev', 'ws-site', null, { agentType: 'reviewer', parentId: t.id } as Partial<SessionMeta>)
      const under = plain('p-under', 'ws-site', null, { parentId: reviewer.id } as Partial<SessionMeta>)
      for (const who of [reviewer, under]) {
        expect(text(await rig.claudeCall(who.id, slack.id, 'read', { key: 'k' })), who.id).not.toMatch(/^refused/)
        expect(text(await rig.claudeCall(who.id, slack.id, 'echo', { text: 'x' })), who.id).toMatch(/^refused: a reviewer only reads/)
      }
      expect(rig.downstream).toHaveLength(2)
      expect(await rig.waiting()).toEqual([])
    } finally {
      await close()
    }
  })

  it("where the repo's job is kept on a computer that has not answered here, a read runs and a send is refused in words", async () => {
    const { rig, db, plain, close } = await rigged({ box: false, ownHost: () => true } as unknown as HomeRoute)
    try {
      const slack = await rig.addon('slack', null)
      addLink(db, { ...pair('ws-far', 'ws-loose', 'hypixel'), workHost: 'env_mac' })
      const t = plain('p-far', 'ws-loose', null)
      expect(text(await rig.claudeCall(t.id, slack.id, 'read', { key: 'k' }))).not.toMatch(/^refused/)
      expect(text(await rig.claudeCall(t.id, slack.id, 'echo', { text: 'x' }))).toMatch(/^refused: this repo's job is kept on another of the owner's computers/)
      expect(rig.downstream).toHaveLength(1)
      // once this computer stands in for the job the thread takes it, and the send waits under it
      rig.workspace('ws-stand', { kind: 'work', sector: 'hypixel', home: 'env_mac' } as Partial<WorkspaceMeta>)
      plain('p-far', 'ws-loose', 'ws-stand')
      expect(text(await rig.claudeCall(t.id, slack.id, 'echo', { text: 'x' }))).toMatch(/^Held/)
      expect((await rig.waiting()).map((i) => i.workspaceId)).toEqual(['ws-stand'])
    } finally {
      await close()
    }
  })

  it("a job's own are its plain threads' too, on both lanes, held for his press as in the job", async () => {
    const { rig, plain, close } = await rigged()
    try {
      await rig.addon('mine', 'ws-site')
      const theirs = await rig.addon('tracker', 'ws-cosmic')
      const other = await rig.addon('books', 'ws-unify')
      const t = plain('p1', 'ws-site', 'ws-cosmic')
      const scope = addonScopeOf(rig.deps.registry, t)
      expect(visibleTools(rig.addons, scope).map(({ row }) => row.name)).toEqual(expect.arrayContaining(['mine', 'tracker']))
      expect(visibleAddons(rig.addons, scope).some((row) => row.id === other.id)).toBe(false)
      // the job's: held, under the job, for his press alone, whichever lane, his "Approve everything automatically" on
      await rig.rpc('work.outbox.setAuto', { workspaceId: 'ws-cosmic', on: true, shown: [] })
      expect(text(await rig.bridgeCall(t.id, 'tracker__echo', { text: 'one' }))).toMatch(/^Held/)
      expect(text(await rig.claudeCall(t.id, theirs.id, 'echo', { text: 'two' }))).toMatch(/^Held/)
      expect(rig.downstream).toEqual([])
      const waiting = await rig.waiting()
      expect(waiting.map((i) => [i.kind, i.workspaceId, i.sessionId, i.pressOnly])).toEqual([['addon.call', 'ws-cosmic', 'p1', true], ['addon.call', 'ws-cosmic', 'p1', true]])
      await rig.rpc('work.outbox.send', { ref: waiting[0]!.ref })
      await vi.waitFor(() => expect(rig.downstream.map((d) => d.addonId)).toEqual([theirs.id]))
      // a job the repo is not linked to is no way in, by any id
      expect(text(await rig.claudeCall(t.id, other.id, 'echo', { text: 'no' }))).toBe('This workspace cannot use that server.')
    } finally {
      await close()
    }
  })

  it('of two jobs each call is held under the job that owns the add-on, and two of one name are told apart', async () => {
    const { rig, db, plain, close } = await rigged()
    try {
      const own = await rig.addon('tracker', 'ws-shared')
      await rig.addon('tracker', 'ws-cosmic')
      await rig.addon('tracker', 'ws-unify')
      const t = plain('p-shared', 'ws-shared', EVERY_JOB)
      const rows = visibleAddons(rig.addons, addonScopeOf(rig.deps.registry, t))
      expect(rows.map((row) => [row.name, row.workspaceId])).toEqual([['tracker', 'ws-shared'], ['tracker-ws-cosmic', 'ws-cosmic'], ['tracker-ws-unify', 'ws-unify']])
      for (const job of ['ws-cosmic', 'ws-unify']) expect(text(await rig.bridgeCall(t.id, `tracker-${job}__echo`, { text: job }))).toMatch(/^Held/)
      expect((await rig.waiting()).map((i) => i.workspaceId).sort()).toEqual(['ws-cosmic', 'ws-unify'])
      // the repo's own belongs to neither job: under the first by name
      expect(text(await rig.bridgeCall(t.id, 'tracker__echo', { text: 'own' }))).toMatch(/for ws-cosmic: “own”/)
      // with no add-on of that name of its own, still neither job's is the plain name
      rig.addons.remove(own.id)
      expect(visibleAddons(rig.addons, addonScopeOf(rig.deps.registry, t)).map((row) => row.name)).toEqual(['tracker-ws-cosmic', 'tracker-ws-unify'])
      // he removes one link: that job's add-on is gone at the next call, and what it held no longer runs
      dropLink(db, pair('ws-unify', 'ws-shared', 'unify'))
      expect(text(await rig.bridgeCall(t.id, 'tracker-ws-unify__echo', { text: 'x' }))).toMatch(/^No add-on tool/)
      const stale = (await rig.waiting()).find((i) => i.workspaceId === 'ws-unify')!
      await rig.rpc('work.outbox.send', { ref: stale.ref }).catch(() => {})
      expect(rig.downstream).toEqual([])
    } finally {
      await close()
    }
  })

  it("where the repo's LifeOS row has no key here, each job's own stands in, named by its job when there are two", async () => {
    const { rig, plain, close } = await rigged()
    try {
      const cosmic = rig.lifeosAddon('ws-cosmic')
      const unify = rig.lifeosAddon('ws-unify')
      for (const row of [cosmic, unify]) rig.addons.set({ ...row, enabled: true }, { kind: 'person' })
      const of = (id: string, ws: string, record: string) => visibleAddons(rig.addons, addonScopeOf(rig.deps.registry, plain(id, ws, record))).map((row) => [row.name, row.id])
      expect(of('p1', 'ws-site', 'ws-cosmic')).toEqual([['lifeos', cosmic.id]])
      expect(of('p2', 'ws-shared', EVERY_JOB)).toEqual([['lifeos-ws-cosmic', cosmic.id], ['lifeos-ws-unify', unify.id]])
    } finally {
      await close()
    }
  })

  it('its first message says of them what a thread of the job is told', () => {
    expect(outbox.preamble!({ sector: 'cosmic', workspaceId: 'ws-cosmic' } as never)).toContain('An add-on runs its reads and holds every other call whose tool the owner has not set to run')
  })
})

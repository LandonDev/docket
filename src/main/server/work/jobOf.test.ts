import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { carriesJob, type WorkScope } from '@shared/work'
import type { SessionMeta } from '@shared/events'
import { openDb, Store } from '../db'
import { cancelMirrors } from '../mirror'
import { SessionRegistry } from '../sessions'
import { ensureCanvasTables } from './canvas/store'
import { makeDoc } from './docs/create'
import { dropLink } from './links/store'
import { WORK_MODULES, type ToolCtx } from './modules'
import { office } from './office'
import { here, linkedRig, pair } from './projectThreadsRig'
import { jobOf, scopeFactsOf } from './scope'

vi.mock('../drivers/title', () => ({ generateTitle: async () => null }))
vi.mock('../drivers', () => ({ BUILT_IN_DRIVERS: {} }))

/** One question, one function (docs/agents/work-scope.md "Which job a thread carries"): a job's thread in a repo has the job's files, wakes, rules and records. */

const rigWithThread = async (withOffice = false) => {
  const { rig, db, thread } = await linkedRig(withOffice)
  const t = thread('claude')
  const { ctx } = rig.work
  ensureCanvasTables(db)
  const cut = (): void => void dropLink(db, pair('ws-purdue', 'ws-code'))
  const toolCtx = (over: Partial<ToolCtx> = {}): ToolCtx => ({ ...ctx, scope: ctx.scopeOf(t.id) as WorkScope, sessionId: t.id, signal: new AbortController().signal, ...over }) as ToolCtx
  return { rig, db, t, ctx, cut, toolCtx }
}

describe('jobOf', () => {
  it('answers the job of a Work thread and of its thread in a linked repo, and null once the link is gone', async () => {
    const { rig, t, cut } = await rigWithThread()
    try {
      const facts = scopeFactsOf(rig.deps.registry)
      const job = (s: SessionMeta) => (jobOf(facts, s) as { id?: string } | null)?.id ?? jobOf(facts, s)
      expect(job(rig.sessions.get('t-work')!)).toBe('ws-purdue')
      expect(job(rig.thread('chat', { scope: 'work', workspaceId: null } as never))).toBe('chat')
      expect(job(t)).toBe('ws-purdue')
      expect(job(rig.sessions.get('t-code')!)).toBeNull()
      // An older marked thread names no sector: it holds no job of its own.
      expect(job(rig.thread('old', { workspaceId: 'ws-code', linkFrom: { host: here, workspaceId: 'ws-purdue', by: 'thread' } } as never))).toBeNull()
      expect(job(rig.thread('reviewer', { ...t, agentType: 'reviewer' } as never))).toBeNull()
      expect(job(rig.thread('work-reviewer', { scope: 'work', workspaceId: 'ws-purdue', agentType: 'reviewer' } as never))).toBeNull()
      cut()
      expect(job(t)).toBeNull()
      // The row still says what it was made for: lists and screens keep showing what it did.
      expect(carriesJob(t)).toBe(true)
    } finally {
      await rig.close()
    }
  })
})

describe("a job's thread in a repo", () => {
  it("opens the job's things beside itself, filed under the job, until its link is gone", async () => {
    const { rig, t, ctx, cut } = await rigWithThread()
    try {
      const item = ctx.canvas.open(t.id, 'document', { at: 'lifeos', table: 'docs', id: 'd1' }, 'Plan')
      expect(item).toMatchObject({ sessionId: t.id, workspaceId: 'ws-purdue', state: 'open' })
      expect(ctx.canvas.forWorkspace('ws-purdue').map((i) => i.id)).toEqual([item.id])
      expect(ctx.canvas.forWorkspace('other')).toEqual([])
      expect(() => ctx.canvas.open('t-code', 'document', { at: 'lifeos', table: 'docs', id: 'd1' }, 'Plan')).toThrow(/carries no job/)
      cut()
      expect(() => ctx.canvas.open(t.id, 'document', { at: 'lifeos', table: 'docs', id: 'd2' }, 'Next')).toThrow(/carries no job/)
    } finally {
      await rig.close()
    }
  })

  it('makes no document when it cannot be opened: the refusal comes first', async () => {
    const { rig, cut, toolCtx } = await rigWithThread()
    try {
      const mutation = vi.fn(async () => 'd1')
      const at = toolCtx({ lifeos: { connected: () => true, owner: () => ({ mutation, query: async () => [] }) } as never })
      cut()
      await expect(makeDoc(at, { title: 'Empty' })).rejects.toThrow(/carries no job/)
      expect(mutation).not.toHaveBeenCalled()
    } finally {
      await rig.close()
    }
  })

  it('is woken by its watch and after his press, and not once its link is gone', async () => {
    const { rig, t, ctx, cut } = await rigWithThread()
    try {
      await ctx.threads.resume(t.id, 'Your watch fired: new mail.')
      expect(rig.woke).toEqual([{ sessionId: t.id, text: 'Your watch fired: new mail.' }])
      await expect(ctx.threads.resume('t-code', 'no')).rejects.toThrow(/carries no job/)
      cut()
      await expect(ctx.threads.resume(t.id, 'late')).rejects.toThrow(/carries no job/)
      expect(rig.woke).toHaveLength(1)
    } finally {
      await rig.close()
    }
  })

  it("asks his other computers for the job's things by the job's own setting", async () => {
    const { rig, ctx, cut, toolCtx } = await rigWithThread()
    try {
      const at = toolCtx()
      // Past the first question (does it carry the job): the job's settings name no computer yet.
      await expect(at.peer('env_mac').call('office', 'rangeRead', {})).rejects.toThrow(/may not use that host's desktop/)
      vi.spyOn(ctx.settings, 'workspace').mockImplementation((id) => ({ mayUseDesktop: id === 'ws-purdue' ? ['env_mac'] : [] }) as never)
      await expect(at.peer('env_mac').call('office', 'rangeRead', {})).rejects.toThrow(/no links to other hosts/)
      cut()
      await expect(at.peer('env_mac').call('office', 'rangeRead', {})).rejects.toThrow(/carries no job/)
    } finally {
      await rig.close()
    }
  })

  it("is told what the job's own modules say, and the Microsoft sign-ins that need him, until its link is gone", async () => {
    const real = office.health
    office.health = { check: async () => [{ id: 'browser.site:outlook', title: 'Outlook on the web', state: 'needs-you' }] } as never
    const { rig, t, cut } = await rigWithThread(true)
    // The registry's preamble reads the host's own module list, which a test fills itself.
    WORK_MODULES.push(office)
    try {
      const parts = (s: SessionMeta) => rig.deps.registry.workPreambleParts!(s)
      expect(parts(t)).toEqual(parts(rig.sessions.get('t-work')!))
      expect(parts(t).length).toBeGreaterThan(0)
      const old = rig.thread('old', { workspaceId: 'ws-code', linkFrom: { host: here, workspaceId: 'ws-purdue', by: 'thread' } } as never)
      expect(parts(old)).toEqual([])
      expect(await rig.work.tools.firstNotice!(old)).toBeNull()
      expect(await rig.work.tools.firstNotice!(rig.sessions.get('t-code')!)).toBeNull()
      const said = await rig.work.tools.firstNotice!(t)
      expect(said).toContain('These need his sign-in now')
      expect(said).toEqual(await rig.work.tools.firstNotice!(rig.sessions.get('t-work')!))
      cut()
      expect(parts(t)).toEqual([])
      expect(await rig.work.tools.firstNotice!(t)).toBeNull()
    } finally {
      WORK_MODULES.splice(WORK_MODULES.lastIndexOf(office), 1)
      office.health = real
      await rig.close()
    }
  })

  it("hears the job's rules and the lines about its tools after its own head, and its outcome shows on its row", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'job-of-'))
    const db = openDb(join(dir, 'test.db'))
    const store = new Store(db)
    store.setSetting('workspace.root', dir)
    const registry = new SessionRegistry(store)
    try {
      const chat = await registry.create({ threadType: 'chat' })
      const linkFrom = { host: here, workspaceId: 'ws-purdue', by: 'thread' as const, projectSector: 'purdue' }
      const row = { ...chat, id: 'repo', cwd: '/repo', linkFrom }
      store.insertSession(row)
      registry.workPreambleParts = () => ['House rules for Purdue', '- Sign as Sam.']
      const opens = (meta: SessionMeta): string | null => (registry as unknown as { workPreambleOf(m: SessionMeta): string | null }).workPreambleOf(meta)
      expect(opens(row)).toMatch(/^This thread works for a job\. Work in the repo [\s\S]*House rules for Purdue\n\n- Sign as Sam\.$/)
      expect(opens(chat)).toBeNull()
      registry.workOutcomeOf = () => ({ words: '1 mail to send', tone: 'held' })
      expect(registry.get('repo')?.workOutcome).toEqual({ words: '1 mail to send', tone: 'held' })
      expect(registry.get(chat.id)).not.toHaveProperty('workOutcome')
      expect(registry.listRaw({ archived: false, job: true }).map((s) => s.id)).toEqual(['repo'])
    } finally {
      cancelMirrors()
      await registry.close()
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

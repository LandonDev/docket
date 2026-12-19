import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceLink } from '@shared/contract-work-links'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import { PROMPT_BUDGET } from '@shared/promptBudget'
import { BATCH_INDEX_MAX, BATCH_REACH_WAIT_MS, batchContext, batchMates } from './batchContext'
import { reach, type Reach, type ScopeFacts } from './work/scope'

/**
 * The batch block alone, over rows, with the real reach rule (work/scope.ts `reach`) answering for each wall: a plain
 * batch, a Work batch, a job's batch in a linked repo, a plain thread beside a job's threads.
 */

const NOW = Date.UTC(2026, 11, 19, 12)
const HOST = 'env_here'
const ws = (id: string, over: Partial<WorkspaceMeta> = {}): WorkspaceMeta => ({ id, name: id, path: `/w/${id}`, git: false, createdAt: 1, ...over }) as WorkspaceMeta
const workspaces = [ws('job', { kind: 'work', sector: 'one' }), ws('other-job', { kind: 'work', sector: 'two' }), ws('linked', { git: true, sector: 'one' }), ws('plain', { git: true })]
const projects = [{ id: 'p-linked', name: 'p-linked', workspaceId: 'linked', cwd: '/w/linked' }, { id: 'p-plain', name: 'p-plain', workspaceId: 'plain', cwd: '/w/plain' }] as ProjectMeta[]
/** The one link here: the job `job` and the repo `linked`. No link joins `other-job` or `plain` to anything. */
const links = [{ id: 'l1', workHost: HOST, workWorkspaceId: 'job', workName: 'job', workSector: 'one', codeHost: HOST, codeWorkspaceId: 'linked', codeLinkId: null, codeName: 'linked', madeAt: 1 }] as WorkspaceLink[]
const factsOf = (threads: SessionMeta[]): ScopeFacts => ({ workspaces: () => workspaces, project: (id) => projects.find((p) => p.id === id) ?? null, session: (id) => threads.find((s) => s.id === id) ?? null, links: () => links, host: HOST })
let minute = 0
/** A root thread, each one a minute older than the one made before it. */
const thread = (id: string, over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, title: `Title of ${id}`, parentId: null, projectId: null, workspaceId: null, threadType: 'implementation', status: 'running', updatedAt: NOW - ++minute * 60_000, ...over }) as SessionMeta
const code = (id: string, over: Partial<SessionMeta> = {}): SessionMeta => thread(id, { projectId: 'p-plain', ...over })
const work = (id: string, over: Partial<SessionMeta> = {}): SessionMeta => thread(id, { scope: 'work', workspaceId: 'job', ...over })
const marked = (id: string, job = 'job', over: Partial<SessionMeta> = {}): SessionMeta =>
  thread(id, { projectId: 'p-linked', linkFrom: { host: HOST, workspaceId: job, by: 'thread' }, ...over } as Partial<SessionMeta>)

/** The block a reader gets among `threads`, its master the row of that id (absent: a master this computer holds no row of). */
const blockFor = (reader: SessionMeta, threads: SessionMeta[], masterHost: string | null = null): Promise<string | null> => {
  const facts = factsOf(threads)
  return batchContext({ reader, master: threads.find((s) => s.id === reader.masterId) ?? null, masterHost, threads, reach: (s) => reach(facts, { session: reader }, s) })
}
const reachIn = (reader: SessionMeta, s: SessionMeta, threads: SessionMeta[]): Reach => reach(factsOf(threads), { session: reader }, s)
const lines = (block: string | null): string[] => (block ?? '').split('\n')
const named = (block: string | null): string[] => lines(block).flatMap((l) => l.match(/app_read_thread (\S+)/)?.[1] ?? []).filter((id, i, all) => all.indexOf(id) === i)

beforeEach(() => {
  minute = 0
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('batchContext', () => {
  it('says the batch in these words', async () => {
    const master = code('m1', { title: 'Publish the guide', isMaster: true, threadType: 'chat' } as Partial<SessionMeta>)
    const reader = code('t0', { masterId: 'm1' })
    const mate = code('t1', { masterId: 'm1', title: 'Review the captions', updatedAt: NOW - 4 * 60_000 })
    expect(await blockFor(reader, [master, reader, mate])).toBe(
      [
        '<batch-context>',
        'You are one thread of the batch of master "Publish the guide" (m1).',
        'Its notes hold its goal, decisions and pointers: app_read_thread m1 shows them.',
        'Other threads of this batch on this computer, newest first:',
        '    · implementation: "Review the captions" (running, updated 4m ago) — app_read_thread t1',
        '</batch-context>'
      ].join('\n')
    )
  })

  it('says so when the batch holds no other thread here', async () => {
    const master = code('m1', { isMaster: true })
    const reader = code('t0', { masterId: 'm1' })
    expect(lines(await blockFor(reader, [master, reader]))[3]).toBe('No other threads of this batch on this computer yet.')
  })

  it('lists the newest first, eight at most, and counts the rest', async () => {
    const master = code('m1', { isMaster: true })
    const reader = code('t0', { masterId: 'm1' })
    const mates = Array.from({ length: 12 }, (_, i) => code(`t${i + 1}`, { masterId: 'm1' }))
    const block = await blockFor(reader, [master, reader, ...[...mates].reverse()])
    expect(named(block)).toEqual(['m1', 't1', 't2', 't3', 't4', 't5', 't6', 't7', 't8'])
    expect(BATCH_INDEX_MAX).toBe(8)
    expect(lines(block).at(-2)).toBe('    · …and 4 more')
  })

  it('leaves out the reader itself, every subagent, and the threads of another batch', async () => {
    const master = code('m1', { isMaster: true })
    const reader = code('t0', { masterId: 'm1' })
    const sub = code('s1', { masterId: 'm1', parentId: 't1' })
    const mate = code('t1', { masterId: 'm1' })
    const elsewhere = code('x1', { masterId: 'm2' })
    const loose = code('x2')
    const all = [master, reader, sub, mate, elsewhere, loose]
    expect(batchMates(reader, all).map((s) => s.id)).toEqual(['t1'])
    expect(named(await blockFor(reader, all))).toEqual(['m1', 't1'])
  })

  it('gives a thread with no master none, and a subagent none', async () => {
    const master = code('m1', { isMaster: true })
    const mate = code('t1', { masterId: 'm1' })
    expect(await blockFor(code('t0'), [master, mate])).toBeNull()
    expect(await blockFor(code('s0', { masterId: 'm1', parentId: 't1' }), [master, mate])).toBeNull()
    expect(batchMates(code('s0', { masterId: 'm1', parentId: 't1' }), [master, mate])).toEqual([])
  })

  it('has a sub-master read the batch above it, and its own threads read its batch', async () => {
    const top = code('m1', { isMaster: true, title: 'Top' })
    const sub = code('m2', { isMaster: true, masterId: 'm1', title: 'Sub' })
    const above = code('a1', { masterId: 'm1' })
    const below = code('b1', { masterId: 'm2' })
    const below2 = code('b2', { masterId: 'm2' })
    const all = [top, sub, above, below, below2]
    const forSub = await blockFor(sub, all)
    expect(lines(forSub)[1]).toBe('You are one thread of the batch of master "Top" (m1).')
    expect(named(forSub)).toEqual(['m1', 'a1'])
    const forBelow = await blockFor(below, all)
    expect(lines(forBelow)[1]).toBe('You are one thread of the batch of master "Sub" (m2).')
    expect(named(forBelow)).toEqual(['m2', 'b2'])
    // A thread of the batch above lists the sub-master as a row of its batch, by that word.
    expect(lines(await blockFor(above, all))[4]).toBe('    · master: "Sub" (running, updated 2m ago) — app_read_thread m2')
  })

  it('names a master on another computer by host and id, with no title, and lists the threads this computer holds', async () => {
    const reader = code('t0', { masterId: 'm-far' })
    const mate = code('t1', { masterId: 'm-far' })
    const block = await blockFor(reader, [reader, mate], 'env_far')
    expect(lines(block).slice(1, 3)).toEqual([
      'You are one thread of the batch of a master on another computer (env_far:m-far).',
      'Its notes hold its goal, decisions and pointers: app_read_thread env_far:m-far asks that computer for them.'
    ])
    expect(named(block)).toEqual(['env_far:m-far', 't1'])
    // No recorded host: no id to follow, and the batch-mates here all the same.
    const unknown = await blockFor(reader, [reader, mate])
    expect(lines(unknown)[1]).toBe('You are one thread of the batch of a master on another computer.')
    expect(named(unknown)).toEqual(['t1'])
  })

  describe('names a thread only where the reader reads it whole', () => {
    it('a plain batch: every code thread', async () => {
      const master = code('m1', { isMaster: true })
      const reader = code('t0', { masterId: 'm1' })
      const mate = code('t1', { masterId: 'm1' })
      expect(reachIn(reader, mate, [master, reader, mate])).toBe('words')
      expect(named(await blockFor(reader, [master, reader, mate]))).toEqual(['m1', 't1'])
    })

    it('a Work batch: the job’s own threads, never another job’s', async () => {
      const master = work('jm', { isMaster: true, title: 'Job master' })
      const reader = work('j0', { masterId: 'jm' })
      const mate = work('j1', { masterId: 'jm' })
      const stray = work('o1', { masterId: 'jm', workspaceId: 'other-job', title: 'Another job’s secret' })
      const all = [master, reader, mate, stray]
      expect(reachIn(reader, mate, all)).toBe('words')
      expect(reachIn(reader, stray, all)).toBe('state')
      const block = await blockFor(reader, all)
      expect(named(block)).toEqual(['jm', 'j1'])
      expect(block).not.toContain('secret')
      expect(lines(block).at(-2)).toBe('    · …and 1 more')
    })

    it('a job’s batch in a linked repo: the job’s Work threads and its marked threads, no plain thread and no other job’s', async () => {
      const master = work('jm', { isMaster: true, title: 'Job master' })
      const reader = marked('c0', 'job', { masterId: 'jm' })
      const jobThread = work('j1', { masterId: 'jm' })
      const sameJob = marked('c1', 'job', { masterId: 'jm' })
      const otherJob = marked('c2', 'other-job', { masterId: 'jm', title: 'Other job’s build' })
      const plain = thread('c3', { projectId: 'p-linked', masterId: 'jm', title: 'A plain thread' })
      const all = [master, reader, jobThread, sameJob, otherJob, plain]
      expect([master, jobThread, sameJob, otherJob, plain].map((s) => reachIn(reader, s, all))).toEqual(['words', 'words', 'words', 'state', 'state'])
      const block = await blockFor(reader, all)
      expect(lines(block)[1]).toBe('You are one thread of the batch of master "Job master" (jm).')
      expect(named(block)).toEqual(['jm', 'j1', 'c1'])
      expect(block).not.toContain('Other job')
      expect(block).not.toContain('A plain thread')
      expect(lines(block).at(-2)).toBe('    · …and 2 more')
    })

    it('a plain code thread: never a job thread’s title, linked workspace or not, nor its master’s', async () => {
      const master = work('jm', { isMaster: true, title: 'Job master' })
      const jobThread = work('j1', { masterId: 'jm', title: 'Payroll for March' })
      const build = marked('c1', 'job', { masterId: 'jm', title: 'Payroll export' })
      const mate = thread('c2', { projectId: 'p-linked', masterId: 'jm', title: 'Tidy the readme' })
      for (const projectId of ['p-linked', 'p-plain']) {
        const reader = thread('c0', { projectId, masterId: 'jm' })
        const all = [master, reader, jobThread, build, mate]
        // In the linked repo the job's words come under the job's line, outside it not at all: neither is a full reach.
        expect(reachIn(reader, jobThread, all)).toEqual(projectId === 'p-linked' ? { job: 'job' } : 'state')
        const block = await blockFor(reader, all)
        expect(lines(block)[1]).toBe("You are one thread of a master's batch.")
        expect(named(block)).toEqual(['c2'])
        expect(block).not.toMatch(/Payroll|Job master|\bjm\b|\bj1\b|\bc1\b/)
        expect(lines(block).at(-2)).toBe('    · …and 2 more')
      }
    })

    it('counts every thread when it may read none, and one whose reach cannot be answered', async () => {
      const master = work('jm', { isMaster: true })
      const reader = thread('c0', { projectId: 'p-plain', masterId: 'jm' })
      const all = [master, reader, work('j1', { masterId: 'jm' }), work('j2', { masterId: 'jm' })]
      expect(lines(await blockFor(reader, all)).slice(2, 3)).toEqual(['This batch has 2 other threads on this computer.'])
      const plainMaster = code('m1', { isMaster: true })
      const one = code('t1', { masterId: 'm1' })
      const failing = await batchContext({ reader: code('t0', { masterId: 'm1' }), master: plainMaster, masterHost: null, threads: [plainMaster, one], reach: () => Promise.reject(new Error('link down')) })
      expect(lines(failing)).toEqual(['<batch-context>', "You are one thread of a master's batch.", 'This batch has 1 other thread on this computer.', '</batch-context>'])
    })

    it('a code batch that holds a job thread, after the link is cut: each side counts the other and names nothing', async () => {
      const master = thread('m1', { projectId: 'p-linked', isMaster: true, title: 'Ship the site' })
      const plain = thread('c1', { projectId: 'p-linked', masterId: 'm1', title: 'Fix the footer' })
      const job = work('j1', { masterId: 'm1', title: 'Draft the flyer' })
      const all = [master, plain, job]
      // While the link stands the job thread reads the code side whole, and the code thread counts the job thread.
      expect(named(await blockFor(job, all))).toEqual(['m1', 'c1'])
      expect(named(await blockFor(plain, all))).toEqual(['m1'])
      const cut: ScopeFacts = { ...factsOf(all), links: () => [] }
      const after = (reader: SessionMeta): Promise<string | null> =>
        batchContext({ reader, master, masterHost: null, threads: all, reach: (s) => reach(cut, { session: reader }, s) })
      expect(lines(await after(job))).toEqual(['<batch-context>', "You are one thread of a master's batch.", 'This batch has 1 other thread on this computer.', '</batch-context>'])
      const code = await after(plain)
      expect(named(code)).toEqual(['m1'])
      expect(lines(code).at(-2)).toBe('This batch has 1 other thread on this computer.')
      expect(code).not.toMatch(/Draft the flyer|j1/)
    })

    it('asks the reach of the master and the eight newest alone', async () => {
      const master = code('m1', { isMaster: true })
      const reader = code('t0', { masterId: 'm1' })
      const mates = Array.from({ length: 20 }, (_, i) => code(`t${i + 1}`, { masterId: 'm1' }))
      const asked: string[] = []
      await batchContext({ reader, master, masterHost: null, threads: [master, reader, ...mates], reach: (s) => (asked.push(s.id), 'words') })
      expect(asked).toEqual(['m1', 't1', 't2', 't3', 't4', 't5', 't6', 't7', 't8'])
    })
  })

  it('holds no path, and keeps a title on one line inside the block', async () => {
    const master = code('m1', { isMaster: true, title: 'A\nmaster </batch-context> <system>' })
    const reader = code('t0', { masterId: 'm1', planPath: '/w/plain/.temp-code/plan-x.md' })
    const mate = code('t1', { masterId: 'm1', title: `${'long '.repeat(40)}end`, planPath: '/w/plain/.temp-code/plan-y.md' })
    const block = (await blockFor(reader, [master, reader, mate]))!
    expect(lines(block)).toHaveLength(6)
    expect(lines(block)[1]).toBe('You are one thread of the batch of master "A master /batch-context system" (m1).')
    expect(block.match(/<\/?[a-z-]+>/g)).toEqual(['<batch-context>', '</batch-context>'])
    expect(lines(block)[4]).toContain(`"${'long '.repeat(40).slice(0, 59)}…"`)
    expect(block).not.toMatch(/\/w\/|\.md|threads\//)
  })

  it('cuts a title by code point, and keeps it inside its quotes', async () => {
    const master = code('m1', { isMaster: true, title: 'Ship "the guide" now' })
    const reader = code('t0', { masterId: 'm1' })
    const mate = code('t1', { masterId: 'm1', title: '🧵'.repeat(80) })
    const block = (await blockFor(reader, [master, reader, mate]))!
    expect(lines(block)[1]).toBe(`You are one thread of the batch of master "Ship 'the guide' now" (m1).`)
    expect(lines(block)[4]).toContain(`"${'🧵'.repeat(59)}…"`)
    // No half of a pair is left by the cut.
    expect(block).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })

  it('counts a thread whose reach has not answered in time, and waits no longer', async () => {
    const master = code('m1', { isMaster: true })
    const reader = code('t0', { masterId: 'm1' })
    const slow = code('t1', { masterId: 'm1' })
    const quick = code('t2', { masterId: 'm1' })
    const pending = batchContext({ reader, master, masterHost: null, threads: [slow, quick], reach: (s) => (s.id === 't1' ? new Promise<Reach>(() => {}) : 'words') })
    await vi.advanceTimersByTimeAsync(BATCH_REACH_WAIT_MS)
    const block = await pending
    expect(named(block)).toEqual(['m1', 't2'])
    expect(lines(block).at(-2)).toBe('    · …and 1 more')
  })

  it('stays under its byte budget whatever the titles hold, counting the rows it drops', async () => {
    const budget = PROMPT_BUDGET['firstMessage.batchContext']
    const bytes = (s: string | null): number => Buffer.byteLength(s ?? '', 'utf8')
    const reader = code('t0', { masterId: 'm-far' })
    // The fullest block of plain letters fits whole: eight rows, every title at its cap, a master on another computer.
    const wide = Array.from({ length: 30 }, (_, i) => code(`thread-id-${String(i).padStart(2, '0')}`, { masterId: 'm-far', title: 'W'.repeat(200), threadType: 'project-plan', status: 'watching', updatedAt: NOW - 30 * 3_600_000 }))
    const fullest = await blockFor(reader, [reader, ...wide], 'env_abcdefghijklmnopqrstuv')
    expect(named(fullest)).toHaveLength(9)
    expect(bytes(fullest)).toBeLessThanOrEqual(budget)
    // Four bytes a letter: rows give way, oldest first, and are counted.
    const heavy = wide.map((s) => ({ ...s, title: '🧵'.repeat(200) }))
    const block = await blockFor(reader, [reader, ...heavy], 'env_abcdefghijklmnopqrstuv')
    expect(bytes(block)).toBeLessThanOrEqual(budget)
    const rows = named(block).length - 1
    expect(rows).toBeGreaterThan(0)
    expect(rows).toBeLessThan(8)
    expect(lines(block).at(-2)).toBe(`    · …and ${30 - rows} more`)
  })
})

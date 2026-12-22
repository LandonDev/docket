import { describe, expect, it } from 'vitest'
import type { HostKind } from '@shared/computerKind'
import type { WorkspaceMeta } from '@shared/domain'
import { KEPT_HEARD_MS, KEPT_SHARE_MS, KeptJobs, type KeptJob, type KeptJobsDeps } from './keptJobs'

/** Whether a job keeps its threads (keptJobs.ts): read on its home, asked of it from every other computer through the box. */

const ws = (id: string, extra: Partial<WorkspaceMeta> = {}): WorkspaceMeta => ({ id, name: id, path: `/w/${id}`, createdAt: 0, kind: 'work', ...extra }) as WorkspaceMeta
const kinds: Record<string, HostKind> = { env_mac: 'giver', env_mini: 'own', env_pc: 'managed' }

function host(environmentId: string, over: Partial<KeptJobsDeps> = {}) {
  const clock = { at: 0 }
  const set = new Map<string, string>()
  const kept = new KeptJobs({
    environmentId, isBox: () => environmentId === 'env_box', box: () => (environmentId === 'env_box' ? null : 'env_box'),
    workspaces: () => [], settings: (id) => set.get(id) ?? null, kindOf: (h) => kinds[h] ?? null, ask: () => Promise.reject(new Error('offline')),
    mailChat: () => false, lineKept: () => null, now: () => clock.at, ...over
  })
  return { kept, set, clock }
}
const job = (over: Partial<KeptJob> = {}): KeptJob => ({ host: 'env_mac', workspaceId: 'j', sector: 'hypixel', ...over })

describe('a job whose home is here', () => {
  const { kept, set } = host('env_mac', { workspaces: () => [ws('j', { sector: 'hypixel' }), ws('p', { sector: 'purdue' }), ws('plain')] })
  it('keeps nothing until he turns it on, Purdue from the start, each as he last set it', async () => {
    expect(await kept.keeps(job())).toBe(false)
    expect(await kept.keeps(job({ workspaceId: 'p', sector: 'purdue' }))).toBe(true)
    set.set('j', JSON.stringify({ keepThreads: true }))
    set.set('p', JSON.stringify({ keepThreads: false }))
    expect(kept.keptNow(job())).toBe(true)
    expect(await kept.keeps(job({ workspaceId: 'p', sector: 'purdue' }))).toBe(false)
  })
  it('is known by its sector alone, as a stand-in names it; a job no longer here keeps its sector default', async () => {
    expect(await kept.keeps(job({ workspaceId: null }))).toBe(true)
    // one that names no sector either is a job nobody can speak for
    expect(await kept.keeps(job({ workspaceId: 'gone', sector: null }))).toBeNull()
    expect(await host('env_mac').kept.keeps(job({ workspaceId: 'gone', sector: 'purdue' }))).toBe(true)
    // Made again since, the sector's job here speaks for it.
    expect(await kept.keeps(job({ workspaceId: 'gone', sector: 'purdue' }))).toBe(false)
    // Settings that cannot be read are the defaults.
    set.set('p', 'not json')
    expect(await kept.keeps(job({ workspaceId: 'p', sector: 'purdue' }))).toBe(true)
  })
})

describe('a job whose home is another computer', () => {
  it('is asked through the box, one answer for one list, and again at the next', async () => {
    const asks: [string, KeptJob][] = []
    let answer = false
    const { kept, clock } = host('env_mini', { ask: async (h, j) => (asks.push([h, j]), answer) })
    expect(await Promise.all([kept.keeps(job()), kept.keeps(job())])).toEqual([false, false])
    expect(asks).toEqual([['env_box', job()]])
    answer = true
    clock.at += KEPT_SHARE_MS + 1
    expect(await kept.keeps(job())).toBe(true)
  })

  it('a home that hangs holds one list once: its answer is shared from when it came', async () => {
    let asks = 0
    const { kept, clock } = host('env_mini', { ask: async () => (asks++, (clock.at += 4_000), Promise.reject(new Error('late'))) })
    for (let i = 0; i < 5; i++) expect(await kept.keeps(job())).toBeNull()
    expect(asks).toBe(1)
  })

  it('warmed, asks each job once, and the first name has its answer', async () => {
    let asks = 0
    const { kept } = host('env_mini', { ask: async () => (asks++, false) })
    kept.warm([job(), job(), job({ sector: 'life' })])
    await kept.keeps(job())
    expect([asks, kept.keptNow(job())]).toEqual([2, false])
  })

  it('with the home out of reach, its last word stands ten minutes; with none, nobody knows', async () => {
    let up = true
    const { kept, clock } = host('env_mini', { ask: async () => { if (!up) throw new Error('offline'); return false } })
    expect(kept.keptNow(job())).toBeNull()
    expect(await kept.keeps(job())).toBe(false)
    up = false
    clock.at = KEPT_HEARD_MS
    expect(await kept.keeps(job())).toBe(false)
    expect(kept.keptNow(job())).toBe(false)
    clock.at += KEPT_SHARE_MS + 1
    expect(await kept.keeps(job())).toBeNull()
    // A name in a line goes by the last word whatever its age; the words themselves do not.
    expect(kept.keptNow(job())).toBe(false)
    expect(await kept.keeps(job({ sector: 'life' }))).toBeNull()
    expect(await host('env_mini', { box: () => null }).kept.keeps(job())).toBeNull()
  })

  it("a stand-in's row and a job that moved name the home the row does", async () => {
    const asked: KeptJob[] = []
    const { kept } = host('env_mini', { workspaces: () => [ws('here', { sector: 'hypixel', home: 'env_mac' })], ask: async (_h, j) => (asked.push(j), true) })
    expect(await kept.keeps({ host: 'env_mini', workspaceId: 'here', sector: 'hypixel' })).toBe(true)
    expect(asked).toEqual([{ host: 'env_mac', workspaceId: null, sector: 'hypixel' }])
  })
})

describe("another computer's ask", () => {
  it('the box answers his own computers alone, for its jobs and by asking the home of any other', async () => {
    const asked: string[] = []
    const { kept } = host('env_box', { workspaces: () => [ws('b', { sector: 'life' })], ask: async (h) => (asked.push(h), true) })
    expect(await kept.answer('env_mini', job({ host: 'env_box', workspaceId: 'b', sector: 'life' }))).toBe(false)
    expect(await kept.answer('env_mini', job())).toBe(true)
    expect(asked).toEqual(['env_mac'])
    for (const from of ['env_pc', 'env_stranger']) await expect(kept.answer(from, job())).rejects.toThrow('refused: only his own computers')
    // A home that is not one of his is not asked, and is no answer.
    await expect(kept.answer('env_mini', job({ host: 'env_pc' }))).rejects.toThrow('did not answer')
    expect(asked).toEqual(['env_mac'])
  })
  it("a computer answers its own box alone, for its own jobs alone, and asks nobody for it", async () => {
    const asked: string[] = []
    const { kept } = host('env_mac', { workspaces: () => [ws('j', { sector: 'hypixel' }), ws('s', { sector: 'life', home: 'env_box' })], ask: async (h) => (asked.push(h), false) })
    expect(await kept.answer('env_box', job())).toBe(false)
    await expect(kept.answer('env_mini', job())).rejects.toThrow('refused: this computer answers only its own box')
    for (const sector of ['life', 'ref']) await expect(kept.answer('env_box', job({ workspaceId: null, sector }))).rejects.toThrow('lives on another computer')
    await expect(kept.answer('env_box', job({ workspaceId: 's', sector: 'life' }))).rejects.toThrow('lives on another computer')
    await expect(kept.answer('env_box', job({ host: 'env_box' }))).rejects.toThrow('lives on another computer')
    expect(asked).toEqual([])
  })
})

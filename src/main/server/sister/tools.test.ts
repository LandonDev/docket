import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { SessionMeta } from '@shared/events'
import { sourcesOf } from '@shared/sister'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { loadClaudeSdk } from '../claudeSdk'
import type { SisterReadDeps } from './reads'
import { sisterFiler, sisterServer, type SisterFile } from './tools'

const master = { id: 'm', title: 'Ship it', isMaster: true } as SessionMeta
async function client(filePage: SisterFile, masterOf: () => SessionMeta | null = () => master) {
  const [a, b] = InMemoryTransport.createLinkedPair()
  const c = new Client({ name: 'sister-test', version: '0' })
  await Promise.all([sisterServer({} as SisterReadDeps, masterOf, filePage).instance.connect(a), c.connect(b)])
  return c
}
const textOf = (r: Awaited<ReturnType<Client['callTool']>>) => (r.content as { text: string }[])[0]!.text

beforeAll(async () => {
  await loadClaudeSdk()
})

describe('her one act, file_page', () => {
  it('files for the master the host holds, whatever she passes, and names the page as a resource', async () => {
    const filePage = vi.fn<SisterFile>(async (_m, title) => ({ id: 'r1', title, changedAt: 7 }))
    const c = await client(filePage)
    const out = textOf(await c.callTool({ name: 'file_page', arguments: { title: 'Where it stands', parts: ['x'], master: 'other', id: 'theirs' } }))
    expect(filePage).toHaveBeenCalledWith(master, 'Where it stands', ['x'])
    expect(sourcesOf(out)).toEqual([{ kind: 'resource', id: 'r1', name: 'Where it stands', changedAt: 7 }])
  })

  it('answers a refusal in the host’s words and files nothing without a master', async () => {
    const c = await client(async () => {
      throw new Error('A page can be at most 2 MB.')
    })
    expect(textOf(await c.callTool({ name: 'file_page', arguments: { title: 't', parts: ['x'] } }))).toContain('Not filed: A page can be at most 2 MB.')
    const none = vi.fn<SisterFile>()
    const gone = await client(none, () => null)
    expect(sourcesOf(textOf(await gone.callTool({ name: 'file_page', arguments: { title: 't', parts: ['x'] } })))).toEqual([])
    expect(none).not.toHaveBeenCalled()
  })

  it('files only as the sister tied to that master, stamped with her own row (index.ts builds it this way)', async () => {
    const me = { id: 's1', title: 'Sister' } as SessionMeta
    const rows = new Map([['s1', me], ['m', master]])
    const ties = new Map([['s1', 'm'], ['s2', 'other']])
    const file = vi.fn(async (_m: SessionMeta, by: SessionMeta, title: string) => ({ id: by.id, title, changedAt: 1 }))
    const filer = (id: string) => sisterFiler(id, (s) => ties.get(s) ?? null, (s) => rows.get(s), file)
    await expect(filer('s1')(master, 't', ['x'])).resolves.toEqual({ id: 's1', title: 't', changedAt: 1 })
    expect(file).toHaveBeenCalledWith(master, me, 't', ['x'])
    for (const id of ['s2', 'm', 'nobody']) await expect(filer(id)(master, 't', ['x'])).rejects.toThrow('This sister is not this master’s.')
    expect(file).toHaveBeenCalledTimes(1)
  })
})

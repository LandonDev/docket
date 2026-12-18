import { describe, expect, it } from 'vitest'
import { placesOf, soleKeyOf, workspaceKeysOf, type PlaceLink, type PlaceRow } from './workspaceKeys'

const HOST = 'env_box'
const rows: (PlaceRow & { home?: string | null })[] = [
  { id: 'solo', name: 'Notes', createdAt: 1 },
  { id: 'stamped', name: 'Site', linkId: 'l_site', createdAt: 2 },
  { id: 'linked', name: 'Cart', createdAt: 3 },
  { id: 'job', name: 'Studio', kind: 'work', sector: 'studio', createdAt: 4 },
  { id: 'standin', name: 'Shop', kind: 'work', sector: 'shop', home: 'env_mac', createdAt: 5 },
  { id: 'side', name: 'Side job', kind: 'work', createdAt: 6 }
]
const link = (id: string, sector: string, madeAt: number, workName?: string): PlaceLink => ({ id, workHost: sector === 'studio' ? HOST : 'env_mac', workWorkspaceId: sector === 'studio' ? 'job' : sector, workSector: sector, codeHost: HOST, codeWorkspaceId: 'linked', madeAt, workName })

describe('what a host says of its workspaces to Away (away.get with places)', () => {
  let links: PlaceLink[] = []
  const source = { environmentId: HOST, workspaces: () => rows, links: () => links }
  const keys = workspaceKeysOf({ ...source, projectWorkspace: () => null })
  const place = (id: string, may?: (row: PlaceRow) => boolean) => placesOf(source, may).find((p) => p.workspaceId === id)

  it("names each workspace by its own key and its own name: a repo, a stamped repo, a job by its sector, a job with none", () => {
    links = []
    expect(placesOf(source)).toEqual([
      { workspaceId: 'solo', key: `code:${HOST}:solo`, name: 'Notes' },
      { workspaceId: 'stamped', key: 'code:l_site', name: 'Site' },
      { workspaceId: 'linked', key: `code:${HOST}:linked`, name: 'Cart' },
      { workspaceId: 'job', key: 'job:studio', name: 'Studio' },
      { workspaceId: 'standin', key: 'job:shop', name: 'Shop' },
      { workspaceId: 'side', key: `job:${HOST}:side`, name: 'Side job' }
    ])
  })

  it("names a repo linked to a job by the JOB: its key and its name, the oldest link's of several, read again at each ask", () => {
    links = [link('b', 'later', 9, 'Later job'), link('a', 'studio', 5, 'Studio (as linked)')]
    // the job's row is here: its own name
    expect(place('linked')).toEqual({ workspaceId: 'linked', key: 'job:studio', name: 'Studio' })
    // exactly the key a thread in that repo reads: the window sets the record the thread asks
    expect(place('linked')!.key).toBe(keys({ workspaceId: 'linked' }))
    // the job lives on another computer: the name the link holds, never the repo's
    links = [link('b', 'later', 9, 'Later job')]
    expect(place('linked')).toEqual({ workspaceId: 'linked', key: 'job:later', name: 'Later job' })
    links = []
    expect(place('linked')).toEqual({ workspaceId: 'linked', key: `code:${HOST}:linked`, name: 'Cart' })
  })

  it("leaves out what the caller's fence may not name: a row, and a linked repo whose job's row it may not", () => {
    links = [link('a', 'studio', 5)]
    const fenced = (hidden: string[]) => (row: PlaceRow) => !hidden.includes(row.id)
    expect(placesOf(source, fenced(['solo'])).map((p) => p.workspaceId)).not.toContain('solo')
    expect(place('linked', fenced(['job']))).toBeUndefined()
    expect(place('linked', fenced(['linked']))).toBeUndefined()
    expect(place('linked', fenced(['solo']))).toMatchObject({ key: 'job:studio' })
    expect(placesOf(source, () => false)).toEqual([])
  })

  it('answers no key for a row it does not hold', () => {
    expect(place('gone')).toBeUndefined()
    expect(place('__proto__')).toBeUndefined()
  })
})

describe('the key a removal clears', () => {
  const source = { environmentId: HOST, workspaces: () => rows }
  it("is the workspace's own where it lives here alone: a repo of this host, a job this host is home to", () => {
    expect(soleKeyOf(source, 'solo')).toBe(`code:${HOST}:solo`)
    expect(soleKeyOf(source, 'linked')).toBe(`code:${HOST}:linked`)
    expect(soleKeyOf(source, 'job')).toBe('job:studio')
    expect(soleKeyOf(source, 'side')).toBe(`job:${HOST}:side`)
  })
  it('is none for a repo other computers hold copies of, a stand-in, and an unknown id', () => {
    expect(soleKeyOf(source, 'stamped')).toBeUndefined()
    expect(soleKeyOf(source, 'standin')).toBeUndefined()
    expect(soleKeyOf(source, 'gone')).toBeUndefined()
  })
})

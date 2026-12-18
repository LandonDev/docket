import { describe, expect, it } from 'vitest'
import type { KeyLink, KeyRow } from '@shared/workspaceKey'
import { placeKeyOf, workspaceKeysOf } from './workspaceKeys'

const HOST = 'env_box'
const rows: KeyRow[] = [
  { id: 'solo', createdAt: 1 },
  { id: 'stamped', linkId: 'l_site', createdAt: 2 },
  { id: 'linked', createdAt: 3 },
  { id: 'job', kind: 'work', sector: 'studio', createdAt: 4 }
]
const link = (id: string, sector: string, madeAt: number): KeyLink => ({ id, workHost: HOST, workWorkspaceId: sector, workSector: sector, codeHost: HOST, codeWorkspaceId: 'linked', madeAt })

describe('the key a host answers for one of its workspaces (away.get with workspaceId)', () => {
  let links: KeyLink[] = []
  const keys = workspaceKeysOf({ environmentId: HOST, workspaces: () => rows, links: () => links, projectWorkspace: () => null })

  it("is the workspace's own: a repo by this host and its id, a stamped repo by its stamp, a job by its sector", () => {
    links = []
    expect(placeKeyOf(keys, 'solo')).toBe(`code:${HOST}:solo`)
    expect(placeKeyOf(keys, 'stamped')).toBe('code:l_site')
    expect(placeKeyOf(keys, 'linked')).toBe(`code:${HOST}:linked`)
    expect(placeKeyOf(keys, 'job')).toBe('job:studio')
  })

  it("is the job's for a repo linked to one, the oldest link's of several, read again at each ask", () => {
    links = [link('b', 'later', 9), link('a', 'studio', 5)]
    expect(placeKeyOf(keys, 'linked')).toBe('job:studio')
    // exactly what a thread in that repo reads: the window sets the record the thread asks
    expect(placeKeyOf(keys, 'linked')).toBe(keys({ workspaceId: 'linked' }))
    links = [link('b', 'later', 9)]
    expect(placeKeyOf(keys, 'linked')).toBe('job:later')
    links = []
    expect(placeKeyOf(keys, 'linked')).toBe(`code:${HOST}:linked`)
  })

  it('is null for a row this host does not hold, and before the keys are wired: never a guess', () => {
    expect(placeKeyOf(keys, 'gone')).toBeNull()
    expect(placeKeyOf(keys, '__proto__')).toBeNull()
    expect(placeKeyOf(null, 'solo')).toBeNull()
  })
})

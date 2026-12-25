import { describe, expect, it } from 'vitest'
import { FETCH_EVERY_MS, type CheckoutsList } from '@shared/checkouts'
import type { ComputerKind } from '@shared/computerKind'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import { Checkouts, checkoutsList, GIVEN_PULL_REFUSAL, pickRefusal, readPick, type CheckoutsDeps } from './checkouts'

const project = (over: Partial<ProjectMeta>): ProjectMeta =>
  ({ id: 'x', workspaceId: 'w1', name: 'temp-code', mode: 'local', branch: 'master', cwd: '/work/temp-code', archived: false, createdAt: 1, linkId: 'p1', ...over }) as ProjectMeta
const workspace = (over: Partial<WorkspaceMeta> = {}): WorkspaceMeta =>
  ({ id: 'w1', path: '/work/temp-code', linkId: 'ws1', githubRepo: 'LandonDev/docket', ...over }) as WorkspaceMeta

function make(over: Partial<CheckoutsDeps> = {}) {
  let now = 1_000_000
  let kind: ComputerKind | null = null
  let signedIn = true
  const fetched: string[] = []
  const pulled: string[] = []
  let behind = 2
  let moved = 0
  let list: CheckoutsList | null = { projects: [], picks: {} }
  const checkouts = new Checkouts({
    environmentId: 'mac',
    kind: () => kind,
    listProjects: () => [project({}), project({ id: 'y', linkId: 'p2', name: 'aliax', cwd: '/work/aliax' }), project({ id: 'z', linkId: null, cwd: '/work/loose' })],
    signedIn: async () => signedIn,
    read: async (cwd) => {
      if (cwd === '/work/aliax') throw new Error('Not a git repository')
      return { branch: 'master', ahead: 0, behind, uncommitted: 1 }
    },
    fetchKey: async (cwd) => cwd,
    fetch: async (cwd) => void fetched.push(cwd),
    pull: async (cwd) => {
      pulled.push(cwd)
      behind = 0
    },
    list: async () => list,
    moved: () => void moved++,
    now: () => now,
    exists: () => false,
    ...over
  })
  return {
    checkouts,
    fetched,
    pulled,
    moved: () => moved,
    later: (ms: number) => (now += ms),
    setKind: (k: ComputerKind | null) => (kind = k),
    signOut: () => (signedIn = false),
    setList: (l: CheckoutsList | null) => (list = l)
  }
}

describe('Checkouts', () => {
  it('says a linked folder that is no checkout is not a git project, and never a failed fetch', async () => {
    // CosmicClient: a plain folder holding several repos, linked on every computer
    const t = make({ exists: (cwd) => cwd === '/work/aliax', fetch: async (cwd) => {
      if (cwd === '/work/aliax') throw new Error('Not a git repository')
    } })
    await t.checkouts.round()
    expect(t.checkouts.snapshot()?.rows.find((r) => r.project === 'p2')).toEqual({ project: 'p2', name: 'aliax', branch: null, ahead: null, behind: null, uncommitted: 0, fetchedAt: null, notGit: true })
    expect(t.checkouts.records()[0]).toMatchObject({ state: 'in-step', detail: null })
  })

  it('still says a checkout whose fetch failed', async () => {
    const t = make({ fetch: async (cwd) => {
      if (cwd === '/work/temp-code') throw new Error('could not read Username')
    } })
    await t.checkouts.round()
    expect(t.checkouts.records()[0]).toMatchObject({ state: 'failed', detail: 'Could not fetch temp-code: could not read Username' })
  })

  it('says it is syncing as Sync now starts, and has no timer of its own past the first round', async () => {
    const t = make()
    await t.checkouts.syncNow()
    expect(t.moved()).toBe(2)
    const set = setInterval
    let timers = 0
    globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => (timers++, set(...args))) as typeof setInterval
    try {
      t.checkouts.start(60_000)
      t.checkouts.stop()
    } finally {
      globalThis.setInterval = set
    }
    expect(timers).toBe(0)
  })

  it('reads each linked checkout into the facts, fetching once a 30 minutes, and tells the facts each round', async () => {
    const t = make()
    expect(t.checkouts.snapshot()).toBeNull()
    await t.checkouts.round()
    expect(t.fetched).toEqual(['/work/temp-code', '/work/aliax'])
    expect(t.checkouts.snapshot()).toEqual({
      at: 1_000_000,
      rows: [{ project: 'p1', name: 'temp-code', branch: 'master', ahead: 0, behind: 2, uncommitted: 1, fetchedAt: 1_000_000 }]
    })
    // A round on the slow read tells the facts once, at its end, so the part moves only by what it found.
    expect(t.moved()).toBe(1)
    t.later(FETCH_EVERY_MS - 1)
    await t.checkouts.round()
    expect(t.fetched).toHaveLength(2)
    t.later(1)
    await t.checkouts.round()
    expect(t.fetched).toHaveLength(4)
  })

  it('fetches every checkout on Sync now, and none without a GitHub sign-in', async () => {
    const t = make()
    await t.checkouts.round()
    await t.checkouts.syncNow()
    expect(t.fetched).toHaveLength(4)
    t.signOut()
    await t.checkouts.syncNow()
    expect(t.fetched).toHaveLength(4)
    expect(t.checkouts.snapshot()?.rows[0].fetchedAt).toBe(1_000_000)
  })

  it('keeps a record: behind while a checkout is behind or a picked project is not here, else in step', async () => {
    const t = make()
    t.setList({ projects: [{ projectLinkId: 'p1' }, { projectLinkId: 'p3' }] as CheckoutsList['projects'], picks: {} })
    await t.checkouts.round()
    expect(t.checkouts.records()).toEqual([
      { kind: 'checkouts', host: 'mac', state: 'behind', at: 1_000_000, tried: 1_000_000, pending: 2, detail: null }
    ])
    t.setList({ projects: [{ projectLinkId: 'p1' }, { projectLinkId: 'p3' }] as CheckoutsList['projects'], picks: { mac: ['p1'] } })
    await t.checkouts.pull('p1', false)
    expect(t.pulled).toEqual(['/work/temp-code'])
    expect(t.checkouts.records()[0]).toMatchObject({ state: 'in-step', pending: null })
  })

  it('says a failed fetch on the record', async () => {
    const t = make({ fetch: async () => Promise.reject(new Error('Could not resolve host: github.com\nmore')) })
    await t.checkouts.round()
    expect(t.checkouts.records()[0]).toMatchObject({ state: 'failed', at: null, detail: expect.stringContaining('temp-code: Could not resolve host: github.com') })
  })

  it('keeps none on a given or managed computer, and refuses a Pull from afar there', async () => {
    const t = make()
    t.setKind('given')
    await t.checkouts.round()
    expect(t.fetched).toEqual([])
    expect(t.checkouts.snapshot()).toBeNull()
    expect(t.checkouts.records()[0].state).toBe('off')
    await expect(t.checkouts.pull('p1', true)).rejects.toThrow(GIVEN_PULL_REFUSAL)
  })

  it('refuses a Pull of a project with no checkout here', async () => {
    const t = make()
    await expect(t.checkouts.pull('p9', false)).rejects.toThrow('No checkout of that project')
  })
})

describe('Checkouts that share a repository', () => {
  // a and b are worktrees of one repository, c is a worktree of it on another remote, d a plain folder, e unreadable
  const KEYS: Record<string, string | null> = { '/a': 'repo origin', '/b': 'repo origin', '/c': 'repo fork', '/d': null }
  const shared = (cwds: string[], over: Partial<CheckoutsDeps> = {}) => {
    const keysRead: string[] = []
    const t = make({
      listProjects: () => cwds.map((cwd) => project({ id: cwd, linkId: cwd, name: cwd.slice(1), cwd })),
      fetchKey: async (cwd) => {
        keysRead.push(cwd)
        if (!(cwd in KEYS)) throw new Error('unreadable')
        return KEYS[cwd]
      },
      read: async (cwd) => {
        if (cwd === '/d') throw new Error('Not a git repository')
        return { branch: 'master', ahead: 0, behind: 0, uncommitted: 0 }
      },
      exists: () => true,
      ...over
    })
    const times = () => Object.fromEntries(t.checkouts.snapshot()!.rows.map((r) => [r.project, r.fetchedAt]))
    return { ...t, keysRead, times }
  }

  it('fetches it once a round and once a Sync now, reads every checkout, and gives each the fetch time', async () => {
    const t = shared(['/a', '/b'])
    await t.checkouts.round()
    expect(t.fetched).toEqual(['/a'])
    expect(t.times()).toEqual({ '/a': 1_000_000, '/b': 1_000_000 })
    t.later(5)
    await t.checkouts.syncNow()
    expect(t.fetched).toEqual(['/a', '/a'])
    expect(t.times()).toEqual({ '/a': 1_000_005, '/b': 1_000_005 })
  })

  it('fetches once for each remote', async () => {
    const t = shared(['/a', '/b', '/c'])
    await t.checkouts.syncNow()
    expect(t.fetched).toEqual(['/a', '/c'])
  })

  it('tries a failing fetch once and names it on every project it serves, and on no other', async () => {
    const tried: string[] = []
    const t = shared(['/a', '/b', '/c'], {
      fetch: async (cwd) => {
        tried.push(cwd)
        if (KEYS[cwd] === 'repo origin') throw new Error('no route\nmore')
      }
    })
    await t.checkouts.syncNow()
    expect(tried).toEqual(['/a', '/c'])
    expect(t.checkouts.records()[0]).toMatchObject({ state: 'failed', detail: 'Could not fetch a: no route; b: no route' })
    expect(t.times()).toEqual({ '/a': null, '/b': null, '/c': 1_000_000 })
  })

  it('fetches one whose key cannot be read alone, and a plain folder still says it is no git project', async () => {
    const tried: string[] = []
    const t = shared(['/a', '/d', '/e', '/f'], {
      fetch: async (cwd) => {
        tried.push(cwd)
        if (cwd === '/d') throw new Error('Not a git repository')
      }
    })
    await t.checkouts.round()
    expect(tried).toEqual(['/a', '/d', '/e', '/f'])
    expect(t.checkouts.snapshot()!.rows.find((r) => r.project === '/d')).toMatchObject({ notGit: true, fetchedAt: null })
    expect(t.checkouts.records()[0]).toMatchObject({ state: 'in-step', detail: null })
    // The folder is due again each round; nothing else is, so no other key is read.
    t.keysRead.length = 0
    await t.checkouts.round()
    expect(t.keysRead).toEqual(['/d'])
  })

  it('counts a Pull as a fetch for every checkout it serves', async () => {
    const t = shared(['/a', '/b', '/c'])
    await t.checkouts.round()
    t.later(FETCH_EVERY_MS)
    await t.checkouts.pull('/b', false)
    expect(t.pulled).toEqual(['/b'])
    // Only the other remote was still due.
    expect(t.fetched).toEqual(['/a', '/c', '/c'])
    const at = 1_000_000 + FETCH_EVERY_MS
    expect(t.times()).toEqual({ '/a': at, '/b': at, '/c': at })
  })

  it('brings in a checkout that was not due, before any is read', async () => {
    const cwds = ['/a']
    const order: string[] = []
    const t = shared(cwds, {
      fetch: async (cwd) => void order.push(`fetch ${cwd}`),
      read: async (cwd) => {
        order.push(`read ${cwd}`)
        return { branch: 'master', ahead: 0, behind: 0, uncommitted: 0 }
      }
    })
    await t.checkouts.round()
    cwds.push('/b')
    order.length = 0
    t.later(5)
    await t.checkouts.round()
    expect(order).toEqual(['fetch /b', 'read /a', 'read /b'])
    expect(t.times()).toEqual({ '/a': 1_000_005, '/b': 1_000_005 })
  })
})

describe('checkoutsList', () => {
  it('lists each linked project once, its oldest copy, with what a clone elsewhere needs', () => {
    const list = checkoutsList({
      projects: [
        project({ id: 'b', createdAt: 5, cwd: '/work/temp-code/.wt' }),
        project({ id: 'a', createdAt: 2 }),
        project({ id: 'c', linkId: 'p2', name: 'aliax', archived: true }),
        project({ id: 'd', linkId: 'p4', workspaceId: 'w2', name: 'loose' })
      ],
      workspaces: [workspace(), workspace({ id: 'w2', linkId: null })],
      workRoot: '/work',
      picks: { mac: ['p1'] }
    })
    expect(list).toEqual({
      projects: [
        {
          projectLinkId: 'p1',
          workspaceLinkId: 'ws1',
          name: 'temp-code',
          branch: 'master',
          mode: 'local',
          callerWorkspacePath: '/work/temp-code',
          callerProjectCwd: '/work/temp-code',
          callerWorkRoot: '/work',
          workspaceGithubRepo: 'LandonDev/docket'
        }
      ],
      picks: { mac: ['p1'] }
    })
  })

  it('marks a project whose folder is no git checkout, which no computer can clone', () => {
    const list = checkoutsList({ projects: [project({ name: 'CosmicClient' })], workspaces: [workspace({ git: false, githubRepo: null })], workRoot: '/work', picks: {} })
    expect(list.projects[0]).toMatchObject({ name: 'CosmicClient', notGit: true })
    expect(list.projects[0]).not.toHaveProperty('workspaceGithubRepo')
  })
})

describe('the pick on the box', () => {
  it('reads a kept pick, and anything else as the default', () => {
    expect(readPick('["p1","p2"]')).toEqual(['p1', 'p2'])
    expect(readPick(null)).toBeNull()
    expect(readPick('{"p1":1}')).toBeNull()
    expect(readPick('not json')).toBeNull()
  })

  it('is a row of the sync policy: the giver any computer, own its own kind, a given or managed one fixed', () => {
    expect(pickRefusal(null, 'own')).toBeNull()
    expect(pickRefusal('giver', 'own')).toBeNull()
    expect(pickRefusal('giver', 'box')).toBeNull()
    expect(pickRefusal('own', 'own')).toBeNull()
    expect(pickRefusal('own', 'giver')).toMatch(/^forbidden/)
    expect(pickRefusal('own', 'box')).toMatch(/^forbidden/)
    expect(pickRefusal('admin', 'own')).toMatch(/^forbidden/)
    expect(pickRefusal('thread', 'own')).toMatch(/^forbidden/)
    expect(pickRefusal('giver', 'given')).toMatch(/keeps no checkouts/)
    expect(pickRefusal('giver', 'managed')).toMatch(/keeps no checkouts/)
    expect(pickRefusal(null, 'admin')).toMatch(/keeps no checkouts/)
    expect(pickRefusal('giver', null)).toMatch(/does not know/)
  })
})

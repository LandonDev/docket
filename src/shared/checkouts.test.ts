import { describe, expect, it } from 'vitest'
import { checkoutLines, checkoutsStatus, checkoutWords, cloneBlock, cloneBlockWords, keepsCheckouts, pickedFor, pullable, verbWords, withPick } from './checkouts'

const row = (over = {}) => ({ project: 'p1', name: 'a', branch: 'main', ahead: 0, behind: 0, uncommitted: 0, fetchedAt: 1, ...over })
const base = { host: 'mac', on: true, running: false, rows: [row()], picked: ['p1'], at: 5, tried: 5, error: null }

describe('pickedFor', () => {
  const projects = [{ projectLinkId: 'p1' }, { projectLinkId: 'p2' }]
  it('is every linked project by default, his pick when he made one, none on a given or managed computer', () => {
    expect(pickedFor('own', null, projects)).toEqual(['p1', 'p2'])
    expect(pickedFor(null, undefined, projects)).toEqual(['p1', 'p2'])
    expect(pickedFor('giver', ['p2', 'gone'], projects)).toEqual(['p2'])
    expect(pickedFor('given', ['p1'], projects)).toEqual([])
    expect(pickedFor('managed', null, projects)).toEqual([])
  })
  it('keeps checkouts on the giver, own computers and the box', () => {
    expect(['giver', 'own', 'box', null].every((k) => keepsCheckouts(k as 'own'))).toBe(true)
    expect(keepsCheckouts('given') || keepsCheckouts('managed')).toBe(false)
  })
})

describe('checkoutsStatus', () => {
  it('is off, syncing, failed, behind or in step', () => {
    expect(checkoutsStatus({ ...base, on: false }).state).toBe('off')
    expect(checkoutsStatus({ ...base, running: true }).state).toBe('syncing')
    expect(checkoutsStatus({ ...base, error: 'Could not fetch a' })).toMatchObject({ state: 'failed', detail: 'Could not fetch a' })
    expect(checkoutsStatus(base)).toMatchObject({ kind: 'checkouts', state: 'in-step', pending: null })
    expect(checkoutsStatus({ ...base, at: null }).state).toBe('behind')
  })
  it('counts a picked project not here and a checkout behind; an unpicked one does not count', () => {
    expect(checkoutsStatus({ ...base, picked: ['p1', 'p2'] })).toMatchObject({ state: 'behind', pending: 1 })
    expect(checkoutsStatus({ ...base, rows: [row({ behind: 3 })] })).toMatchObject({ state: 'behind', pending: 1 })
    expect(checkoutsStatus({ ...base, rows: [row({ behind: 3 })], picked: [] }).state).toBe('in-step')
    expect(checkoutsStatus({ ...base, rows: [row({ behind: 3 })], picked: null })).toMatchObject({ state: 'behind', pending: 1 })
  })
})

describe('checkoutWords and pullable', () => {
  it('says a checkout in his words', () => {
    expect(checkoutWords(null)).toBe('Not here')
    expect(checkoutWords(row())).toBe('main, in step')
    expect(checkoutWords(row({ behind: null, ahead: null }))).toBe('main, no upstream')
    expect(checkoutWords(row({ behind: 3, ahead: 1, uncommitted: 2 }))).toBe('main, 3 behind, 1 ahead, 2 uncommitted')
    expect(checkoutWords(row({ branch: null }))).toBe('Detached, in step')
  })
  it('pulls only a checkout behind with nothing of its own on top', () => {
    expect(pullable(row({ behind: 2 }))).toBe(true)
    expect(pullable(row({ behind: 2, ahead: 1 }))).toBe(false)
    expect(pullable(row())).toBe(false)
    expect(pullable(row({ behind: null }))).toBe(false)
  })
})

describe('what keeps Clone from making a project', () => {
  it('is no git checkout first, then no GitHub repo on record; a repo clones', () => {
    expect(cloneBlock({ notGit: true })).toBe('not-git')
    expect(cloneBlock({})).toBe('no-repo')
    expect(cloneBlock({ workspaceGithubRepo: ' ' })).toBe('no-repo')
    expect(cloneBlock({ workspaceGithubRepo: 'LandonDev/SchedUni' })).toBeNull()
    expect(checkoutWords(null, 'no-repo')).toBe('Not here, no GitHub repo on record')
    expect(checkoutWords(null, 'not-git')).toBe('Not here, not a git project')
  })

  it('groups the reasons by name, at most four names a reason', () => {
    expect(cloneBlockWords([])).toBe('')
    expect(cloneBlockWords([{ name: 'CosmicClient', why: 'not-git' }, { name: 'SchedUni', why: 'no-repo' }])).toBe('No GitHub repo on record: SchedUni. Not a git project: CosmicClient')
    expect(cloneBlockWords(['a', 'b', 'c', 'd', 'e'].map((name) => ({ name, why: 'no-repo' as const })))).toBe('No GitHub repo on record: a, b, c, 2 more')
  })
})

describe('checkoutLines, withPick and verbWords', () => {
  const p = (id: string, name = id) => ({ projectLinkId: id, name, workspaceGithubRepo: `LandonDev/${name}` }) as import('./checkouts').CheckoutProject
  const list = { projects: [p('p1', 'temp-code'), p('p2', 'aliax'), p('p3', 'lifeos')], picks: { mac: ['p1', 'p2'] } }
  it('marks each project kept or not, with its checkout, and what Clone and Pull take', () => {
    const fact = { rows: [row({ project: 'p1', behind: 2 }), row({ project: 'p3', behind: 1 })] }
    const view = checkoutLines(list, 'mac', 'own', fact)
    expect(view.lines.map((l) => [l.project.projectLinkId, l.kept, l.row?.behind ?? null])).toEqual([
      ['p1', true, 2],
      ['p2', true, null],
      ['p3', false, 1]
    ])
    expect(view.clone.map((c) => c.projectLinkId)).toEqual(['p2'])
    expect(view.pull.map((r) => r.project)).toEqual(['p1'])
    expect(checkoutLines(list, 'pc', 'given', fact).clone).toEqual([])
    // a project with no repo to clone from is said on its line, never taken by Clone
    expect(checkoutLines({ ...list, projects: [...list.projects, { projectLinkId: 'p4', name: 'SchedUni' } as import('./checkouts').CheckoutProject], picks: { mac: ['p2', 'p4'] } }, 'mac', 'own', fact).clone.map((c) => c.projectLinkId)).toEqual(['p2'])
  })
  it('turns one project on or off from the pick, or from every project when there is none', () => {
    expect(withPick(list, 'mac', 'p3', true)).toEqual(['p1', 'p2', 'p3'])
    expect(withPick(list, 'mac', 'p1', false)).toEqual(['p2'])
    expect(withPick(list, 'box', 'p2', false)).toEqual(['p1', 'p3'])
  })
  it('names one project and counts more', () => {
    expect(verbWords('Clone', ['temp-code'])).toBe('Clone temp-code')
    expect(verbWords('Pull', ['a', 'b'])).toBe('Pull 2 projects')
  })
})

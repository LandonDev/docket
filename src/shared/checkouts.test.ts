import { describe, expect, it } from 'vitest'
import { checkoutLines, checkoutsStatus, checkoutWords, keepsCheckouts, pickedFor, pullable, verbWords, withPick } from './checkouts'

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

describe('checkoutLines, withPick and verbWords', () => {
  const p = (id: string, name = id) => ({ projectLinkId: id, name }) as import('./checkouts').CheckoutProject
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

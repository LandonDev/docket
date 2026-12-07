import { describe, expect, it } from 'vitest'
import type { SearchReach } from '@shared/work/search'
import type { Caller, WorkCtx } from '../modules'
import type { SearchAsk } from '../search/source'
import { meet } from '.'
import { meetSearch } from './search'

/* Polls and booking pages in Work search: his titles, each job's own, a thread narrowed to its job. */

const lists: Record<string, unknown> = {
  purdue: {
    polls: [
      { _id: 'p1', title: 'Spring LAN planning', state: 'open', updatedAt: 30, publicId: 'AbCd' },
      { _id: 'p2', title: 'Budget review', state: 'picked', updatedAt: 40 }
    ],
    pages: [{ _id: 'g1', title: 'Office hours', slug: 'planning-chat', state: 'live', updatedAt: 20 }]
  },
  cosmic: { polls: [{ _id: 'p9', title: 'Cosmic planning', state: 'draft', updatedAt: 50 }], pages: [] }
}

function rig(scope: { workspaceId: string | null } | null = null) {
  const asked: string[] = []
  const ctx = {
    lifeos: { owner: () => ({ query: async (fn: string, a: { sector: string }) => (asked.push(`${fn}:${a.sector}`), lists[a.sector] ?? null) }) },
    scopeOf: () => scope
  } as unknown as WorkCtx
  return { ctx, asked }
}

const reach: SearchReach = {
  workspaces: [
    { id: 'ws-purdue', sector: 'purdue', name: 'Purdue' },
    { id: 'ws-purdue-2', sector: 'purdue', name: 'Purdue too' },
    { id: 'ws-cosmic', sector: 'cosmic', name: 'Cosmic' },
    { id: 'ws-free', sector: null, name: 'Free' }
  ],
  chats: true,
  sessionId: null
}
const ask = (text: string, by: Caller = { kind: 'local', caps: [] }, r: SearchReach = reach): SearchAsk => ({ text, reach: r, limit: 4, by, signal: new AbortController().signal })

describe('meet in Work search', () => {
  it("finds polls and pages by title (and a page by its address), newest first, each in its job, opening Scheduling on the row", async () => {
    const { ctx, asked } = rig()
    const hits = await meetSearch.search(ask('planning'), ctx)
    expect(hits.map((h) => [h.key, h.workspaceId, h.detail])).toEqual([
      ['meet:poll:p9', 'ws-cosmic', 'Poll, draft'],
      ['meet:poll:p1', 'ws-purdue', 'Poll, open'],
      ['meet:page:g1', 'ws-purdue', 'Booking page, live']
    ])
    expect(hits[1]?.open).toEqual({ to: 'view', view: 'scheduling', with: { at: 'poll:p1' } })
    expect(hits[2]?.open).toEqual({ to: 'view', view: 'scheduling', with: { at: 'page:g1' } })
    // One ask a sector, none for a job linked to no sector.
    expect(asked).toEqual(['meet:list:purdue', 'meet:list:cosmic'])
  })

  it("asks only the sectors in reach", async () => {
    const { ctx, asked } = rig()
    const hits = await meetSearch.search(ask('planning', undefined, { ...reach, workspaces: [reach.workspaces[0]!] }), ctx)
    expect(hits.every((h) => h.workspaceId === 'ws-purdue')).toBe(true)
    expect(asked).toEqual(['meet:list:purdue'])
  })

  it("narrows a thread to its own job", async () => {
    const { ctx, asked } = rig({ workspaceId: 'ws-cosmic' })
    const hits = await meetSearch.search(ask('planning', { kind: 'model', caps: [], sessionId: 't1' }), ctx)
    expect(hits.map((h) => h.key)).toEqual(['meet:poll:p9'])
    expect(asked).toEqual(['meet:list:cosmic'])
  })

  it('says there are more with one hit past the limit, and is registered on the meet module', async () => {
    const { ctx } = rig()
    expect(await meetSearch.search({ ...ask(''), limit: 1 }, ctx)).toHaveLength(2)
    expect(meet.search).toContain(meetSearch)
    expect(meetSearch.lifeos).toBe(true)
  })
})

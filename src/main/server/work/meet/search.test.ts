import { describe, expect, it } from 'vitest'
import type { SearchReach } from '@shared/work/search'
import type { Caller, WorkCtx } from '../modules'
import type { SearchAsk } from '../search/source'
import { meet } from '.'
import { meetChipWords, meetMentions, meetSearch } from './search'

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

describe('meet in the composer\'s @', () => {
  const mentionRig = (polls: unknown[], pages: unknown[] = []) => {
    const asked: string[] = []
    const db = { prepare: () => ({ get: () => undefined }) }
    const ctx = { db, lifeos: { owner: () => ({ query: async (fn: string, a: { sector: string }) => (asked.push(`${fn}:${a.sector}`), { polls, pages }) }) } } as unknown as WorkCtx
    return { ctx, asked }
  }
  const job = { work: true, workspaceId: 'ws-purdue', sectors: ['purdue'] as const, sessionId: 't1' }

  it("offers his job's polls and pages by title or address, drafts too, newest first, as chips naming the row", async () => {
    const { ctx, asked } = mentionRig(
      [
        { _id: 'p1', title: 'Spring planning', state: 'open', updatedAt: 30, publicId: 'AbCdEfGh01234567' },
        { _id: 'p2', title: 'Planning draft', state: 'draft', updatedAt: 40 }
      ],
      [{ _id: 'g1', title: 'Office hours', slug: 'planning-chat', state: 'live', updatedAt: 20 }]
    )
    const hits = await meetMentions.search('planning', job, ctx)
    expect(asked).toEqual(['meet:list:purdue'])
    expect(hits.map((h) => [h.chip.ref, h.chip.label, h.detail])).toEqual([
      [{ at: 'work', pillar: 'meet', id: 'poll:p2' }, 'Planning draft', 'Poll, draft'],
      [{ at: 'work', pillar: 'meet', id: 'poll:p1' }, 'Spring planning', 'Poll, open'],
      [{ at: 'work', pillar: 'meet', id: 'page:g1' }, 'Office hours', 'Booking page, live']
    ])
    expect(hits.every((h) => h.chip.kind === 'meet')).toBe(true)
  })

  it('offers nothing to a Work Chat, a code thread, or a job linked to no sector', async () => {
    const { ctx, asked } = mentionRig([{ _id: 'p1', title: 'Spring planning', state: 'open' }])
    expect(await meetMentions.search('spring', { ...job, workspaceId: null, sectors: 'all' }, ctx)).toEqual([])
    expect(await meetMentions.search('spring', { ...job, work: false }, ctx)).toEqual([])
    expect(await meetMentions.search('spring', { ...job, sectors: [] }, ctx)).toEqual([])
    expect(asked).toEqual([])
    expect(meetMentions.lifeos).toBe(true)
    expect(meet.mentions).toContain(meetMentions)
  })

  it('keeps to MENTION_PER_KIND rows', async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ _id: `p${i}`, title: `Planning ${i}`, state: 'open', updatedAt: i }))
    const { ctx } = mentionRig(many)
    expect(await meetMentions.search('planning', job, ctx)).toHaveLength(5)
  })

  it("says a published poll's and page's address and its tool, and no address for a draft", () => {
    const origin = 'https://meet.landonhale.com'
    expect(meetChipWords(origin, 'poll', { _id: 'p1', title: 'Spring planning', state: 'open', publicId: 'AbCd' })).toBe(
      'The poll “Spring planning”, open.\nIts public address: https://meet.landonhale.com/p/AbCd\nRead it with meet_report, poll p1.'
    )
    expect(meetChipWords(origin, 'page', { _id: 'g1', title: 'Office hours', state: 'paused', slug: 'office' })).toBe(
      'The booking page “Office hours”, paused.\nIts public address: https://meet.landonhale.com/b/office\nRead it with meet_bookings, page g1.'
    )
    for (const draft of [meetChipWords(origin, 'poll', { _id: 'p2', title: 'Draft', state: 'draft', publicId: 'Kept' }), meetChipWords(origin, 'page', { _id: 'g2', title: 'Draft', state: 'draft', slug: 'soon' })]) {
      expect(draft).toContain('It is not published, so it has no public address yet.')
      expect(draft).not.toContain('https://')
    }
  })
})


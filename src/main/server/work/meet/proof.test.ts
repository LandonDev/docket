import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { PROOF_TITLE, proofMake, proofRemove } from './proof'

/* The public proof's own rows: two drafts of dummy words with their Preview addresses, and nothing else removed. */

function rig(answers: Record<string, unknown | ((a: Record<string, unknown>) => unknown)>) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE workspaces (id TEXT PRIMARY KEY, kind TEXT, sector TEXT, created_at INTEGER); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)')
  db.prepare('INSERT INTO workspaces (id, kind, sector, created_at) VALUES (?, ?, ?, ?)').run('ws_life', 'work', 'life', 1)
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const one = async (fn: string, args: Record<string, unknown> = {}) => {
    calls.push({ fn, args })
    const a = answers[fn]
    if (a instanceof Error) throw a
    return typeof a === 'function' ? (a as (x: Record<string, unknown>) => unknown)(args) : a
  }
  const ctx = { db, lifeos: { owner: () => ({ query: one, mutation: one }) }, clock: { lifeos: () => 'America/Chicago', desktop: () => null, host: 'America/New_York' } } as never
  return { ctx, calls }
}

const LIFEOS = {
  'meet:savePoll': { id: 'p1', rev: 1 },
  'meet:hours': { rules: { before: 0, after: 0 } },
  'meet:savePage': { id: 'g1', rev: 1 },
  'meet:poll': { _id: 'p1', sector: 'life', title: `${PROOF_TITLE} poll`, state: 'draft' },
  'meet:page': { _id: 'g1', sector: 'life', title: `${PROOF_TITLE} page`, state: 'draft', slug: 'tempcode-proof-1' },
  'meet:preview': (a: { kind?: string; publicId?: string }) => ({ path: a.kind === 'poll' ? `/p/${a.publicId}` : '/b/tempcode-proof-1', expiresAt: 9 }),
  'meet:removePoll': { ok: true },
  'meet:removePage': { ok: true }
}

describe('work.meet.proof', () => {
  it('makes one draft poll and one draft page of dummy words in the job, publishes neither, and answers their Preview addresses', async () => {
    const r = rig(LIFEOS)
    const made = await proofMake(r.ctx, 'ws_life', Date.UTC(2027, 0, 4, 18))
    expect(made.poll?.id).toBe('p1')
    expect(made.page?.id).toBe('g1')
    expect(made.poll?.url).toMatch(/^https:\/\/meet\.landonhale\.com\/p\/[A-Za-z0-9_-]{16}#t=[A-Za-z0-9_-]{43}$/)
    expect(made.page?.url).toMatch(/^https:\/\/meet\.landonhale\.com\/b\/tempcode-proof-1#t=[A-Za-z0-9_-]{43}$/)
    const poll = r.calls.find((c) => c.fn === 'meet:savePoll')!.args as { sector: string; poll: { title: string; dates: string[]; zone: string; onlyFree: boolean; invitees: unknown[]; target: unknown } }
    expect(poll.sector).toBe('life')
    expect(poll.poll).toMatchObject({ title: `${PROOF_TITLE} poll`, dates: ['2027-01-05', '2027-01-06', '2027-01-07'], zone: 'America/Chicago', onlyFree: false, invitees: [], target: null })
    const page = r.calls.find((c) => c.fn === 'meet:savePage')!.args as { page: { title: string; slug: string; target: unknown } }
    expect(page.page.title).toBe(`${PROOF_TITLE} page`)
    expect(page.page.slug).toMatch(/^tempcode-proof-[0-9a-f]{8}$/)
    expect(page.page.target).toBeNull()
    expect(r.calls.some((c) => c.fn === 'meet:publish')).toBe(false)
  })

  it('leaves nothing half made when LifeOS refuses the page', async () => {
    const r = rig({ ...LIFEOS, 'meet:savePage': { ok: false, code: 'slug-taken' } })
    await expect(proofMake(r.ctx, 'ws_life')).rejects.toThrow('did not take the proof page')
    expect(r.calls.filter((c) => c.fn === 'meet:removePoll').map((c) => c.args)).toEqual([{ id: 'p1' }])
  })

  it('removes its own drafts, and refuses a row a proof did not make', async () => {
    const r = rig(LIFEOS)
    await proofRemove(r.ctx, { workspaceId: 'ws_life', poll: 'p1', page: 'g1' })
    expect(r.calls.filter((c) => c.fn.startsWith('meet:remove')).map((c) => c.fn)).toEqual(['meet:removePoll', 'meet:removePage'])
    for (const row of [
      { ...LIFEOS['meet:poll'], title: 'Spring planning' },
      { ...LIFEOS['meet:poll'], state: 'open' },
      { ...LIFEOS['meet:poll'], sector: 'purdue' }
    ]) {
      const other = rig({ ...LIFEOS, 'meet:poll': row })
      await expect(proofRemove(other.ctx, { workspaceId: 'ws_life', poll: 'p1' })).rejects.toThrow()
      expect(other.calls.some((c) => c.fn === 'meet:removePoll')).toBe(false)
    }
  })
})

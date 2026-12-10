import { describe, expect, it } from 'vitest'
import type { ClaimArgs, CrossHostCaller } from '@shared/contract-crosshost'
import type { SessionMeta } from '@shared/events'
import { BranchClaimer, CLAIM_STALE_MS, FleetClaims } from './claims'
import type { FleetPeer } from './threads'

const PEERS: FleetPeer[] = [
  { id: 'env_mac', name: 'Mac', kind: 'own', online: true },
  { id: 'env_mini', name: 'Mini', kind: 'own', online: true },
  { id: 'env_pc', name: 'Purdue PC', kind: 'managed', online: true },
  { id: 'env_lent', name: 'Lent', kind: 'given', online: true }
]

function box(now = { t: 1000 }): FleetClaims {
  const settings = new Map<string, string>()
  return new FleetClaims({
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) },
    hostName: (id) => PEERS.find((p) => p.id === id)?.name ?? (id === 'env_box' ? 'The box' : id),
    peers: () => PEERS,
    now: () => now.t
  })
}

const claim = (sessionId: string, branch = 'n2-fleet', linkId = 'pl_docket'): ClaimArgs => ({ op: 'claim', linkId, branch, sessionId, title: `thread ${sessionId}` })

describe('branch claims on the box', () => {
  it('gives a branch of a linked project to its first thread and names it to the next', () => {
    const c = box()
    expect(c.serve(claim('a'), 'env_mac', 'env_box')).toEqual({ ok: true })
    expect(c.serve(claim('b'), 'env_mini', 'env_box')).toEqual({ ok: false, holder: { host: 'env_mac', hostName: 'Mac', threadId: 'env_mac:a', title: 'thread a' } })
    // The holder claiming again keeps it; another project or another branch is free.
    expect(c.serve(claim('a'), 'env_mac', 'env_box')).toEqual({ ok: true })
    expect(c.serve(claim('b', 'n2-fleet', 'pl_other'), 'env_mini', 'env_box')).toEqual({ ok: true })
    expect(c.serve(claim('b', 'n2-other'), 'env_mini', 'env_box')).toEqual({ ok: true })
  })

  it('frees a branch when its thread releases it, or every branch the thread holds', () => {
    const c = box()
    c.serve(claim('a'), 'env_mac', 'env_box')
    c.serve(claim('a', 'second'), 'env_mac', 'env_box')
    c.serve({ op: 'release', sessionId: 'a', branch: 'n2-fleet' }, 'env_mac', 'env_box')
    expect(c.serve(claim('b'), 'env_mini', 'env_box')).toEqual({ ok: true })
    expect(c.serve(claim('b', 'second'), 'env_mini', 'env_box').ok).toBe(false)
    c.serve({ op: 'release', sessionId: 'a' }, 'env_mac', 'env_box')
    expect(c.serve(claim('b', 'second'), 'env_mini', 'env_box')).toEqual({ ok: true })
  })

  it("lets no other computer release a thread's claim", () => {
    const c = box()
    c.serve(claim('a'), 'env_mac', 'env_box')
    c.serve({ op: 'release', sessionId: 'a' }, 'env_mini', 'env_box')
    expect(c.serve(claim('b'), 'env_mini', 'env_box').ok).toBe(false)
  })

  it('lets a claim lapse after a week', () => {
    const now = { t: 1000 }
    const c = box(now)
    c.serve(claim('a'), 'env_mac', 'env_box')
    now.t += CLAIM_STALE_MS
    expect(c.serve(claim('b'), 'env_mini', 'env_box')).toEqual({ ok: true })
  })

  it.each(['env_pc', 'env_lent', 'env_unknown'])('refuses a claim from %s', (from) => {
    expect(() => box().serve(claim('a'), from, 'env_box')).toThrow(/^refused: /)
  })

  it("takes the box's own threads' claims", () => {
    const c = box()
    expect(c.serve(claim('a'), 'env_box', 'env_box')).toEqual({ ok: true })
    expect(c.serve(claim('b'), 'env_mac', 'env_box').ok).toBe(false)
  })
})

describe('a host claiming for its thread', () => {
  const session = (id: string): SessionMeta => ({ id, title: `thread ${id}`, permission: 'default', projectId: id === 'unlinked' ? 'p0' : 'p1' }) as unknown as SessionMeta

  function claimer(answer: Awaited<ReturnType<FleetClaims['serve']>> | Error) {
    const calls: [string, CrossHostCaller, ClaimArgs][] = []
    const whispers: [string, string][] = []
    const c = new BranchClaimer({
      environmentId: 'env_mac',
      session,
      linkIdOf: (s) => (s.projectId === 'p1' ? 'pl_docket' : null),
      local: () => null,
      box: () => 'env_box',
      call: async (env, caller, args) => {
        calls.push([env, caller, args])
        if (answer instanceof Error) throw answer
        return answer
      },
      whisper: (id, text) => whispers.push([id, text])
    })
    return { c, calls, whispers }
  }

  it('tells its thread who holds the branch, and takes another name', async () => {
    const { c, calls, whispers } = claimer({ ok: false, holder: { host: 'env_mini', hostName: 'Mini', threadId: 'env_mini:x', title: 'Fleet' } })
    await c.made('t1', 'n2-fleet')
    expect(calls[0][0]).toBe('env_box')
    expect(calls[0][2]).toEqual({ op: 'claim', linkId: 'pl_docket', branch: 'n2-fleet', sessionId: 't1', title: 'thread t1' })
    expect(whispers).toEqual([['t1', expect.stringContaining('Branch n2-fleet is already held by "Fleet" (env_mini:x) on Mini')]])
  })

  it('says nothing for a branch it holds, claims nothing outside a linked project, and survives a box out of reach', async () => {
    const held = claimer({ ok: true })
    await held.c.made('t1', 'n2-fleet')
    await held.c.made('unlinked', 'n2-fleet')
    expect(held.calls).toHaveLength(1)
    expect(held.whispers).toEqual([])
    const down = claimer(new Error('host offline'))
    await expect(down.c.made('t1', 'n2-fleet')).resolves.toBeUndefined()
    await down.c.freed('t1')
    expect(down.calls.map(([, , a]) => a.op)).toEqual(['claim', 'release'])
  })
})

import { describe, expect, it } from 'vitest'
import type { AgentEta } from '@shared/contract-eta'
import type { SessionMeta } from '@shared/events'
import { BoardDigests, type BoardPush } from './boardDigest'

/**
 * A board row carries its subagents' times (docs/agents/etas.md "Subagents"): the digest's `agents`, read off the
 * estimator when the row is, and pushed again when a subagent's time moves (the estimator names the thread above
 * it: eta/host.ts `touch`).
 */
const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, archived: false, createdAt: 1, status: 'running', title: `T ${id}`, projectId: 'p1', threadType: 'implementation', ...patch }) as SessionMeta

function world() {
  const sessions = new Map<string, SessionMeta>([
    ['m', meta('m', { isMaster: true })],
    ['a', meta('a', { masterId: 'm' })],
    ['kid', meta('kid', { parentId: 'a', threadType: undefined })]
  ])
  const times = new Map<string, Record<string, AgentEta>>()
  const digests = new BoardDigests({
    children: (masterId) => [...sessions.values()].filter((s) => s.masterId === masterId && !s.parentId),
    meta: (id) => sessions.get(id) ?? null,
    masterOf: (id) => sessions.get(id)?.masterId ?? null,
    todos: () => null,
    notesText: () => null,
    readTail: async () => [],
    watched: () => true,
    agentTimes: (m) => times.get(m.id) ?? null
  })
  digests.attach()
  const pushes: BoardPush[] = []
  digests.onPush((p) => pushes.push(p))
  return { sessions, digests, pushes, times }
}

describe("a board row's subagents' times", () => {
  it('says each timed subagent on its row, and nothing with none', () => {
    const w = world()
    expect(w.digests.digest(w.sessions.get('a')!).agents).toBeUndefined()
    const kid = { at: 9_000_000, asOf: 1_000_000, progress: { worked: 60_000, total: 600_000, rate: 1 } }
    w.times.set('a', { kid })
    expect(w.digests.digest(w.sessions.get('a')!).agents).toEqual({ kid })
  })

  it('sends the row again when a subagent time moved, by the thread above it', async () => {
    const w = world()
    // A board is open: its rows have been read once.
    await w.digests.board('m', () => ({}) as never)
    // The first board now returns before its child tail reads. Drain the stubbed reads.
    await new Promise<void>((resolve) => setImmediate(resolve))
    w.times.set('a', { kid: { at: 9_000_000, asOf: 1_000_000 } })
    // The estimator names the subagent and every thread above it: the subagent is no row, its thread is.
    w.digests.waitsMoved(['kid', 'a'])
    w.digests.flush()
    expect(w.pushes.map((p) => [p.sessionId, p.digest.agents?.kid.at])).toEqual([['a', 9_000_000]])
    w.times.set('a', { kid: { at: 9_600_000, asOf: 1_200_000 } })
    w.digests.waitsMoved(['kid', 'a'])
    w.digests.flush()
    expect(w.pushes.at(-1)!.digest.agents?.kid.at).toBe(9_600_000)
    // The same time again is no push.
    const sent = w.pushes.length
    w.digests.waitsMoved(['kid', 'a'])
    w.digests.flush()
    expect(w.pushes).toHaveLength(sent)
  })
})

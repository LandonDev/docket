import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { noLooks, type ThreadLooks } from '@shared/looks'
import { BoardDigests, type BoardPush } from './boardDigest'

/**
 * A prototype's row on its master's board (docs/agents/prototype-threads.md):
 * the digest carries its looks, and a look pinned or picked moves it.
 */
const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: `T ${id}`, projectId: 'p1', threadType: 'prototype', masterId: 'm', ...patch }) as SessionMeta

function world() {
  const sessions = new Map<string, SessionMeta>([
    ['m', meta('m', { isMaster: true, masterId: undefined, threadType: 'chat', status: 'watching' })],
    ['p', meta('p')],
    ['impl', meta('impl', { threadType: 'implementation' })]
  ])
  const docs = new Map<string, ThreadLooks>()
  const listeners = new Set<(sessionId: string) => void>()
  const digests = new BoardDigests({
    children: (masterId) => [...sessions.values()].filter((s) => s.masterId === masterId),
    meta: (id) => sessions.get(id) ?? null,
    masterOf: (id) => sessions.get(id)?.masterId ?? null,
    todos: () => null,
    notesText: () => null,
    readTail: async () => [],
    watched: () => true,
    looks: (id) => docs.get(id) ?? noLooks(id),
    onLooks: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    }
  })
  digests.attach()
  const pushes: BoardPush[] = []
  digests.onPush((p) => pushes.push(p))
  const set = (doc: ThreadLooks): void => {
    docs.set(doc.sessionId, doc)
    for (const l of listeners) l(doc.sessionId)
  }
  return { sessions, digests, pushes, set }
}

const look = (id: string, round = 1) => ({ id, round, title: `Look ${id}`, note: 'n', thumb: `/att/p/looks/${id}.thumb.png`, picture: `/att/p/looks/${id}.png`, at: 1 })

describe("a prototype's looks on its board row", () => {
  it('carries none before a look is pinned, and never for another type', () => {
    const w = world()
    expect(w.digests.digest(w.sessions.get('p')!).looks).toBeUndefined()
    w.set({ sessionId: 'impl', looks: [look('x')], picks: [] })
    expect(w.digests.digest(w.sessions.get('impl')!).looks).toBeUndefined()
  })

  it('carries the newest round as small pictures and says it is showing them once the thread has stopped', async () => {
    const w = world()
    w.set({ sessionId: 'p', looks: [look('a'), look('b'), look('c', 2), look('d', 2)], picks: [] })
    const idle = w.digests.digest(w.sessions.get('p')!)
    expect(idle.looks).toEqual({
      count: 2,
      round: 2,
      showing: true,
      thumbs: [
        { id: 'c', title: 'Look c', thumb: '/att/p/looks/c.thumb.png' },
        { id: 'd', title: 'Look d', thumb: '/att/p/looks/d.thumb.png' }
      ]
    })
    // Still building round 2: the pictures are there, the state is not yet "showing".
    expect(w.digests.digest({ ...w.sessions.get('p')!, status: 'running' }).looks).toMatchObject({ count: 2, showing: false })
  })

  it('a look pinned and a pick each push the row once', async () => {
    const w = world()
    await w.digests.board('m', () => ({}) as never)
    // The first board now returns before its child tail reads. Drain the stubbed reads.
    await new Promise<void>((resolve) => setImmediate(resolve))
    w.set({ sessionId: 'p', looks: [look('a')], picks: [] })
    await Promise.resolve()
    w.digests.flush()
    expect(w.pushes.map((p) => [p.sessionId, p.digest.looks?.count, p.digest.looks?.showing])).toEqual([['p', 1, true]])
    w.set({ sessionId: 'p', looks: [look('a')], picks: [{ lookId: 'a', threadId: 'built', at: 2 }] })
    await Promise.resolve()
    w.digests.flush()
    expect(w.pushes.at(-1)!.digest.looks).toMatchObject({ showing: false, picked: 'Look a' })
    // Nothing moved: nothing more is pushed.
    w.set({ sessionId: 'p', looks: [look('a')], picks: [{ lookId: 'a', threadId: 'built', at: 2 }] })
    await Promise.resolve()
    w.digests.flush()
    expect(w.pushes).toHaveLength(2)
  })
})

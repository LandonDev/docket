import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { HostEntry, HostsAnswer } from '@shared/hostFacts'
import { LoadMover, MOVED_PREFIX, MOVE_EVERY_MS, MOVES_PER_PASS, movedLine, movesFor, type LoadMoverDeps, type MoverHost, type MoverMember, type MoverThread } from './loadMover'

// The mover (docs/agents/several-computers.md "Moving for load"): the rule as a pure table, then the engine over
// fake computers.

const BOX = 'env_box'
const MINI = 'env_mini'
const BOOK = 'env_book'
const ORDER = [BOX, MINI, BOOK]

const host = (id: string, over: Partial<MoverHost> = {}): MoverHost => ({ id, name: id === BOX ? 'tempcode-box' : id === MINI ? 'Mac mini' : 'MacBook Pro', tight: false, room: true, free: 8, fits: true, why: null, ...over })
const thread = (id: string, over: Partial<MoverThread> = {}): MoverThread => ({ id, title: `Thread ${id}`, host: BOX, atRest: true, movable: true, movedAt: null, ...over })
/** The night of 2026-12-21: the box tight, the mini and the MacBook with room. */
const NIGHT = [host(BOX, { tight: true, room: false, why: 'at 96% memory' }), host(MINI), host(BOOK)]

describe('movesFor', () => {
  it('a resting thread on a tight computer moves to the first in his order with room', () => {
    const moves = movesFor([thread('a')], NIGHT, ORDER, 1_000_000)
    expect(moves.map((m) => [m.thread.id, m.from.id, m.to.id])).toEqual([['a', BOX, MINI]])
    expect(movedLine(moves[0])).toBe('Moved "Thread a" to Mac mini: tempcode-box was at 96% memory.')
  })

  it('a running thread does not move, nor one waiting on him, nor one the app may not place', () => {
    expect(movesFor([thread('running', { atRest: false })], NIGHT, ORDER, 1)).toEqual([])
    expect(movesFor([thread('pinned', { movable: false })], NIGHT, ORDER, 1)).toEqual([])
  })

  it('nothing moves off a computer that is not tight, or when no other has room', () => {
    expect(movesFor([thread('a')], [host(BOX), host(MINI)], ORDER, 1)).toEqual([])
    // The mini between the lines (not tight, no room) and the MacBook full: the box's threads stay and run there.
    expect(movesFor([thread('a')], [NIGHT[0], host(MINI, { room: false }), host(BOOK, { free: 0 })], ORDER, 1)).toEqual([])
    // A computer that cannot take this batch's threads (not his own, out of reach, no checkout) is never a target.
    expect(movesFor([thread('a')], [NIGHT[0], host(MINI, { fits: false })], ORDER, 1)).toEqual([])
    // Nor one that is itself tight.
    expect(movesFor([thread('a')], [NIGHT[0], host(MINI, { tight: true })], ORDER, 1)).toEqual([])
  })

  it('one move a thread per quarter hour, and never back before that', () => {
    const now = 10 * MOVE_EVERY_MS
    // Moved to the mini a minute ago; the mini is tight now and the box has room again: it stays.
    const swapped = [host(BOX), host(MINI, { tight: true, room: false, why: 'at 94% memory' })]
    expect(movesFor([thread('a', { host: MINI, movedAt: now - 60_000 })], swapped, ORDER, now)).toEqual([])
    // A quarter hour on, with its new computer tight and the old one open, it may go back.
    expect(movesFor([thread('a', { host: MINI, movedAt: now - MOVE_EVERY_MS })], swapped, ORDER, now).map((m) => m.to.id)).toEqual([BOX])
    // The old one still short of room: it stays where it is, however long ago it moved.
    expect(movesFor([thread('a', { host: MINI, movedAt: 1 })], [host(BOX, { room: false }), swapped[1]], ORDER, now)).toEqual([])
  })

  it('two threads at most leave a tight computer in one pass, and a target takes no more than its free slots', () => {
    const many = ['a', 'b', 'c', 'd'].map((id) => thread(id))
    expect(movesFor(many, NIGHT, ORDER, 1).map((m) => m.thread.id)).toEqual(['a', 'b'])
    expect(MOVES_PER_PASS).toBe(2)
    const oneSlot = [NIGHT[0], host(MINI, { free: 1 }), host(BOOK)]
    expect(movesFor(many, oneSlot, ORDER, 1).map((m) => [m.thread.id, m.to.id])).toEqual([['a', MINI], ['b', BOOK]])
  })

  it('his order decides the target, and without one the names do', () => {
    expect(movesFor([thread('a')], NIGHT, [BOX, BOOK, MINI], 1)[0].to.id).toBe(BOOK)
    expect(movesFor([thread('a')], NIGHT, [], 1)[0].to.id).toBe(MINI)
  })
})

// ── the engine, over fake computers ─────────────────────────────────────

const GIB = 2 ** 30
const P = 'link-docket'
function entry(id: string, o: { used?: number; lagMs?: number; tight?: boolean; kind?: string; link?: 'up' | 'down'; free?: number; holds?: boolean; own?: boolean } = {}): HostEntry {
  const total = 32 * GIB
  return {
    environmentId: id,
    name: id === BOX ? 'tempcode-box' : id === MINI ? 'Mac mini' : 'MacBook Pro',
    platform: id === BOX ? 'linux' : 'darwin',
    link: o.link ?? 'up',
    since: 0,
    screen: 'unlocked',
    power: 'awake',
    lastSeenAt: 1,
    build: null,
    ...(o.own ? { own: true } : { kind: o.kind ?? 'own' }),
    facts: {
      load: { at: 1, cores: 10, cpu: 1, memUsed: (o.used ?? 0.3) * total, memTotal: total, tight: o.tight ? ['memory'] : [] },
      pressure: { at: 1, what: o.tight ? ['memory'] : [], load1: 1, lagMs: o.lagMs ?? 6 },
      threads: { at: 1, running: 1, waiting: 0, cap: 8, free: o.free ?? 6 },
      checkouts: { at: 1, rows: o.holds === false ? [] : [{ project: P, name: 'docket', branch: 'master', ahead: 0, behind: 0, uncommitted: 0, fetchedAt: 1 }] }
    }
  } as HostEntry
}

function engine(o: { hosts: () => HostEntry[]; members: MoverMember[]; on?: boolean; movable?: (id: string) => boolean; refuse?: string; project?: string | null; reachable?: (id: string) => boolean }) {
  const settings = new Map<string, string>()
  const moves: { id: string; to: string }[] = []
  const told: string[] = []
  const marked: string[] = []
  let now = 1_000_000
  const master = { id: 'master-1', isMaster: true, title: 'Round eleven' } as unknown as SessionMeta
  const deps: LoadMoverDeps = {
    environmentId: BOX,
    on: () => o.on ?? true,
    fleet: async (): Promise<HostsAnswer> => ({ hosts: o.hosts(), order: [] }),
    reachable: o.reachable ?? (() => true),
    masters: () => [master],
    members: () => o.members,
    projectOf: () => (o.project === undefined ? P : o.project),
    movable: o.movable ?? (() => true),
    markMovable: (id) => marked.push(id),
    move: async (_masterId, id, to) => {
      if (o.refuse) return { moved: null, words: o.refuse }
      moves.push({ id, to })
      const m = o.members.find((x) => x.id === id)!
      // The batch follows the thread: it is `<host>:<id>` on its new computer now.
      m.id = `${to}:${m.sessionId}-moved`
      m.environmentId = to
      return { moved: m.id, words: 'Moved.' }
    },
    tell: (_masterId, line) => told.push(line),
    getSetting: (k) => settings.get(k) ?? null,
    setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)),
    now: () => now
  }
  return { mover: new LoadMover(deps), moves, told, marked, settings, later: (ms: number) => (now += ms) }
}

const member = (id: string, over: Partial<MoverMember> = {}): MoverMember => ({ id, sessionId: id, environmentId: null, title: `Thread ${id}`, status: 'idle', busy: false, ...over })
const tightBox = (): HostEntry[] => [entry(BOX, { own: true, used: 0.96, tight: true }), entry(MINI), entry(BOOK)]

describe('LoadMover', () => {
  it('a resting thread on a tight computer moves once, after the computer was tight two passes in a row, and its master is told in one line', async () => {
    const w = engine({ hosts: tightBox, members: [member('a')] })
    await w.mover.tick()
    expect(w.moves).toEqual([]) // one pass tight is a spike, not yet a tight computer
    await w.mover.tick()
    expect(w.moves).toEqual([{ id: 'a', to: MINI }])
    expect(w.told).toEqual(['Moved "Thread a" to Mac mini: tempcode-box was at 96% memory.'])
    expect(w.marked).toEqual([`${MINI}:a-moved`])
    // It is on the mini now, and the mini is not tight: later passes move nothing more.
    await w.mover.tick()
    await w.mover.tick()
    expect(w.moves).toHaveLength(1)
  })

  it('a running thread does not move; it moves once it rests', async () => {
    const members = [member('a', { status: 'running' })]
    const w = engine({ hosts: tightBox, members })
    await w.mover.tick()
    await w.mover.tick()
    expect(w.moves).toEqual([])
    members[0].status = 'idle'
    await w.mover.tick()
    expect(w.moves).toEqual([{ id: 'a', to: MINI }])
  })

  it('never a thread the app may not place, one with a helper or a landing under way, or one waiting on him', async () => {
    const w = engine({
      hosts: tightBox,
      members: [member('pinned'), member('busy', { busy: true }), member('asks', { status: 'waiting' }), member('done', { status: 'done' }), member('stopped', { status: 'stopped' })],
      movable: (id) => id !== 'pinned'
    })
    await w.mover.tick()
    await w.mover.tick()
    await w.mover.tick()
    expect(w.moves).toEqual([])
    expect(w.told).toEqual([])
  })

  it('with Balance off, with no linked project, or with no computer that has room, nothing moves', async () => {
    for (const o of [{ on: false }, { project: null }]) {
      const w = engine({ hosts: tightBox, members: [member('a')], ...o })
      await w.mover.tick()
      await w.mover.tick()
      expect(w.moves).toEqual([])
    }
    // The mini between the lines (80% memory), the MacBook his but out of reach: the thread stays and runs on the box.
    const none = engine({ hosts: () => [entry(BOX, { own: true, used: 0.96, tight: true }), entry(MINI, { used: 0.8 }), entry(BOOK)], members: [member('a')], reachable: (id) => id !== BOOK })
    await none.mover.tick()
    await none.mover.tick()
    expect(none.moves).toEqual([])
  })

  it('never onto a given or managed computer, one without the project, or one whose link is down', async () => {
    const w = engine({
      hosts: () => [entry(BOX, { own: true, used: 0.96, tight: true }), entry(MINI, { kind: 'given' }), entry(BOOK, { kind: 'managed' }), entry('env_pc', { holds: false }), entry('env_off', { link: 'down' })],
      members: [member('a')]
    })
    await w.mover.tick()
    await w.mover.tick()
    expect(w.moves).toEqual([])
  })

  it('does not flap: moved to the mini, it stays a quarter hour though the two computers swap states', async () => {
    let swapped = false
    const hosts = (): HostEntry[] => (swapped ? [entry(BOX, { own: true }), entry(MINI, { used: 0.95, tight: true })] : tightBox())
    const w = engine({ hosts, members: [member('a')] })
    await w.mover.tick()
    await w.mover.tick()
    expect(w.moves).toEqual([{ id: 'a', to: MINI }])
    swapped = true
    await w.mover.tick()
    await w.mover.tick()
    await w.mover.tick()
    expect(w.moves).toHaveLength(1)
    w.later(MOVE_EVERY_MS)
    await w.mover.tick()
    expect(w.moves).toEqual([{ id: 'a', to: MINI }, { id: `${MINI}:a-moved`, to: BOX }])
  })

  it('a move an end refuses leaves the thread where it is, tells no one, and is not asked again for a quarter hour', async () => {
    const w = engine({ hosts: tightBox, members: [member('a')], refuse: 'refused: "Thread a" is running; a thread moves only at rest' })
    await w.mover.tick()
    await w.mover.tick()
    await w.mover.tick()
    expect(w.told).toEqual([])
    expect(w.settings.get(`${MOVED_PREFIX}a`)).toBe('1000000')
  })

  it('passes never overlap', async () => {
    const w = engine({ hosts: tightBox, members: [member('a')] })
    await w.mover.tick()
    await Promise.all([w.mover.tick(), w.mover.tick(), w.mover.tick()])
    expect(w.moves).toEqual([{ id: 'a', to: MINI }])
  })
})

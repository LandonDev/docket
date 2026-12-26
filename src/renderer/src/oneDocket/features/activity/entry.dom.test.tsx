import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextPush, randomMeta, seeded } from '../../../test/randomMetas'
import { projectActivity } from './activity'
import type { ServerPush, SessionMeta } from '../../../lib/tcserver/types'
import type { EnvLink } from '../../../lib/connection/link'
import { registry } from '../../../lib/connection/registry'
import { masterFeed } from '../../../lib/masters'
import { sessionStore } from '../../../lib/tcserver/store'
import { clockForTest } from '../../../lib/turnClock'
import type { ActivityTime, EtaSummariesResult } from '@shared/contract-eta'
import entry, {
  selectActivity,
  type ActivityRow,
  type ActivityStore,
  type ThreadRef
} from './entry'

const start = 60_000
const ref = (sessionId: string, host = 'box'): ThreadRef => ({ host, sessionId })
const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id,
    title: id,
    status: 'running',
    environmentId: 'box',
    busySince: start,
    updatedAt: start,
    ...extra
  }) as SessionMeta
const time = (worked = 25): ActivityTime => ({
  asOf: Date.now(),
  at: Date.now() + 300_000,
  low: Date.now(),
  high: Date.now() + 600_000,
  progress: { worked, total: 100, rate: 0 }
})
const answer = (sessionId: string, run = start, worked = 25): EtaSummariesResult => ({
  asOf: Date.now(),
  rows: [{ sessionId, run, phase: 'thread', time: time(worked) }]
})
const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(40)
}
type TestLink = {
  link: EnvLink
  calls: {
    ids: string[]
    signal: AbortSignal
    resolve(value: unknown): void
    reject(e: Error): void
  }[]
  pushes: Set<(push: ServerPush) => void>
  push(p: ServerPush): void
  close(): void
  open(): void
}
function connection(environmentId = 'box', supported = true): TestLink {
  const calls: TestLink['calls'] = []
  const opened = new Set<() => void>()
  const closed = new Set<() => void>()
  const pushes = new Set<(push: ServerPush) => void>()
  const link = {
    environmentId,
    connected: true,
    transport: { hello: { features: supported ? ['eta.summaries'] : [] } },
    onOpen: (f: () => void) => {
      opened.add(f)
      return () => opened.delete(f)
    },
    onClose: (f: () => void) => {
      closed.add(f)
      return () => closed.delete(f)
    },
    onPush: (f: (push: ServerPush) => void) => {
      pushes.add(f)
      return () => pushes.delete(f)
    },
    request: (method: string, params: { sessionIds: string[] }, opts: { signal: AbortSignal }) => {
      expect(method).toBe('eta.summaries')
      return new Promise((resolve, reject) =>
        calls.push({ ids: params.sessionIds, signal: opts.signal, resolve, reject })
      )
    }
  }
  return {
    link: link as unknown as EnvLink,
    calls,
    pushes,
    push(p: ServerPush) {
      for (const f of pushes) f(p)
    },
    close() {
      link.connected = false
      for (const f of closed) f()
    },
    open() {
      link.connected = true
      for (const f of opened) f()
    }
  }
}

let dispose: () => void
function setup(
  metas: SessionMeta[],
  ...links: TestLink[]
): ActivityStore & {
  update(id: string, patch: Partial<SessionMeta>): void
  row(): ActivityRow
} {
  const records = new Map(metas.map((m) => [m.id, m]))
  let changed!: () => void
  vi.spyOn(sessionStore, 'metas').mockImplementation(() => [...records.values()])
  vi.spyOn(sessionStore, 'metasNamed').mockImplementation(() => [...records.values()])
  vi.spyOn(sessionStore, 'metaOf').mockImplementation((id) => records.get(id) ?? null)
  vi.spyOn(sessionStore, 'onMetaChange').mockImplementation((fn) => {
    changed = () => fn({ ids: new Set(), affected: new Set() })
    return () => {}
  })
  vi.spyOn(registry, 'onLink').mockImplementation((fn) => {
    for (const c of links) fn(c.link, 'added')
    return () => {}
  })
  vi.spyOn(masterFeed, 'subscribe').mockReturnValue(() => {})
  expect(entry).toMatchObject({ id: 'activity', version: 1 })
  const store = entry.connect()
  dispose = store.dispose
  return {
    ...store,
    update(id: string, patch: Partial<SessionMeta>) {
      records.set(id, { ...records.get(id)!, ...patch })
      changed()
    },
    row: () => store.getSnapshot().rows[0]
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
})
afterEach(() => {
  dispose?.()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('combines visible interest, separates hosts, and ignores 3,000 hidden rows without opening conversations', async () => {
  const box = connection()
  const mac = connection('mac')
  const all = Array.from({ length: 3205 }, (_, i) => meta(String(i)))
  const s = setup(
    [...all, meta('b', { environmentId: 'mac' }), meta('idle', { status: 'idle' })],
    box,
    mac
  )
  const initial = s.getSnapshot()
  await flush()
  expect(s.getSnapshot()).toBe(initial)
  expect(box.calls).toHaveLength(0)
  const refs = all.slice(0, 205).map((m) => ref(m.id))
  s.setInterest([ref('305')])
  s.setInterest([...refs, ...refs, ref('b', 'mac'), ref('idle')])
  await flush()
  expect(mac.calls[0].ids).toEqual(['b'])
  expect(box.calls).toHaveLength(1)
  for (const n of [100, 100, 5]) {
    expect(box.calls.at(-1)!.ids).toHaveLength(n)
    box.calls.at(-1)!.resolve({ asOf: start, rows: [] })
    await flush()
  }
  expect(box.calls.flatMap((c) => c.ids)).toEqual(refs.map((r) => r.sessionId))
  s.setInterest([])
  await flush()
  expect(mac.calls[0].signal.aborted).toBe(true)
  expect(clockForTest.minuteListeners()).toBe(0)
  await vi.advanceTimersByTimeAsync(120_000)
  expect(box.calls).toHaveLength(3)
  s.dispose()
  expect(box.pushes.size).toBe(0)
})

it('updates the tally immediately, drops a replaced task or run and refreshes once per minute', async () => {
  const c = connection()
  const s = setup([meta('a')], c)
  const notify = vi.fn()
  const off = s.subscribe(notify)
  s.setInterest([ref('a')])
  await flush()
  s.update('a', { tasks: { done: 2, total: 3, current: 'Testing' } })
  await flush()
  expect(s.row().done).toBe(2)
  expect(c.calls).toHaveLength(1)
  c.calls[0].resolve(answer('a'))
  await flush()
  expect(s.row().forecast).toBeNull()
  c.calls[1].resolve(answer('a', start, 62))
  await flush()
  expect(s.row().estimatedPercent).toBe(62)
  s.update('a', { busySince: start + 1 })
  await flush()
  expect(s.row().forecast).toBeNull()
  c.calls[2].resolve(answer('a'))
  await flush()
  expect(s.row().forecast).toBeNull()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(c.calls).toHaveLength(4)
  c.calls[3].resolve(answer('a', start + 1, 76))
  await flush()
  expect(s.row().estimatedPercent).toBe(76)
  expect(notify).toHaveBeenCalled()
  off()
  s.update('a', { status: 'done', busySince: null })
  await flush()
  expect(s.row().forecast).toBeNull()
  expect(clockForTest.minuteListeners()).toBe(0)
})

it('freezes offline, drops late replies across reconnect and recovers from unavailable data', async () => {
  const c = connection()
  const s = setup([meta('a')], c)
  s.setInterest([ref('a')])
  await flush()
  c.close()
  await flush()
  expect(c.calls[0].signal.aborted).toBe(true)
  expect(s.getSnapshot().hosts[0].state).toBe('offline')
  expect(selectActivity(s.getSnapshot(), {}, start + 5000)[0].activeElapsed).toBe(40)
  c.open()
  await flush()
  c.calls[0].resolve(answer('a'))
  c.calls[1].resolve({ rows: [{ sessionId: 'a', time: 'bad' }] })
  await flush()
  expect(s.getSnapshot().hosts[0].state).toBe('stale')
  expect(s.row().forecast).toBeNull()
  await vi.advanceTimersByTimeAsync(60_000)
  c.calls[2].resolve(answer('a', start, 82))
  await flush()
  expect(s.row().estimatedPercent).toBe(82)
  expect(s.getSnapshot().hosts[0].state).toBe('online')
  c.open()
  await flush()
  expect(s.row().forecast).toBeNull()
  s.dispose()
  expect(c.calls[3].signal.aborted).toBe(true)
})

it('keeps older hosts on metadata and applies available board times without polling', async () => {
  const c = connection('box', false)
  const s = setup([meta('a', { isMaster: true, tasks: { done: 1, total: 3 } })], c)
  s.setInterest([ref('a')])
  await flush()
  expect(s.getSnapshot().hosts[0].state).toBe('unsupported')
  const { progress, ...base } = time(56)
  const finish = { ...base, basis: { from: 'history' as const, samples: 3 } }
  c.push({ push: 'board-eta', masterId: 'a', eta: { finish, progress, coming: [] } })
  c.push({ push: 'master-eta', masterId: 'a', eta: finish })
  await flush()
  expect(s.row()).toMatchObject({ done: 1, total: 3, estimatedPercent: 56 })
  c.push({ push: 'master-eta', masterId: 'a', eta: null })
  await vi.advanceTimersByTimeAsync(120_000)
  expect(s.row().forecast).toBeNull()
  expect(c.calls).toHaveLength(0)
})

it('stops asking a relay that cannot carry the read', async () => {
  const c = connection()
  const s = setup([meta('a')], c)
  s.setInterest([ref('a')])
  await flush()
  c.calls[0].reject(new Error('forbidden: eta.summaries does not relay to another host'))
  await vi.advanceTimersByTimeAsync(120_000)
  expect(c.calls).toHaveLength(1)
  expect(s.getSnapshot().hosts[0].state).toBe('unsupported')
})

it('refreshes a visible master when a hidden child changes and never restores an old brief on reconnect', async () => {
  const c = connection()
  const { progress, ...base } = time(35)
  const finish = { ...base, basis: { from: 'history' as const, samples: 3 } }
  const brief = { id: 'm', status: 'running', threads: [], needs: [], eta: finish }
  vi.spyOn(masterFeed, 'getSnapshot').mockReturnValue({
    ready: true,
    hosts: [],
    masters: [{ hostId: 'box', brief: brief as import('@shared/mastersRules').HeldMaster }]
  })
  const s = setup(
    [
      meta('m', { isMaster: true }),
      meta('child', { masterId: 'm' }),
      meta('quiet', { status: 'done', busySince: null })
    ],
    c
  )
  const quiet = s.getSnapshot().rows[2]
  s.setInterest([ref('m')])
  await flush()
  expect(c.calls[0].ids).toEqual(['m'])
  const response = {
    asOf: start,
    rows: [{ sessionId: 'm', run: start, phase: 'batch', time: { ...base, progress } }]
  }
  c.calls[0].resolve(response)
  await flush()
  expect(s.row().estimatedPercent).toBe(35)
  s.update('child', { tasks: { done: 1, total: 6 } })
  await flush()
  expect(c.calls[1].ids).toEqual(['m'])
  expect(s.getSnapshot().rows[2]).toBe(quiet)
  c.push({
    push: 'board-eta',
    masterId: 'm',
    eta: { heldBy: { why: 'failed', title: 'Tests', more: 0 }, coming: [] }
  })
  c.calls[1].resolve(response)
  await flush()
  expect(s.row()).toMatchObject({ phase: 'held', heldBy: { title: 'Tests' }, forecast: null })
  c.close()
  c.open()
  await flush()
  expect(s.row().forecast).toBeNull()
  c.calls[2].resolve({ asOf: Date.now(), rows: [] })
  await flush()
  expect(s.row().forecast).toBeNull()
})

it('uses a board digest only for its own child and ignores a superseded failure', async () => {
  const c = connection()
  const s = setup([meta('a', { masterId: 'm' })], c)
  s.setInterest([ref('a')])
  await flush()
  const digest = {
    state: 'Checking results',
    eta: { ...time(), basis: { from: 'history' as const, samples: 3 } }
  }
  c.push({ push: 'board', masterId: 'other', sessionId: 'a', digest })
  await flush()
  expect(s.row().latestStep).toBeNull()
  c.push({ push: 'board', masterId: 'm', sessionId: 'a', digest })
  c.calls[0].reject(new Error('timeout'))
  await flush()
  expect(s.row()).toMatchObject({ latestStep: digest.state, estimatedPercent: 25 })
})

it('resolves local routing to the verified host and follows a move without reusing the former forecast', async () => {
  const local = connection('local')
  const peer = connection('box')
  vi.spyOn(registry, 'link').mockImplementation((id) => (id === 'local' ? local.link : peer.link))
  const send = local.link.request
  const request = vi
    .spyOn(local.link, 'request')
    .mockImplementation((method, params, opts) =>
      method === 'remote.status'
        ? Promise.resolve({ environmentId: 'desktop' })
        : send(method, params, opts)
    )
  const s = setup([meta('a', { environmentId: 'local' })], local, peer)
  await flush()
  expect(s.row()).toMatchObject({ ref: ref('a', 'desktop'), environmentId: 'local' })
  s.setInterest([ref('a', 'desktop')])
  await flush()
  expect(request).toHaveBeenCalledTimes(2)
  local.calls[0].resolve(answer('a'))
  await flush()
  expect(s.row().estimatedPercent).toBe(25)
  s.update('a', { environmentId: 'box' })
  await flush()
  expect(s.row()).toMatchObject({ ref: ref('a'), forecast: null })
  expect(peer.calls).toHaveLength(0)
  s.setInterest([ref('a')])
  await flush()
  expect(peer.calls[0].ids).toEqual(['a'])
})

it('joins browser rows by hello, keeps unknown hosts provisional and never reads a provisional ID', async () => {
  const web = connection('web')
  const s = setup([meta('b', { environmentId: 'web' })], web)
  const provisional = JSON.stringify(['pending', 'web'])
  expect(s.row().ref.host).toBe(provisional)
  s.setInterest([ref('b', provisional)])
  await flush()
  expect(s.getSnapshot().hosts[0].state).toBe('stale')
  expect(web.calls).toHaveLength(0)
  Object.assign(web.link.transport!.hello!, { environmentId: 'env_box' })
  web.open()
  await flush()
  expect(s.row().ref).toEqual(ref('b', 'env_box'))
  s.setInterest([ref('b', 'env_box')])
  await flush()
  expect(web.calls[0].ids).toEqual(['b'])
})

it('skips scheduling a refresh when a meta flush touches only archived threads outside the live set', async () => {
  const c = connection()
  const records = new Map<string, SessionMeta>([['live', meta('live')]])
  let emit!: (changes: { ids: ReadonlySet<string>; affected: ReadonlySet<string> }) => void
  vi.spyOn(sessionStore, 'metas').mockImplementation(() => [...records.values()])
  vi.spyOn(sessionStore, 'metasNamed').mockImplementation(() => [...records.values()])
  vi.spyOn(sessionStore, 'metaOf').mockImplementation((id) => records.get(id) ?? null)
  vi.spyOn(sessionStore, 'onMetaChange').mockImplementation((fn) => {
    emit = fn
    return () => {}
  })
  vi.spyOn(registry, 'onLink').mockImplementation((fn) => {
    fn(c.link, 'added')
    return () => {}
  })
  vi.spyOn(masterFeed, 'subscribe').mockReturnValue(() => {})
  const store = entry.connect()
  dispose = () => store.dispose()
  const rev0 = store.getSnapshot().revision
  const listener = vi.fn()
  store.subscribe(listener)
  // Load 20 archived threads: none are live, so no refresh runs.
  const archivedIds = new Set<string>()
  for (let i = 0; i < 20; i++) {
    const id = `arch-${i}`
    records.set(id, meta(id, { archived: true, status: 'done' }))
    archivedIds.add(id)
  }
  emit({ ids: archivedIds, affected: archivedIds })
  await flush()
  expect(listener).not.toHaveBeenCalled()
  expect(store.getSnapshot().revision).toBe(rev0)
  // Archiving a previously live thread DOES trigger a refresh.
  records.set('live', meta('live', { archived: true, status: 'done' }))
  emit({ ids: new Set(['live']), affected: new Set(['live']) })
  await flush()
  expect(listener).toHaveBeenCalledTimes(1)
  expect(store.getSnapshot().rows).toHaveLength(0)
})

it('tells no reader of a push that changed no row, and tells of a step, a cleared send with no row, and each minute', async () => {
  const c = connection()
  const s = setup([meta('a'), meta('gone', { archived: true, parentId: 'a' })], c)
  await flush()
  const listener = vi.fn()
  s.subscribe(listener)
  const first = s.getSnapshot()
  for (let i = 1; i <= 100; i++) {
    s.update('a', { context: { tokens: i, window: 1_000_000 }, lastEventAt: start + i })
    await flush()
  }
  expect(listener).toHaveBeenCalledTimes(0)
  expect(s.getSnapshot()).toBe(first)
  s.update('a', { activity: 'Reading the log' })
  await flush()
  expect(listener).toHaveBeenCalledTimes(1)
  expect(s.row().latestStep).toBe('Reading the log')
  // An archived agent has no row. What he cleared on it still changes the row its send is said on (heldSends.ts).
  s.update('gone', { clearedNeed: { at: 1, sends: ['x'] } })
  await flush()
  expect(listener).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(60_000)
  s.update('a', { lastEventAt: start - 1 })
  await flush()
  expect(listener).toHaveBeenCalledTimes(3)
})

it('holds the rows a fresh pass gives after each of 600 random pushes', async () => {
  const rand = seeded(5)
  const c = connection('local')
  const metas = Array.from({ length: 40 }, (_, i) => randomMeta(i, rand))
  const s = setup(metas, c)
  const held = new Map(metas.map((m) => [m.id, m]))
  const listener = vi.fn()
  s.subscribe(listener)
  await flush()
  for (let i = 0; i < 600; i++) {
    const next = nextPush([...held.values()][Math.floor(rand() * 40)], rand)
    held.set(next.id, next)
    s.update(next.id, next)
    await flush()
    const { hosts, rows } = s.getSnapshot()
    const none = new Map()
    expect(rows).toEqual(projectActivity({ hosts, briefs: none, summaries: none, digests: none, metas: [...held.values()], projects: [] }, Date.now()))
  }
  expect(listener.mock.calls.length).toBeLessThan(500)
})

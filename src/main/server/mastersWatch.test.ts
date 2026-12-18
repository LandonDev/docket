import { describe, expect, it, vi } from 'vitest'
import { MasterBriefSchema, type BatchState, type MasterBrief, type MasterBriefs } from '@shared/contract-batch'
import type { SessionMeta } from '@shared/events'
import type { MasterPush } from '@shared/mastersMenu'
import { mastersBrief } from './mastersBrief'
import { MastersWatch, awaySaid, type WatchedHost } from './mastersWatch'

const NOW = 1_800_000_000_000

const brief = (over: Partial<MasterBrief> = {}): MasterBrief => ({
  id: 'm1',
  title: 'Docket Philosophy',
  status: 'watching',
  line: 'Landing the last lanes',
  lineAt: NOW - 60_000,
  needs: [],
  failedStep: null,
  threads: [],
  failure: null,
  updatedAt: NOW,
  readAt: NOW,
  ...over
})

const meta = (over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id: 'm1', parentId: null, title: 'Docket Philosophy', status: 'watching', archived: false, isMaster: true, updatedAt: NOW, readAt: NOW, ...over }) as SessionMeta

type Out = MasterBriefs['out']
/** A host's answer: its masters, and (`out`) its threads in other hosts' batches. */
const answerOf = (masters: MasterBrief[], out: Out = []): MasterBriefs => ({ masters, out })

function rig(answers: Record<string, MasterBrief[] | null>, outs: Record<string, Out> = {}) {
  const hosts: WatchedHost[] = [
    { id: 'mac', name: 'This Mac', up: true },
    { id: 'box', name: 'The box', up: true }
  ]
  let local: ((push: MasterPush) => void) | null = null
  const ask = vi.fn(async (id: string): Promise<MasterBriefs | null> => (answers[id] ? answerOf(answers[id]!, outs[id]) : null))
  const watch = new MastersWatch({ localId: 'mac', hosts: () => hosts, ask, onLocal: (l) => ((local = l), () => (local = null)), now: () => NOW })
  const changes = vi.fn()
  watch.onChange(changes)
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }
  return { watch, hosts, ask, changes, settle, local: (push: MasterPush) => local?.(push), listening: () => local !== null }
}

describe('MastersWatch', () => {
  it('asks each linked host once at the start, and never again for a push it can fold', async () => {
    const r = rig({ mac: [brief({ id: 'a', title: 'Mac master' })], box: [brief({ id: 'b', title: 'Box master' })] })
    r.watch.start()
    await r.settle()
    expect(r.ask.mock.calls.map((c) => c[0])).toEqual(['mac', 'box'])
    expect(r.watch.snapshot().rows.map((row) => `${row.hostId}:${row.title}`)).toEqual(['box:Box master', 'mac:Mac master'])

    r.watch.onPeerPush('box', { push: 'session', session: meta({ id: 'b', title: 'Box master', status: 'waiting' }) } as { push: string })
    r.local({ push: 'notes', sessionId: 'a', doc: { text: '## State\n\nGate running', updatedAt: NOW } })
    await r.settle()
    expect(r.ask).toHaveBeenCalledTimes(2)
    expect(r.watch.snapshot().rows).toMatchObject([
      { id: 'b', says: 'Needs you', needsHim: true },
      { id: 'a', says: 'Gate running (just\u00A0now)', needsHim: false }
    ])
  })

  it("follows a batch's finish from its host's push: this host's own and a linked one's, with no ask", async () => {
    const r = rig({ mac: [brief({ id: 'a', title: 'Mac master' })], box: [brief({ id: 'b', title: 'Box master' })] })
    r.watch.start()
    await r.settle()
    const eta = { at: NOW + 100 * 60_000, low: NOW, high: NOW + 200 * 60_000, asOf: NOW, basis: { from: 'history' as const, samples: 9 } }
    r.watch.onPeerPush('box', { push: 'master-eta', masterId: 'b', eta } as { push: string })
    r.local({ push: 'master-eta', masterId: 'a', eta })
    await r.settle()
    expect(r.ask).toHaveBeenCalledTimes(2)
    expect(r.watch.snapshot().rows.map((row) => row.says.startsWith('Done\u00A0about'))).toEqual([true, true])
    r.watch.onPeerPush('box', { push: 'master-eta', masterId: 'b', eta: null } as { push: string })
    expect(r.watch.snapshot().rows.map((row) => row.says.startsWith('Done\u00A0about'))).toEqual([false, true])
  })

  it('keeps a finish from a host that pushes its moves, drops one from a host that does not, and says none for a host out of reach', async () => {
    const eta = { at: NOW + 100 * 60_000, low: NOW, high: NOW + 200 * 60_000, asOf: NOW, basis: { from: 'history' as const, samples: 9 } }
    const hosts: WatchedHost[] = [
      { id: 'mac', name: 'This Mac', up: true },
      { id: 'box', name: 'The box', up: true },
      { id: 'pc', name: 'The PC', up: true }
    ]
    const answers: Record<string, MasterBriefs> = {
      // This build: the finish is kept current by a push.
      mac: { masters: [brief({ id: 'a', title: 'Alpha', eta })], out: [], etaLive: true },
      box: { masters: [brief({ id: 'b', title: 'Bravo', eta })], out: [], etaLive: true },
      // The build before the push: its finish is as of the ask alone.
      pc: { masters: [brief({ id: 'c', title: 'Charlie', eta })], out: [] }
    }
    const watch = new MastersWatch({ localId: 'mac', hosts: () => hosts, ask: async (id) => answers[id] ?? null, onLocal: () => () => {}, now: () => NOW })
    watch.start()
    for (let i = 0; i < 5; i++) await Promise.resolve()
    const says = () => Object.fromEntries(watch.snapshot().rows.map((row) => [row.title, row.says.startsWith('Done\u00A0about')]))
    expect(says()).toEqual({ Alpha: true, Bravo: true, Charlie: false })
    hosts[1].up = false
    expect(says()).toEqual({ Alpha: true, Bravo: false, Charlie: false })
    expect(watch.snapshot().away).toEqual(['The box is offline'])
  })

  it('says a down host in its one state: signed out when its key was refused, else offline', () => {
    expect(awaySaid({ id: 'box', name: 'The box', up: false })).toBe('The box is offline')
    expect(awaySaid({ id: 'box', name: 'The box', up: false, downSince: NOW })).toBe('The box is offline')
    expect(awaySaid({ id: 'mini', name: 'Mac mini', up: false, refused: true })).toBe('Mac mini no longer lets this computer in')
  })

  it('holds no finish from before a drop once the link is back, until that link has answered', async () => {
    const eta = { at: NOW + 100 * 60_000, low: NOW, high: NOW + 200 * 60_000, asOf: NOW, basis: { from: 'history' as const, samples: 9 } }
    const hosts: WatchedHost[] = [
      { id: 'mac', name: 'This Mac', up: true },
      { id: 'box', name: 'The box', up: true }
    ]
    let answer: (value: MasterBriefs | null) => void = () => {}
    let held = false
    const first: MasterBriefs = { masters: [brief({ id: 'b', title: 'Bravo', eta })], out: [], etaLive: true }
    const watch = new MastersWatch({
      localId: 'mac',
      hosts: () => hosts,
      ask: async (id) => (id !== 'box' ? { masters: [], out: [] } : held ? new Promise<MasterBriefs | null>((r) => (answer = r)) : first),
      onLocal: () => () => {},
      now: () => NOW
    })
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    }
    const says = () => watch.snapshot().rows[0].says.startsWith('Done\u00A0about')
    watch.start()
    await settle()
    expect(says()).toBe(true)
    // The link drops and comes back; the new read has not answered.
    hosts[1].up = false
    expect(says()).toBe(false)
    hosts[1].up = true
    held = true
    watch.linkUp('box')
    await settle()
    expect(says()).toBe(false)
    // Its answer says the finish as it stands now.
    answer({ masters: [brief({ id: 'b', title: 'Bravo', eta: { ...eta, at: NOW + 130 * 60_000 } })], out: [], etaLive: true })
    await settle()
    expect(says()).toBe(true)
    // A read that fails leaves none.
    watch.linkUp('box')
    answer(null)
    await settle()
    expect(watch.snapshot().rows).toEqual([])
  })

  it('asks a host again only when a master appears that it holds no brief of', async () => {
    const r = rig({ mac: [], box: [] })
    r.watch.start()
    await r.settle()
    r.watch.onPeerPush('box', { push: 'session', session: meta({ id: 'new' }) } as { push: string })
    await r.settle()
    expect(r.ask.mock.calls.map((c) => c[0])).toEqual(['mac', 'box', 'box'])
  })

  it('drops every other push at the door, and every push while off', async () => {
    const r = rig({ mac: [], box: [brief()] })
    r.watch.onPeerPush('box', { push: 'session', session: meta({ status: 'waiting' }) } as { push: string })
    expect(r.ask).not.toHaveBeenCalled()
    r.watch.start()
    await r.settle()
    r.changes.mockClear()
    r.watch.onPeerPush('box', { push: 'accounts' })
    r.watch.onPeerPush('box', { push: 'event' })
    expect(r.changes).not.toHaveBeenCalled()
  })

  it('a push that lands while the answer is on its way is folded over the answer', async () => {
    let answer: (briefs: MasterBrief[]) => void = () => {}
    const r = rig({ mac: [] })
    r.ask.mockImplementation(async (id: string) => (id === 'box' ? new Promise<MasterBriefs>((resolve) => (answer = (briefs) => resolve(answerOf(briefs)))) : answerOf([])))
    r.watch.start()
    r.watch.onPeerPush('box', { push: 'session', session: meta({ status: 'waiting' }) } as { push: string })
    answer([brief()])
    await r.settle()
    expect(r.watch.snapshot().rows).toMatchObject([{ id: 'm1', needsHim: true }])
    expect(r.ask.mock.calls.filter((c) => c[0] === 'box')).toHaveLength(1)
  })

  it('a thread from another host, landing while the host of its master answers, is folded over that answer', async () => {
    let answer: (briefs: MasterBrief[]) => void = () => {}
    const r = rig({ box: [] })
    r.ask.mockImplementation(async (id: string) => (id === 'mac' ? new Promise<MasterBriefs>((resolve) => (answer = (briefs) => resolve(answerOf(briefs)))) : answerOf([])))
    r.watch.start()
    await r.settle()
    const child = meta({ id: 'c1', isMaster: false, masterId: 'm1', title: 'Build it', status: 'waiting' })
    r.watch.onPeerPush('box', { push: 'session', session: child } as { push: string })
    answer([brief({ status: 'idle' })])
    await r.settle()
    expect(r.watch.snapshot().rows).toMatchObject([{ hostId: 'mac', id: 'm1', says: 'Build it needs you', needsHim: true }])
  })

  it('an older answer never rewinds another host\u2019s newer state', async () => {
    let answerMac: (briefs: MasterBrief[]) => void = () => {}
    const r = rig({ box: [brief({ status: 'running' })] })
    r.ask.mockImplementation(async (id: string) => (id === 'mac' ? new Promise<MasterBriefs>((resolve) => (answerMac = (briefs) => resolve(answerOf(briefs)))) : answerOf([brief({ status: 'running' })])))
    r.watch.start()
    await r.settle()
    // while the Mac's answer is out: the box's master waits, then a fresh read of the box says it runs again
    r.watch.onPeerPush('box', { push: 'session', session: meta({ status: 'waiting' }) } as { push: string })
    r.watch.onPeerPush('box', { push: 'resync' })
    await r.settle()
    answerMac([])
    await r.settle()
    expect(r.watch.snapshot().rows).toMatchObject([{ hostId: 'box', id: 'm1', needsHim: false }])
  })

  it('a host that shed pushes is asked once, and its answer is its whole word of its threads elsewhere', async () => {
    const r = rig({ mac: [brief({ status: 'idle' })], box: [] })
    r.watch.start()
    await r.settle()
    r.watch.onPeerPush('box', { push: 'session', session: meta({ id: 'c1', isMaster: false, masterId: 'm1', title: 'Build it', status: 'waiting' }) } as { push: string })
    expect(r.watch.snapshot().rows).toMatchObject([{ needsHim: true }])
    r.ask.mockClear()
    // the push that cleared the question was shed; the box says so, and its answer names no such thread
    r.watch.onPeerPush('box', { push: 'resync' })
    await r.settle()
    expect(r.ask.mock.calls.map((c) => c[0])).toEqual(['box'])
    expect(r.watch.snapshot().rows).toEqual([])
  })

  it('a thread that ended, or asked, while its host\u2019s link was down is right again at the link\u2019s return', async () => {
    const outs: Record<string, Out> = {}
    const r = rig({ mac: [brief({ status: 'idle' })], box: [] }, outs)
    r.watch.start()
    await r.settle()
    r.watch.onPeerPush('box', { push: 'session', session: meta({ id: 'c1', isMaster: false, masterId: 'm1', title: 'Build it', status: 'waiting' }) } as { push: string })
    expect(r.watch.snapshot().rows).toMatchObject([{ says: 'Build it needs you' }])
    // the link drops; the thread is answered and ends; the link returns and the box names nothing out
    r.watch.linkUp('box')
    await r.settle()
    expect(r.watch.snapshot().rows).toEqual([])
    // the other way: a thread asks while the link is down
    outs.box = [{ id: 'c2', title: 'Lane B', status: 'waiting', masterId: 'm1' }]
    r.watch.linkUp('box')
    await r.settle()
    expect(r.watch.snapshot().rows).toMatchObject([{ hostId: 'mac', id: 'm1', says: 'Lane B needs you', needsHim: true }])
  })

  it('a push that lands while its host answers stands over the answer\u2019s older word of that thread', async () => {
    let answerBox: (a: MasterBriefs) => void = () => {}
    const r = rig({ mac: [brief({ status: 'idle' })] })
    r.ask.mockImplementation(async (id: string) => (id === 'box' ? new Promise<MasterBriefs>((resolve) => (answerBox = resolve)) : answerOf([brief({ status: 'idle' })])))
    r.watch.start()
    await r.settle()
    // the box's answer was made while c1 still waited; its push that c1 runs again lands first
    r.watch.onPeerPush('box', { push: 'session', session: meta({ id: 'c1', isMaster: false, masterId: 'm1', title: 'Build it', status: 'running' }) } as { push: string })
    answerBox(answerOf([], [{ id: 'c1', title: 'Build it', status: 'waiting', masterId: 'm1' }]))
    await r.settle()
    expect(r.watch.snapshot().rows).toMatchObject([{ id: 'm1', needsHim: false }])
  })

  it('an ask that finds the link down keeps the host\u2019s rows as last heard', async () => {
    const r = rig({ mac: [], box: [brief()] })
    r.watch.start()
    await r.settle()
    r.hosts[1].up = false
    r.ask.mockImplementation(async (id: string) => {
      if (id === 'box') throw new Error('its link is down')
      return answerOf([])
    })
    r.watch.onPeerPush('box', { push: 'resync' })
    await r.settle()
    expect(r.watch.snapshot()).toMatchObject({ rows: [{ id: 'm1' }], away: ['The box is offline'] })
  })

  it('an answer on its way never replays what a host pushed before it said it shed pushes', async () => {
    let answerMac: (briefs: MasterBrief[]) => void = () => {}
    const r = rig({ box: [] })
    r.ask.mockImplementation(async (id: string) => (id === 'mac' ? new Promise<MasterBriefs>((resolve) => (answerMac = (briefs) => resolve(answerOf(briefs)))) : answerOf([])))
    r.watch.start()
    await r.settle()
    r.watch.onPeerPush('box', { push: 'session', session: meta({ id: 'c1', isMaster: false, masterId: 'm1', title: 'Build it', status: 'waiting' }) } as { push: string })
    r.watch.onPeerPush('box', { push: 'resync' })
    answerMac([brief({ status: 'idle' })])
    await r.settle()
    expect(r.watch.snapshot().rows).toEqual([])
  })

  it('a press on a row sees its failure: the dot goes out and stays out', async () => {
    const r = rig({ mac: [brief({ failedStep: { name: 'Gate', at: NOW }, readAt: 0 })], box: [] })
    r.watch.start()
    await r.settle()
    expect(r.watch.snapshot().rows).toMatchObject([{ says: 'Tests failed', needsHim: true }])
    r.changes.mockClear()
    r.watch.ack('mac', 'm1')
    expect(r.changes).toHaveBeenCalledTimes(1)
    expect(r.watch.snapshot().rows).toMatchObject([{ needsHim: false }])
  })

  it('asks a host once more when it says it shed pushes', async () => {
    const r = rig({ mac: [], box: [brief()] })
    r.watch.start()
    await r.settle()
    r.watch.onPeerPush('box', { push: 'resync' })
    await r.settle()
    expect(r.ask.mock.calls.map((c) => c[0])).toEqual(['mac', 'box', 'box'])
  })

  it('keeps a host’s rows when its link drops and names it; a host no longer saved takes its rows', async () => {
    const r = rig({ mac: [], box: [brief()] })
    r.watch.start()
    await r.settle()
    r.hosts[1].up = false
    r.watch.hostsMoved()
    expect(r.watch.snapshot()).toMatchObject({ rows: [{ id: 'm1' }], away: ['The box is offline'] })
    r.hosts.pop()
    // a look alone changes nothing: the rows go when the host is said to have left
    expect(r.watch.snapshot().rows).toHaveLength(1)
    r.changes.mockClear()
    r.watch.hostsMoved()
    expect(r.changes).toHaveBeenCalledTimes(1)
    expect(r.watch.snapshot()).toEqual({ rows: [], away: [] })
  })

  it('a host that does not offer the read holds no rows', async () => {
    const r = rig({ mac: [brief()], box: null })
    r.watch.start()
    await r.settle()
    expect(r.watch.snapshot().rows.map((row) => row.hostId)).toEqual(['mac'])
  })

  it('stop lets go of everything', async () => {
    const r = rig({ mac: [brief()], box: [] })
    r.watch.start()
    await r.settle()
    expect(r.listening()).toBe(true)
    r.watch.stop()
    expect(r.listening()).toBe(false)
    expect(r.watch.snapshot().rows).toEqual([])
    expect(r.watch.running).toBe(false)
  })

  it('runs from its first holder to its last: the menu bar item and the windows each hold it', async () => {
    const r = rig({ mac: [brief()], box: [] })
    r.watch.hold('tray')
    r.watch.hold('windows')
    await r.settle()
    expect(r.ask).toHaveBeenCalledTimes(2)
    r.watch.drop('tray')
    expect(r.watch.running).toBe(true)
    expect(r.watch.snapshot().rows.length).toBe(1)
    // a holder that never held, or lets go twice, stops nothing
    r.watch.drop('tray')
    r.watch.drop('nobody')
    expect(r.watch.running).toBe(true)
    r.watch.drop('windows')
    expect(r.watch.running).toBe(false)
    expect(r.listening()).toBe(false)
    expect(r.watch.snapshot().rows).toEqual([])
  })

  it('gives its state whole: every host with its link, every brief, and ready once each host in reach has answered', async () => {
    const r = rig({ mac: [brief({ id: 'a' })], box: [brief({ id: 'b' })] })
    r.hosts[1].up = false
    expect(r.watch.state().ready).toBe(false)
    r.watch.start()
    expect(r.watch.state()).toMatchObject({ ready: false, masters: [] })
    await r.settle()
    // the box is out of reach: nothing waits on it
    expect(r.watch.state()).toEqual({
      hosts: [{ id: 'mac', name: 'This Mac', up: true }, { id: 'box', name: 'The box', up: false }],
      masters: [{ hostId: 'mac', brief: expect.objectContaining({ id: 'a' }) }],
      ready: true
    })
    // its link comes up: not ready again until it has answered
    r.hosts[1].up = true
    r.watch.linkUp('box')
    expect(r.watch.state().ready).toBe(false)
    await r.settle()
    expect(r.watch.state()).toMatchObject({ ready: true, masters: [{ hostId: 'mac' }, { hostId: 'box', brief: { id: 'b' } }] })
    r.watch.stop()
    expect(r.watch.state()).toMatchObject({ ready: false, masters: [] })
  })

  it('wakes once when a needs-you item expires', async () => {
    vi.useFakeTimers()
    try {
      let now = NOW
      const hosts: WatchedHost[] = [{ id: 'mac', name: 'This Mac', up: true }]
      const watch = new MastersWatch({
        localId: 'mac',
        hosts: () => hosts,
        ask: async () => answerOf([brief({ status: 'idle', needs: [{ id: 'n', title: 'Enter the code', at: NOW, expiresAt: NOW + 60_000 }] })]),
        onLocal: () => () => {},
        now: () => now
      })
      const changes = vi.fn()
      watch.onChange(changes)
      watch.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(watch.snapshot(now).rows).toHaveLength(1)
      changes.mockClear()
      now = NOW + 60_100
      await vi.advanceTimersByTimeAsync(60_100)
      expect(changes).toHaveBeenCalledTimes(1)
      expect(watch.snapshot(now).rows).toEqual([])
      watch.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('mastersBrief', () => {
  it('one brief per unarchived master, from plain reads alone: its line, needs, newest failed step and threads out here and elsewhere', async () => {
    const metas = [
      meta({ id: 'm1' }),
      meta({ id: 'gone', archived: true }),
      meta({ id: 'child', isMaster: false, masterId: 'm1', title: 'Build it', status: 'waiting' }),
      meta({ id: 'over', isMaster: false, masterId: 'm1', title: 'Done', status: 'idle' }),
      meta({ id: 'shelved', isMaster: false, masterId: 'm1', status: 'running', archived: true }),
      meta({ id: 'sub', parentId: 'm1' }),
      // threads here of a master that lives on another host: this host's own word of them
      meta({ id: 'theirs', isMaster: false, masterId: 'far-master', title: 'For a far master', status: 'running' }),
      meta({ id: 'theirs-done', isMaster: false, masterId: 'far-master', status: 'idle' })
    ]
    const state = {
      steps: [{ id: 's', name: 'Gate', kind: 'gate', status: 'failed', detail: '', at: NOW, endedAt: NOW, log: [] }],
      needs: [{ id: 'n', title: 'Approve the release', at: NOW }]
    } as unknown as Pick<BatchState, 'steps' | 'needs'>
    const asked: string[] = []
    const briefs = await mastersBrief({
      hostId: 'box',
      listRaw: () => metas,
      failure: () => ({ kind: 'rate_limited', account: null, summary: 'Fable limit reached', cause: '' }),
      batch: (id) => (asked.push(id), state),
      farThreads: () => [
        { sessionId: 'far', environmentId: 'pc', title: 'Render it', status: 'running' },
        { sessionId: 'far-done', environmentId: 'pc', title: 'Rendered', status: 'done' }
      ],
      line: async () => ({ line: 'Gate failed, fixing', at: NOW - 5 }),
      now: () => NOW
    })
    expect(asked).toEqual(['m1'])
    expect(briefs.out).toEqual([{ id: 'theirs', title: 'For a far master', status: 'running', masterId: 'far-master' }])
    expect(briefs.masters).toEqual([
      {
        id: 'm1',
        title: 'Docket Philosophy',
        status: 'watching',
        failure: { summary: 'Fable limit reached', cap: true },
        updatedAt: NOW,
        readAt: NOW,
        line: 'Gate failed, fixing',
        lineAt: NOW - 5,
        needs: [{ id: 'n', title: 'Approve the release', at: NOW }],
        failedStep: { name: 'Gate', at: NOW },
        threads: [
          { id: 'child', title: 'Build it', status: 'waiting', host: 'box' },
          { id: 'far', title: 'Render it', status: 'running', host: 'pc' }
        ]
      }
    ])
  })

  it('a batch that archived its threads at its end still says it finished', async () => {
    const briefs = await mastersBrief({
      hostId: 'box',
      listRaw: () => [meta({ id: 'm1', status: 'idle' })],
      failure: () => null,
      batch: () => ({ steps: [], needs: [], landed: ['a', 'b'], finishedAt: NOW - 9 }),
      farThreads: () => [],
      line: async () => null,
      now: () => NOW
    })
    expect(briefs.masters[0].landed).toEqual({ titles: [], count: 2, at: NOW - 9 })
  })

  it('says what a batch landed, newest first, and the master a sub-master sits under', async () => {
    const metas = [
      meta({ id: 'm1', masterId: 'top' }),
      meta({ id: 'a', isMaster: false, masterId: 'm1', title: 'Settings sheet', status: 'idle' }),
      meta({ id: 'b', isMaster: false, masterId: 'm1', title: 'Pricing tiers', status: 'done' }),
      meta({ id: 'not-mine', isMaster: false, masterId: 'other', title: 'Elsewhere', status: 'idle' })
    ]
    const briefs = await mastersBrief({
      hostId: 'box',
      listRaw: () => metas,
      failure: () => null,
      // the stored list: a landing whose thread was archived since, one of another batch's ids, one on another host
      batch: () => ({ steps: [], needs: [], landed: ['a', 'archived', 'not-mine', 'pc:far-done', 'b'], landedCount: 5, finishedAt: NOW - 9, blocked: { sessionId: 'a', why: 'stopped' as const } }),
      farThreads: () => [{ sessionId: 'far-done', environmentId: 'pc', title: 'Rendered', status: 'done' }],
      line: async () => null,
      now: () => NOW
    })
    // every landing the batch recorded counts; the two newest it can still name are said
    expect(briefs.masters[0]).toMatchObject({ id: 'm1', parent: 'top', landed: { titles: ['Pricing tiers', 'Rendered'], count: 5, at: NOW - 9 } })
    expect(briefs.masters[0].blocked).toEqual({ id: 'a', title: 'Settings sheet', why: 'stopped', host: 'box' })
    expect(MasterBriefSchema.safeParse(briefs.masters[0]).success).toBe(true)
  })
  it('asks every master\'s line at once, and keeps each master\'s own line and threads', async () => {
    const metas = [meta({ id: 'm1' }), meta({ id: 'm2' }), meta({ id: 'a', isMaster: false, masterId: 'm2', title: 'A', status: 'running' })]
    const waiting: ((v: { line: string; at: number }) => void)[] = []
    const asked: string[] = []
    const answer = mastersBrief({
      hostId: 'box',
      listRaw: () => metas,
      failure: () => null,
      batch: () => ({ steps: [], needs: [] }),
      farThreads: () => [],
      line: (id) => (asked.push(id), new Promise((resolve) => waiting.push(resolve))),
      now: () => NOW
    })
    await Promise.resolve()
    expect(asked).toEqual(['m1', 'm2'])
    waiting[1]({ line: 'Two', at: 2 })
    waiting[0]({ line: 'One', at: 1 })
    const briefs = await answer
    expect(briefs.masters.map((m) => [m.id, m.line, m.threads.map((t) => t.id)])).toEqual([['m1', 'One', []], ['m2', 'Two', ['a']]])
  })
})

describe('mastersBrief: a thread at rest that its batch still counts at work', () => {
  const read = (metas: SessionMeta[], far: Parameters<typeof mastersBrief>[0]['farThreads'] = () => [], landing?: (id: string) => boolean) =>
    mastersBrief({ hostId: 'box', listRaw: () => metas, failure: () => null, batch: () => ({ steps: [], needs: [] }), farThreads: far, ...(landing ? { landing } : {}), line: async () => null, now: () => NOW })

  it('keeps a thread here whose landing still runs, as watching, and lets it go when the landing ends', async () => {
    const metas = [
      meta({ id: 'm1' }),
      meta({ id: 'lands', isMaster: false, masterId: 'm1', title: 'Lands', status: 'idle' }),
      meta({ id: 'theirs', isMaster: false, masterId: 'far-master', title: 'For a far master', status: 'idle' })
    ]
    let on = true
    const briefs = await read(metas, () => [], (id) => on && (id === 'lands' || id === 'theirs'))
    expect(briefs.masters[0].threads).toEqual([{ id: 'lands', title: 'Lands', status: 'watching', host: 'box' }])
    expect(briefs.out).toEqual([{ id: 'theirs', title: 'For a far master', status: 'watching', masterId: 'far-master' }])
    on = false
    const after = await read(metas, () => [], () => on)
    expect([after.masters[0].threads, after.out]).toEqual([[], []])
  })

  it('keeps a far thread whose host says its landing still runs, as watching', async () => {
    const briefs = await read([meta({ id: 'm1' })], () => [
      { sessionId: 'far', environmentId: 'pc', title: 'Far', status: 'done', landing: true },
      { sessionId: 'far-over', environmentId: 'pc', title: 'Over', status: 'done', landing: false }
    ])
    expect(briefs.masters[0].threads).toEqual([{ id: 'far', title: 'Far', status: 'watching', host: 'pc' }])
  })

  it('says a thread at rest over live subagents, at any depth, watching; an archived or finished one lifts nothing', async () => {
    const metas = [
      meta({ id: 'm1' }),
      meta({ id: 'a', isMaster: false, masterId: 'm1', title: 'A', status: 'idle' }),
      meta({ id: 'a-agent', isMaster: false, parentId: 'a', status: 'idle' }),
      meta({ id: 'a-deep', isMaster: false, parentId: 'a-agent', status: 'running' }),
      meta({ id: 'b', isMaster: false, masterId: 'm1', title: 'B', status: 'idle' }),
      meta({ id: 'b-gone', isMaster: false, parentId: 'b', status: 'running', archived: true }),
      meta({ id: 'b-over', isMaster: false, parentId: 'b', status: 'idle' })
    ]
    const briefs = await read(metas)
    expect(briefs.masters[0].threads).toEqual([{ id: 'a', title: 'A', status: 'watching', host: 'box' }])
  })
})

describe('MastersWatch: the order two hosts answer in at a start (R1-S3)', () => {
  // The master runs on the box; its thread runs on this Mac. Each host's read can come first.
  const boxMaster = (status: string) => brief({ id: 'm1', status: 'idle', threads: [{ id: 'c1', title: 'Build it', status, host: 'mac' }] })

  it("the Mac's answer that its thread asks, heard before the box's master exists here, still shows the question", async () => {
    let answerBox: (briefs: MasterBrief[]) => void = () => {}
    const r = rig({})
    r.ask.mockImplementation(async (id: string) =>
      id === 'box' ? new Promise<MasterBriefs>((resolve) => (answerBox = (briefs) => resolve(answerOf(briefs)))) : answerOf([], [{ id: 'c1', title: 'Build it', status: 'waiting', masterId: 'm1' }])
    )
    r.watch.start()
    await r.settle()
    // The box's slower read still says the thread runs.
    answerBox([boxMaster('running')])
    await r.settle()
    expect(r.watch.snapshot().rows).toMatchObject([{ hostId: 'box', id: 'm1', says: 'Build it needs you', needsHim: true }])
  })

  it("the Mac's answer that he already answered the thread is not undone by the box's older record", async () => {
    let answerBox: (briefs: MasterBrief[]) => void = () => {}
    const r = rig({})
    r.ask.mockImplementation(async (id: string) =>
      id === 'box' ? new Promise<MasterBriefs>((resolve) => (answerBox = (briefs) => resolve(answerOf(briefs)))) : answerOf([], [{ id: 'c1', title: 'Build it', status: 'running', masterId: 'm1' }])
    )
    r.watch.start()
    await r.settle()
    answerBox([boxMaster('waiting')])
    await r.settle()
    expect(r.watch.snapshot().rows).toMatchObject([{ hostId: 'box', id: 'm1', needsHim: false }])
  })

  it("a push from the Mac after its answer and before the box's keeps that word current", async () => {
    let answerBox: (briefs: MasterBrief[]) => void = () => {}
    const r = rig({})
    r.ask.mockImplementation(async (id: string) =>
      id === 'box' ? new Promise<MasterBriefs>((resolve) => (answerBox = (briefs) => resolve(answerOf(briefs)))) : answerOf([], [{ id: 'c1', title: 'Build it', status: 'running', masterId: 'm1' }])
    )
    r.watch.start()
    await r.settle()
    r.local({ push: 'session', session: meta({ id: 'c1', isMaster: false, masterId: 'm1', title: 'Build it', status: 'waiting' }) })
    answerBox([boxMaster('running')])
    await r.settle()
    expect(r.watch.snapshot().rows).toMatchObject([{ hostId: 'box', id: 'm1', says: 'Build it needs you', needsHim: true }])
  })
})

it('the initial brief includes nested questions under a master, an idle batch child and a far master’s child', async () => {
  const metas = [
    meta({ id: 'm' }),
    meta({ id: 'c', isMaster: false, masterId: 'm', status: 'idle' }),
    meta({ id: 'other', isMaster: false, masterId: 'far', status: 'running' }),
    meta({ id: 'nested', parentId: 'm' }),
    ...['nested', 'c', 'other'].map(parentId => meta({ id: 'agent-' + parentId, parentId, status: 'waiting' }))
  ]
  const read = () => mastersBrief({
    hostId: 'box', listRaw: () => metas, failure: () => null, batch: () => ({ steps: [] }),
    farThreads: () => [], line: async () => null
  })
  const { masters, out } = await read()
  expect(masters[0]).toMatchObject({ asks: true, threads: [{ id: 'c', asks: true }] })
  expect(out).toMatchObject([{ id: 'other', asks: true }])
  for (const m of metas) if (m.parentId) m.status = 'running'
  const clear = await read()
  expect(clear.masters[0].asks).toBeFalsy()
  // the idle child's agent runs on: the batch still counts the child at work, asking nothing
  expect(clear.masters[0].threads).toEqual([{ id: 'c', title: 'Docket Philosophy', status: 'watching', host: 'box' }])
  expect(clear.out[0].asks).toBeFalsy()
  for (const m of metas) if (m.parentId) m.status = 'idle'
  expect((await read()).masters[0].threads).toHaveLength(0)
})

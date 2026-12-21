import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SisterExchange } from '@shared/contract-sister'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { withSources } from '@shared/sister'
import { BoardDigests } from '../boardDigest'
import { openDb, Store } from '../db'
import { ThreadScheduler } from '../scheduler'
import { foldExchanges, SisterFolder } from './answers'
import { SISTER_DELTA_COALESCE_MS, Sisters, type SisterDelta, type SisterRegistry, type SisterStore } from './open'

const row = (seq: number, event: AgentEvent, ts = seq * 1000, sessionId = 'sis'): EventRow => ({ seq, sessionId, ts, event })
const titles = (id: string) => (id === 't1' ? 'Build the log' : null)

describe('SisterFolder', () => {
  const asked = (): EventRow[] => [
    row(1, { type: 'user-text', text: 'Where is it at?', model: 'claude-fable-5-2' }, 1000),
    row(2, { type: 'assistant-text', text: 'Landed.', delta: false, msgId: 'm1', blockIndex: 0 }, 1500),
    row(3, { type: 'turn-complete' }, 2000),
    row(4, { type: 'status', status: 'idle' }, 2001)
  ]

  it('keeps a compaction at rest on the answer it follows, and its turn never moves that answer', () => {
    const folder = new SisterFolder(titles)
    for (const r of asked()) folder.feed(r)
    const before = folder.newest()!
    expect(folder.feed(row(5, { type: 'status', status: 'running' }, 9000)).kind).toBe('none')
    expect(folder.feed(row(6, { type: 'compaction', phase: 'start' }, 9100)).kind).toBe('milestone')
    expect(folder.compacting).toBe(true)
    // The CLI says it again every 30 s: one record.
    expect(folder.feed(row(7, { type: 'compaction', phase: 'start' }, 39_100)).kind).toBe('none')
    expect(folder.feed(row(8, { type: 'compaction', phase: 'done', trigger: 'manual', preTokens: 151_000, postTokens: 9_000, durationMs: 41_000 }, 50_100)).kind).toBe('milestone')
    expect(folder.feed(row(9, { type: 'turn-complete' }, 50_200)).kind).toBe('none')
    expect(folder.feed(row(10, { type: 'status', status: 'idle' }, 50_201)).kind).toBe('none')
    const after = folder.newest()!
    expect(after).toMatchObject({ state: 'done', endedAt: before.endedAt, answer: 'Landed.', error: null })
    expect(after.compactions).toEqual([{ id: 6, phase: 'done', startedAt: 9100, endedAt: 50_100, trigger: 'manual', preTokens: 151_000, postTokens: 9_000, durationMs: 41_000 }])
    expect(folder.compacting).toBe(false)
    expect(folder.compactedAt).toBe(50_100)
    // The same rows read back from the log fold the same.
    expect(foldExchanges([...asked(), row(5, { type: 'status', status: 'running' }, 9000), row(6, { type: 'compaction', phase: 'start' }, 9100), row(8, { type: 'compaction', phase: 'done', trigger: 'manual', preTokens: 151_000, postTokens: 9_000, durationMs: 41_000 }, 50_100), row(9, { type: 'turn-complete' }, 50_200)], 'idle', titles)).toEqual(folder.exchanges())
  })

  it('a compaction that fails says why, and one whose turn ends with no outcome reads stopped', () => {
    const failed = new SisterFolder(titles)
    for (const r of asked()) failed.feed(r)
    failed.feed(row(5, { type: 'compaction', phase: 'failed', trigger: 'manual', error: 'Her model cannot compact.' }, 9000))
    expect(failed.newest()!.compactions).toEqual([{ id: 5, phase: 'failed', startedAt: 9000, endedAt: 9000, trigger: 'manual', error: 'Her model cannot compact.' }])
    expect(failed.newest()).toMatchObject({ state: 'done', error: null })

    const stopped = new SisterFolder(titles)
    for (const r of asked()) stopped.feed(r)
    stopped.feed(row(5, { type: 'compaction', phase: 'start' }, 9000))
    expect(stopped.feed(row(6, { type: 'status', status: 'stopped' }, 9500)).kind).toBe('milestone')
    expect(stopped.newest()).toMatchObject({ state: 'done', endedAt: 2000, compactions: [{ id: 5, phase: 'stopped', startedAt: 9000, endedAt: 9500 }] })

    // A host that went down mid-compaction: at rest with one still open, it ended with no outcome.
    const cut = new SisterFolder(titles)
    for (const r of asked()) cut.feed(r)
    cut.feed(row(5, { type: 'compaction', phase: 'start' }, 9000))
    expect(cut.setLive('idle')).toBe(true)
    expect(cut.compacting).toBe(false)
    expect(cut.newest()!.compactions![0]).toMatchObject({ phase: 'stopped' })

    // The same with his next question as the first row after it: the answer before keeps no spinner.
    const asksOn = new SisterFolder(titles)
    for (const r of asked()) asksOn.feed(r)
    asksOn.feed(row(5, { type: 'compaction', phase: 'start' }, 9000))
    asksOn.feed(row(6, { type: 'user-text', text: 'And now?' }, 20_000))
    expect(asksOn.compacting).toBe(false)
    expect(asksOn.exchanges()[0]!.compactions).toEqual([{ id: 5, phase: 'stopped', startedAt: 9000, endedAt: 20_000 }])
  })

  it("a compaction's own turn never stamps the answer before it: its error, its stop, or a turn with no compaction row at all", () => {
    // It fails with an error row and no outcome of its own: the row says why, her answer keeps no error.
    const failed = new SisterFolder(titles)
    for (const r of asked()) failed.feed(r)
    failed.feed(row(5, { type: 'status', status: 'running' }, 9000))
    failed.feed(row(6, { type: 'compaction', phase: 'start' }, 9100))
    expect(failed.feed(row(7, { type: 'error', message: 'The model is at its limit.' }, 9400)).kind).toBe('milestone')
    expect(failed.feed(row(8, { type: 'status', status: 'error' }, 9401)).kind).toBe('none')
    expect(failed.newest()).toMatchObject({ state: 'done', endedAt: 2000, error: null, compactions: [{ id: 6, phase: 'failed', endedAt: 9400, error: 'The model is at its limit.' }] })

    // His Stop of it: the stop's own line says nothing, and the settle closes the row as stopped.
    const stopped = new SisterFolder(titles)
    for (const r of asked()) stopped.feed(r)
    stopped.feed(row(5, { type: 'status', status: 'running' }, 9000))
    stopped.feed(row(6, { type: 'compaction', phase: 'start' }, 9100))
    expect(stopped.feed(row(7, { type: 'error', message: 'Stopped', stopped: true }, 9300)).kind).toBe('none')
    stopped.feed(row(8, { type: 'status', status: 'idle', stopped: true }, 9301))
    expect(stopped.newest()).toMatchObject({ state: 'done', endedAt: 2000, error: null, compactions: [{ phase: 'stopped', endedAt: 9301 }] })

    // The turn ends before any compaction row came: an answer that was stopped stays stopped, at its own end.
    const bare = new SisterFolder(titles)
    bare.feed(row(1, { type: 'user-text', text: 'Where is it at?' }, 1000))
    bare.feed(row(2, { type: 'status', status: 'stopped' }, 1500))
    bare.feed(row(3, { type: 'status', status: 'running' }, 9000))
    bare.feed(row(4, { type: 'error', message: 'Nothing to compact.' }, 9100))
    bare.feed(row(5, { type: 'turn-complete' }, 9200))
    bare.feed(row(6, { type: 'status', status: 'idle' }, 9201))
    expect(bare.newest()).toMatchObject({ state: 'stopped', endedAt: 1500, error: null })

    // A failure with no turn of its own, after her answer ended (a compact whose harness never started): not hers.
    const late = new SisterFolder(titles)
    for (const r of asked()) late.feed(r)
    expect(late.feed(row(5, { type: 'error', message: 'stopped while booting' }, 9000)).kind).toBe('none')
    expect(late.feed(row(6, { type: 'status', status: 'error' }, 9001)).kind).toBe('none')
    expect(late.newest()).toMatchObject({ state: 'done', endedAt: 2000, error: null })

    // A failed answer tried again is her answer going on: its words and its end are hers.
    const again = new SisterFolder(titles)
    again.feed(row(1, { type: 'user-text', text: 'Where is it at?' }, 1000))
    again.feed(row(2, { type: 'error', message: 'Overloaded.' }, 1400))
    again.feed(row(3, { type: 'status', status: 'error' }, 1500))
    again.feed(row(4, { type: 'status', status: 'running' }, 2000))
    again.feed(row(5, { type: 'assistant-text', text: 'Landed.', delta: false, msgId: 'm', blockIndex: 0 }, 2500))
    again.feed(row(6, { type: 'turn-complete' }, 2600))
    expect(again.newest()).toMatchObject({ state: 'done', endedAt: 2600, answer: 'Landed.' })
  })

  it('a compaction inside an answer rides it, and an answer sent again after one goes on', () => {
    const auto = new SisterFolder(titles)
    auto.feed(row(1, { type: 'user-text', text: 'Read it all?' }, 1000))
    auto.feed(row(2, { type: 'compaction', phase: 'start' }, 1100))
    auto.feed(row(3, { type: 'compaction', phase: 'done', trigger: 'auto', preTokens: 160_000, postTokens: 12_000 }, 1900))
    auto.feed(row(4, { type: 'assistant-text', text: 'All read.', delta: false, msgId: 'm', blockIndex: 0 }, 2500))
    auto.feed(row(5, { type: 'turn-complete' }, 2600))
    expect(auto.newest()).toMatchObject({ state: 'done', endedAt: 2600, answer: 'All read.', compactions: [{ id: 2, phase: 'done', trigger: 'auto', preTokens: 160_000, postTokens: 12_000 }] })

    // The host made room for a refused turn and sent it again: her words after the compaction are her answer.
    const again = new SisterFolder(titles)
    again.feed(row(1, { type: 'user-text', text: 'Read it all?' }, 1000))
    again.feed(row(2, { type: 'turn-complete' }, 1200))
    again.feed(row(3, { type: 'compaction', phase: 'done', overflow: true, preTokens: 210_000, postTokens: 9_000 }, 1900))
    again.feed(row(4, { type: 'status', status: 'running' }, 1950))
    again.feed(row(5, { type: 'assistant-text', text: 'All read.', delta: false, msgId: 'm', blockIndex: 0 }, 2500))
    again.feed(row(6, { type: 'turn-complete' }, 2600))
    expect(again.newest()).toMatchObject({ state: 'done', endedAt: 2600, answer: 'All read.' })
  })

  it('matches foldExchanges identically across multi-exchange histories and preserves settled exchange identity', () => {
    const rows: EventRow[] = [
      row(1, { type: 'user-text', text: 'First question?', model: 'claude-fable-5-2' }, 1000),
      row(2, { type: 'thinking', text: 'pondering', delta: false }, 1100),
      row(3, { type: 'tool-call', callId: 'c1', name: 'mcp__sister__batch_now', input: {} }, 1200),
      row(4, { type: 'tool-result', callId: 'c1', output: withSources([{ kind: 'board', id: 'm1', name: 'the board', changedAt: 5 }], 'rows'), isError: false }, 1300),
      row(5, { type: 'tool-call', callId: 'c2', name: 'mcp__sister__thread_read', input: { thread: 't1' } }, 1400),
      row(6, { type: 'tool-result', callId: 'c2', output: withSources([{ kind: 'thread', id: 't1', name: 'Build the log', type: 'implementation', changedAt: 9 }], 'ok'), isError: false }, 1500),
      row(7, { type: 'assistant-text', text: 'Part ', delta: true, msgId: 'm1', blockIndex: 0 }, 1600),
      row(8, { type: 'assistant-text', text: 'one.', delta: true, msgId: 'm1', blockIndex: 0 }, 1700),
      row(9, { type: 'assistant-text', text: 'Part one.', delta: false, msgId: 'm1', blockIndex: 0 }, 1800),
      row(10, { type: 'tool-call', callId: 'c3', name: 'mcp__sister__file_page', input: { title: 'Summary', parts: [] } }, 1900),
      row(11, { type: 'tool-result', callId: 'c3', output: withSources([{ kind: 'resource', id: 'r1', name: 'Summary', changedAt: 20 }], 'filed'), isError: false }, 2000),
      row(12, { type: 'turn-complete' }, 2100),
      row(13, { type: 'user-text', text: 'Second question?', model: 'claude-fable-5-2' }, 3000),
      row(14, { type: 'tool-call', callId: 'c4', name: 'mcp__sister__cannot_know', input: { settle: 'A test run' } }, 3100),
      row(15, { type: 'assistant-text', text: 'Not ', delta: true, msgId: 'm2', blockIndex: 0 }, 3200),
      row(16, { type: 'assistant-text', text: 'sure.', delta: true, msgId: 'm2', blockIndex: 0 }, 3300)
    ]

    const folder = new SisterFolder(titles)
    const kinds: string[] = []
    for (const r of rows) kinds.push(folder.feed(r).kind)
    // Duplicate seq is ignored cleanly.
    expect(folder.feed(rows[15]!).kind).toBe('none')

    const beforeNextDelta = folder.exchanges()
    expect(beforeNextDelta).toEqual(foldExchanges(rows, 'running', titles))

    // Streaming another delta updates exchange #2 without replacing settled exchange #1's object reference.
    const res = folder.feed(row(17, { type: 'assistant-text', text: ' Yet.', delta: true, msgId: 'm2', blockIndex: 0 }, 3400))
    expect(res).toEqual({ kind: 'delta', id: 13, delta: ' Yet.', firstWordAt: 3200 })
    const afterNextDelta = folder.exchanges()
    expect(afterNextDelta[0]).toBe(beforeNextDelta[0])
    expect(afterNextDelta[1]!.answer).toBe('Not sure. Yet.')

    // Matching final block emits 'none' (no redundant wire push).
    const sameFinal = folder.feed(row(18, { type: 'assistant-text', text: 'Not sure. Yet.', delta: false, msgId: 'm2', blockIndex: 0 }, 3500))
    expect(sameFinal.kind).toBe('none')

    // Reconcile live status when session stopped without turn-complete.
    expect(folder.setLive('idle')).toBe(true)
    expect(folder.exchanges()).toEqual(foldExchanges([...rows, row(17, { type: 'assistant-text', text: ' Yet.', delta: true, msgId: 'm2', blockIndex: 0 }, 3400)], 'idle', titles))

    // Milestone vs delta classification checks: thinking = none, user/tools/first-word/turn-complete = milestone, follow-up text = delta.
    expect(kinds[0]).toBe('milestone')
    expect(kinds[1]).toBe('none')
    expect(kinds[2]).toBe('milestone')
    expect(kinds[6]).toBe('milestone')
    expect(kinds[7]).toBe('delta')
    expect(kinds[8]).toBe('none')
    expect(kinds[11]).toBe('milestone')
  })
})

describe('Sisters RAM cache, immediate milestones, delta coalescing and warm-up', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function harness(opts: { sisterStatus?: SessionMeta['status']; sisterContext1m?: boolean; withSister?: boolean } = {}) {
    let now = 10_000
    const master: SessionMeta = {
      id: 'm1',
      title: 'Master',
      provider: 'claude',
      model: 'claude-fable-5-2',
      reasoning: 'high',
      context1m: false,
      fast: false,
      status: 'running',
      isMaster: true,
      workspaceId: 'w1',
      createdAt: 1,
      updatedAt: 1
    } as SessionMeta
    const sister: SessionMeta = {
      id: 's1',
      title: 'Sister',
      provider: 'claude',
      model: 'claude-fable-5-2',
      reasoning: 'high',
      context1m: opts.sisterContext1m ?? false,
      fast: false,
      status: opts.sisterStatus ?? 'idle',
      workspaceId: 'w1',
      createdAt: 1,
      updatedAt: 1
    } as SessionMeta

    const sisterEventListeners = new Set<(r: EventRow) => void>()
    const sisterMetaListeners = new Set<(m: SessionMeta) => void>()
    const sisterEventsAsync = vi.fn(async () => ({
      rows: [
        row(1, { type: 'user-text', text: 'Old Q?' }, 1000, 's1'),
        row(2, { type: 'assistant-text', text: 'Old A.', delta: false, msgId: 'old', blockIndex: 0 }, 1100, 's1'),
        row(3, { type: 'turn-complete' }, 1200, 's1')
      ],
      hasMore: false
    }))
    const eventsSync = vi.fn(() => [])
    const preconnectIdle = vi.fn(() => true)
    const preconnectSister = vi.fn()
    const tune = vi.fn(async (_id: string, patch: { model?: string; context1m?: boolean; fast?: boolean }) => {
      if (patch.model !== undefined) sister.model = patch.model
      if (patch.context1m !== undefined) sister.context1m = patch.context1m
      if (patch.fast !== undefined) sister.fast = patch.fast
    })
    const settings = new Map<string, string>()
    let hasSister = opts.withSister ?? true

    const registry: SisterRegistry = {
      get: (id) => (id === 'm1' ? master : hasSister && id === 's1' ? sister : null),
      getProject: () => null,
      resolveThreadDefaults: () => ({ provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', context1m: false, fast: false }) as never,
      sisterOf: (id) => (hasSister && id === 's1' ? 'm1' : null),
      create: vi.fn(async () => sister),
      send: vi.fn(async () => {}),
      tune,
      interrupt: vi.fn(async () => {}),
      compact: vi.fn(async () => {}),
      contextUsage: vi.fn(async () => null),
      append: vi.fn(),
      setArchived: vi.fn(async () => {}),
      delete: vi.fn(async () => {}),
      events: eventsSync,
      sisterEventsAsync,
      preconnectIdle,
      preconnectSister,
      onMeta: () => () => {},
      onRemoved: () => () => {},
      onSisterMeta: (l) => {
        sisterMetaListeners.add(l)
        return () => sisterMetaListeners.delete(l)
      },
      onSisterEvent: (l) => {
        sisterEventListeners.add(l)
        return () => sisterEventListeners.delete(l)
      }
    }
    const store: SisterStore = {
      sisterFor: (m) => (hasSister && m === 'm1' ? 's1' : null),
      sistersOf: () => (hasSister ? ['s1'] : []),
      rowExists: () => true,
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => {
        if (v === null) settings.delete(k)
        else settings.set(k, v)
      }
    }
    const sisters = new Sisters({ registry, store, now: () => now })
    const detach = sisters.attach()
    const milestones: SisterExchange[] = []
    const deltas: SisterDelta[] = []
    sisters.onChange((_m, ex) => milestones.push(ex))
    sisters.onDelta((_m, d) => deltas.push(d))
    return {
      sisters,
      detach,
      milestones,
      deltas,
      sisterEventsAsync,
      eventsSync,
      preconnectIdle,
      preconnectSister,
      tune,
      emitEvent: (r: EventRow) => {
        for (const l of sisterEventListeners) l(r)
      },
      advance: (ms: number) => {
        now += ms
        vi.advanceTimersByTime(ms)
      },
      setHasSister: (v: boolean) => (hasSister = v)
    }
  }

  it('loads once via interactive worker read and answers subsequent views from RAM with zero DB reads', async () => {
    const h = harness()
    try {
      const first = await h.sisters.viewAsync('m1')
      expect(first.exchanges).toHaveLength(1)
      expect(h.sisterEventsAsync).toHaveBeenCalledTimes(1)
      expect(h.eventsSync).toHaveBeenCalledTimes(0)

      const second = await h.sisters.viewAsync('m1')
      const third = h.sisters.view('m1')
      expect(second.exchanges[0]!.answer).toBe('Old A.')
      expect(third.exchanges[0]!.answer).toBe('Old A.')
      expect(h.sisterEventsAsync).toHaveBeenCalledTimes(1)
      expect(h.eventsSync).toHaveBeenCalledTimes(0)
    } finally {
      h.detach()
    }
  })

  it('pushes milestones at 0ms and coalesces streaming deltas on leading+trailing edge without double-firing', async () => {
    vi.useFakeTimers()
    const h = harness()
    try {
      await h.sisters.viewAsync('m1')

      // user-text -> 0ms milestone
      h.emitEvent(row(4, { type: 'user-text', text: 'Live Q?' }, 10_000, 's1'))
      expect(h.milestones).toHaveLength(1)
      expect(h.milestones[0]!.question).toBe('Live Q?')

      // first word -> 0ms milestone
      h.emitEvent(row(5, { type: 'assistant-text', text: 'Hello ', delta: true, msgId: 'm', blockIndex: 0 }, 10_010, 's1'))
      expect(h.milestones).toHaveLength(2)
      expect(h.milestones[1]!.answer).toBe('Hello ')
      expect(h.deltas).toHaveLength(0)

      // Next delta -> leading edge immediately (0ms), carrying pre-append offset
      h.emitEvent(row(6, { type: 'assistant-text', text: 'world', delta: true, msgId: 'm', blockIndex: 0 }, 10_020, 's1'))
      expect(h.deltas).toHaveLength(1)
      expect(h.deltas[0]!.delta).toBe('world')
      expect(h.deltas[0]!.offset).toBe('Hello '.length)

      // Two rapid follow-ups within SISTER_DELTA_COALESCE_MS coalesce into ONE trailing emit
      h.advance(10)
      h.emitEvent(row(7, { type: 'assistant-text', text: ' one', delta: true, msgId: 'm', blockIndex: 0 }, 10_030, 's1'))
      h.advance(10)
      h.emitEvent(row(8, { type: 'assistant-text', text: ' two', delta: true, msgId: 'm', blockIndex: 0 }, 10_040, 's1'))
      expect(h.deltas).toHaveLength(1)

      h.advance(SISTER_DELTA_COALESCE_MS)
      expect(h.deltas).toHaveLength(2)
      expect(h.deltas[1]!.delta).toBe(' one two')
      expect(h.deltas[1]!.offset).toBe('Hello world'.length)

      // A delta right after the trailing flush MUST NOT immediately double-fire (existing.lastSentAt is retained).
      h.advance(5)
      h.emitEvent(row(9, { type: 'assistant-text', text: ' three', delta: true, msgId: 'm', blockIndex: 0 }, 10_060, 's1'))
      expect(h.deltas).toHaveLength(2)
      h.advance(SISTER_DELTA_COALESCE_MS)
      expect(h.deltas).toHaveLength(3)
      expect(h.deltas[2]!.delta).toBe(' three')

      // turn-complete -> 0ms milestone, clears delta state
      h.emitEvent(row(10, { type: 'turn-complete' }, 10_100, 's1'))
      expect(h.milestones).toHaveLength(3)
      expect(h.milestones[2]!.state).toBe('done')
      expect(h.milestones[2]!.answer).toBe('Hello world one two three')
      // Still zero extra DB reads during the entire turn.
      expect(h.sisterEventsAsync).toHaveBeenCalledTimes(1)
    } finally {
      h.detach()
    }
  })

  it('warm: true preconnects TLS when no sister exists, pre-boots when matching, and tunes before boot when settings drifted', async () => {
    const hNone = harness({ withSister: false })
    try {
      await hNone.sisters.viewAsync('m1', undefined, 20, { warm: true })
      expect(hNone.preconnectSister).toHaveBeenCalledTimes(1)
      expect(hNone.preconnectIdle).not.toHaveBeenCalled()
    } finally {
      hNone.detach()
    }

    const hMatch = harness({ withSister: true, sisterContext1m: false })
    try {
      await hMatch.sisters.viewAsync('m1', undefined, 20, { warm: true })
      expect(hMatch.tune).not.toHaveBeenCalled()
      expect(hMatch.preconnectIdle).toHaveBeenCalledWith('s1', { boot: true })
    } finally {
      hMatch.detach()
    }

    const hDrift = harness({ withSister: true, sisterContext1m: true })
    try {
      await hDrift.sisters.viewAsync('m1', undefined, 20, { warm: true })
      await Promise.resolve()
      expect(hDrift.tune).toHaveBeenCalledWith('s1', { context1m: false, fast: false })
      expect(hDrift.preconnectIdle).toHaveBeenCalledWith('s1', { boot: true })
    } finally {
      hDrift.detach()
    }

    const hBusy = harness({ withSister: true, sisterStatus: 'running', sisterContext1m: true })
    try {
      await hBusy.sisters.viewAsync('m1', undefined, 20, { warm: true })
      expect(hBusy.tune).not.toHaveBeenCalled()
      expect(hBusy.preconnectIdle).not.toHaveBeenCalled()
    } finally {
      hBusy.detach()
    }
  })

  it('preserves live rows emitted while a larger-page reload is in flight over a warm cache', async () => {
    const h = harness()
    try {
      // Seed cache with 1 exchange and hasMore: true
      h.sisterEventsAsync.mockResolvedValueOnce({
        rows: [
          row(10, { type: 'user-text', text: 'Q2?' }, 2000, 's1'),
          row(11, { type: 'assistant-text', text: 'A2.', delta: false, msgId: 'm2', blockIndex: 0 }, 2100, 's1'),
          row(12, { type: 'turn-complete' }, 2200, 's1')
        ],
        hasMore: true
      })
      await h.sisters.viewAsync('m1', undefined, 1)

      // Request larger page (2 exchanges): defer resolution so a live row arrives mid-reload
      let resolveBigger!: (v: { rows: EventRow[]; hasMore: boolean }) => void
      h.sisterEventsAsync.mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolveBigger = r
          })
      )
      const biggerP = h.sisters.viewAsync('m1', undefined, 2)
      // Emit a brand-new question while the larger page reload is still in flight
      h.emitEvent(row(13, { type: 'user-text', text: 'Live mid-reload?' }, 3000, 's1'))
      resolveBigger({
        rows: [
          row(1, { type: 'user-text', text: 'Q1?' }, 1000, 's1'),
          row(2, { type: 'assistant-text', text: 'A1.', delta: false, msgId: 'm1', blockIndex: 0 }, 1100, 's1'),
          row(3, { type: 'turn-complete' }, 1200, 's1'),
          row(10, { type: 'user-text', text: 'Q2?' }, 2000, 's1'),
          row(11, { type: 'assistant-text', text: 'A2.', delta: false, msgId: 'm2', blockIndex: 0 }, 2100, 's1'),
          row(12, { type: 'turn-complete' }, 2200, 's1')
        ],
        hasMore: false
      })
      await biggerP
      const after = h.sisters.view('m1', undefined, 10)
      expect(after.exchanges.map((e) => e.question)).toEqual(['Q1?', 'Q2?', 'Live mid-reload?'])
    } finally {
      h.detach()
    }
  })

  it('notifies watching listeners when a live event arrives during a cold uncached viewAsync, and stays silent when none arrives', async () => {
    const h = harness()
    try {
      const changes: SisterExchange[] = []
      h.sisters.onChange((_m, ex) => changes.push(ex))

      let resolveCold!: (v: { rows: EventRow[]; hasMore: boolean }) => void
      h.sisterEventsAsync.mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolveCold = r
          })
      )
      const p1 = h.sisters.viewAsync('m1', undefined, 20)
      // Live event arrives while cache is still empty and cold load is in flight.
      h.emitEvent(row(2, { type: 'assistant-text', text: 'Live while cold.', delta: true, msgId: 'a1', blockIndex: 0 }, 1100, 's1'))
      expect(changes).toHaveLength(0)

      resolveCold({
        rows: [row(1, { type: 'user-text', text: 'Q1?' }, 1000, 's1')],
        hasMore: false
      })
      const v1 = await p1
      expect(v1.exchanges[0]!.answer).toBe('Live while cold.')
      // Other watching sockets receive the deferred live exchange once seeded.
      expect(changes).toHaveLength(1)
      expect(changes[0]!.answer).toBe('Live while cold.')

      // Separate cold load with NO live events during load emits zero spurious pushes.
      const hQuiet = harness()
      try {
        const quietChanges: SisterExchange[] = []
        hQuiet.sisters.onChange((_m, ex) => quietChanges.push(ex))
        hQuiet.sisterEventsAsync.mockResolvedValueOnce({
          rows: [row(1, { type: 'user-text', text: 'Q1?' }, 1000, 's1')],
          hasMore: false
        })
        await hQuiet.sisters.viewAsync('m1', undefined, 20)
        expect(quietChanges).toHaveLength(0)
      } finally {
        hQuiet.detach()
      }
    } finally {
      h.detach()
    }
  })

  it('ignores stale pending deltas if the newest exchange id moved before flush', async () => {
    vi.useFakeTimers()
    const h = harness()
    try {
      const deltas: { id: number; delta: string; offset?: number }[] = []
      h.sisters.onDelta((_m, d) => deltas.push({ id: d.id, delta: d.delta, offset: d.offset }))
      h.emitEvent(row(1, { type: 'user-text', text: 'Q1?' }, 1000, 's1'))
      h.emitEvent(row(2, { type: 'assistant-text', text: 'Hi', delta: true, msgId: 'a1', blockIndex: 0 }, 1010, 's1'))
      // Second delta within 32ms coalesces into pending timer.
      h.emitEvent(row(3, { type: 'assistant-text', text: ' there', delta: true, msgId: 'a1', blockIndex: 0 }, 1020, 's1'))
      // New exchange arrives (milestone clears delta; next question starts id=4).
      h.emitEvent(row(4, { type: 'user-text', text: 'Q2?' }, 1025, 's1'))
      vi.advanceTimersByTime(50)
      // Only the leading delta for exchange 1 was emitted; no mismatched flush against exchange 4.
      expect(deltas).toHaveLength(1)
      expect(deltas[0]!.id).toBe(1)
    } finally {
      h.detach()
      vi.useRealTimers()
    }
  })
})

describe('Store.sisterEventsAsync and BoardDigests.sisterSummary', () => {
  it('pages backwards by user-text, skips thinking rows, and avoids flushing unrelated sessions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-sister-db-'))
    const db = openDb(join(dir, 'test.db'))
    const store = new Store(db)
    try {
      const baseMeta = (id: string, title: string, status: SessionMeta['status']): SessionMeta => ({
        id,
        parentId: null,
        projectId: null,
        workspaceId: null,
        threadType: 'chat',
        planPath: null,
        provider: 'claude',
        model: 'claude-fable-5-2',
        reasoning: 'high',
        agentType: 'explorer',
        title,
        cwd: dir,
        status,
        archived: false,
        pinned: false,
        permission: 'safe',
        fast: false,
        ultrafast: false,
        context1m: false,
        busySince: null,
        pausedAt: null,
        frozenActiveElapsed: 0,
        threadRules: null,
        nativeId: null,
        createdAt: 1,
        updatedAt: 1
      })
      store.insertSession(baseMeta('sis', 'Sister', 'idle'))
      store.insertSession(baseMeta('other', 'Other', 'running'))
      for (let i = 1; i <= 5; i++) {
        store.appendEvent('sis', { type: 'user-text', text: `Q${i}` })
        store.appendEvent('sis', { type: 'thinking', text: `think ${i}`, delta: false })
        store.appendEvent('sis', { type: 'assistant-text', text: `A${i}`, delta: false, msgId: `m${i}`, blockIndex: 0 })
        store.appendEvent('sis', { type: 'turn-complete' })
      }
      store.flushEvents()

      // Queue an unrelated session's pending event and spy on flushEvents.
      const flushSpy = vi.spyOn(store, 'flushEvents')
      store.appendEvent('other', { type: 'assistant-text', text: 'noise', delta: true, msgId: 'o', blockIndex: 0 })

      const page1 = await store.sisterEventsAsync('sis', { maxExchanges: 2 })
      expect(flushSpy).not.toHaveBeenCalled()
      expect(page1.hasMore).toBe(true)
      expect(page1.rows.some((r) => r.event.type === 'thinking')).toBe(false)
      const ex1 = foldExchanges(page1.rows, 'idle', () => null)
      expect(ex1.map((e) => e.question)).toEqual(['Q4', 'Q5'])

      const page2 = await store.sisterEventsAsync('sis', { beforeSeq: ex1[0]!.id, maxExchanges: 2 })
      expect(page2.hasMore).toBe(true)
      const ex2 = foldExchanges(page2.rows, 'idle', () => null)
      expect(ex2.map((e) => e.question)).toEqual(['Q2', 'Q3'])

      const page3 = await store.sisterEventsAsync('sis', { beforeSeq: ex2[0]!.id, maxExchanges: 2 })
      expect(page3.hasMore).toBe(false)
      const ex3 = foldExchanges(page3.rows, 'idle', () => null)
      expect(ex3.map((e) => e.question)).toEqual(['Q1'])

      // Pending row for THIS sister DOES flush so live state is never missed.
      store.appendEvent('sis', { type: 'user-text', text: 'Q6' })
      const pageLive = await store.sisterEventsAsync('sis', { maxExchanges: 1 })
      expect(flushSpy).toHaveBeenCalledTimes(1)
      expect(foldExchanges(pageLive.rows, 'running', () => null).map((e) => e.question)).toEqual(['Q6'])
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('sisterSummary skips done/running tail reads but loads cold waiting children so questions are never missed', async () => {
    const readTail = vi.fn(async (id: string) =>
      id === 'c3'
        ? [row(1, { type: 'question-request', requestId: 'q1', questions: [{ question: 'Ship now?', options: [] }] }, 4000, 'c3')]
        : []
    )
    const todos = vi.fn(() => null)
    const digests = new BoardDigests({
      children: () => [],
      meta: () => null,
      masterOf: () => 'm1',
      todos,
      notesText: (id) => (id === 'c2' ? '## State\nBuilding the thing\n' : '## State\nOld done line\n'),
      readTail,
      watched: () => false,
      readLastStatus: async () => ({ line: 'All clear', at: 5000 })
    })
    const res = await digests.sisterSummary('m1', () => ({
      masterId: 'm1',
      children: [
        { sessionId: 'c1', environmentId: '', title: 'Done task', status: 'done', provider: 'claude', model: 'claude-fable-5-2' },
        { sessionId: 'c2', environmentId: '', title: 'Live task', status: 'running', provider: 'claude', model: 'claude-fable-5-2' },
        { sessionId: 'c3', environmentId: '', title: 'Waiting task', status: 'waiting', provider: 'claude', model: 'claude-fable-5-2' }
      ],
      landed: [],
      pending: [],
      steps: [],
      needs: []
    }) as never)
    expect(res.status?.line).toBe('All clear')
    expect(res.digests['c1']).toBeUndefined()
    expect(res.digests['c2']?.state).toBe('Building the thing')
    expect(res.digests['c3']?.question).toBe('Ship now?')
    expect(readTail).toHaveBeenCalledTimes(1)
    expect(readTail).toHaveBeenCalledWith('c3')
    expect(todos).not.toHaveBeenCalled()
  })

  it('ThreadScheduler.hasRoom({ ignoreCap: true }) skips only the running cap while obeying low memory, held line and queue', async () => {
    let memoryLow = false
    let queuedRows: SessionMeta[] = []
    const liveIds = new Set<string>(['t1', 't2'])
    const sched = new ThreadScheduler({
      session: () => null,
      queued: () => queuedRows,
      hasUserText: () => true,
      startQueued: async () => true,
      setQueuedLine: () => {},
      onMeta: () => () => {},
      onRemoved: () => () => {},
      cap: () => 2,
      liveIds: () => new Set(liveIds),
      memoryLow: () => memoryLow
    })
    // At cap: normal focusBoot is blocked, sister (ignoreCap) is allowed.
    expect(sched.hasRoom()).toBe(false)
    expect(sched.hasRoom({ ignoreCap: true })).toBe(true)

    // Low memory blocks sisters too.
    memoryLow = true
    expect(sched.hasRoom({ ignoreCap: true })).toBe(false)
    memoryLow = false

    // Waiting queue blocks sisters too.
    queuedRows = [{ id: 'q1' } as SessionMeta]
    expect(sched.hasRoom({ ignoreCap: true })).toBe(false)
    queuedRows = []

    // Closed line blocks sisters too.
    sched.close('Updating')
    expect(sched.hasRoom({ ignoreCap: true })).toBe(false)
    sched.close(null)
    expect(sched.hasRoom({ ignoreCap: true })).toBe(true)

    // Held boot resume blocks sisters too.
    let releaseHold!: () => void
    sched.holdUntil(new Promise<void>((r) => (releaseHold = r)))
    expect(sched.hasRoom({ ignoreCap: true })).toBe(false)
    releaseHold()
    await Promise.resolve()
    await Promise.resolve()
    expect(sched.hasRoom({ ignoreCap: true })).toBe(true)
  })
})

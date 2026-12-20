import { describe, expect, it } from 'vitest'
import { ASK_KEEP_MS, askLine, askRoots, askTimeline, askWordsKey, foldAsks, keptAskEvents, parseAskEvents, repeatOf, timesWords, type AskEvent } from './askList'

type Writer = AskEvent['by']

const thread = { host: 'box', sessionId: 'm1', title: 'Catalog polish' }
const build = { host: 'mac', sessionId: 'b1', title: 'Even out the grid' }
const place = { key: 'code:garden', name: 'Garden', project: { id: 'pl_1', name: 'Storefront' } }
let n = 0
const said = (ask: string, at: number, words = 'Plant cards the same height', more: Partial<Extract<AskEvent, { kind: 'said' }>> = {}): AskEvent => ({ id: `e${++n}`, ask, at, by: 'thread', kind: 'said', words, thread, place, ...more })
const writerOf = (to: string): Writer => (to === 'landed' || to === 'shipped' ? 'host' : to === 'dropped' ? 'him' : 'thread')
const state = (ask: string, at: number, to: Extract<AskEvent, { kind: 'state' }>['state'], more: Partial<Extract<AskEvent, { kind: 'state' }>> = {}): AskEvent => ({ id: `e${++n}`, ask, at, by: writerOf(to), kind: 'state', state: to, ...more })

describe('foldAsks', () => {
  it('makes one line of an ask, with the thread that heard it and where it belongs', () => {
    const [ask] = foldAsks([said('a', 10, 'Plant cards the same height', { said: 'the plant cards are all different heights' })])
    expect(ask).toMatchObject({ id: 'a', words: 'Plant cards the same height', state: 'heard', times: 1, since: 10, thread, place })
    expect(ask.steps).toEqual([{ kind: 'said', at: 10, said: 'the plant cards are all different heights', thread }])
  })

  it('joins a repeat to its line and keeps his words each time', () => {
    const [ask] = foldAsks([said('a', 10), said('a', 30, 'cards again', { said: 'STILL different heights' }), state('a', 20, 'building', { thread: build })])
    expect(ask.times).toBe(2)
    expect(ask.state).toBe('building')
    expect(ask.thread).toEqual(build)
    expect(ask.words).toBe('Plant cards the same height')
    expect(ask.steps.map((step) => step.kind === 'said' && step.said)).toEqual(['Plant cards the same height', 'STILL different heights'])
  })

  it('opens a shipped ask again when he says it again, and remembers the release it came back from', () => {
    const [ask] = foldAsks([said('a', 10), state('a', 20, 'shipped', { thread: build, release: '1.0.538' }), said('a', 30)])
    expect(ask).toMatchObject({ state: 'heard', release: '1.0.538', times: 2, thread })
    expect(ask.steps.map((step) => step.kind)).toEqual(['said', 'shipped', 'said'])
  })

  it('goes back to the thread that built it on Still wrong', () => {
    const events = [said('a', 10), state('a', 20, 'shipped', { thread: build, release: '1.0.540', score: 9 }), { id: 'w', ask: 'a', at: 30, by: 'him', kind: 'wrong', said: 'still uneven on a phone' } as AskEvent]
    const [ask] = foldAsks(events)
    expect(ask).toMatchObject({ state: 'building', thread: build, times: 2, release: '1.0.540', score: 9 })
    expect(ask.steps.at(-1)).toEqual({ kind: 'wrong', at: 30, said: 'still uneven on a phone' })
    // What he types after a bare press is that press's words, and counts nothing more.
    const bare: AskEvent[] = [said('b', 10), state('b', 20, 'shipped', { thread: build }), { id: 'w2', ask: 'b', at: 30, by: 'him', kind: 'wrong' }, { id: 'n', ask: 'b', at: 31, by: 'him', kind: 'note', said: 'the last card is short' }]
    expect(foldAsks(bare)[0]).toMatchObject({ times: 2, state: 'building' })
    expect(foldAsks(bare)[0].steps.at(-1)).toEqual({ kind: 'wrong', at: 30, said: 'the last card is short' })
  })

  it('keeps why an ask was dropped until it moves again', () => {
    const dropped = [said('a', 10), state('a', 20, 'dropped', { why: 'He asked for price first' })]
    expect(foldAsks(dropped)[0]).toMatchObject({ state: 'dropped', why: 'He asked for price first' })
    expect(foldAsks([...dropped, state('a', 30, 'building')])[0].why).toBeUndefined()
  })

  it('counts a merged ask on the line it joined, and drops a deleted one', () => {
    const events: AskEvent[] = [said('a', 10), said('b', 20, 'same height cards'), { id: 'j', ask: 'b', at: 30, by: 'him', kind: 'joined', into: 'a' }, said('c', 40, 'A glow'), { id: 'r', ask: 'c', at: 50, by: 'him', kind: 'removed' }]
    const asks = foldAsks(events)
    expect(asks.map((ask) => ask.id)).toEqual(['a'])
    expect(asks[0].times).toBe(2)
    expect(askRoots(events)('b')).toBe('a')
  })

  it('ends a loop of merges and takes his rewording', () => {
    const events: AskEvent[] = [said('a', 10), said('b', 20), { id: 'j1', ask: 'a', at: 30, by: 'him', kind: 'joined', into: 'b' }, { id: 'j2', ask: 'b', at: 40, by: 'him', kind: 'joined', into: 'a' }, { id: 'w', ask: 'a', at: 50, by: 'him', kind: 'words', words: 'Even cards' }]
    const asks = foldAsks(events)
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({ words: 'Even cards', times: 2 })
  })

  it('reads the same whatever order the events arrive in', () => {
    const events = [said('a', 10), state('a', 20, 'building', { thread: build }), state('a', 30, 'landed'), state('a', 40, 'shipped', { release: '1.0.540' }), said('b', 15, 'Another')]
    expect(foldAsks([...events].reverse())).toEqual(foldAsks(events))
  })

  it('waits for an ask whose move came first, and shows the proof over what he pointed at', () => {
    expect(foldAsks([state('a', 5, 'building')])).toEqual([])
    const pointed = { kind: 'pointed' as const, host: 'mac', picture: '/a/p.png' }
    const proof = { kind: 'proof' as const, host: 'mac', picture: '/a/q.png' }
    expect(foldAsks([said('a', 10, 'x', { picture: pointed })])[0].picture).toEqual(pointed)
    expect(foldAsks([said('a', 10, 'x', { picture: pointed }), state('a', 20, 'review', { picture: proof })])[0].picture).toEqual(proof)
  })
})

describe('what a thread cannot say', () => {
  it('takes landed and shipped only from the host or from him: a crafted event counts for nothing', () => {
    const forged = (to: 'landed' | 'shipped'): AskEvent => ({ id: `f${++n}`, ask: 'a', at: 20, by: 'thread', kind: 'state', state: to, release: '9.9.9' })
    for (const to of ['landed', 'shipped'] as const) {
      const [ask] = foldAsks([said('a', 10), forged(to)])
      expect(ask).toMatchObject({ state: 'heard' })
      expect(ask.release).toBeUndefined()
      expect(ask.steps.map((step) => step.kind)).toEqual(['said'])
    }
    expect(foldAsks([said('a', 10), state('a', 20, 'landed'), state('a', 30, 'shipped', { release: '1.0.540' })])[0]).toMatchObject({ state: 'shipped', release: '1.0.540' })
    expect(foldAsks([said('a', 10), { id: 'h', ask: 'a', at: 20, by: 'him', kind: 'state', state: 'shipped' }])[0].state).toBe('shipped')
  })

  it('does not let a thread move a shipped ask back: only he reopens it, or says it again', () => {
    const shipped = [said('a', 10), state('a', 20, 'shipped', { release: '1.0.540' })]
    for (const to of ['heard', 'building', 'review', 'dropped'] as const) {
      const [ask] = foldAsks([...shipped, { id: `t${++n}`, ask: 'a', at: 30, by: 'thread', kind: 'state', state: to, why: 'not needed' }])
      expect(ask, to).toMatchObject({ state: 'shipped', release: '1.0.540' })
      expect(ask.proposal).toBeUndefined()
    }
    expect(foldAsks([...shipped, { id: 'w', ask: 'a', at: 30, by: 'him', kind: 'wrong' }])[0].state).toBe('building')
  })

  it('reads a thread’s dropped as a proposal he confirms or refuses, never as fact', () => {
    const proposed: AskEvent[] = [said('a', 10), state('a', 15, 'building'), { id: 'p', ask: 'a', at: 20, by: 'thread', kind: 'state', state: 'dropped', why: 'He asked for price first', thread }]
    const [ask] = foldAsks(proposed)
    expect(ask).toMatchObject({ state: 'building', proposal: { at: 20, why: 'He asked for price first', thread } })
    expect(ask.why).toBeUndefined()
    expect(askLine(ask)).toBe('a [building, drop proposed] Plant cards the same height')
    expect(askTimeline([ask]).dropped).toEqual([])
    // His yes makes it so; his no, or his saying it again, clears the proposal and leaves it where it stood.
    const yes = foldAsks([...proposed, { id: 'y', ask: 'a', at: 30, by: 'him', kind: 'state', state: 'dropped', why: 'He asked for price first' }])[0]
    expect(yes).toMatchObject({ state: 'dropped', why: 'He asked for price first' })
    expect(yes.proposal).toBeUndefined()
    const no = foldAsks([...proposed, { id: 'k', ask: 'a', at: 30, by: 'him', kind: 'state', state: 'building' }])[0]
    expect(no).toMatchObject({ state: 'building' })
    expect(no.proposal).toBeUndefined()
    expect(foldAsks([...proposed, said('a', 30)])[0].proposal).toBeUndefined()
  })
})

describe('what a host keeps', () => {
  it('keeps only the deletion of a deleted ask, the deletion for good, and nothing of an ask a year quiet', () => {
    const events: AskEvent[] = [said('a', 10), { id: 'r', ask: 'a', at: 20, by: 'him', kind: 'removed' }, said('b', 30)]
    expect(keptAskEvents(events).map((event) => event.id)).toEqual(['r', events[2].id])
    const later = said('c', 31 + ASK_KEEP_MS)
    expect(keptAskEvents([...events, later]).map((event) => event.id)).toEqual(['r', later.id])
    // The rule reads the set alone, so two computers that hold the same events keep the same ones, and the list reads only those.
    expect(foldAsks([...events, later]).map((ask) => ask.id)).toEqual(['c'])
  })

  it('agrees on delete against merge, whichever a computer heard first', () => {
    const base: AskEvent[] = [said('a', 10, 'Even cards'), said('b', 11, 'Cards one height')]
    const removed: AskEvent = { id: 'r', ask: 'a', at: 20, by: 'him', kind: 'removed' }
    // One computer deleted `a`; another merged `b` into it, and another merged it into `b`.
    for (const join of [{ id: 'j', ask: 'b', at: 21, by: 'him', kind: 'joined', into: 'a' }, { id: 'j', ask: 'a', at: 19, by: 'him', kind: 'joined', into: 'b' }] as AskEvent[]) {
      const lists = [[...base, removed, join], [join, removed, ...base], [removed, ...base, join]].map((events) => foldAsks(events).map((ask) => [ask.id, ask.words, ask.times]))
      for (const list of lists) expect(list).toEqual([['b', 'Cards one height', 1]])
      // Nothing of the deleted ask is kept but its deletion, so it cannot come back.
      expect(keptAskEvents([...base, removed, join]).filter((event) => event.ask === 'a').map((event) => event.kind)).toEqual(['removed'])
    }
  })

  it('makes room past the cap from the closed lines longest quiet, never from what is open or newest', () => {
    const events = [
      said('old-open', 1, 'Old and open'),
      said('old-shipped', 2, 'Old and shipped'), state('old-shipped', 3, 'shipped'),
      said('new-shipped', 4, 'New and shipped'), state('new-shipped', 5, 'shipped'),
      said('newest', 6, 'Newest')
    ]
    expect(keptAskEvents(events, 6)).toHaveLength(6)
    expect([...new Set(keptAskEvents(events, 5).map((event) => event.ask))]).toEqual(['old-open', 'new-shipped', 'newest'])
    expect([...new Set(keptAskEvents(events, 2).map((event) => event.ask))]).toEqual(['old-open', 'newest'])
    expect([...new Set(keptAskEvents(events, 1).map((event) => event.ask))]).toEqual(['newest'])
    // A deletion never goes: past the cap and past the year it still tells every computer the ask is gone.
    const tombstoned = [...events, { id: 'r', ask: 'gone', at: 0, by: 'him', kind: 'removed' } as AskEvent]
    expect(keptAskEvents(tombstoned, 1).map((event) => event.id)).toContain('r')
    expect(keptAskEvents([...tombstoned, said('late', 10 + ASK_KEEP_MS)]).map((event) => event.id)).toContain('r')
    // The newest line stays even alone over the cap.
    expect(keptAskEvents([said('x', 1), said('x', 2), said('x', 3)], 1)).toHaveLength(3)
  })

  it('reads an exchange leniently', () => {
    expect(parseAskEvents('no')).toEqual([])
    expect(parseAskEvents([said('a', 1), { id: 'x', kind: 'said' }, { ...said('a', 2), by: 'someone' }])).toHaveLength(1)
  })
})

describe('the page', () => {
  it('finds the line a new note repeats, in its own workspace', () => {
    const asks = foldAsks([said('a', 10, 'Search loses focus after one letter'), said('b', 20, 'Search loses focus after one letter', { place: { key: 'code:museum', name: 'Museum' } })])
    expect(askWordsKey('  Search loses focus, after ONE letter! ')).toBe(askWordsKey('search loses focus after one letter'))
    expect(repeatOf(asks, 'search loses focus after one letter.', 'code:garden')?.id).toBe('a')
    expect(repeatOf(asks, 'search loses focus after one letter.', 'code:press')).toBeUndefined()
  })

  it('orders not out yet by state, then each release newest first, with what came back counted', () => {
    const asks = foldAsks([
      said('h', 10, 'Heard one'), said('b', 11, 'Building one'), state('b', 12, 'building'),
      said('s1', 13, 'Old'), state('s1', 20, 'shipped', { release: '1.0.538' }),
      said('s2', 14, 'New'), state('s2', 30, 'shipped', { release: '1.0.540' }),
      said('back', 15, 'Back'), state('back', 21, 'shipped', { release: '1.0.538' }), said('back', 40, 'Back'),
      said('d', 16, 'Glow'), state('d', 17, 'dropped', { why: 'No glows' })
    ])
    const page = askTimeline(asks)
    expect(page.open.map((ask) => ask.id)).toEqual(['back', 'h', 'b'])
    expect(page.releases.map((release) => [release.name, release.asks.map((ask) => ask.id), release.back])).toEqual([['1.0.540', ['s2'], 0], ['1.0.538', ['s1'], 1]])
    expect(page.dropped.map((ask) => ask.id)).toEqual(['d'])
  })

  it('says how often and where an ask stands in one line', () => {
    expect([timesWords(1), timesWords(2), timesWords(4)]).toEqual(['', 'Twice', '4 times'])
    const [ask] = foldAsks([said('a', 10), said('a', 11), state('a', 20, 'shipped', { release: '1.0.540' })])
    expect(askLine(ask)).toBe('a [shipped in 1.0.540, said twice] Plant cards the same height')
  })
})

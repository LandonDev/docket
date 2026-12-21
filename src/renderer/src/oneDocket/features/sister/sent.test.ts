import type { SisterExchange } from '@shared/contract-sister'
import { afterEach, describe, expect, it } from 'vitest'
import { adoptSent, clearSent, dropSent, hostRowOf, newSent, pageExchanges, putSent, rowKeys, SENT_ID, sentPageOf, settleSent, stopSent, stopWanted, unstopSent, type SentPage } from './sent'

const press = 1_000_000
const ex = (id: number, question: string, over: Partial<SisterExchange> = {}): SisterExchange => ({
  id, question, askedAt: press - 60_000, answer: 'a', state: 'done', firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null, ...over
})
const page = (sent: SentPage['sent'], adopted: [number, { key: string; at: number }][] = []): SentPage => ({ sent, adopted: new Map(adopted) })

afterEach(() => clearSent('m'))

describe('his question from the press', () => {
  it('is on the page at once, last, at work, with his words and the press as its start', () => {
    const sent = newSent('What needs me?', 4, press)
    const shown = pageExchanges([ex(4, 'Before?')], page(sent))
    expect(shown.map((e) => e.id)).toEqual([4, SENT_ID])
    expect(shown[1]).toMatchObject({ question: 'What needs me?', state: 'reading', askedAt: press, answer: '', steps: [] })
  })

  it("the host's row takes its place: one row, the same key, the clock still counting from the press", () => {
    const sent = newSent('What needs me?', 4, press)
    const before = pageExchanges([ex(4, 'Before?')], page(sent))
    const key = rowKeys([ex(4, 'Before?')], page(sent))(before[1]!)
    const host = [ex(4, 'Before?'), ex(9, 'What needs me?', { state: 'reading', askedAt: press + 2_300, answer: '' })]
    const after = pageExchanges(host, page(sent))
    expect(after.map((e) => e.id)).toEqual([4, 9])
    expect(rowKeys(host, page(sent))(after[1]!)).toBe(key)
    expect(after[1]!.askedAt).toBe(press)
    // Once adopted, the row keeps both when a later question is sent.
    const later = page(newSent('And the review?', 9, press + 90_000), [[9, { key, at: press }]])
    const then = pageExchanges(host, later)
    expect(then.map((e) => e.id)).toEqual([4, 9, SENT_ID])
    expect(rowKeys(host, later)(then[1]!)).toBe(key)
    expect(then[1]!.askedAt).toBe(press)
  })

  it("another window's question is not his: his stays after it until the host takes his", () => {
    const sent = newSent('What needs me?', 4, press)
    const host = [ex(4, 'Before?'), ex(9, 'Who is on Opus?', { state: 'reading' })]
    expect(hostRowOf(host, sent)).toBeNull()
    expect(pageExchanges(host, page(sent)).map((e) => e.id)).toEqual([4, 9, SENT_ID])
    // The host took it: the next exchange is his whatever its words (the host may store them another way).
    expect(hostRowOf([ex(4, 'Before?'), ex(11, 'what needs me')], { ...sent, accepted: true })?.id).toBe(11)
    // But a row that carries his words is his before any other newer one.
    expect(hostRowOf([...host, ex(12, 'What needs me?')], { ...sent, accepted: true })?.id).toBe(12)
  })

  it('a host on another clock keeps its own time', () => {
    const sent = newSent('What needs me?', 0, press)
    const far = [ex(1, 'What needs me?', { askedAt: press + 600_000 })]
    expect(pageExchanges(far, page(sent))[0]!.askedAt).toBe(press + 600_000)
    const behind = [ex(1, 'What needs me?', { askedAt: press - 4_000 })]
    expect(pageExchanges(behind, page(sent))[0]!.askedAt).toBe(press - 4_000)
  })

  it('a question sent again keeps its row', () => {
    const first = newSent('What needs me?', 4, press)
    expect(newSent('What needs me?', 4, press + 5000, first.key).key).toBe(first.key)
    expect(newSent('What needs me?', 4, press + 5000).key).not.toBe(first.key)
  })

  it('a send that fails keeps his words on the page and says why', () => {
    const sent = { ...newSent('What needs me?', 4, press), failed: 'The box is out of reach.' }
    const shown = pageExchanges([ex(4, 'Before?')], page(sent))
    expect(shown[1]).toMatchObject({ id: SENT_ID, question: 'What needs me?', state: 'failed', error: 'The box is out of reach.' })
  })
})

describe('his presses, kept outside her face', () => {
  it("what came of a send changes that question alone, and lands with her face drawn or not", () => {
    const first = newSent('One?', 0, press)
    putSent('m', first)
    const second = newSent('Two?', 0, press + 1)
    putSent('m', second)
    settleSent('m', first.key, (now) => ({ ...now, failed: 'late' }))
    expect(sentPageOf('m').sent).toMatchObject({ question: 'Two?', failed: null })
    settleSent('m', second.key, (now) => ({ ...now, failed: 'Its computer is out of reach.' }))
    expect(sentPageOf('m').sent).toMatchObject({ question: 'Two?', failed: 'Its computer is out of reach.' })
  })

  it("the host's row adopts it: nothing is on its way, and the row keeps the press's key and start", () => {
    const sent = newSent('One?', 0, press)
    putSent('m', sent)
    adoptSent('m', sent.key, 7)
    expect(sentPageOf('m').sent).toBeNull()
    expect(sentPageOf('m').adopted.get(7)).toEqual({ key: sent.key, at: press })
    clearSent('m')
    expect(sentPageOf('m').adopted.size).toBe(0)
  })
})

describe('his Stop before the host has her at work', () => {
  it('reads stopped from the press, says whether the host can be told yet, and is remembered for when it can', () => {
    expect(stopSent('m')).toBe('not-sent')
    const sent = newSent('One?', 0, press)
    putSent('m', sent)
    expect(stopSent('m')).toBe('on-its-way')
    expect(pageExchanges([], sentPageOf('m'))[0]).toMatchObject({ id: SENT_ID, state: 'stopped', error: null })
    expect(stopWanted('m', sent.key)).toBe(true)
    settleSent('m', sent.key, (now) => ({ ...now, accepted: true }))
    expect(stopSent('m')).toBe('taken')
  })

  it("the host's row reads stopped while the host still has her at work, then says what the host says", () => {
    const sent = newSent('One?', 0, press)
    putSent('m', sent)
    stopSent('m')
    adoptSent('m', sent.key, 7)
    expect(stopWanted('m', sent.key)).toBe(true)
    const working = ex(7, 'One?', { state: 'reading', askedAt: press + 900, answer: '', steps: [{ id: 'c', kind: 'board', name: 'the board', thread: null, since: press + 1000, endedAt: null, found: null, failed: false }] })
    const shown = pageExchanges([working], sentPageOf('m'))[0]!
    expect(shown).toMatchObject({ id: 7, state: 'stopped', steps: [{ cut: true, endedAt: press + 1000 }] })
    // No end of its own, as his question had none: no "Worked for" line grows at the takeover.
    expect(shown.endedAt).toBeNull()
    // The host ended it in its own way: that is what the page says.
    const answered = ex(7, 'One?', { state: 'done', askedAt: press + 900, answer: 'It landed.' })
    expect(pageExchanges([answered], sentPageOf('m'))[0]).toMatchObject({ state: 'done', answer: 'It landed.' })
    // The host could not be told: the row is hers again.
    unstopSent('m', sent.key)
    expect(pageExchanges([working], sentPageOf('m'))[0]).toMatchObject({ state: 'reading' })
  })

  it('a question that did not go is dropped by him alone, and the rows his presses started keep their place', () => {
    const first = newSent('One?', 0, press)
    putSent('m', first)
    adoptSent('m', first.key, 7)
    putSent('m', { ...newSent('Two?', 7, press + 1), failed: 'Its computer is out of reach.' })
    expect(stopSent('m')).toBe('not-sent')
    dropSent('m')
    expect(sentPageOf('m').sent).toBeNull()
    expect(sentPageOf('m').adopted.get(7)?.key).toBe(first.key)
  })
})

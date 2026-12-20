import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { ASK_EVENTS_MAX, ASK_THREAD_EVENTS_PER_HOUR, ASK_THREAD_SHARE, type AskEvent } from '@shared/askList'
import type { Principal } from '@shared/capabilities'
import { ASK_CLOCK_LEAD_MS, ASK_PRESS_NOT_HIM, AskBook, askLanded, askPointed, askReleased, askWindowRefusal, keepAskPicture, noteAsks, pressAsk, type AskCaller, type NoteAsksDeps } from './askList'

const place = { key: 'code:garden', name: 'Garden', project: { id: 'pl_1', name: 'Storefront' } }
const master: AskCaller = { thread: { host: 'box', sessionId: 'm1', title: 'Catalog polish' }, place, batch: false }
const child: AskCaller = { thread: { host: 'box', sessionId: 'b1', title: 'Even out the grid' }, place, batch: true }
const deps: NoteAsksDeps = {
  threadOf: (id) => (id === 'b1' ? child.thread : id === 'mac:f1' ? { host: 'mac', sessionId: 'f1' } : null),
  keep: async (path, kind) => (path.endsWith('.png') ? { kind, host: 'box', picture: path } : `refused: ${path} is not a picture.`)
}
const open = (now = () => 1_000): { book: AskBook; db: DatabaseSync } => {
  const db = new DatabaseSync(':memory:')
  return { book: new AskBook(db, now), db }
}

describe('note_asks', () => {
  it('records what he asked with the thread that heard it, and joins the same words to their line', async () => {
    const { book } = open()
    const said = await noteAsks(book, master, { asks: [{ words: 'Plant cards the same height', said: 'cards are all different heights' }, { words: 'Move Save to the right' }] }, deps)
    expect(said.split('\n')).toHaveLength(2)
    const [cards] = book.list()
    expect(cards).toMatchObject({ words: 'Plant cards the same height', state: 'heard', thread: master.thread, place, times: 1 })
    const again = await noteAsks(book, master, { asks: [{ words: 'plant cards the same height!' }] }, deps)
    expect(again).toBe(`joined ${cards.id} (twice): Plant cards the same height`)
    expect(book.list()).toHaveLength(2)
    expect(book.find(cards.id)!.times).toBe(2)
  })

  it('counts two notes of one call that say the same thing as one line', async () => {
    const { book } = open()
    await noteAsks(book, master, { asks: [{ words: 'Shorter labels' }, { words: 'shorter labels' }] }, deps)
    expect(book.list()).toMatchObject([{ times: 2 }])
  })

  it('joins by id, and says so when the id names nothing', async () => {
    const { book } = open()
    await noteAsks(book, master, { asks: [{ words: 'Search loses focus' }] }, deps)
    const id = book.list()[0].id
    expect(await noteAsks(book, master, { asks: [{ words: 'focus drops after a letter', id }, { words: 'Other', id: 'nope' }] }, deps)).toContain('no ask nope')
    expect(book.list()).toMatchObject([{ id, times: 2 }])
  })

  it('moves an ask, gives it to the batch thread that moves it, and leaves it with its thread when a master does', async () => {
    const { book } = open()
    await noteAsks(book, master, { asks: [{ words: 'Dark price tags' }] }, deps)
    const id = book.list()[0].id
    await noteAsks(book, child, { moves: [{ id, state: 'building' }] }, deps)
    expect(book.find(id)).toMatchObject({ state: 'building', thread: child.thread })
    await noteAsks(book, master, { moves: [{ id, state: 'review', score: 9, picture: '/t/after.png' }] }, deps)
    expect(book.find(id)).toMatchObject({ state: 'review', thread: child.thread, score: 9, picture: { kind: 'proof', picture: '/t/after.png' } })
    expect(await noteAsks(book, master, { moves: [{ id, state: 'building', thread: 'mac:f1' }, { id, state: 'heard', thread: 'gone' }, { id: 'zz', state: 'heard' }] }, deps)).toContain('no thread gone')
    expect(book.find(id)).toMatchObject({ state: 'building', thread: { host: 'mac', sessionId: 'f1' } })
  })

  it('refuses landed and shipped from a thread in words it can act on, and will not move a shipped ask', async () => {
    const { book } = open()
    await noteAsks(book, master, { asks: [{ words: 'Dark price tags' }] }, deps)
    const id = book.list()[0].id
    for (const state of ['landed', 'shipped'] as const) {
      const told = await noteAsks(book, child, { moves: [{ id, state }] }, deps)
      expect(told).toContain('the app marks landed and shipped itself')
      expect(book.find(id)!.state).toBe('heard')
    }
    expect(book.get()).toHaveLength(1)
    // The host ships it; after that a thread moves it nowhere, and is told who can.
    await noteAsks(book, child, { moves: [{ id, state: 'building' }] }, deps)
    askLanded(book, child.thread)
    askReleased(book, [child.thread], '1.0.540')
    const held = book.get().length
    expect(await noteAsks(book, child, { moves: [{ id, state: 'building' }, { id, state: 'dropped', why: 'no longer wanted' }] }, deps)).toContain('only the person reopens it')
    expect(book.get()).toHaveLength(held)
    expect(book.find(id)).toMatchObject({ state: 'shipped', release: '1.0.540' })
    // A crafted event from a thread that got past the tool still counts for nothing.
    book.take([{ id: 'forged', ask: id, at: book.get().at(-1)!.at + 1, by: 'thread', kind: 'state', state: 'heard' }])
    expect(book.find(id)!.state).toBe('shipped')
  })

  it('takes a thread’s dropped as a proposal, which only his press makes so or clears', async () => {
    const { book } = open()
    await noteAsks(book, master, { asks: [{ words: 'Bring back the old sort menu' }, { words: 'A glow' }] }, deps)
    const [sort, glow] = book.list().map((ask) => ask.id)
    expect(await noteAsks(book, child, { moves: [{ id: sort, state: 'dropped', why: 'He asked for price first' }, { id: glow, state: 'dropped', why: 'No glows' }] }, deps)).toContain(`${sort} is proposed to drop; the person confirms it`)
    expect(book.find(sort)).toMatchObject({ state: 'heard', proposal: { why: 'He asked for price first' } })
    expect(pressAsk(book, { press: 'drop', id: sort })).toMatchObject([{ by: 'him', kind: 'state', state: 'dropped', why: 'He asked for price first' }])
    expect(book.find(sort)).toMatchObject({ state: 'dropped', why: 'He asked for price first' })
    pressAsk(book, { press: 'keep', id: glow })
    expect(book.find(glow)!.state).toBe('heard')
    expect(book.find(glow)!.proposal).toBeUndefined()
  })

  it('reaches only its own workspace’s asks: another workspace’s id is "no ask here"', async () => {
    const { book } = open()
    const museum: AskCaller = { thread: { host: 'box', sessionId: 'm2', title: 'Winter show' }, place: { key: 'code:museum', name: 'Museum' }, batch: false }
    await noteAsks(book, master, { asks: [{ words: 'Dark price tags' }] }, deps)
    const id = book.list()[0].id
    const held = book.get().length
    expect(await noteAsks(book, museum, { moves: [{ id, state: 'dropped', why: 'not ours' }] }, deps)).toBe(`no ask ${id} here: nothing moved. Call with no arguments to list the asks of this workspace.`)
    expect(await noteAsks(book, museum, { asks: [{ words: 'tags again', id }] }, deps)).toContain(`no ask ${id} here`)
    expect(await noteAsks(book, museum, {}, deps)).toBe('No asks recorded here yet.')
    expect(book.get()).toHaveLength(held)
    // The same words in another workspace are another line.
    await noteAsks(book, museum, { asks: [{ words: 'Dark price tags' }] }, deps)
    expect(book.list().map((ask) => [ask.place?.key, ask.times])).toEqual([['code:garden', 1], ['code:museum', 1]])
  })

  it('records without a picture that is not the thread’s, and lists the workspace with no arguments', async () => {
    const { book } = open()
    expect(await noteAsks(book, master, {}, deps)).toBe('No asks recorded here yet.')
    const told = await noteAsks(book, master, { asks: [{ words: 'Too much space above the banner', picture: '/etc/passwd' }] }, deps)
    expect(told).toContain('recorded without it')
    expect(book.list()[0].picture).toBeUndefined()
    await noteAsks(book, { ...master, place: { key: 'code:museum', name: 'Museum' } }, { asks: [{ words: 'Elsewhere' }] }, deps)
    expect(await noteAsks(book, master, {}, deps)).toBe(`${book.list()[0].id} [heard] Too much space above the banner`)
  })
})

describe('what only he does', () => {
  it('reopens a shipped ask with its thread on Still wrong, rewords, merges and deletes', async () => {
    const { book } = open()
    await noteAsks(book, master, { asks: [{ words: 'Even cards' }, { words: 'Cards the same height' }, { words: 'A glow' }] }, deps)
    const [a, b, c] = book.list().map((ask) => ask.id)
    await noteAsks(book, child, { moves: [{ id: a, state: 'building' }] }, deps)
    askLanded(book, child.thread)
    askReleased(book, [child.thread], '1.0.540')
    expect(pressAsk(book, { press: 'wrong', id: a, said: 'still uneven' })).toMatchObject([{ kind: 'wrong', by: 'him' }])
    expect(book.find(a)).toMatchObject({ state: 'building', thread: child.thread, release: '1.0.540', times: 2 })
    pressAsk(book, { press: 'note', id: a, said: 'the last card is short' })
    expect(book.find(a)!.steps.at(-1)).toMatchObject({ kind: 'wrong', said: 'still uneven\nthe last card is short' })
    expect(book.find(a)!.times).toBe(2)
    pressAsk(book, { press: 'words', id: a, words: 'Plant cards one height' })
    pressAsk(book, { press: 'join', id: b, into: a })
    pressAsk(book, { press: 'remove', id: c })
    expect(book.list().map((ask) => [ask.id, ask.words, ask.times])).toEqual([[a, 'Plant cards one height', 3]])
    expect(book.find(b)!.id).toBe(a)
    expect(() => pressAsk(book, { press: 'join', id: b, into: a })).toThrow('itself')
    expect(() => pressAsk(book, { press: 'remove', id: c })).toThrow('gone')
    // Deleting a line deletes every ask merged into it: none comes back as a line of its own.
    expect(pressAsk(book, { press: 'remove', id: a }).map((event) => event.ask).sort()).toEqual([a, b].sort())
    expect(book.list()).toEqual([])
    expect(book.get().map((event) => event.kind)).toEqual(['removed', 'removed', 'removed'])
  })

  it('takes a press only from his own window on this computer: no thread, no bare socket, no key, no link', () => {
    const desktop = { desktop: true, peer: false }
    expect(askWindowRefusal({ kind: 'local', ownWindow: true }, desktop)).toBeNull()
    expect(askWindowRefusal({ kind: 'local' }, desktop)).toBe(ASK_PRESS_NOT_HIM)
    expect(askWindowRefusal({ kind: 'local', thread: 't1' }, desktop)).toBe(ASK_PRESS_NOT_HIM)
    expect(askWindowRefusal({ kind: 'local', ownWindow: true }, { desktop: false, peer: false })).toBe(ASK_PRESS_NOT_HIM)
    expect(askWindowRefusal({ kind: 'local', ownWindow: true }, { desktop: true, peer: true })).toBe(ASK_PRESS_NOT_HIM)
    // Every key, his phone's and a full one among them, until the phone's plan.
    for (const caps of [['read'], ['read', 'operate', 'approve'], ['read', 'operate', 'approve', 'admin']] as const) {
      const key = { kind: 'remote', keyId: 'k', audience: 'client', caps: [...caps] } as unknown as Principal
      expect(askWindowRefusal(key, desktop), caps.join('+')).toBe(ASK_PRESS_NOT_HIM)
    }
  })
})

describe('room in the book', () => {
  const event = (id: number, ask: string, more: Partial<AskEvent> = {}): AskEvent => ({ id: `e${id}`, ask, at: id, by: 'thread', kind: 'said', words: `Ask ${ask}`, ...more }) as AskEvent

  it('holds one thread to a number an hour and threads together to a share, and says so', async () => {
    let now = 1_000
    const { book } = open(() => now)
    const many = Array.from({ length: 40 }, (_, index) => ({ words: `Note ${index}` }))
    for (let call = 0; call < ASK_THREAD_EVENTS_PER_HOUR / 40; call++) expect(await noteAsks(book, master, { asks: many.map((note) => ({ words: `${note.words} of ${call}` })) }, deps)).toContain('recorded')
    const held = book.get().length
    expect(held).toBe(ASK_THREAD_EVENTS_PER_HOUR)
    expect(await noteAsks(book, master, { asks: [{ words: 'One more' }] }, deps)).toMatch(/^refused: this thread has written 240 asks and moves in the last hour/)
    expect(book.get()).toHaveLength(held)
    // Another thread has its own hour; the first has room again an hour on.
    expect(await noteAsks(book, child, { asks: [{ words: 'From the child' }] }, deps)).toContain('recorded')
    now += 60 * 60 * 1000 + 1
    expect(await noteAsks(book, master, { asks: [{ words: 'One more' }] }, deps)).toContain('recorded')
    // The share: a book threads have filled takes no more from any thread.
    expect(book.threadRefusal({ host: 'box', sessionId: 'fresh' }, ASK_THREAD_SHARE)).toMatch(/^refused: the list holds all that threads may write/)
  })

  it('never refuses his press or the host’s word at the cap: the closed lines longest quiet make the room', () => {
    const { book } = open(() => 10_000_000)
    // A full book: 9,999 shipped asks of two events each, and one open ask he is about to press on.
    const full: AskEvent[] = []
    for (let i = 0; i < (ASK_EVENTS_MAX - 2) / 2; i++) full.push(event(i * 2 + 1, `s${i}`), event(i * 2 + 2, `s${i}`, { by: 'host', kind: 'state', state: 'shipped' } as Partial<AskEvent>))
    full.push(event(ASK_EVENTS_MAX - 1, 'open'), event(ASK_EVENTS_MAX, 'open', { by: 'host', kind: 'state', state: 'shipped' } as Partial<AskEvent>))
    expect(book.take(full)).toHaveLength(ASK_EVENTS_MAX)
    const [written] = pressAsk(book, { press: 'wrong', id: 'open', said: 'still wrong' })
    expect(written).toMatchObject({ kind: 'wrong', by: 'him' })
    expect(book.find('open')).toMatchObject({ state: 'heard', times: 2 })
    expect(book.get().length).toBeLessThanOrEqual(ASK_EVENTS_MAX)
    // The oldest shipped ask made the room, and what was trimmed does not come back from another computer.
    expect(book.find('s0')).toBeUndefined()
    expect(book.take([full[0], full[1]])).toEqual([])
    expect(book.find('s1')).toMatchObject({ state: 'shipped' })
    // The host's own word has room the same way.
    expect(askLanded(book, { host: 'none', sessionId: 'none' })).toEqual([])
    expect(book.take([event(ASK_EVENTS_MAX + 5, 'late', { by: 'host' } as Partial<AskEvent>)])).toHaveLength(1)
  }, 60_000)

  it('throws from a press when nothing could be written, so his window says so', () => {
    const { book } = open()
    book.take([event(1, 'a')])
    const take = vi.spyOn(book, 'take').mockReturnValue([])
    expect(() => pressAsk(book, { press: 'wrong', id: 'a' })).toThrow('That could not be saved on this computer. Nothing changed.')
    take.mockRestore()
  })

  it('takes no event dated more than a day ahead, and says so once per source, so a wrong clock is found', () => {
    const log = vi.fn()
    const book = new AskBook(new DatabaseSync(':memory:'), () => 1_000, log)
    const ahead = (id: number): AskEvent => ({ ...event(id, `b${id}`), at: 1_000 + ASK_CLOCK_LEAD_MS + 3_600_000 })
    expect(book.take([event(1, 'a'), ahead(2)], 'Mac mini').map((each) => each.ask)).toEqual(['a'])
    expect(log).toHaveBeenCalledExactlyOnceWith("refused 1 event from Mac mini dated 25 hours ahead of this computer's clock; one of the two clocks is wrong")
    book.take([ahead(3)], 'Mac mini')
    expect(log).toHaveBeenCalledTimes(1)
    book.take([ahead(4)], 'the box')
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('keeps a deletion when the cap makes room, so the ask cannot come back from a computer that was away', () => {
    const { book } = open(() => 10_000_000)
    const said: AskEvent = event(1, 'gone')
    book.take([said])
    book.take([{ id: 'r', ask: 'gone', at: 2, by: 'him', kind: 'removed' }])
    const full: AskEvent[] = []
    for (let i = 0; i < ASK_EVENTS_MAX / 2; i++) full.push(event(10 + i * 2, `s${i}`), event(11 + i * 2, `s${i}`, { by: 'host', kind: 'state', state: 'shipped' } as Partial<AskEvent>))
    book.take(full)
    expect(book.get().some((each) => each.id === 'r')).toBe(true)
    expect(book.take([said])).toEqual([])
    expect(book.find('gone')).toBeUndefined()
  }, 60_000)
})

describe('what the host fills', () => {
  it('lands the asks a landed thread has and ships them in the release of the batch', async () => {
    const { book } = open()
    await noteAsks(book, master, { asks: [{ words: 'One' }, { words: 'Two' }, { words: 'Three' }] }, deps)
    const [one, two, three] = book.list().map((ask) => ask.id)
    await noteAsks(book, child, { moves: [{ id: one, state: 'building' }, { id: two, state: 'review' }] }, deps)
    expect(askLanded(book, child.thread).map((event) => event.ask).sort()).toEqual([one, two].sort())
    expect(askLanded(book, child.thread)).toEqual([])
    expect(book.find(three)!.state).toBe('heard')
    expect(askReleased(book, [{ host: 'mac', sessionId: 'x' }], '1.0.541')).toEqual([])
    expect(askReleased(book, [child.thread], '1.0.541')).toHaveLength(2)
    expect(book.find(one)).toMatchObject({ state: 'shipped', release: '1.0.541' })
    expect(askReleased(book, [child.thread], '1.0.542')).toEqual([])
  })

  it('takes a pointed note with its picture, and joins it to the line it repeats', async () => {
    const { book } = open()
    await noteAsks(book, master, { asks: [{ words: 'Too much space above the banner' }] }, deps)
    const event = askPointed(book, { words: 'too much space above the banner', said: 'way too much space here', picture: { kind: 'proof', host: 'mac', picture: '/a/shot.png' }, place })
    expect(event).toMatchObject({ by: 'him', kind: 'said', picture: { kind: 'pointed' } })
    expect(book.list()).toMatchObject([{ times: 2, picture: { kind: 'pointed', picture: '/a/shot.png' } }])
  })
})

describe('the book', () => {
  it('keeps events across a restart, adds only what it lacks, and tells listeners only the new ones', () => {
    const { book, db } = open()
    const heard: AskEvent[][] = []
    book.onChange((added) => heard.push(added))
    const a: AskEvent = { id: 'e1', ask: 'a', at: 10, by: 'thread', kind: 'said', words: 'One' }
    const b: AskEvent = { id: 'e2', ask: 'a', at: 20, by: 'host', kind: 'state', state: 'landed' }
    expect(book.take([a, { nonsense: true }])).toEqual([a])
    expect(book.take([a, b])).toEqual([b])
    expect(book.take([a, b])).toEqual([])
    expect(heard).toEqual([[a], [b]])
    expect(new AskBook(db, () => 30).list()).toMatchObject([{ id: 'a', state: 'landed' }])
  })

  it('keeps only the deletion of a deleted ask, so a computer that was away cannot bring it back', () => {
    const { book, db } = open()
    const said: AskEvent = { id: 'e1', ask: 'a', at: 10, by: 'thread', kind: 'said', words: 'One' }
    book.take([said])
    book.take([{ id: 'e2', ask: 'a', at: 20, by: 'him', kind: 'removed' }])
    expect(book.get().map((event) => event.id)).toEqual(['e2'])
    book.take([said])
    expect(new AskBook(db, () => 30).list()).toEqual([])
  })
})

describe('keepAskPicture', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)])
  it('keeps a picture among the thread’s files and refuses any other file', async () => {
    const mine = mkdtempSync(join(tmpdir(), 'asks-mine-'))
    const other = mkdtempSync(join(tmpdir(), 'asks-other-'))
    const attachments = mkdtempSync(join(tmpdir(), 'asks-att-'))
    writeFileSync(join(mine, 'after.png'), png)
    writeFileSync(join(mine, 'notes.png'), 'not a picture at all')
    writeFileSync(join(other, 'secret.png'), png)
    symlinkSync(join(other, 'secret.png'), join(mine, 'link.png'))
    const from = { host: 'box', roots: [mine, attachments], attachments }
    const kept = await keepAskPicture(from, join(mine, 'after.png'), 'proof')
    expect(kept).toMatchObject({ kind: 'proof', host: 'box' })
    expect(typeof kept !== 'string' && kept.picture.startsWith(join(attachments, 'asks'))).toBe(true)
    expect(typeof kept !== 'string' && readFileSync(kept.picture).equals(png)).toBe(true)
    for (const path of [join(other, 'secret.png'), join(mine, 'link.png'), join(mine, 'notes.png'), join(mine, 'none.png'), 'after.png', join(mine, 'after.txt')]) {
      expect(await keepAskPicture(from, path, 'proof'), path).toMatch(/^refused: /)
    }
  })
})

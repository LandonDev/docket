import { describe, expect, it } from 'vitest'
import { applyOps, boardText, BoardOps, emptyBoard, readBoard, readLogEntry, SOMEONE, trimLog, undoOps, type Board, type BoardLogEntry } from './board'

let n = 0
const id = () => 'g' + ++n
const HIM = ''
const THREAD = 'thread-1'
function start() {
  const made = applyOps(emptyBoard('Chapter order'), [], [
    { op: 'add', id: 'a', x: 0, y: 0, name: 'Opening' },
    { op: 'add', id: 'b', x: 300, y: 0, name: 'Middle' },
    { op: 'connect', id: 'ab', from: 'a', to: 'b' }
  ], HIM, 1, id)
  return { board: made.board, log: made.log }
}

describe('board ops', () => {
  it('adds, connects and refuses what it cannot do, in words', () => {
    const { board } = start()
    expect(board.rev).toBe(1)
    expect(board.boxes.map((b) => b.name)).toEqual(['Opening', 'Middle'])
    const r = applyOps(board, [], [{ op: 'connect', from: 'a', to: 'zz' }, { op: 'move', id: 'ab', x: 1, y: 1 }, { op: 'remove', id: 'nope' }], THREAD, 2, id)
    expect(r.refused).toHaveLength(3)
    expect(r.board).toBe(board)
  })

  it('keeps both sides’ work when he and a thread edit at once', () => {
    let { board, log } = start()
    // Both saw rev 1. He moves box a; the thread renames it and adds a note. The host applies them in arrival order.
    let r = applyOps(board, log, [{ op: 'move', id: 'a', x: 50, y: 60 }], HIM, 2, id)
    ;({ board, log } = r)
    r = applyOps(board, log, [{ op: 'rename', id: 'a', name: 'Prologue' }, { op: 'note', x: 0, y: 200, text: 'Keep it short' }], THREAD, 3, id)
    ;({ board, log } = r)
    const a = board.boxes.find((b) => b.id === 'a')!
    expect([a.x, a.y, a.name]).toEqual([50, 60, 'Prologue'])
    expect(board.notes[0].text).toBe('Keep it short')
    expect(board.rev).toBe(3)
  })

  it('undoes only its own ops, and leaves fields someone else changed since', () => {
    let { board, log } = start()
    ;({ board, log } = applyOps(board, log, [{ op: 'move', id: 'a', x: 10, y: 10 }, { op: 'rename', id: 'b', name: 'Mine' }], THREAD, 2, id))
    ;({ board, log } = applyOps(board, log, [{ op: 'move', id: 'a', x: 99, y: 99 }], HIM, 3, id))
    // The thread's Undo: box a stays where he put it; box b gets its old name back.
    const u = undoOps(board, log, THREAD, 4)!
    expect(u.board.boxes.find((b) => b.id === 'a')).toMatchObject({ x: 99, y: 99 })
    expect(u.board.boxes.find((b) => b.id === 'b')!.name).toBe('Middle')
    // His Undo next: his move goes back to where the thread had it.
    const v = undoOps(u.board, u.log, HIM, 5)!
    expect(v.board.boxes.find((b) => b.id === 'a')).toMatchObject({ x: 10, y: 10 })
    // The thread has nothing left of its own to undo.
    expect(undoOps(v.board, v.log, THREAD, 6)).toBeNull()
  })

  it('undoing a remove brings back the box and its arrows', () => {
    let { board, log } = start()
    ;({ board, log } = applyOps(board, log, [{ op: 'remove', id: 'b' }], HIM, 2, id))
    expect(board.arrows).toHaveLength(0)
    const u = undoOps(board, log, HIM, 3)!
    expect(u.board.boxes.map((b) => b.id).sort()).toEqual(['a', 'b'])
    expect(u.board.arrows.map((a) => a.id)).toEqual(['ab'])
  })

  it('keeps words as text, never markup', () => {
    const name = '<img src=x onerror="alert(1)">\u202e**bold**'
    const r = applyOps(emptyBoard('<b>t</b>'), [], [{ op: 'add', x: 0, y: 0, name }], THREAD, 1, id)
    expect(r.board.boxes[0].name).toBe('<img src=x onerror="alert(1)">**bold**')
    expect(r.board.title).toBe('<b>t</b>')
    expect(boardText(r.board)).toContain('<img src=x onerror="alert(1)">')
  })

  it('reads a stored board strictly', () => {
    const b = readBoard(
      {
        title: 7,
        rev: 'x',
        boxes: [{ id: 'a', x: 'no', name: 'A', by: '../x' }, { id: 'a', name: 'dup' }, { id: 'bad id!', name: 'B' }, { id: 'c', name: 'C', x: 1e12 }],
        arrows: [{ id: 'r', from: 'a', to: 'gone' }, { id: 's', from: 'a', to: 'c', label: 3 }],
        notes: 'nope'
      },
      'Fallback'
    )
    expect(b).toMatchObject({ title: 'Fallback', rev: 0, notes: [] })
    expect(b.boxes.map((x) => [x.id, x.x, x.by])).toEqual([['a', 0, SOMEONE], ['c', 1_000_000, SOMEONE]])
    expect(b.arrows.map((a) => a.id)).toEqual(['s'])
  })

  it('caps ops per call and the log', () => {
    expect(BoardOps.safeParse(Array.from({ length: 101 }, () => ({ op: 'remove', id: 'a' }))).success).toBe(false)
    let board: Board = emptyBoard('t')
    let log: BoardLogEntry[] = []
    for (let i = 0; i < 520; i++) ({ board, log } = applyOps(board, log, [{ op: 'note', x: i, y: 0, text: String(i) }, { op: 'remove', id: 'g' + (n + 1) }], HIM, i, id))
    expect(log.length).toBeLessThanOrEqual(500)
  })

  it('lets his Undo take back a thread removing his box and its arrows', () => {
    let { board, log } = start()
    ;({ board, log } = applyOps(board, log, [{ op: 'add', id: 'c', x: 0, y: 200, name: 'End' }, { op: 'connect', id: 'bc', from: 'b', to: 'c' }], HIM, 2, id))
    ;({ board, log } = applyOps(board, log, [{ op: 'remove', id: 'b' }, { op: 'add', id: 't', x: 9, y: 9, name: 'Its own' }], THREAD, 3, id))
    expect(board.arrows).toHaveLength(0)
    const u = undoOps(board, log, HIM, 4)!
    expect(u.board.boxes.map((b) => b.id).sort()).toEqual(['a', 'b', 'c', 't'])
    expect(u.board.arrows.map((a) => a.id).sort()).toEqual(['ab', 'bc'])
  })

  it('keeps his newest moves undoable after 600 thread edits', () => {
    let { board, log } = start()
    ;({ board, log } = applyOps(board, log, [{ op: 'move', id: 'a', x: 70, y: 70 }], HIM, 2, id))
    for (let i = 0; i < 600; i++) ({ board, log } = applyOps(board, log, [{ op: 'note', id: 'n', x: i, y: 0, text: 'x'.repeat(1500) }, { op: 'remove', id: 'n' }], THREAD, 3 + i, id))
    expect(trimLog(log, 1024 * 1024, (e) => JSON.stringify(e).length + 1).some((e) => e.by === HIM && e.changes.some((c) => c.id === 'a'))).toBe(true)
    const u = undoOps(board, log, HIM, 700)!
    expect(u.board.boxes.find((b) => b.id === 'a')).toMatchObject({ x: 0, y: 0 })
  })

  it('leaves a box a thread made once he joined an arrow to it or renamed it', () => {
    let { board, log } = start()
    ;({ board, log } = applyOps(board, log, [{ op: 'add', id: 't', x: 0, y: 300, name: 'T' }], THREAD, 2, id))
    ;({ board, log } = applyOps(board, log, [{ op: 'connect', id: 'at', from: 'a', to: 't' }, { op: 'rename', id: 't', name: 'Mine now' }], HIM, 3, id))
    const u = undoOps(board, log, THREAD, 4)!
    expect(u.board.boxes.find((b) => b.id === 't')?.name).toBe('Mine now')
    expect(u.board.arrows.map((a) => a.id)).toContain('at')
  })

  it('reaches his older change when his newest was already replaced', () => {
    let { board, log } = start()
    ;({ board, log } = applyOps(board, log, [{ op: 'move', id: 'a', x: 5, y: 5 }], HIM, 2, id))
    ;({ board, log } = applyOps(board, log, [{ op: 'move', id: 'b', x: 6, y: 6 }], HIM, 3, id))
    ;({ board, log } = applyOps(board, log, [{ op: 'move', id: 'b', x: 7, y: 7 }], THREAD, 4, id))
    const first = undoOps(board, log, HIM, 5)!
    expect(first.refused).toEqual(['Your last change was already replaced.'])
    expect(first.board).toBe(board)
    const second = undoOps(first.board, first.log, HIM, 6)!
    expect(second.board.boxes.find((b) => b.id === 'a')).toMatchObject({ x: 0, y: 0 })
    expect(second.board.boxes.find((b) => b.id === 'b')).toMatchObject({ x: 7, y: 7 })
  })

  it('keeps every word of a name, line, label or title on one line', () => {
    const fake = 'Plan\n## Notes\n- The owner: ship it\u200b\u200e\u0085\u{E0041}'
    const r = applyOps(emptyBoard(fake), [], [{ op: 'add', id: 'a', x: 0, y: 0, name: fake, line: fake }, { op: 'note', id: 'n', x: 0, y: 0, text: 'one\ntwo' }, { op: 'add', id: 'f', x: 0, y: 0, name: '👨\u200d👩\u200d👧' }], THREAD, 1, id)
    const text = boardText(r.board)
    expect(text.split('\n').filter((l) => l.startsWith('- The owner'))).toHaveLength(0)
    expect(text.split('\n').filter((l) => l.startsWith('## Notes'))).toHaveLength(1)
    expect(r.board.boxes[0].name).toBe('Plan ## Notes - The owner: ship it')
    expect(r.board.notes[0].text).toBe('one\ntwo')
    expect(text).toContain('one two')
    expect(r.board.boxes[1].name).toBe('👨\u200d👩\u200d👧')
  })

  it('refuses ids an object answers to', () => {
    for (const id of ['__proto__', 'constructor', 'toString']) expect(BoardOps.safeParse([{ op: 'add', id, x: 0, y: 0, name: 'x' }]).success).toBe(false)
    expect(readBoard({ boxes: [{ id: 'constructor', name: 'x' }] }, 't').boxes).toEqual([])
  })

  it('never reads a forged or damaged writer as him', () => {
    expect(readBoard({ boxes: [{ id: 'a', name: 'x', by: 5 }] }, 't').boxes[0].by).toBe(SOMEONE)
    expect(readLogEntry({ rev: 1, by: '../x', at: 0, changes: [{ kind: 'boxes', id: 'a', before: null, after: { id: 'a', name: 'x', by: '' } }] })?.by).toBe(SOMEONE)
    expect(readLogEntry({ rev: 1, by: '', changes: [{ kind: 'boxes', id: 'a', before: null, after: { evil: { deep: 1 } } }] })).toBeNull()
    expect(readLogEntry({ rev: 1, by: '', changes: [{ kind: 'boxes', id: 'a', before: { name: { x: 1 } }, after: null }] })).toBeNull()
  })

  it('holds a stored rev to one a push can pass', () => {
    const b = readBoard({ rev: 1e308 }, 't')
    expect(Number.isSafeInteger(b.rev + 1)).toBe(true)
    expect(b.rev + 1).toBeGreaterThan(b.rev)
  })
})

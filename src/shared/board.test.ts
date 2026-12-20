import { describe, expect, it } from 'vitest'
import { applyOps, boardText, BoardOps, emptyBoard, readBoard, undoOps, type Board, type BoardLogEntry } from './board'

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
    expect(b.boxes.map((x) => [x.id, x.x, x.by])).toEqual([['a', 0, ''], ['c', 1_000_000, '']])
    expect(b.arrows.map((a) => a.id)).toEqual(['s'])
  })

  it('caps ops per call and the log', () => {
    expect(BoardOps.safeParse(Array.from({ length: 101 }, () => ({ op: 'remove', id: 'a' }))).success).toBe(false)
    let board: Board = emptyBoard('t')
    let log: BoardLogEntry[] = []
    for (let i = 0; i < 520; i++) ({ board, log } = applyOps(board, log, [{ op: 'note', x: i, y: 0, text: String(i) }, { op: 'remove', id: 'g' + (n + 1) }], HIM, i, id))
    expect(log.length).toBeLessThanOrEqual(500)
  })
})

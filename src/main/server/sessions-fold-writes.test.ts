import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from './db'
import { foldEvent, newFoldState, sweepFolds, toFoldRow } from './folds'
import { SessionRegistry } from './sessions'
import type { AgentEvent } from '@shared/events'

/**
 * Nearly every row moves no fold output, so append() keeps the fold in
 * memory and lands its watermark with the timer, never in a commit of its
 * own per row. A row that does move one takes the fold into its own
 * transaction, so the two are on disk together or not at all.
 */

let db: ReturnType<typeof openDb>
let store: Store
let reg: SessionRegistry
let foldWrites = 0
/** Fold rows written outside a transaction: each is a commit of its own. */
let ownCommits = 0
const counted = (path: string): ReturnType<typeof openDb> => {
  const opened = openDb(path)
  const prepare = opened.prepare.bind(opened)
  let open = false
  const exec = opened.exec.bind(opened)
  ;(opened as { exec: typeof opened.exec }).exec = (sql: string) => {
    exec(sql)
    if (sql === 'BEGIN') open = true
    else if (sql === 'COMMIT' || sql === 'ROLLBACK') open = false
  }
  ;(opened as { prepare: typeof opened.prepare }).prepare = ((sql: string) => {
    const st = prepare(sql)
    // The fold's own statement: the flush keeps its transcript flags in the same table.
    if (!/INSERT INTO session_folds\s+\(session_id, folded_seq, fold_version, tasks_done/.test(sql)) return st
    return new Proxy(st, {
      get(t, k, r) {
        if (k !== 'run') return Reflect.get(t, k, r)
        return (...args: unknown[]) => {
          foldWrites += 1
          if (!open) ownCommits += 1
          return (t.run as (...a: unknown[]) => unknown).apply(t, args)
        }
      }
    })
  }) as typeof opened.prepare
  return opened
}
beforeEach(() => {
  db = counted(':memory:')
  store = new Store(db)
  reg = new SessionRegistry(store)
  foldWrites = ownCommits = 0
})
afterEach(async () => {
  vi.useRealTimers()
  await reg.close()
  db.close()
})

const delta = (text: string): AgentEvent => ({ type: 'assistant-text', text, delta: true, msgId: 'm1', blockIndex: 0 })
const call = (callId: string): AgentEvent => ({ type: 'tool-call', callId, name: 'Read', input: {} })
const result = (callId: string): AgentEvent => ({ type: 'tool-result', callId, output: 'ok', isError: false })
const todos = (callId: string, ...status: string[]): AgentEvent => ({ type: 'tool-call', callId, name: 'TodoWrite', input: { todos: status.map((s, i) => ({ content: `t${i}`, status: s })) } })

describe('fold writes per event', () => {
  it('writes no fold row for deltas, tool calls and results: one write lands them all', async () => {
    const s = await reg.create({ cwd: '/tmp', provider: 'claude' })
    reg.append(s.id, { type: 'user-text', text: 'go' })
    store.flushEvents()
    foldWrites = ownCommits = 0
    for (let i = 0; i < 50; i++) {
      reg.append(s.id, delta(`${i}`))
      reg.append(s.id, call(`c${i}`))
      store.flushEvents()
      reg.append(s.id, result(`c${i}`))
      store.flushEvents()
    }
    expect(foldWrites).toBe(0)
    expect(store.getFold(s.id)?.foldedSeq).toBe(0)
    expect(reg.foldOf(s.id)?.foldedSeq).toBe(151)
    reg.flushFolds()
    expect(foldWrites).toBe(1)
    expect(ownCommits).toBe(0)
    expect(store.getFold(s.id)?.foldedSeq).toBe(151)
  })

  it('a row that moves an output takes the fold into its own transaction', async () => {
    const s = await reg.create({ cwd: '/tmp', provider: 'claude' })
    store.flushEvents()
    foldWrites = ownCommits = 0
    const moves: AgentEvent[] = [
      todos('t1', 'in_progress', 'pending'),
      todos('t2', 'completed', 'in_progress'),
      { type: 'goal', phase: 'set', condition: 'green' },
      { type: 'error', message: 'boom' },
      { type: 'errors-cleared' }
    ]
    for (const [i, event] of moves.entries()) {
      reg.append(s.id, event)
      expect(foldWrites).toBe(i + 1)
      expect(store.getFold(s.id)?.foldedSeq).toBe(i + 1)
    }
    expect(ownCommits).toBe(0)
  })

  it('a quiet stream lands its watermark on the timer, and disposeAll flushes the rest', async () => {
    const s = await reg.create({ cwd: '/tmp', provider: 'claude' })
    vi.useFakeTimers()
    reg.append(s.id, delta('a'))
    reg.append(s.id, call('b'))
    expect(store.getFold(s.id)?.foldedSeq).toBe(0)
    await vi.advanceTimersByTimeAsync(9_999)
    expect(store.getFold(s.id)?.foldedSeq).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(store.getFold(s.id)?.foldedSeq).toBe(2)
    reg.append(s.id, delta('c'))
    expect(store.getFold(s.id)?.foldedSeq).toBe(2)
    await reg.disposeAll()
    expect(store.getFold(s.id)?.foldedSeq).toBe(3)
  })

  it('a clean stop lands the rows a harness writes on its way out', async () => {
    const s = await reg.create({ cwd: '/tmp', provider: 'claude' })
    const handles = (reg as unknown as { handles: Map<string, { dispose(): Promise<void> }> }).handles
    handles.set(s.id, { dispose: async () => void reg.append(s.id, { type: 'status', status: 'idle' }) })
    await reg.disposeAll()
    expect(store.getFold(s.id)?.foldedSeq).toBe(store.lastSeq(s.id))
  })

  it('a delta that moves the fold still writes at once', async () => {
    const s = await reg.create({ cwd: '/tmp', provider: 'claude' })
    reg.append(s.id, { type: 'error', message: 'boom' })
    expect(store.getFold(s.id)?.canContinue).toBe(true)
    reg.append(s.id, delta('recovering'))
    // An assistant delta after an error clears the continuable state: that is a fold move.
    expect(store.getFold(s.id)).toMatchObject({ canContinue: false, foldedSeq: 2 })
  })
})

describe('a crash at any row', () => {
  const outputs = (row: ReturnType<typeof toFoldRow> | null): unknown => row && { tasks: row.tasks, goal: row.goal, canContinue: row.canContinue, failure: row.failure }

  it('leaves the outputs of exactly the rows on disk, and the next boot catches the watermark up', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fold-crash-'))
    const path = join(dir, 'docket.db')
    const live = openDb(path)
    const liveStore = new Store(live)
    const liveReg = new SessionRegistry(liveStore)
    // What another process would find if this one died now: the committed rows, and nothing else.
    const seen = openDb(path)
    const disk = new Store(seen)
    try {
      const id = 'a'
      liveStore.insertSession({ ...(await reg.create({ cwd: '/tmp', provider: 'claude' })), id })
      liveReg.append(id, { type: 'user-text', text: 'go' })
      const script: AgentEvent[] = [
        call('c1'), result('c1'), delta('x'), todos('t1', 'in_progress', 'pending'), result('t1'), call('c2'),
        { type: 'goal', phase: 'set', condition: 'green' }, delta('y'), todos('t2', 'completed', 'in_progress'),
        { type: 'error', message: 'boom' }, { type: 'status', status: 'error' }, { type: 'user-text', text: 'again' },
        call('c3'), { type: 'goal', phase: 'met', condition: 'green' }, { type: 'turn-complete' }, { type: 'status', status: 'idle' }
      ]
      const check = (): void => {
        const state = newFoldState()
        for (const row of disk.eventsRange(id, 0, -1)) foldEvent(state, row)
        const stored = disk.getFold(id)
        expect(stored?.foldedSeq ?? 0).toBeLessThanOrEqual(state.seq)
        expect(outputs(stored ?? toFoldRow(id, newFoldState()))).toEqual(outputs(toFoldRow(id, state)))
      }
      for (const event of script) {
        liveReg.append(id, event)
        check()
        await new Promise((r) => setImmediate(r))
        check()
      }
      // The next boot's sweep, on what the crash left.
      const next = new SessionRegistry(disk)
      expect(next.foldOf(id)!.foldedSeq).toBeLessThan(disk.lastSeq(id))
      await sweepFolds(disk, next, { yieldNow: async () => {} })
      expect(disk.getFold(id)).toMatchObject({ foldedSeq: disk.lastSeq(id), tasks: { done: 1, total: 2 }, goal: null, canContinue: false })
      await next.close()
    } finally {
      await liveReg.close()
      live.close()
      seen.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

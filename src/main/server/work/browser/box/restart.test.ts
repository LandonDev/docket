import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ComputerToolOutcome } from '../../../computer/result'
import { inToolCall } from '../../waiting'
import { DriveStore, ensureBrowserTables } from '../drive'
import { RESTARTED, RESTARTED_READ, RESTART_GAP_MS, boxBrowserTools, setBoxBrowser, setBoxRestartClockForTest, type BoxBrowserHost } from './index'

/** A box browser that stops answering is started again once before the thread is told; a read that names no page runs again in it. */

const HUNG = 'Chromium did not answer within 2 s and may be hung; try again, or work in another window'
const fail = (body: string): ComputerToolOutcome => ({ steps: [], shots: [], body, isError: true })
const ok = (body: string): ComputerToolOutcome => ({ steps: ['left_click [3] → changed'], shots: [], body, isError: false })

let now = 0
let answers: ComputerToolOutcome[]
let ran: string[]
let stops: number
let logs: string[]
let db: DatabaseSync

beforeEach(() => {
  now = 1_000_000
  setBoxRestartClockForTest(() => now)
  answers = []
  ran = []
  stops = 0
  logs = []
  db = new DatabaseSync(':memory:')
  ensureBrowserTables(db)
  const sessions = { run: async (_c: unknown, tool: string) => (ran.push(tool), answers.shift() ?? ok('page')) }
  const browser = { stop: async () => void stops++, touch: () => {} }
  setBoxBrowser({ sessions, browser } as unknown as BoxBrowserHost)
})

afterEach(() => {
  setBoxBrowser(null)
  setBoxRestartClockForTest(null)
})

const ctx = (thread = 't1') => ({ db, sessionId: thread, signal: new AbortController().signal, canvas: { paneOf: () => 'pane' }, log: (l: string) => logs.push(l) }) as never
const tool = (name: string) => boxBrowserTools().find((t) => t.name === name)!
const text = (r: unknown): string => (r as { content: { text: string }[] }).content.map((c) => c.text).join('\n')
const act = (thread?: string) => tool('box_browser_act').run({ app: 'Chromium', action: 'left_click', element: 3 }, ctx(thread))

describe('the box browser restarts once', () => {
  const observe = (args: Record<string, unknown> = { app: 'Chromium' }, thread?: string) => tool('box_browser_observe').run(args, ctx(thread))

  it('stops a hung browser, reads again in the new one and returns that answer, saying so on the row', async () => {
    answers = [fail(HUNG), ok('the page again')]
    const lines: (string | null)[] = []
    const r = await inToolCall({ key: 't1', row: { hold: (l) => lines.push(l), held: () => lines.at(-1) ?? null }, long: () => 'long' }, () => observe())
    expect(stops).toBe(1)
    expect(ran).toEqual(['computer_observe', 'computer_observe'])
    expect((r as { isError?: boolean }).isError).toBeFalsy()
    expect(text(r)).toContain('the page again')
    // the retried read says first that the old pages are gone (Opus R1-O14)
    expect(text(r).startsWith(RESTARTED_READ)).toBe(true)
    expect(lines).toEqual(['Starting the box browser again', null])
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('box browser: started again')
  })

  it('also when Chromium is gone, and for a list of its pages', async () => {
    answers = [fail('no app matches "Chromium"; computer_apps lists them all'), ok('back')]
    expect(text(await tool('box_browser_open').run({}, ctx()))).toContain('back')
    expect(ran).toEqual(['computer_apps', 'computer_apps'])
    expect(stops).toBe(1)
  })

  it('never repeats an act, an open or a read of a named page: it restarts and tells the thread (Sol S1, S5)', async () => {
    const told = async (run: () => Promise<unknown>) => {
      now += RESTART_GAP_MS
      ran = []
      answers = [fail(HUNG), ok('must not run')]
      const r = await run()
      expect(ran).toHaveLength(1)
      expect((r as { isError?: boolean }).isError).toBe(true)
      expect(text(r)).toBe(RESTARTED)
    }
    await told(() => act())
    await told(() => tool('box_browser_open').run({ launch: 'Chromium', open: ['https://example.test/'] }, ctx()))
    await told(() => observe({ app: 'Chromium', window: 'Form' }))
    expect(stops).toBe(3)
  })

  it('leaves a stale index after the service restarted alone: Chromium is well, nothing is stopped (Sol S9)', async () => {
    answers = [fail('the computer service restarted, so every index is stale; read the window again')]
    expect(text(await observe())).toContain('every index is stale')
    expect(stops).toBe(0)
  })

  it('never repeats a read of an element: its index is the old browser\'s (Sol S5)', async () => {
    answers = [fail(HUNG), ok('must not run')]
    expect(text(await observe({ app: 'Chromium', element: 3 }))).toBe(RESTARTED)
    expect(ran).toHaveLength(1)
    expect(stops).toBe(1)
  })

  it('returns the retry once, never a second restart in the same call', async () => {
    answers = [fail(HUNG), fail(HUNG)]
    const r = await observe()
    expect(stops).toBe(1)
    expect(ran).toHaveLength(2)
    expect(text(r)).toContain('may be hung')
  })

  it('leaves an error of another kind alone', async () => {
    answers = [fail('[3] is gone from the window; read it again and use the new index')]
    const r = await act()
    expect(stops).toBe(0)
    expect(ran).toHaveLength(1)
    expect(text(r)).toContain('is gone from the window')
  })

  it('does not restart twice within two minutes, host-wide', async () => {
    answers = [fail(HUNG), ok('a')]
    await observe({ app: 'Chromium' }, 't1')
    now += RESTART_GAP_MS - 1
    answers = [fail(HUNG)]
    expect(text(await observe({ app: 'Chromium' }, 't2'))).toContain('may be hung')
    expect(stops).toBe(1)
    now += 1
    answers = [fail(HUNG), ok('b')]
    expect(text(await observe({ app: 'Chromium' }, 't2'))).toContain('b')
    expect(stops).toBe(2)
  })

  it('does not restart while he drives', async () => {
    new DriveStore(db).drive('pane', 'owner')
    // observe still runs while he drives; its hang is told as it is
    answers = [fail(HUNG)]
    expect(text(await tool('box_browser_observe').run({ app: 'Chromium' }, ctx()))).toContain('may be hung')
    expect(stops).toBe(0)
  })

  it('does not restart while a held step waits on a page', async () => {
    // a step kept for his press: the call answers with no step and no error
    answers = [{ steps: [], shots: [], body: 'held: the submit waits for the owner\'s press', isError: false }]
    await act('t1')
    answers = [fail(HUNG)]
    expect(text(await tool('box_browser_observe').run({ app: 'Chromium' }, ctx('t2')))).toContain('may be hung')
    expect(stops).toBe(0)
  })
  it("does not restart while another thread's page waits for his sign-in, or while he watches the browser (Opus R1-O8, Sol R1-S13)", async () => {
    new DriveStore(db).needs('pane-a', 'Sign in to Purdue', 't-a')
    answers = [fail(HUNG)]
    expect(text(await tool('box_browser_observe').run({ app: 'Chromium' }, ctx('t2')))).toContain('may be hung')
    expect(stops).toBe(0)
    // an old ask (past the two hours a page may wait for him) holds nothing
    new DriveStore(db).needs('pane-a', 'Sign in to Purdue', 't-a', Date.now() - 3 * 3_600_000)
    let watched = true
    setBoxBrowser({ sessions: { run: async (_c: unknown, t: string) => (ran.push(t), answers.shift() ?? ok('page')) }, browser: { stop: async () => void stops++, touch: () => {} }, video: { inUse: () => watched } } as unknown as BoxBrowserHost)
    answers = [fail(HUNG)]
    expect(text(await tool('box_browser_observe').run({ app: 'Chromium' }, ctx('t2')))).toContain('may be hung')
    expect(stops).toBe(0)
    watched = false
    answers = [fail(HUNG), ok('back')]
    expect(text(await tool('box_browser_observe').run({ app: 'Chromium' }, ctx('t2')))).toContain('back')
    expect(stops).toBe(1)
  })
})

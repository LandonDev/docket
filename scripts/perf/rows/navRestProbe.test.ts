import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { armNav, askSummary, NAV_PROBE, navigationRowFailure, navigationSample, type NavRead } from '../lib/probe'
import { splitTrace, wholeWindowRecalcs, type TraceEvent } from './navTrace'
import type { PerfCtx } from '../lib/row'
import { reloadForFirstPress } from './navPlace'

const read = (over: Partial<NavRead>): NavRead => ({
  pressed: 1000, accepted: 0, commit: 20, skeleton: false, activations: 1, first: { rail: null, main: 20, any: 20 },
  lightBefore: false, lightAfter: true, switching: [], vt: [], scheme: [], firstFrame: 30, usable: 120, settled: 200, done: true, movingAtCap: false, tasks: [], asks: [], lifeos: [], scripts: [],
  nodes: { before: 1600, after: 1601, addedToUsable: 0, removedToUsable: 0, added: 0, removed: 0, mutations: 0 }, lastChanges: [], ...over
})

describe('askSummary', () => {
  it('groups asks by when they left and names the answer usable waited on', () => {
    const r = read({
      asks: [
        { method: 'session.focus', id: '1', url: 'ws://h:1/', at: 2, back: 70 },
        { method: 'session.events', id: '2', url: 'ws://h:1/', at: 40, back: 100 },
        { method: 'git.status', id: '3', url: 'ws://h:1/', at: 500, back: 560 }
      ],
      lifeos: [{ type: 'ModifyQuerySet', at: 10 }]
    })
    const s = askSummary(r, () => 'box')
    expect(s.beforeFirst).toEqual({ 'box:session.focus': 1 })
    expect(s.beforeUsable).toEqual({ 'box:session.focus': 1, 'box:session.events': 1 })
    expect(s.afterUsable).toEqual({ 'box:git.status': 1 })
    expect(s.lifeosBeforeFirst).toBe(1)
    expect(s.usableWaitedOn).toEqual(['box:session.events sent +40 back +100'])
  })
})

describe('splitTrace', () => {
  it('splits the main thread from the press to the last change into kinds and idle on an ask', () => {
    const main = { pid: 1, tid: 2 }
    const events: TraceEvent[] = [
      { name: 'thread_name', cat: '__metadata', ph: 'M', ts: 0, ...main, args: { name: 'CrRendererMain' } },
      { name: 'nav-press', cat: 'blink.user_timing', ph: 'R', ts: 1_000_000, ...main },
      { name: 'RunTask', cat: 'toplevel', ph: 'X', ts: 1_000_000, dur: 20_000, ...main },
      { name: 'FunctionCall', cat: 'devtools.timeline', ph: 'X', ts: 1_000_000, dur: 15_000, ...main },
      { name: 'Layout', cat: 'devtools.timeline', ph: 'X', ts: 1_010_000, dur: 5_000, ...main, args: { beginData: { stackTrace: [{ functionName: 'measure', url: 'x/a.js', lineNumber: 9 }] } } },
      { name: 'RunTask', cat: 'toplevel', ph: 'X', ts: 1_080_000, dur: 20_000, ...main },
      { name: 'UpdateLayoutTree', cat: 'devtools.timeline', ph: 'X', ts: 1_080_000, dur: 8_000, ...main },
      { name: 'Paint', cat: 'devtools.timeline', ph: 'X', ts: 1_090_000, dur: 4_000, ...main },
      { name: 'nav-usable', cat: 'blink.user_timing', ph: 'R', ts: 1_100_000, ...main },
      { name: 'nav-settled', cat: 'blink.user_timing', ph: 'R', ts: 1_600_000, ...main }
    ]
    const split = splitTrace(events, { asks: [{ method: 'session.events', id: '1', url: '', at: 20, back: 80 }], scripts: [], usable: 100, settled: 100 })!
    expect(split.window).toBe(100)
    expect(split.script).toBe(10)
    expect(split.layout).toBe(5)
    expect(split.style).toBe(8)
    expect(split.paint).toBe(4)
    expect(split.idle).toBe(60)
    expect(split.idleOnAsk).toBe(60)
    expect(split.forcedLayouts[0]!.caller).toBe('measure a.js:9')
  })
})

it('fails a navigation row when a press or its trace is incomplete, even if another press finished', () => {
  const complete = navigationSample(read({}), 0)
  const short = navigationSample(read({ settled: null }), null)
  expect(navigationRowFailure([])).toBe('no navigation samples')
  expect(navigationRowFailure([complete])).toBeUndefined()
  expect(navigationRowFailure([complete, short])).toBe('press 2: missing or cut-short navigation stamps')
  expect(navigationRowFailure([navigationSample(read({}), null)])).toBe('press 1: missing navigation counts')
})

it('counts the main thread style passes in the sample window without counting nested trace events twice', () => {
  const main = { pid: 1, tid: 2, ph: 'X', cat: 'devtools.timeline' }
  const events: TraceEvent[] = [
    { ...main, name: 'nav-press', cat: 'blink.user_timing', ts: 1_000_000 },
    { ...main, name: 'UpdateLayoutTree', ts: 1_010_000, dur: 5000, args: { elementCount: 1500 } },
    { ...main, name: 'RecalcStyle', ts: 1_011_000, dur: 2000, args: { data: { elementCount: 1500 } } },
    { ...main, name: 'UpdateLayoutTree', ts: 1_020_000, dur: 2000, args: { elementCount: 20 } },
    { ...main, name: 'UpdateLayoutTree', ts: 1_070_000, dur: 2000, args: { elementCount: 1500 } },
    { ...main, tid: 3, name: 'UpdateLayoutTree', ts: 1_081_000, args: { elementCount: 1000 } },
    { ...main, name: 'UpdateLayoutTree', ts: 1_120_000, args: { elementCount: 1000 } }
  ]
  expect(wholeWindowRecalcs(events, { settled: 100 })).toBe(2)
  expect(wholeWindowRecalcs(events.slice(1), { settled: 100 })).toBeNull()
})

function probePage() {
  let now = 100
  let light = false
  const frames: (() => void)[] = []
  const observers: ((records: unknown[]) => void)[] = []
  const input = new Map<string, (event: object) => void>()
  const root = { classList: { contains: (name: string) => name === 'theme-light' && light } }
  const globals = {
    window: {}, Document: class { startViewTransition() {} }, WebSocket: class { send() {} }, drawn: false, usable: false,
    performance: { now: () => now, mark() {}, getEntriesByType: () => [] },
    document: { documentElement: root, getAnimations: () => [], querySelectorAll: () => [] },
    MutationObserver: class { constructor(callback: (records: unknown[]) => void) { observers.push(callback) } observe() {} },
    requestAnimationFrame: (callback: () => void) => frames.push(callback),
    addEventListener: (event: string, callback: (event: object) => void) => input.set(event, callback)
  }
  runInNewContext(NAV_PROBE, globals)
  return {
    arm: (onDown = false) => runInNewContext(armNav({ box: [], lifeos: [] }, 'drawn', 'usable', {
      watch: 'main', cap: 1000, lightTarget: true, onDown
    }), globals),
    transitionAvailable: () => runInNewContext("typeof document.startViewTransition === 'function'", globals),
    instant: (on: boolean) => runInNewContext(`window.__navNoVT = ${on}`, globals),
    press: (event: string, key?: string) => input.get(event)?.({ key }),
    draw: () => {
      globals.drawn = true
      observers[0]!([{ type: 'childList', target: { nodeType: 1, tagName: 'MAIN', closest: (sel: string) => sel === 'main' },
        addedNodes: [{ nodeType: 1, getElementsByTagName: () => [1, 2] }], removedNodes: [] }])
    },
    light: () => { light = true },
    usable: () => { globals.usable = true },
    frame: (at: number) => { now = at; frames.shift()?.() },
    read: () => runInNewContext('window.__nav.read()', globals) as NavRead
  }
}

it('stamps release, commit, destination theme, usable and the last change before quiet', () => {
  const page = probePage()
  page.arm()
  page.press('pointerdown')
  page.press('keydown', 'Control')
  expect(page.read().accepted).toBeNull()
  page.frame(150)
  page.press('click')
  page.frame(170)
  page.draw()
  page.frame(180)
  expect(page.read()).toMatchObject({ accepted: 0, commit: 20, firstFrame: null })
  page.light()
  page.frame(200)
  page.usable()
  page.frame(220)
  page.frame(719)
  expect(page.read().done).toBe(false)
  page.frame(720)
  expect(page.read()).toMatchObject({
    pressed: 150, firstFrame: 50, usable: 70, settled: 70, done: true, activations: 1, nodes: { added: 3 }
  })
})

it('supports a pointer-down trigger and finishes a capped sample with missing stamps', () => {
  const page = probePage()
  page.arm(true)
  page.press('pointerdown')
  page.frame(150)
  page.press('click')
  page.frame(1101)
  expect(page.read()).toMatchObject({ pressed: 100, accepted: 0, firstFrame: null, settled: null, done: true })
})

it('turns the dissolve control off and back on in the same document', () => {
  const page = probePage()
  expect(page.transitionAvailable()).toBe(true)
  page.instant(true)
  expect(page.transitionAvailable()).toBe(false)
  page.instant(false)
  expect(page.transitionAvailable()).toBe(true)
})

it('passes either idle warm request into only the fresh document for that press', async () => {
  const send = vi.fn().mockResolvedValue({ identifier: 'warm-mode' })
  const reload = vi.fn().mockResolvedValue(undefined)
  const ctx = {
    page: { send, reload, until: vi.fn().mockResolvedValue(undefined) },
    pair: { box: { host: 'scratch' } }
  } as unknown as PerfCtx
  await reloadForFirstPress(ctx, false)
  await reloadForFirstPress(ctx, true)
  expect(send.mock.calls).toEqual([
    ['Page.addScriptToEvaluateOnNewDocument', { source: 'window.__navIdleWarmRequested = false' }],
    ['Page.removeScriptToEvaluateOnNewDocument', { identifier: 'warm-mode' }],
    ['Page.addScriptToEvaluateOnNewDocument', { source: 'window.__navIdleWarmRequested = true' }],
    ['Page.removeScriptToEvaluateOnNewDocument', { identifier: 'warm-mode' }]
  ])
  expect(reload).toHaveBeenCalledTimes(2)
  expect(reload.mock.invocationCallOrder[0]).toBeGreaterThan(send.mock.invocationCallOrder[0]!)
  expect(reload.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[1]!)
})

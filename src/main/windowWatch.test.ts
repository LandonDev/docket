import { describe, expect, it } from 'vitest'
import { ASK_MS, coverPct, mostCovered, PULSE_MS, RECORD_MS, SELF_RELOAD_GUARD_MS, SelfReload, stackField, viewsField, WAIT_MS, WAKE_GRACE_MS, windowField, WindowPulse, type PulseFacts, type WindowFacts } from './windowWatch'

const FRONT: PulseFacts = { watchable: true, focused: true }
const BACK: PulseFacts = { watchable: true, focused: false }
const UNSEEN: PulseFacts = { watchable: false, focused: false }

/** Ticks every PULSE_MS from `from` until `until`, answering each pulse when `answers`; returns every action with its time. */
function run(pulse: WindowPulse, from: number, until: number, facts: PulseFacts, answers: boolean): { at: number; action: string }[] {
  const out: { at: number; action: string }[] = []
  for (let now = from; now <= until; now += PULSE_MS) {
    for (const action of pulse.tick(now, facts)) out.push({ at: now, action })
    if (answers) for (const action of pulse.answered()) out.push({ at: now, action })
  }
  return out
}
const without = (actions: { at: number; action: string }[]): { at: number; action: string }[] => actions.filter((a) => a.action !== 'send')

describe('a window that stops answering', () => {
  it('sends a pulse at every tick and says nothing while the page answers', () => {
    const pulse = new WindowPulse()
    const actions = run(pulse, 0, 60_000, FRONT, true)
    expect(without(actions)).toEqual([])
    expect(actions.filter((a) => a.action === 'send')).toHaveLength(16)
    expect(pulse.hung).toBe(false)
  })

  it('records a silent page after RECORD_MS and asks after ASK_MS, once each', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 8_000, FRONT, true)
    const actions = without(run(pulse, 12_000, 120_000, FRONT, false))
    // the first unanswered pulse left at 12 s
    expect(actions).toEqual([
      { at: 12_000 + RECORD_MS, action: 'record' },
      { at: 12_000 + 16_000, action: 'ask' }
    ])
    expect(16_000).toBeGreaterThanOrEqual(ASK_MS)
    expect(pulse.hung).toBe(true)
    expect(pulse.hungFor(42_000)).toBe(30_000)
  })

  it('says the page is back at its next answer, and can record it again later', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 4_000, FRONT, true)
    run(pulse, 8_000, 20_000, FRONT, false)
    expect(pulse.hung).toBe(true)
    expect(pulse.answered()).toEqual(['back'])
    expect(pulse.hung).toBe(false)
    expect(without(run(pulse, 24_000, 40_000, FRONT, false)).map((a) => a.action)).toEqual(['record', 'ask'])
  })

  it('never counts silence before the page has answered once', () => {
    const pulse = new WindowPulse()
    expect(without(run(pulse, 0, 120_000, FRONT, false))).toEqual([])
  })

  it('a heavy task that ends inside RECORD_MS says nothing', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 4_000, FRONT, true)
    // one pulse goes unanswered, the next is answered late with it
    expect(without(run(pulse, 8_000, 12_000, FRONT, false))).toEqual([])
    expect(pulse.answered()).toEqual([])
  })

  it('counts nothing while the window is hidden, minimised, loading or under a debugger, and starts again after', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 4_000, FRONT, true)
    expect(run(pulse, 8_000, 80_000, UNSEEN, false)).toEqual([])
    // shown again and silent: the count starts at the first pulse sent then
    expect(without(run(pulse, 84_000, 100_000, FRONT, false))).toEqual([
      { at: 84_000 + RECORD_MS, action: 'record' },
      { at: 84_000 + 16_000, action: 'ask' }
    ])
  })

  it('counts nothing across a tick that came late: main was held or the computer slept', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 4_000, FRONT, true)
    expect(pulse.tick(8_000, FRONT)).toEqual(['send'])
    // a native dialog held main for 40 s: the answer to that pulse sits unread
    expect(pulse.tick(48_000, FRONT)).toEqual(['send'])
    expect(pulse.answered()).toEqual([])
    expect(pulse.tick(52_000, FRONT)).toEqual(['send'])
  })

  it('gives the page a grace after a wake', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 4_000, FRONT, true)
    pulse.reset(8_000, WAKE_GRACE_MS)
    expect(run(pulse, 8_000, 36_000, FRONT, false)).toEqual([])
    // after the grace the page must answer once before any silence counts
    expect(without(run(pulse, 40_000, 100_000, FRONT, false))).toEqual([])
  })

  it('records a hang in a window that is not in front and asks only once it is', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 4_000, BACK, true)
    expect(without(run(pulse, 8_000, 80_000, BACK, false)).map((a) => a.action)).toEqual(['record'])
    expect(pulse.tick(81_000, FRONT)).toEqual(['ask', 'send'])
  })

  it('asks at once on Electron’s word, and not for a window under a debugger', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 4_000, FRONT, true)
    expect(pulse.unresponsive(5_000, UNSEEN)).toEqual([])
    expect(pulse.unresponsive(5_000, FRONT)).toEqual(['record', 'ask'])
    expect(pulse.unresponsive(6_000, FRONT)).toEqual([])
    expect(pulse.answered()).toEqual(['back'])
  })

  it('after Wait asks again only after WAIT_MS more silence', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 4_000, FRONT, true)
    run(pulse, 8_000, 24_000, FRONT, false)
    pulse.waited(24_000)
    const again = without(run(pulse, 28_000, 24_000 + WAIT_MS + PULSE_MS, FRONT, false))
    expect(again).toEqual([{ at: 24_000 + WAIT_MS, action: 'ask' }])
  })

  it('knows nothing of a new page until it answers', () => {
    const pulse = new WindowPulse()
    run(pulse, 0, 4_000, FRONT, true)
    run(pulse, 8_000, 24_000, FRONT, false)
    pulse.reset(24_000)
    expect(pulse.hung).toBe(false)
    expect(without(run(pulse, 28_000, 90_000, FRONT, false))).toEqual([])
  })
})

describe('a page process that dies by itself', () => {
  it('is loaded again once, and not a second time within the guard', () => {
    const self = new SelfReload()
    expect(self.allow(1_000)).toBe(true)
    expect(self.allow(1_000 + SELF_RELOAD_GUARD_MS - 1)).toBe(false)
    expect(self.allow(1_000 + SELF_RELOAD_GUARD_MS)).toBe(true)
  })
})

describe('the window’s part of a line', () => {
  const content = { x: 0, y: 0, width: 1000, height: 800 }
  const facts: WindowFacts = {
    slot: 'main',
    content,
    focused: true,
    visible: true,
    minimized: false,
    fullScreen: false,
    views: [
      { bounds: { x: 0, y: 0, width: 1000, height: 800 }, visible: true, kind: 'page' },
      { bounds: { x: 999, y: 799, width: 1280, height: 800 }, visible: true, kind: 'page' },
      { bounds: { x: 500, y: 0, width: 500, height: 800 }, visible: false, kind: 'view', crashed: true }
    ],
    guests: [
      { type: 'webview', crashed: false },
      { type: 'webview', crashed: true }
    ],
    page: { cpu: 99.6, memoryMb: 812 },
    processes: [
      { type: 'GPU', cpu: 3.2, memoryMb: 210 },
      { type: 'Tab', cpu: 1, memoryMb: 100 },
      { type: 'Tab', cpu: 2, memoryMb: 50 },
      { type: 'Utility', cpu: 0, memoryMb: 30, name: 'Network Service' }
    ]
  }

  it('says how much of the window a view covers', () => {
    expect(coverPct({ x: 0, y: 0, width: 1000, height: 800 }, content)).toBe(100)
    expect(coverPct({ x: 500, y: 0, width: 500, height: 800 }, content)).toBe(50)
    // one pixel inside the window: a parked page lies over nothing
    expect(coverPct({ x: 999, y: 799, width: 1280, height: 800 }, content)).toBe(0)
    expect(coverPct({ x: -2000, y: 0, width: 100, height: 100 }, content)).toBe(0)
    expect(mostCovered(facts)).toBe(100)
    expect(mostCovered({ content, views: [facts.views[2]!] })).toBe(0)
  })

  it('lists each native view with its box, whether it shows and what it covers', () => {
    expect(viewsField(facts)).toBe('views=3[0,0,1000x800:page:shown:100%;999,799,1280x800:page:shown:0%;500,0,500x800:view:hidden:gone:50%]')
  })

  it('carries the window’s state, guests, page and processes, and no name', () => {
    expect(windowField(facts)).toBe(
      `slot=main window=front,shown content=1000x800 ${viewsField(facts)} guests=2(gone:1) page=cpu:100%,mem:812MB procs=GPU:1/3%/210MB,Tab:2/3%/150MB,Utility(Network_Service):1/0%/30MB`
    )
    expect(windowField({ ...facts, focused: false, visible: false, minimized: true, fullScreen: true, views: [], guests: [], page: null, processes: [] })).toBe(
      'slot=main window=back,hidden,minimised,full content=1000x800 views=0[] guests=0 page=none procs=-'
    )
  })

  it('puts a call stack on one line with each address cut to its file', () => {
    const stack = '    at spin (tempcode-app://renderer/assets/master-AbC123.js:10:42)\n    at tempcode-app://renderer/assets/index-9f.js:1:2\n    at <anonymous>:1:1'
    expect(stackField(stack)).toBe('stack=spin(master-AbC123.js:10:42) < (index-9f.js:1:2) < <anonymous>:1:1')
    expect(stackField(null, 'none-in-2s')).toBe('stack=none-in-2s')
    expect(stackField('at a b c "quoted title"\n')).toBe('stack=a_b_c__quoted_title_')
  })
})

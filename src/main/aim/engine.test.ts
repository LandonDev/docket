import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import type { AimOut } from '@shared/aim'
import { AimEngine, BACKOFF_MAX_MS, BACKOFF_START_MS } from './engine'

class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  written: string[] = []
  stdin = Object.assign(new EventEmitter(), { destroyed: false, write: (text: string) => void this.written.push(text) })
  killed = false
  kill(): boolean {
    this.killed = true
    return true
  }
  say(text: string): void {
    this.stdout.emit('data', Buffer.from(text))
  }
}

function rig(args: () => string[] = () => ['aim']) {
  const children: FakeChild[] = []
  const lines: AimOut[] = []
  const timers: { fn: () => void; ms: number }[] = []
  const events: string[] = []
  const engine = new AimEngine({
    spawn: () => {
      const child = new FakeChild()
      children.push(child)
      return child as unknown as ChildProcess
    },
    args,
    onLine: (line) => lines.push(line),
    onDown: () => events.push('down'),
    onUnsupported: () => events.push('unsupported'),
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms })
      return {}
    }
  })
  return { engine, children, lines, timers, events }
}

const READY = '{"accessibility":true,"displays":1,"screenRecording":true,"type":"ready"}\n'

describe('AimEngine', () => {
  it('reads whole lines, whatever the chunks, and drops what is not one', () => {
    const r = rig()
    r.engine.start()
    const child = r.children[0]!
    child.say(READY.slice(0, 20))
    child.say(`${READY.slice(20)}garbage\n{"type":"cancelled","why":"esc`)
    child.say('ape"}\n')
    expect(r.lines.map((l) => l.type)).toEqual(['ready', 'cancelled'])
    expect(r.engine.ready).toBe(true)
  })

  it('writes its lines to the child and says when it cannot', () => {
    const r = rig()
    expect(r.engine.write({ type: 'begin' })).toBe(false)
    r.engine.start()
    expect(r.engine.write({ type: 'end', send: true })).toBe(true)
    expect(r.children[0]!.written).toEqual(['{"type":"end","send":true}\n'])
  })

  it('starts the child again with backoff, back to a second once it is ready', () => {
    const r = rig()
    r.engine.start()
    r.children[0]!.say(READY)
    r.children[0]!.emit('exit')
    expect(r.events).toEqual(['down'])
    expect(r.timers[0]!.ms).toBe(BACKOFF_START_MS)
    r.timers[0]!.fn()
    r.children[1]!.say(READY)
    r.children[1]!.emit('exit')
    expect(r.timers[1]!.ms).toBe(BACKOFF_START_MS)
    for (let i = 2; i < 12; i += 1) {
      r.timers[i - 1]!.fn()
      r.children[i]!.say(READY)
      // a run that was ready resets the wait, so only runs that die unready stretch it
      r.children[i]!.emit('exit')
    }
    expect(Math.max(...r.timers.map((t) => t.ms))).toBeLessThanOrEqual(BACKOFF_MAX_MS)
  })

  it('calls a base with no aim unsupported after two runs that never said ready, and starts nothing more', () => {
    const r = rig()
    r.engine.start()
    r.children[0]!.emit('exit')
    expect(r.events).toEqual(['down'])
    r.timers[0]!.fn()
    r.children[1]!.emit('exit')
    expect(r.events).toEqual(['down', 'down', 'unsupported'])
    expect(r.timers).toHaveLength(1)
    r.engine.start()
    expect(r.children).toHaveLength(2)
  })

  it('counts an exit once though the child says both error and exit', () => {
    const r = rig()
    r.engine.start()
    r.children[0]!.emit('error', new Error('ENOENT'))
    r.children[0]!.emit('exit')
    expect(r.events).toEqual(['down'])
  })

  it('starts again when his settings change its arguments, and not otherwise', () => {
    let args = ['aim', '--on-double', 'aim']
    const r = rig(() => args)
    r.engine.start()
    r.engine.restartIfChanged()
    expect(r.children).toHaveLength(1)
    args = ['aim', '--on-double', 'shot']
    r.engine.restartIfChanged()
    expect(r.children).toHaveLength(2)
    expect(r.children[0]!.killed).toBe(true)
    // the killed child's late exit is not the new one's
    r.children[0]!.emit('exit')
    expect(r.engine.up).toBe(true)
    expect(r.timers).toHaveLength(0)
  })

  it('stops for good', () => {
    const r = rig()
    r.engine.start()
    r.engine.stop()
    r.children[0]!.emit('exit')
    expect(r.timers).toHaveLength(0)
    expect(r.engine.up).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { hasRoom, measuresOf, numbersOf, PRESSURE, pressureMoved, pressureOf, pressureWords, said, wireTight, type PressureFacts } from './hostPressure'

const GIB = 2 ** 30
const idle: PressureFacts = { cores: 32, cpu: 2, memUsed: 30 * GIB, memTotal: 96 * GIB, load1: 3, lagMs: 8, swapUsed: 0, swapTotal: 12 * GIB }

describe('the pressure table', () => {
  it('is the one table: each tight line above its room line', () => {
    expect(PRESSURE).toEqual({
      memory: { tight: 0.9, room: 0.75 },
      swap: { tight: 0.9, withMemory: 0.8 },
      load: { tight: 1.5, room: 1 },
      cpu: { tight: 0.9, room: 0.7 },
      lagMs: { tight: 250, room: 100 }
    })
    for (const k of ['memory', 'load', 'cpu', 'lagMs'] as const) expect(PRESSURE[k].room).toBeLessThan(PRESSURE[k].tight)
  })

  it('the night of 2026-12-21: 93 of 96 GiB, swap full, load 60 to 266 on 32 cores, the loop 700 ms behind', () => {
    const box: PressureFacts = { cores: 32, cpu: 31, memUsed: 93 * GIB, memTotal: 96 * GIB, load1: 60, lagMs: 700, swapUsed: 12 * GIB, swapTotal: 12 * GIB }
    expect(pressureOf(box)).toEqual(['memory', 'lag', 'load'])
    expect(pressureOf({ ...box, load1: 266 })).toEqual(['memory', 'lag', 'load'])
    expect(hasRoom(box)).toBe(false)
    expect(wireTight(pressureOf(box))).toEqual(['cpu', 'memory'])
    expect(pressureWords({ ...box, pressure: pressureOf(box) })).toBe('at 97% memory, 700 ms behind and at load 60 on 32 cores')
  })

  it('each measure alone makes a computer tight', () => {
    expect(pressureOf(idle)).toEqual([])
    expect(pressureOf({ ...idle, memUsed: 0.9 * 96 * GIB })).toEqual(['memory'])
    expect(pressureOf({ ...idle, lagMs: 250 })).toEqual(['lag'])
    expect(pressureOf({ ...idle, lagMs: 249 })).toEqual([])
    expect(pressureOf({ ...idle, load1: 48 })).toEqual(['load'])
    expect(pressureOf({ ...idle, load1: 47 })).toEqual([])
    expect(pressureOf({ ...idle, cpu: 29 })).toEqual(['cpu'])
    // A queue says more than a full CPU: one line for the CPU, never two.
    expect(pressureOf({ ...idle, cpu: 32, load1: 60 })).toEqual(['load'])
  })

  it('judges every measure alone, and says swap and a full CPU only where memory and a queue do not already', () => {
    const both: PressureFacts = { ...idle, memUsed: 93 * GIB, swapUsed: 12 * GIB, cpu: 32, load1: 60 }
    expect(measuresOf(both)).toEqual(['memory', 'swap', 'load', 'cpu'])
    expect(said(measuresOf(both))).toEqual(['memory', 'load'])
    expect(pressureOf(both)).toEqual(['memory', 'load'])
    expect(said(['swap', 'cpu'])).toEqual(['swap', 'cpu'])
  })

  it('a full swap counts only beside memory past 80%', () => {
    expect(pressureOf({ ...idle, swapUsed: 12 * GIB })).toEqual([])
    expect(pressureOf({ ...idle, memUsed: 80 * GIB, swapUsed: 12 * GIB })).toEqual(['swap'])
    expect(pressureOf({ ...idle, memUsed: 80 * GIB, swapUsed: 6 * GIB })).toEqual([])
    // No swap at all (a Mac says none) is never a reason.
    expect(pressureOf({ ...idle, memUsed: 80 * GIB, swapUsed: undefined, swapTotal: undefined })).toEqual([])
  })

  it('an older Docket says four numbers: memory and CPU are still read, nothing else is assumed', () => {
    const old: PressureFacts = { cores: 10, cpu: null, memUsed: 8 * GIB, memTotal: 32 * GIB }
    expect(pressureOf(old)).toEqual([])
    expect(hasRoom(old)).toBe(true)
    expect(pressureOf({ ...old, memUsed: 31 * GIB })).toEqual(['memory'])
  })

  it('room is a band under tight: a computer between the two is neither tight nor a place to move work to', () => {
    const between: PressureFacts = { ...idle, memUsed: 80 * GIB }
    expect(pressureOf(between)).toEqual([])
    expect(hasRoom(between)).toBe(false)
    expect(hasRoom(idle)).toBe(true)
    expect(hasRoom({ ...idle, lagMs: 150 })).toBe(false)
    expect(hasRoom({ ...idle, load1: 40 })).toBe(false)
    expect(hasRoom({ ...idle, cpu: 24 })).toBe(false)
  })

  it('the wire keeps its two words', () => {
    expect(wireTight([])).toEqual([])
    expect(wireTight(['lag'])).toEqual(['cpu'])
    expect(wireTight(['swap'])).toEqual(['memory'])
    expect(wireTight(['memory', 'load'])).toEqual(['cpu', 'memory'])
  })

  it('says why in words, from what the computer said', () => {
    expect(pressureWords({ ...idle, tight: [] })).toBeNull()
    expect(pressureWords({ ...idle, memUsed: 92 * GIB, tight: ['memory'] })).toBe('at 96% memory')
    expect(pressureWords({ ...idle, memUsed: 92 * GIB, lagMs: 700, tight: ['cpu', 'memory'], pressure: ['memory', 'lag'] })).toBe('at 96% memory and 700 ms behind')
    expect(pressureWords({ ...idle, cpu: 31, tight: ['cpu'] })).toBe('at 97% CPU')
    // A word a newer Docket added reads as busy, never as nothing.
    expect(pressureWords({ ...idle, tight: ['cpu'], pressure: ['disk'] })).toBe('busy')
  })

  it('reads a computer\'s numbers out of its load and pressure parts, and the load alone from an older Docket', () => {
    const load = { at: 1, cores: 32, cpu: 31, memUsed: 93 * GIB, memTotal: 96 * GIB, tight: ['cpu', 'memory'] as const }
    expect(numbersOf({})).toBeNull()
    expect(numbersOf({ load })).toEqual(load)
    expect(numbersOf({ load, pressure: { at: 1, what: ['memory', 'lag'], lagMs: 700, load1: 60 } })).toEqual({ ...load, pressure: ['memory', 'lag'], lagMs: 700, load1: 60 })
    // A part in a shape this Docket cannot read is left out alone.
    expect(numbersOf({ load, pressure: { at: 1, what: 'memory' } })).toEqual(load)
    expect(pressureWords(numbersOf({ load, pressure: { at: 1, what: ['memory', 'lag'], lagMs: 700 } })!)).toBe('at 97% memory and 700 ms behind')
  })

  it('says the part again only when it moved past a step', () => {
    const a = { at: 1, what: [], load1: 2, lagMs: 8, swapUsed: 0, swapTotal: 10 }
    expect(pressureMoved(a, { ...a, at: 2, load1: 2.4, lagMs: 60 })).toBe(false)
    expect(pressureMoved(a, { ...a, load1: 3.1 })).toBe(true)
    expect(pressureMoved(a, { ...a, lagMs: 120 })).toBe(true) // past the room line
    expect(pressureMoved({ ...a, lagMs: 300 }, { ...a, lagMs: 480 })).toBe(false)
    expect(pressureMoved({ ...a, lagMs: 300 }, { ...a, lagMs: 700 })).toBe(true)
    expect(pressureMoved(a, { ...a, what: ['lag'] })).toBe(true)
    expect(pressureMoved(a, { ...a, swapUsed: 2 })).toBe(true)
    expect(pressureMoved(a, { ...a, swapUsed: 1 })).toBe(false)
  })
})

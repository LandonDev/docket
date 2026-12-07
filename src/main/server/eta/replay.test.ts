import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { stripEstimate } from './kinds'
import { Model, type Stats } from './model'
import { replay, summarize, type Trace } from './replay'
import type { Blend } from './work'

/**
 * The measure, held to a floor (docs/agents/etas.md "How far off it is"):
 * the newest 300 finished threads of the box's database on 2026-12-07,
 * with no text left in them (fixture.ts), played against the model and the
 * blend as they stood before the first of them. scripts/eta-replay.ts
 * --write makes the fixture and prints the same table.
 */
const fixture = JSON.parse(gunzipSync(readFileSync(join(__dirname, 'replay.fixture.json.gz'))).toString()) as {
  before: { stats: Stats; blend: Blend | null }
  traces: Trace[]
}

describe('the replay', () => {
  const { shots } = replay(fixture.traces, new Model(fixture.before.stats, false), { blend: fixture.before.blend })
  const [quarter, half, three] = summarize(shots)

  it('plays enough runs to mean something', () => {
    expect(fixture.traces).toHaveLength(300)
    expect(quarter.runs).toBeGreaterThan(350)
  })

  it('holds the middle miss, as a share of the run, to its floor at each point', () => {
    // Measured on 2026-12-07: 41.8%, 18.8% and 24.7%. The floors leave a few points for a change of arithmetic.
    expect(quarter.medianShare).toBeLessThan(0.46)
    expect(half.medianShare).toBeLessThan(0.23)
    expect(three.medianShare).toBeLessThan(0.29)
  })

  it('holds the middle miss in minutes', () => {
    // Measured: 17.6, 8.4 and 12.4 minutes.
    expect(quarter.medianMinutes).toBeLessThan(21)
    expect(half.medianMinutes).toBeLessThan(11)
    expect(three.medianMinutes).toBeLessThan(15)
  })

  it('gives a range the truth mostly falls inside', () => {
    // Measured: 73%, 93% and 74% of truths inside a range meant to hold 80%.
    expect(quarter.inRange).toBeGreaterThan(0.65)
    expect(half.inRange).toBeGreaterThan(0.8)
    expect(three.inRange).toBeGreaterThan(0.65)
  })

  it('holds nothing of a thread words: a task is its kind, a call its number', () => {
    const names = new Set<string>()
    for (const trace of fixture.traces) {
      for (const [, e] of trace.events) {
        const input = (e.input ?? {}) as { subject?: string; todos?: { content?: string }[]; plan?: { content?: string }[] }
        if (input.subject) names.add(stripEstimate(input.subject))
        for (const item of input.todos ?? input.plan ?? []) if (item.content) names.add(stripEstimate(item.content))
        if (e.type === 'user-text') expect(Object.keys(e).sort()).toEqual(expect.arrayContaining(['chars', 'type']))
        expect((e as { text?: unknown }).text).toBeUndefined()
      }
    }
    expect([...names].sort()).toEqual(['build', 'docs', 'land', 'proof', 'read', 'review'])
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { UsageWindow } from 'aliax-core/shared/types'
import { describe, expect, it } from 'vitest'
import { AgyUsage, parseAgyUsage, USAGE_FLOOR_MS, USAGE_STALE_MS } from './antigravityUsage'

// usage.json is agy 1.5.26's own `agy usage --json` stdout, recorded live on
// 2026-12-09 (G8; it holds no email or account id). usage-signed-out.json is
// still written to T3 Code's schema: a signed-out read was never recorded.
const fixture = (name: string): string => readFileSync(join(process.cwd(), 'src/main/server/drivers/fixtures/antigravity/1.5.26', name), 'utf8')

describe('parseAgyUsage', () => {
  it('reads 5h and Weekly as the fullest bucket of any offered group, used = 100 × (1 − remaining)', () => {
    expect(parseAgyUsage(fixture('usage.json'))).toEqual({
      windows: [
        { label: 'Weekly', usedPercent: 0, periodMs: 7 * 86_400_000, resetsAt: Date.parse('2026-12-16T21:09:30Z') },
        { label: '5h', usedPercent: 0, periodMs: 5 * 3_600_000, resetsAt: Date.parse('2026-12-10T02:09:30Z') }
      ]
    })
    const json = { command: { data: { groups: [{ buckets: [{ window: '5h', remaining_fraction: 0.62, reset_time: '2026-12-08T19:30:00Z' }] }, { buckets: [{ window: '5h', remaining_fraction: 0.4, reset_time: '2026-12-08T18:00:00Z' }] }] } } }
    expect(parseAgyUsage(JSON.stringify(json))).toEqual({ windows: [{ label: '5h', usedPercent: 60, periodMs: 5 * 3_600_000, resetsAt: Date.parse('2026-12-08T18:00:00Z') }] })
  })

  it('reads only the groups Docket offers: a full Claude and GPT group holds no Gemini thread while those models stay hidden', () => {
    const live = JSON.parse(fixture('usage.json')) as { command: { data: { groups: { name: string; buckets: { remaining_fraction: number; reset_time: string }[] }[] } } }
    for (const b of live.command.data.groups[1].buckets) Object.assign(b, { remaining_fraction: 0, reset_time: '2026-12-10T01:00:00Z' })
    expect(parseAgyUsage(JSON.stringify(live))).toEqual(parseAgyUsage(fixture('usage.json')))
    expect(parseAgyUsage(JSON.stringify(live), true)).toMatchObject({ windows: [{ label: 'Weekly', usedPercent: 100 }, { label: '5h', usedPercent: 100 }] })
  })

  it('reads a group never used, whose reset agy gives as 1970, as having no reset, and a tie takes the bucket with one', () => {
    const live = JSON.parse(fixture('usage.json')) as { command: { data: { groups: { buckets: unknown[] }[] } } }
    live.command.data.groups.reverse()
    expect(parseAgyUsage(JSON.stringify(live))).toEqual(parseAgyUsage(fixture('usage.json')))
    expect(parseAgyUsage(JSON.stringify({ command: { data: { groups: [live.command.data.groups[0]] } } }), true)).toEqual({
      windows: [
        { label: 'Weekly', usedPercent: 0, periodMs: 7 * 86_400_000 },
        { label: '5h', usedPercent: 0, periodMs: 5 * 3_600_000 }
      ]
    })
  })

  it('takes epoch resets, skips a bucket with no fraction or another window, and finds the JSON behind a log line', () => {
    const json = { command: { data: { groups: [{ buckets: [{ window: '5h', remaining_fraction: 0, reset_time: 1_800_000_000 }, { window: 'weekly' }, { window: 'daily', remaining_fraction: 0.5 }] }] } } }
    expect(parseAgyUsage(`agy 1.5.26\n${JSON.stringify(json)}\n`)).toEqual({ windows: [{ label: '5h', usedPercent: 100, periodMs: 5 * 3_600_000, resetsAt: 1_800_000_000_000 }] })
  })

  it('knows a signed-out answer, and reads anything else as no read', () => {
    expect(parseAgyUsage(fixture('usage-signed-out.json'))).toEqual({ signedOut: true })
    expect(parseAgyUsage('panic: something broke')).toBeNull()
    expect(parseAgyUsage('{"status":"ok"}')).toBeNull()
  })
})

function reader(outputs: string[], opts: { installed?: boolean } = {}) {
  let now = Date.parse('2026-12-08T12:00:00Z')
  const stored = new Map<string, { at: number; windows: UsageWindow[] }>()
  const runs: string[] = []
  const signedOut: string[] = []
  let changed = 0
  const usage = new AgyUsage({
    slots: () => ['a'],
    installed: async () => opts.installed ?? true,
    run: async (slot) => {
      runs.push(slot)
      return outputs.shift() ?? fixture('usage.json')
    },
    stored: (slot) => stored.get(slot) ?? null,
    record: (slot, windows, at) => stored.set(slot, { at, windows }),
    signedOut: (slot) => signedOut.push(slot),
    changed: () => changed++,
    now: () => now
  })
  return { usage, stored, runs, signedOut, changed: () => changed, advance: (ms: number) => (now += ms), now: () => now }
}

describe('AgyUsage', () => {
  it('reads a profile at most once every five minutes, whatever asks', async () => {
    const r = reader([])
    expect(await r.usage.read('a')).toBe(true)
    expect(r.stored.get('a')?.windows.map((w) => w.label)).toEqual(['Weekly', '5h'])
    expect(r.changed()).toBe(1)
    r.advance(USAGE_FLOOR_MS - 1)
    expect(await r.usage.read('a')).toBe(false)
    r.advance(1)
    expect(await r.usage.read('a')).toBe(true)
    expect(r.runs).toEqual(['a', 'a'])
  })

  it('reads on the tick only when the read is old or a window reset since it', async () => {
    const r = reader([])
    await r.usage.tick()
    expect(r.runs).toHaveLength(1)
    r.advance(USAGE_FLOOR_MS)
    await r.usage.tick()
    expect(r.runs).toHaveLength(1)
    r.advance(USAGE_STALE_MS)
    await r.usage.tick()
    expect(r.runs).toHaveLength(2)
  })

  it('reads again once a full window’s reset arrives', async () => {
    const r = reader([])
    const resetsAt = r.now() + 7 * 60_000
    r.stored.set('a', { at: r.now(), windows: [{ label: '5h', usedPercent: 100, resetsAt }] })
    r.advance(6 * 60_000)
    await r.usage.tick()
    expect(r.runs).toHaveLength(0)
    r.advance(60_000)
    await r.usage.tick()
    expect(r.runs).toHaveLength(1)
    expect(r.stored.get('a')?.windows.find((w) => w.label === '5h')?.usedPercent).toBe(0)
  })

  it('records nothing for a signed-out profile and says so', async () => {
    const r = reader([fixture('usage-signed-out.json')])
    expect(await r.usage.read('a')).toBe(false)
    expect(r.signedOut).toEqual(['a'])
    expect(r.stored.has('a')).toBe(false)
    expect(r.changed()).toBe(0)
    // The failed read still counts against the floor.
    r.advance(60_000)
    expect(await r.usage.read('a')).toBe(false)
    expect(r.runs).toHaveLength(1)
  })

  it('runs nothing where agy is not installed', async () => {
    const r = reader([], { installed: false })
    await r.usage.tick()
    expect(r.runs).toHaveLength(0)
  })
})

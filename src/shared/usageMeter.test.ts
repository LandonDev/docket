import { describe, expect, it } from 'vitest'
import type { ProfileView, UsageReport } from 'aliax-core/shared/types'
import { emptyAccounts, type AccountHeadroom, type AccountsSnapshot } from './accounts'
import { SCOPED_CAPS as CORE_CAPS } from 'aliax-core/gateway/limits'
import { codexScopedLabels } from './codexBuckets'
import { drawnWindows, modelLabels, modelMeter, SCOPED_CAPS, GENERAL_LABELS, isLow, meterFor, NO_CAPS_NOTE, PROVIDER_NAME, untilShort, untilWords, windowAsOf, windowName } from './usageMeter'

const NOW = 1_000_000_000
const MIN = 60_000
const HOUR = 3_600_000

const profile = (name: string): ProfileView => ({ name, email: name, createdAt: 1, active: false })
type W = [label: string, usedPercent: number, resetsAt?: number]
const report = (name: string, windows: W[], extra: Partial<UsageReport> = {}): UsageReport => ({
  profileName: name,
  windows: windows.map(([label, usedPercent, resetsAt]) => ({ label, usedPercent, resetsAt })),
  ...extra
})
const throttle = (until: number): AccountHeadroom => ({ room: 0.5, throttledUntil: until, ratePerMin: 1, seenAt: NOW })

function snapshot(
  reports: UsageReport[],
  extra: Partial<AccountsSnapshot['providers']['claude']> = {},
  provider: 'claude' | 'codex' | 'cursor' | 'meta' = 'claude'
): AccountsSnapshot {
  const s = emptyAccounts()
  s.providers[provider] = { ...s.providers[provider], profiles: reports.map((r) => profile(r.profileName)), reports, ...extra }
  return s
}

describe('meterFor', () => {
  it('names Muse Code with its two windows', () => {
    expect(PROVIDER_NAME.muse).toBe('Muse Code')
    expect(GENERAL_LABELS.muse).toEqual(['5h', 'Weekly'])
  })
  it('is null for a provider with no accounts', () => {
    expect(meterFor('claude', emptyAccounts(), NOW)).toBeNull()
  })

  it('has no share before any account reported', () => {
    const s = snapshot([])
    s.providers.claude.profiles = [profile('a'), profile('b')]
    expect(meterFor('claude', s, NOW)).toEqual({ share: null, resetsAt: null, limited: null, withRoom: 0, windows: [] })
  })

  const capless = (name: string) => report(name, [], { note: NO_CAPS_NOTE })

  it('is null when every account answered that its plan has no caps', () => {
    expect(meterFor('cursor', snapshot([capless('a'), capless('b')], {}, 'cursor'), NOW)).toBeNull()
  })

  it('keeps the empty track while an account has not answered, its report expired or its poll failed', () => {
    const empty = { share: null, resetsAt: null, limited: null, withRoom: 0, windows: [] }
    const waiting = snapshot([capless('a')], {}, 'cursor')
    waiting.providers.cursor.profiles.push(profile('b'))
    expect(meterFor('cursor', waiting, NOW)).toEqual(empty)
    const stale = snapshot([capless('a'), report('b', [], { expired: true, note: NO_CAPS_NOTE })], {}, 'cursor')
    expect(meterFor('cursor', stale, NOW)).toEqual(empty)
    const failed = snapshot([report('a', [], { note: 'usage temporarily unavailable' })], {}, 'cursor')
    expect(meterFor('cursor', failed, NOW)).toEqual(empty)
  })

  it('draws a meter once one account reports a window', () => {
    const m = meterFor('cursor', snapshot([capless('a'), report('b', [['month', 40]])], {}, 'cursor'), NOW)!
    expect(m.share).toBeCloseTo(0.6)
    expect(m.windows.map((w) => w.label)).toEqual(['month'])
  })

  it('reads one account’s tighter general window; a per-model cap is a row, not the share', () => {
    const s = snapshot([
      report('a', [
        ['5h', 30, NOW + 2 * HOUR],
        ['Weekly', 60, NOW + 50 * HOUR],
        ['Fable', 95, NOW + 10 * HOUR]
      ])
    ])
    const m = meterFor('claude', s, NOW)!
    expect(m.share).toBeCloseTo(0.4)
    expect(m.resetsAt).toBe(NOW + 50 * HOUR)
    expect(m.withRoom).toBe(1)
    expect(m.windows.map((w) => [w.name, Math.round(w.share * 100), w.resetsAt])).toEqual([
      ['5h', 70, NOW + 2 * HOUR],
      ['Week', 40, NOW + 50 * HOUR],
      ['Fable', 5, NOW + 10 * HOUR]
    ])
  })

  it('leaves the share alone when one of two accounts is throttled', () => {
    const s = snapshot([report('a', [['5h', 50, NOW + HOUR]]), report('b', [['5h', 50, NOW + HOUR]])], {
      headroom: { a: throttle(NOW + 3 * MIN) }
    })
    const m = meterFor('claude', s, NOW)!
    expect(m.share).toBeCloseTo(0.5)
    expect(m.withRoom).toBe(1)
    expect(m.limited).toBeNull()
  })

  it('is limited when every account is throttled, until the soonest lift', () => {
    const s = snapshot([report('a', [['5h', 50]]), report('b', [['5h', 20]])], {
      headroom: { a: throttle(NOW + 5 * MIN), b: throttle(NOW + 3 * MIN) }
    })
    const m = meterFor('claude', s, NOW)!
    expect(m.limited).toEqual({ until: NOW + 3 * MIN })
    expect(m.share).toBeCloseTo(0.65)
    expect(m.withRoom).toBe(0)
  })

  it('is limited with no time when no throttle says when', () => {
    const s = snapshot([report('a', [['5h', 50]], { rateLimit: { provider: 'claude' } })])
    expect(meterFor('claude', s, NOW)!.limited).toEqual({ until: null })
  })

  it('gives a usage-limited account no room and offers its until as a reset', () => {
    const s = snapshot([
      report('a', [['5h', 10, NOW + 4 * HOUR]], { rateLimit: { provider: 'claude', until: NOW + 20 * MIN } }),
      report('b', [['5h', 40, NOW + 2 * HOUR]])
    ])
    const m = meterFor('claude', s, NOW)!
    expect(m.share).toBeCloseTo(0.3)
    expect(m.resetsAt).toBe(NOW + 20 * MIN)
    expect(m.withRoom).toBe(1)
    expect(m.limited).toBeNull()
  })

  it('leaves expired and unreported accounts out of everything', () => {
    const s = snapshot([report('a', [['5h', 20, NOW + HOUR]]), report('c', [['5h', 0]], { expired: true })])
    s.providers.claude.profiles.push(profile('d'))
    const m = meterFor('claude', s, NOW)!
    expect(m.share).toBeCloseTo(0.8)
    expect(m.withRoom).toBe(1)
    expect(m.windows).toHaveLength(1)
  })

  it('takes the soonest binding reset below full; a full account offers none', () => {
    const s = snapshot([
      report('a', [['5h', 0, NOW + HOUR]]),
      report('b', [['5h', 30, NOW + 3 * HOUR]]),
      report('c', [['5h', 60, NOW + 2 * HOUR]])
    ])
    expect(meterFor('claude', s, NOW)!.resetsAt).toBe(NOW + 2 * HOUR)
    const full = snapshot([report('a', [['5h', 0, NOW + HOUR]])])
    expect(meterFor('claude', full, NOW)!.resetsAt).toBeNull()
  })

  it('waits for the last of two tied windows before it promises a refill', () => {
    const s = snapshot([report('a', [['5h', 100, NOW + HOUR], ['Weekly', 100, NOW + 72 * HOUR]])])
    expect(meterFor('claude', s, NOW)!.resetsAt).toBe(NOW + 72 * HOUR)
    const unknown = snapshot([report('a', [['5h', 100, NOW + HOUR], ['Weekly', 100]])])
    expect(meterFor('claude', unknown, NOW)!.resetsAt).toBeNull()
  })

  it('reads a window whose reset passed as full', () => {
    const s = snapshot([report('a', [['5h', 100, NOW - 1], ['Weekly', 20, NOW + HOUR]])])
    const m = meterFor('claude', s, NOW)!
    expect(m.share).toBeCloseTo(0.8)
    expect(m.windows[0]).toEqual({ label: '5h', name: '5h', share: 1, resetsAt: null })
  })

  it('lists a scoped cap only once something is spent on it, and one past its reset not at all', () => {
    const s = snapshot([
      report('a', [['5h', 10, NOW + HOUR], ['Weekly', 20, NOW + 50 * HOUR], ['Fable', 100, NOW - 1], ['Opus', 0, NOW + 50 * HOUR]]),
      report('b', [['5h', 10, NOW + HOUR], ['Weekly', 20, NOW + 50 * HOUR], ['Fable', 40, NOW + 50 * HOUR]])
    ])
    const m = meterFor('claude', s, NOW)!
    expect(m.windows.map((w) => [w.label, Math.round(w.share * 100)])).toEqual([['5h', 90], ['Weekly', 80], ['Fable', 80]])
  })

  it('uses every window when the provider reports none of its general labels', () => {
    const s = snapshot(
      [report('a', [['Cursor models', 40, NOW + HOUR], ['other models', 90, NOW + 2 * HOUR]])],
      {},
      'cursor'
    )
    const m = meterFor('cursor', s, NOW)!
    expect(m.share).toBeCloseTo(0.1)
    expect(m.windows.map((w) => w.name)).toEqual(['Cursor models', 'Other models'])
  })

  it('pools the worked example', () => {
    const s = snapshot([
      report('a', [['5h', 30, NOW + 4 * HOUR], ['Weekly', 60, NOW + 40 * HOUR]]),
      report('b', [['5h', 90, NOW + 2 * HOUR], ['Weekly', 20, NOW + 60 * HOUR]]),
      report('c', [['5h', 0], ['Weekly', 0]], { expired: true })
    ])
    const m = meterFor('claude', s, NOW)!
    expect(m.share).toBeCloseTo(0.25)
    expect(m.resetsAt).toBe(NOW + 2 * HOUR)
    expect(m.withRoom).toBe(2)
    expect(m.limited).toBeNull()
    expect(m.windows.map((w) => [w.name, Number(w.share.toFixed(2))])).toEqual([
      ['5h', 0.4],
      ['Week', 0.6]
    ])
  })
})

describe('windowName and isLow', () => {
  it('reads the weekly labels as Week and keeps the rest', () => {
    expect(windowName('Weekly')).toBe('Week')
    expect(windowName('week')).toBe('Week')
    expect(windowName('5h')).toBe('5h')
    expect(windowName('Opus')).toBe('Opus')
  })

  it("starts a provider's lower-case label with a capital, as its neighbours do", () => {
    expect(windowName('other models')).toBe('Other models')
    expect(windowName('Cursor models')).toBe('Cursor models')
  })

  it('is low below a tenth', () => {
    expect(isLow(0.05)).toBe(true)
    expect(isLow(0.1)).toBe(false)
    expect(isLow(null)).toBe(false)
  })
})

describe('untilWords', () => {
  it('says under a minute in words and defers to untilShort otherwise', () => {
    expect(untilWords(NOW + 30_000, NOW)).toBe('under a minute')
    expect(untilWords(NOW + 14 * MIN, NOW)).toBe('14m')
  })
})

describe('untilShort', () => {
  it('keeps the largest whole unit', () => {
    expect(untilShort(NOW + 30_000, NOW)).toBe('<1m')
    expect(untilShort(NOW + 14 * MIN, NOW)).toBe('14m')
    expect(untilShort(NOW + 2.5 * HOUR, NOW)).toBe('2h')
    expect(untilShort(NOW + 76 * HOUR, NOW)).toBe('3d')
  })
})

describe("meterFor('meta'): pay as you go", () => {
  const key = (name: string, extra: Partial<UsageReport> = {}) => report(name, [], { note: 'pay as you go', ...extra })

  it('is null while any key has room: there is no share to draw', () => {
    expect(meterFor('meta', snapshot([key('a'), key('b')], {}, 'meta'), NOW)).toBeNull()
    expect(meterFor('meta', snapshot([key('a'), key('b')], { headroom: { a: throttle(NOW + MIN) } }, 'meta'), NOW)).toBeNull()
  })

  it('is a Limited row with no share while every key is throttled, until the soonest lift', () => {
    const s = snapshot([key('a'), key('b')], { headroom: { a: throttle(NOW + 32_000), b: throttle(NOW + 5 * MIN) } }, 'meta')
    expect(meterFor('meta', s, NOW)).toEqual({ share: null, resetsAt: null, limited: { until: NOW + 32_000 }, withRoom: 0, windows: [] })
  })

  it("counts the provider's own limit, ignores a revoked key, and is null once the cooldown passed", () => {
    const s = snapshot([key('a', { rateLimit: { provider: 'Meta Model API', until: NOW + MIN } }), key('b', { expired: true, note: 'key revoked' })], {}, 'meta')
    expect(meterFor('meta', s, NOW)?.limited).toEqual({ until: NOW + MIN })
    expect(meterFor('meta', s, NOW + 2 * MIN)).toBeNull()
  })

  it('is null with no keys, or only revoked ones', () => {
    expect(meterFor('meta', emptyAccounts(), NOW)).toBeNull()
    expect(meterFor('meta', snapshot([key('a', { expired: true })], {}, 'meta'), NOW)).toBeNull()
  })
})


describe('windowAsOf and drawnWindows', () => {
  it('reads a window past its reset as unused with no reset, and leaves a live one as it is', () => {
    const live = { label: 'Weekly', usedPercent: 60, resetsAt: NOW + HOUR }
    expect(windowAsOf(live, NOW)).toBe(live)
    expect(windowAsOf({ label: 'Weekly', usedPercent: 100, resetsAt: NOW, periodMs: 7 }, NOW)).toEqual({ label: 'Weekly', usedPercent: 0, periodMs: 7 })
  })
  it("keeps every provider's general windows and a scoped cap only once spent, with no list of scoped names", () => {
    const w = (label: string, usedPercent: number) => ({ label, usedPercent, resetsAt: NOW + HOUR })
    const drawn = drawnWindows([w('5h', 0), w('Weekly', 0), w('week', 0), w('Fable', 0), w('GPT-5.3-Codex-Spark', 0), w('Opus', 1)], NOW)
    expect(drawn.map((x) => x.label)).toEqual(['5h', 'Weekly', 'week', 'Opus'])
  })
})

describe('a Codex model\'s own bucket on the meter (GPT-6.3 Astra audit, G2)', () => {
  it('reads as the model and its window, and never moves the pooled share', () => {
    expect(windowName('gpt-6-3-astra:week')).toBe('GPT-6.3 Astra week')
    expect(windowName('gpt-6-2-astra:5h')).toBe('GPT-6.2 Astra 5h')
    expect(windowName('week')).toBe('Week')
    const meter = meterFor('codex', snapshot([report('a', [['week', 40, NOW + HOUR], ['gpt-6-3-astra:week', 100, NOW + 2 * HOUR]])], {}, 'codex'), NOW)!
    expect(meter.share).toBeCloseTo(0.6)
    expect(meter.resetsAt).toBe(NOW + HOUR)
    expect(meter.windows.map((w) => [w.label, w.name, w.share])).toEqual([['week', 'Week', 0.6], ['gpt-6-3-astra:week', 'GPT-6.3 Astra week', 0]])
  })

  it('an untouched bucket earns no bar, and a model\'s availability is never one', () => {
    const windows = [
      { label: 'week', usedPercent: 0 },
      { label: 'gpt-6-3-astra:5h', usedPercent: 0 },
      { label: 'gpt-6-2-astra:5h', usedPercent: 7 },
      { label: 'gpt-6-astra:gate', usedPercent: 100, resetsAt: NOW + HOUR }
    ]
    expect(drawnWindows(windows, NOW).map((w) => w.label)).toEqual(['week', 'gpt-6-2-astra:5h'])
  })
})

describe('modelMeter: what one model has left on one account', () => {
  const FABLE = 'claude-fable-5-2'
  const OPUS = 'claude-opus-5-5'

  it('reads the tightest general window and its reset for a model with no cap of its own', () => {
    const s = snapshot([report('a', [['5h', 80, NOW + HOUR], ['Weekly', 30, NOW + 50 * HOUR]])])
    expect(modelMeter('claude', s.providers.claude, 'a', OPUS, NOW)).toEqual({ share: 0.2, resetsAt: NOW + HOUR, limited: false })
  })

  it("binds at the model's own cap when it is tighter than the general windows, and leaves another model's line alone", () => {
    const s = snapshot([report('a', [['5h', 10], ['Weekly', 68, NOW + 90 * HOUR], ['Fable', 100, NOW + 3 * HOUR]])])
    expect(modelMeter('claude', s.providers.claude, 'a', FABLE, NOW)).toEqual({ share: 0, resetsAt: NOW + 3 * HOUR, limited: true })
    const opus = modelMeter('claude', s.providers.claude, 'a', OPUS, NOW)!
    expect(opus.limited).toBe(false)
    expect(opus.share).toBeCloseTo(0.32)
    expect(opus.resetsAt).toBe(NOW + 90 * HOUR)
  })

  it('counts Opus 5.6 and Sonnet 5.6 against the general windows alone, never the Fable cap', () => {
    const s = snapshot([report('a', [['5h', 10], ['Weekly', 68, NOW + 90 * HOUR], ['Fable', 100, NOW + 3 * HOUR]])])
    for (const model of ['claude-opus-5-6', 'claude-sonnet-5-6']) {
      expect(modelLabels('claude', model)).toEqual(GENERAL_LABELS.claude)
      const line = modelMeter('claude', s.providers.claude, 'a', model, NOW)!
      expect(line.limited).toBe(false)
      expect(line.share).toBeCloseTo(0.32)
    }
  })

  it("counts a Codex model's own bucket, its gate as empty, and no other model's", () => {
    const [h5, week, gate] = codexScopedLabels('gpt-6.3-astra')
    const s = snapshot([report('a', [['5h', 20], ['week', 30], [week!, 85, NOW + 9 * HOUR], [codexScopedLabels('gpt-6.2-sol')[0]!, 99]])], {}, 'codex')
    expect(modelLabels('codex', 'gpt-6.3-astra')).toEqual(['5h', 'week', h5, week, gate])
    const astra = modelMeter('codex', s.providers.codex, 'a', 'gpt-6.3-astra', NOW)!
    expect(astra.share).toBeCloseTo(0.15)
    expect(astra.resetsAt).toBe(NOW + 9 * HOUR)
    const gated = snapshot([report('a', [['5h', 20], [gate!, 100, NOW + HOUR]])], {}, 'codex')
    expect(modelMeter('codex', gated.providers.codex, 'a', 'gpt-6.3-astra', NOW)).toEqual({ share: 0, resetsAt: NOW + HOUR, limited: true })
    expect(modelMeter('codex', gated.providers.codex, 'a', 'gpt-6.2-sol', NOW)?.limited).toBe(false)
  })

  it("says limited from the provider's own refusal, never from the gateways' cooldown, which names no model", () => {
    const refused = snapshot([report('a', [['5h', 40]], { rateLimit: { until: NOW + 20 * MIN } } as Partial<UsageReport>)])
    expect(modelMeter('claude', refused.providers.claude, 'a', OPUS, NOW)).toEqual({ share: 0, resetsAt: NOW + 20 * MIN, limited: true })
    const lifted = snapshot([report('a', [['5h', 40]], { rateLimit: { until: NOW - MIN } } as Partial<UsageReport>)])
    expect(modelMeter('claude', lifted.providers.claude, 'a', OPUS, NOW)).toEqual({ share: 0.6, resetsAt: null, limited: false })
    // Routing still sends the model there (a usage poll's throttle closes nothing): the windows say the room.
    const routed = snapshot([report('a', [['5h', 40, NOW + 4 * HOUR]], { rateLimit: { until: NOW + 20 * MIN } } as Partial<UsageReport>)], {
      routing: { models: [OPUS], closed: {} },
    })
    expect(modelMeter('claude', routed.providers.claude, 'a', OPUS, NOW)).toEqual({ share: 0.6, resetsAt: NOW + 4 * HOUR, limited: false })
    // Open with no window to read: nothing to draw, never an empty bar.
    const unread = snapshot([report('a', [], { rateLimit: { until: NOW + 20 * MIN } } as Partial<UsageReport>)], { routing: { models: [OPUS], closed: {} } })
    expect(modelMeter('claude', unread.providers.claude, 'a', OPUS, NOW)).toBeNull()
    // Closed to the model with windows to read: the model's own window says when it refills, not the poll's limit.
    const closed = snapshot([report('a', [['5h', 40], ['Fable', 100, NOW + 20 * HOUR]], { rateLimit: { until: NOW + 20 * MIN } } as Partial<UsageReport>)], {
      routing: { models: [FABLE], closed: { a: { models: [FABLE] } } },
    })
    expect(modelMeter('claude', closed.providers.claude, 'a', FABLE, NOW)).toEqual({ share: 0, resetsAt: NOW + 20 * HOUR, limited: true })
    const held = snapshot([report('a', [['5h', 10]])], { headroom: { a: throttle(NOW + 5 * MIN) } })
    expect(modelMeter('claude', held.providers.claude, 'a', OPUS, NOW)).toEqual({ share: 0.9, resetsAt: null, limited: false })
  })

  it("reads every window of its own for a provider with no general ones, and only another model's cap as nothing", () => {
    const cursor = snapshot([report('a', [['Requests', 70]])], {}, 'cursor')
    expect(modelMeter('cursor', cursor.providers.cursor, 'a', 'composer-2.5', NOW)?.share).toBeCloseTo(0.3)
    const capOnly = snapshot([report('a', [['Fable', 95]])])
    expect(modelMeter('claude', capOnly.providers.claude, 'a', OPUS, NOW)).toBeNull()
  })

  it('is null with nothing to draw: no report, an expired one, a plan with no caps, no accounts', () => {
    const s = snapshot([report('a', [], { note: NO_CAPS_NOTE }), report('b', [['5h', 10]], { expired: true })])
    expect(modelMeter('claude', s.providers.claude, 'a', OPUS, NOW)).toBeNull()
    expect(modelMeter('claude', s.providers.claude, 'b', OPUS, NOW)).toBeNull()
    expect(modelMeter('claude', s.providers.claude, 'gone', OPUS, NOW)).toBeNull()
    expect(modelMeter('claude', undefined, 'a', OPUS, NOW)).toBeNull()
  })

  it("keeps the table of Claude's model caps the same as aliax-core's", () => {
    const flat = (caps: [RegExp, string][]) => caps.map(([re, label]) => [re.source, re.flags, label])
    expect(flat(SCOPED_CAPS)).toEqual(flat(CORE_CAPS))
  })
})

describe('a usage line reads limited exactly when routing does (round seven)', () => {
  const accounts = (routing?: NonNullable<AccountsSnapshot['providers']['codex']['routing']>): AccountsSnapshot['providers']['codex'] => ({
    pinned: null,
    owner: 'temp-code',
    profiles: [{ name: 'open', active: false } as ProfileView],
    reports: [{ profileName: 'open', windows: [{ label: '5h', usedPercent: 3 }, { label: 'week', usedPercent: 3 }] }],
    ...(routing ? { routing } : {})
  })

  it('an account out of routing reads limited with room on its bars, and says no refill time it does not have', () => {
    const meter = modelMeter('codex', accounts({ models: ['gpt-6.3-astra'], closed: { open: { out: true } } }), 'open', 'gpt-6.3-astra', 0)
    expect(meter).toMatchObject({ limited: true, resetsAt: null })
    expect(meter!.share).toBeGreaterThan(0.9)
  })

  it('a model routing has room for is not limited; a model it did not judge, or an older host, falls back to the bars', () => {
    expect(modelMeter('codex', accounts({ models: ['gpt-6.3-astra'], closed: {} }), 'open', 'gpt-6.3-astra', 0)?.limited).toBe(false)
    expect(modelMeter('codex', accounts({ models: ['gpt-6.3-astra'], closed: { open: { models: ['gpt-6.3-astra'] } } }), 'open', 'gpt-6.3-astra', 0)?.limited).toBe(true)
    expect(modelMeter('codex', accounts({ models: [], closed: {} }), 'open', 'gpt-6.3-astra', 0)?.limited).toBe(false)
    expect(modelMeter('codex', accounts(), 'open', 'gpt-6.3-astra', 0)?.limited).toBe(false)
  })
})

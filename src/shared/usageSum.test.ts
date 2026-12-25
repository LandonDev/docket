import { describe, expect, it } from 'vitest'
import type { PlanInfo, UsageReport } from 'aliax-core/shared/types'
import { emptyAccounts, type AccountProvider, type AccountsSnapshot, type KeyProfileView } from './accounts'
import { NO_CAPS_NOTE } from './usageMeter'
import { joinAccounts, planPrice, sumLow, sumUsage, weigh, type ProviderSum, type UsageSum } from './usageSum'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const DAY = 24 * HOUR

interface Row {
  name: string
  id?: string | null
  plan?: PlanInfo
  /** Used percent by window label. */
  used?: Record<string, number>
  resets?: number
  report?: Partial<UsageReport> | null
  profile?: Partial<KeyProfileView>
}
const max = { name: 'Max 20x', monthlyUsd: 200 }
const half = { name: 'Max 5x', monthlyUsd: 100 }

function computer(provider: AccountProvider, rows: Row[], updatedAt = NOW): AccountsSnapshot {
  const made = emptyAccounts()
  made.updatedAt = updatedAt
  made.providers[provider] = {
    ...made.providers[provider],
    profiles: rows.map((r): KeyProfileView => ({ name: r.name, createdAt: 1, active: false, ...(r.id === null ? {} : { accountId: r.id ?? `id-${r.name}` }), ...r.profile })),
    reports: rows.flatMap((r) =>
      r.report === null
        ? []
        : [{ profileName: r.name, plan: r.plan, windows: Object.entries(r.used ?? {}).map(([label, usedPercent]) => ({ label, usedPercent, resetsAt: r.resets ?? NOW + DAY })), ...r.report }]
    )
  }
  return made
}
const add = (provider: AccountProvider, ...computers: AccountsSnapshot[]) => sumUsage(provider, joinAccounts(provider, computers), NOW)
const read = (sum: ProviderSum | null) => (sum?.week ? [Math.round(sum.week.used * 100), Math.round(sum.week.whole * 100)] : null)

const CLAUDE_USED = [96, 46, 57, 52, 90, 36, 46, 52, 80, 54, 84, 41, 53, 86]
const FABLE_USED = [100, 71, 38, 53, 100, 15, 49, 48, 100, 47, 100, 38, 64, 100]
const claude: Row[] = [
  ...CLAUDE_USED.map((week, i): Row => ({ name: `c${String(i).padStart(2, '0')}`, plan: max, used: { '5h': 10, Weekly: week, Fable: FABLE_USED[i] } })),
  { name: 'small', plan: half, used: { '5h': 10, Weekly: 46, Fable: 50 } }
]
const rounded = (sum: UsageSum) => [sum.name, Math.round(sum.used * 100), Math.round(sum.whole * 100)]

describe('the sum', () => {
  it('adds fourteen $200 accounts and one at $100 to 896% of 1450%', () => {
    expect(read(add('claude', computer('claude', claude)))).toEqual([896, 1450])
  })

  it('adds a $500 plan and a "Pro 100" with no price to 21% of 120%', () => {
    const sum = add('codex', computer('codex', [{ name: 'big', plan: { name: 'Pro 500', monthlyUsd: 500 }, used: { week: 14 } }, { name: 'lite', plan: { name: 'Pro 100' }, used: { week: 34 } }]))
    expect(read(sum)).toEqual([21, 120])
    expect(sum!.sizeUnknown).toBe(0)
  })

  it('reads one account of the largest plan, fully used, as 100%, and half its price as 50%', () => {
    expect(read(add('claude', computer('claude', [{ name: 'a', plan: half, used: { Weekly: 100 } }])))).toEqual([100, 100])
    expect(read(add('claude', computer('claude', [{ name: 'a', plan: max, used: { Weekly: 0 } }, { name: 'b', plan: half, used: { Weekly: 100 } }])))).toEqual([50, 150])
  })

  it('adds the 5-hour window on its own, never into the week', () => {
    const sum = add('claude', computer('claude', [
      { name: 'a', plan: max, used: { '5h': 80, Weekly: 20 } },
      { name: 'b', plan: max, used: { Weekly: 10 } },
      { name: 'c', plan: max, used: { '5h': 30, Weekly: 10 } }
    ]))!
    expect(read(sum)).toEqual([40, 300])
    // b's 5-hour window has not started: it is unused, not missing.
    expect(rounded(sum.hours!)).toEqual(['5h', 110, 300])
  })

  it('counts Fable on each account at the larger of its own cap and the week: 1002% of the same 1450%', () => {
    const sum = add('claude', computer('claude', claude))!
    expect(sum.caps.map(rounded)).toEqual([['Fable', 1002, 1450]])
    const week = new Map(sum.week!.parts.map((p) => [p.id, p.used]))
    expect(sum.caps[0].parts.every((p) => p.used >= week.get(p.id)!)).toBe(true)
    expect(sum.caps[0].parts).toHaveLength(15)
  })

  it('counts an account that lists no Fable cap at its week, and refills Fable with the window that holds it', () => {
    const at = (label: string, usedPercent: number, resetsAt: number) => ({ label, usedPercent, resetsAt })
    const sum = add('claude', computer('claude', [
      { name: 'a', plan: max, report: { windows: [at('Weekly', 90, NOW + 3 * DAY), at('Fable', 10, NOW + DAY)] } },
      { name: 'b', plan: max, report: { windows: [at('Weekly', 40, NOW + 4 * DAY)] } }
    ]))!
    expect(sum.caps.map(rounded)).toEqual([['Fable', 130, 200]])
    expect(sum.caps[0].resetsAt).toBe(NOW + 3 * DAY)
  })

  it('holds a Codex model with a bucket of its own to the week too', () => {
    const sum = add('codex', computer('codex', [{ name: 'a', plan: max, used: { week: 60, 'gpt-6-3-astra:week': 20, 'gpt-6-3-astra:5h': 99, 'gpt-6-3-astra:gate': 100 } }]))!
    expect(sum.caps.map(rounded)).toEqual([['GPT-6.3 Astra', 60, 100]])
  })

  it('shows no model without a cap of its own, no untouched cap and no money balance', () => {
    expect(add('claude', computer('claude', [{ name: 'a', plan: max, used: { Weekly: 20, Opus: 40, Fable: 0, Credits: 100 } }]))!.caps).toEqual([])
  })

  it('is out once every account has its week or its 5 hours spent, until the first has both again', () => {
    const at = (label: string, usedPercent: number, resetsAt: number) => ({ label, usedPercent, resetsAt })
    const a: Row = { name: 'a', plan: max, report: { windows: [at('Weekly', 100, NOW + 3 * DAY), at('5h', 100, NOW + HOUR)] } }
    const b: Row = { name: 'b', plan: max, report: { windows: [at('Weekly', 50, NOW + 2 * DAY), at('5h', 100, NOW + 4 * HOUR)] } }
    expect(add('claude', computer('claude', [a, b]))!.out).toEqual({ resetsAt: NOW + 4 * HOUR })
    expect(add('claude', computer('claude', [a]))!.out).toEqual({ resetsAt: NOW + 3 * DAY })
    expect(add('claude', computer('claude', [a, b, { name: 'c', plan: max, used: { Weekly: 99 } }]))!.out).toBeNull()
    // One not read may have room: nothing is claimed. One signed out has none to give.
    expect(add('claude', computer('claude', [a, b, { name: 'c', report: null }]))!.out).toBeNull()
    expect(add('claude', computer('claude', [a, b, { name: 'c', report: { expired: true } }]))!.out).not.toBeNull()
    // Fable spent everywhere is not the provider out.
    expect(add('claude', computer('claude', [{ name: 'a', plan: max, used: { Weekly: 20, Fable: 100 } }]))!.out).toBeNull()
  })

  it('names the next refill among accounts that have used some', () => {
    const sum = add('claude', computer('claude', [
      { name: 'idle', plan: max, used: { Weekly: 0 }, resets: NOW + HOUR },
      { name: 'late', plan: max, used: { Weekly: 50 }, resets: NOW + 3 * DAY },
      { name: 'soon', plan: max, used: { Weekly: 50 }, resets: NOW + 2 * DAY }
    ]))!
    expect(sum.week!.resetsAt).toBe(NOW + 2 * DAY)
  })

  it('counts a read past its reset as unused, with no refill to name', () => {
    const sum = add('claude', computer('claude', [{ name: 'a', plan: max, used: { Weekly: 90 }, resets: NOW - 1 }]))!
    expect(read(sum)).toEqual([0, 100])
    expect(sum.week!.resetsAt).toBeNull()
  })

  it('leaves a signed-out account and a failed read out of both sides, and counts them', () => {
    const sum = add('claude', computer('claude', [
      { name: 'a', plan: max, used: { Weekly: 40 } },
      { name: 'out', plan: max, used: { Weekly: 90 }, report: { expired: true } },
      { name: 'failed', plan: max, report: { note: 'usage temporarily unavailable', rateLimit: { provider: 'Claude Code' } } },
      { name: 'waiting', report: null }
    ]))!
    expect(read(sum)).toEqual([40, 100])
    expect(sum.leftOut).toEqual({ signedOut: 1, unread: 2 })
  })

  it('keeps the largest plan as the measure while it is signed out, so the scale does not move', () => {
    const sum = add('claude', computer('claude', [{ name: 'big', plan: max, report: { expired: true } }, { name: 'small', plan: half, used: { Weekly: 100 } }]))
    expect(read(sum)).toEqual([50, 50])
  })

  it('has no week for a provider with none, whose own pools stand alone', () => {
    const sum = add('cursor', computer('cursor', [{ name: 'a', plan: { name: 'Pro', monthlyUsd: 20 }, used: { 'Cursor models': 0, 'other models': 30 } }]))!
    expect(sum.week).toBeNull()
    expect(sum.caps.map((o) => [o.name, o.used])).toEqual([['Cursor models', 0], ['Other models', 0.3]])
  })

  it('is nothing for no account, plans with no caps and keys paid by use', () => {
    expect(add('claude', computer('claude', []))).toBeNull()
    expect(add('cursor', computer('cursor', [{ name: 'a', report: { note: NO_CAPS_NOTE } }]))).toBeNull()
    expect(add('meta', computer('meta', [{ name: 'key' }]))).toBeNull()
  })

  it('orders the parts by length, then name, whatever order a computer lists them in', () => {
    const rows = [{ name: 'small', plan: half, used: { Weekly: 9 } }, { name: 'zed', plan: max, used: { Weekly: 1 } }, { name: 'ann', plan: max, used: { Weekly: 99 } }]
    const names = (list: Row[]) => add('claude', computer('claude', list))!.week!.parts.map((p) => p.name)
    expect(names(rows)).toEqual(['ann', 'zed', 'small'])
    expect(names([...rows].reverse())).toEqual(['ann', 'zed', 'small'])
  })

  it('is low under a tenth of the whole left, not when one account is out', () => {
    const at = (...used: number[]) => sumLow(add('claude', computer('claude', used.map((week, i) => ({ name: `a${i}`, plan: max, used: { Weekly: week } }))))!.week!)
    expect(at(100, 50)).toBe(false)
    expect(at(89, 90)).toBe(false)
    expect(at(95, 90)).toBe(true)
  })
})

describe('plan prices', () => {
  it('takes the stated price, else the number a name ends in', () => {
    expect([max, { name: 'Pro 100' }, { name: 'Business Pro 100' }, { name: 'Free' }, { name: 'Max 20x' }, { name: 'Team' }, undefined].map(planPrice)).toEqual([200, 100, 100, 0, null, null, null])
  })

  const weights = (...plans: (PlanInfo | undefined)[]) =>
    [...weigh(joinAccounts('codex', [computer('codex', plans.map((plan, i) => ({ name: `a${i}`, plan, used: { week: 1 } })))])).values()].map((w) => [w.weight, w.sizeUnknown])

  it('counts all alike when none has a price', () => {
    expect(weights({ name: 'Team' }, undefined)).toEqual([[1, false], [1, false]])
  })
  it('counts an unknown plan as the smallest priced one, and says so', () => {
    expect(weights(max, half, { name: 'Team' })).toEqual([[1, false], [0.5, false], [0.5, true]])
    const sum = add('codex', computer('codex', [{ name: 'a', plan: max, used: { week: 0 } }, { name: 'b', plan: { name: 'Team' }, used: { week: 50 } }]))!
    expect(sum.sizeUnknown).toBe(1)
  })
  it('counts a free plan as nothing unless free is all there is', () => {
    const free = { name: 'Free', monthlyUsd: 0 }
    expect(weights(max, free)).toEqual([[1, false], [0, false]])
    expect(weights(free, free)).toEqual([[1, false], [1, false]])
    expect(add('codex', computer('codex', [{ name: 'a', plan: max, used: { week: 10 } }, { name: 'b', plan: free, used: { week: 90 } }]))!.week!.parts).toHaveLength(1)
  })
})

describe('one account on several computers', () => {
  it('counts once by its own id, whatever each computer calls it, at the newest reading, the same from either side', () => {
    const box = computer('claude', [{ name: 'one', id: 'u1', plan: max, used: { Weekly: 30 } }, { name: 'two', id: 'u2', plan: max, used: { Weekly: 10 } }], NOW - HOUR)
    const mac = computer('claude', [{ name: 'uno', id: 'u1', plan: max, used: { Weekly: 40 } }])
    expect(read(add('claude', box, mac))).toEqual([50, 200])
    expect(add('claude', box, mac)).toEqual(add('claude', mac, box))
  })

  it('keeps two accounts of one name apart by id', () => {
    const box = computer('codex', [{ name: 'me', id: 'personal', plan: max, used: { week: 30 } }])
    const mac = computer('codex', [{ name: 'me', id: 'team', plan: max, used: { week: 20 } }])
    expect(read(add('codex', box, mac))).toEqual([50, 200])
  })

  it('joins by name with an older computer that sends no id', () => {
    const old = computer('claude', [{ name: 'one', id: null, plan: max, used: { Weekly: 40 } }])
    const mac = computer('claude', [{ name: 'one', id: 'u1', plan: max, used: { Weekly: 40 } }])
    expect(read(add('claude', old, mac))).toEqual([40, 100])
    expect(read(add('claude', old, old))).toEqual([40, 100])
  })

  it('joins a Google account by its address, whatever each computer calls its sign-in', () => {
    const row = (name: string): Row => ({ name, id: null, profile: { email: 'A@x.test' }, used: { Weekly: 40 } })
    expect(read(add('antigravity', computer('antigravity', [row('slot-1')]), computer('antigravity', [row('slot-2')])))).toEqual([40, 100])
  })

  it('reads the computer that has a reading when a newer one was refused or is signed out', () => {
    const good = computer('claude', [{ name: 'one', plan: max, used: { Weekly: 40 } }], NOW - 60_000)
    const failed = computer('claude', [{ name: 'one', plan: max, report: { note: 'usage temporarily unavailable' } }])
    const sum = add('claude', good, failed)!
    expect(read(sum)).toEqual([40, 100])
    expect(sum.leftOut).toEqual({ signedOut: 0, unread: 0 })
  })
})

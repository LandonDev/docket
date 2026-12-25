import type { PlanInfo, UsageReport } from 'aliax-core/shared/types'
import type { AccountProvider, AccountsSnapshot, KeyProfileView } from './accounts'
import { codexBucketOf, codexModelName } from './codexBuckets'
import { GENERAL_LABELS, isLow, NO_CAPS_NOTE, SCOPED_CAPS, windowAsOf, windowName } from './usageMeter'

/*
 * What a provider's accounts have used, added up: One Docket's usage bar.
 * One account of the provider's largest plan, fully used, is 1 (100%); a
 * smaller plan counts by its price, so the total goes past 1. It reads the
 * accounts alone, never a thread or a model at work, so the same accounts
 * say the same everywhere. `meterFor` (usageMeter.ts) is the other reading,
 * an average over one computer's accounts. Routing reads neither.
 */

/** One account, whichever computers hold it. */
export interface JoinedAccount {
  id: string
  /** What he calls it: his nickname for it, else its name. */
  name: string
  plan?: PlanInfo
  /** The newest report with a reading in it; without one, the newest there is; null before any. */
  report: UsageReport | null
}

const readable = (report: UsageReport | null | undefined): report is UsageReport => !!report && !report.expired && report.windows.length > 0

/**
 * Every account of a provider once, over the computers' snapshots, by the
 * account's own id (`KeyProfileView.accountId`). A host from before the id
 * was sent says a name alone: that is the account another host holds under
 * the name, else an account of its own. An Antigravity row is one computer's
 * sign-in, so the Google address is what two of them share.
 */
export function joinAccounts(provider: AccountProvider, snapshots: Iterable<AccountsSnapshot>): JoinedAccount[] {
  const held = [...snapshots].sort((a, b) => b.updatedAt - a.updatedAt).map((s) => s.providers[provider])
  const ownId = (p: KeyProfileView): string | undefined => p.accountId ?? (provider === 'antigravity' ? p.email?.toLowerCase() : undefined)
  const named = new Map<string, string>()
  for (const accounts of held)
    for (const p of accounts.profiles) {
      const id = ownId(p)
      if (id && !named.has(p.name)) named.set(p.name, id)
    }
  type Entry = { profile: KeyProfileView; reports: UsageReport[] }
  const joined = new Map<string, Entry>()
  for (const accounts of held)
    for (const p of accounts.profiles) {
      const id = ownId(p) ?? named.get(p.name) ?? `name:${p.name}`
      const entry: Entry = joined.get(id) ?? { profile: p, reports: [] }
      entry.reports.push(...accounts.reports.filter((r) => r.profileName === p.name))
      joined.set(id, entry)
    }
  return [...joined].map(([id, { profile, reports }]) => ({
    id,
    name: profile.nickname || profile.name,
    plan: reports.find((r) => r.plan)?.plan,
    report: reports.find(readable) ?? reports[0] ?? null
  }))
}

/** A plan's price: the one it states, else the number its name ends in ("Pro 100"); 0 for a free plan, null when unknown. */
export function planPrice(plan: PlanInfo | undefined): number | null {
  if (!plan) return null
  if (plan.monthlyUsd !== undefined) return plan.monthlyUsd
  if (/^free\b/i.test(plan.name)) return 0
  const named = /(?:^|\s)\$?(\d{2,4})$/.exec(plan.name.trim())
  return named ? Number(named[1]) : null
}

/**
 * How much each account counts: its price over the highest here. With no
 * price anywhere all count alike; an unknown one among priced plans counts as
 * the smallest of them, and says so. A free plan counts as nothing unless
 * free plans are all there is.
 */
export function weigh(accounts: readonly JoinedAccount[]): Map<string, { weight: number; sizeUnknown: boolean }> {
  const prices = accounts.map((a) => planPrice(a.plan))
  const paid = prices.filter((p): p is number => p !== null && p > 0)
  const top = Math.max(...paid)
  const least = Math.min(...paid)
  const allFree = accounts.every((_, i) => prices[i] === 0)
  return new Map(
    accounts.map((a, i): [string, { weight: number; sizeUnknown: boolean }] => {
      const price = prices[i]
      if (price === 0) return [a.id, { weight: allFree ? 1 : 0, sizeUnknown: false }]
      if (paid.length === 0) return [a.id, { weight: 1, sizeUnknown: false }]
      return [a.id, { weight: (price ?? least) / top, sizeUnknown: price === null }]
    })
  )
}

/** One account's part of the bar. */
export interface UsagePart {
  id: string
  name: string
  plan: string | null
  /** Its price is not known while others' are: it counts as the smallest priced plan. */
  sizeUnknown: boolean
  /** Its length, where 1 is one account of the largest plan. */
  weight: number
  /** The share of its own window it has used, 0..1. */
  used: number
  resetsAt: number | null
}

/** One limit added up over the accounts: `used` of `whole`, both where 1 is one account of the largest plan. */
export interface UsageSum {
  name: string
  used: number
  whole: number
  /** The soonest refill of an account that has used some; null when nothing says when. */
  resetsAt: number | null
  /** Longest first, then by name: the same order on every computer and every push. */
  parts: UsagePart[]
}

export interface ProviderSum {
  provider: AccountProvider
  /** The plan's real allowance; null when no account has a week to read. */
  week: UsageSum | null
  /** The 5-hour window, a limit of its own: never added to the week. */
  hours: UsageSum | null
  /** Each model with a cap of its own that has spent some of it (Fable, a Codex model's bucket), over the same whole as the week. */
  caps: UsageSum[]
  /** No account has room now, and when the first has some again (null when nothing says). */
  out: { resetsAt: number | null } | null
  /** Accounts in neither side of any sum. */
  leftOut: { signedOut: number; unread: number }
  /** Counted accounts whose plan has no price while others' do. */
  sizeUnknown: number
}

type Window = UsageReport['windows'][number]

const isWeek = (label: string): boolean => label === 'Weekly' || label === 'week'
const isHours = (label: string): boolean => label === '5h'
const NONE = { used: 0, resetsAt: null as number | null }

/** The provider as a whole is nearly out: under a tenth of its whole left. */
export const sumLow = ({ used, whole }: UsageSum): boolean => isLow((whole - used) / whole)

/** What an account has used of the windows named: the fullest, and among equals the last to refill. A window the report leaves out is not started. */
function useOf(windows: readonly Window[], named: (label: string) => boolean): { used: number; resetsAt: number | null } {
  return windows
    .filter((w) => named(w.label))
    .map((w) => ({ used: Math.min(1, Math.max(0, w.usedPercent / 100)), resetsAt: w.resetsAt ?? null }))
    .reduce((a, b) => (b.used > a.used || (b.used === a.used && (b.resetsAt ?? 0) > (a.resetsAt ?? 0)) ? b : a), NONE)
}

/** The model whose own cap a window is, by the name he reads; null for an account's own windows, a balance (Credits) and a model's on or off (`gate`). */
function cappedModel(provider: AccountProvider, label: string): string | null {
  if (provider === 'claude') return SCOPED_CAPS.some(([, cap]) => cap === label) ? label : null
  const bucket = provider === 'codex' ? codexBucketOf(label) : null
  return bucket?.span === 'week' ? codexModelName(bucket.key) : null
}

const soonest = (times: readonly (number | null)[]): number | null => {
  const known = times.filter((t) => t !== null)
  return known.length > 0 ? Math.min(...known) : null
}

/** One provider's accounts added up, or null with none to add (no account, plans with no caps, a pay-as-you-go key). */
export function sumUsage(provider: AccountProvider, accounts: readonly JoinedAccount[], now: number): ProviderSum | null {
  if (provider === 'meta') return null
  const capped = accounts.filter((a) => a.report?.expired || a.report?.note !== NO_CAPS_NOTE)
  if (capped.length === 0) return null
  const read = capped.flatMap((account) => (readable(account.report) ? [{ account, windows: account.report.windows.map((w) => windowAsOf(w, now)) }] : []))
  let weights = weigh(capped)
  // Only free plans answered: they are all there is to count.
  if (read.length > 0 && read.every(({ account }) => weights.get(account.id)!.weight === 0)) weights = weigh(read.map(({ account }) => account))

  const sum = (name: string, use: (windows: readonly Window[]) => { used: number; resetsAt: number | null }): UsageSum => {
    const parts = read
      .map(({ account: { id, name, plan }, windows }): UsagePart => ({ id, name, plan: plan?.name ?? null, ...weights.get(id)!, ...use(windows) }))
      .filter((p) => p.weight > 0)
      .sort((x, y) => y.weight - x.weight || x.name.localeCompare(y.name) || x.id.localeCompare(y.id))
    return {
      name,
      used: parts.reduce((total, p) => total + p.weight * p.used, 0),
      whole: parts.reduce((total, p) => total + p.weight, 0),
      resetsAt: soonest(parts.map((p) => (p.used > 0 ? p.resetsAt : null))),
      parts
    }
  }

  const all = read.flatMap(({ windows }) => windows)
  // A model with a cap of its own needs the week too: on each account the larger use stands, so it never shows more left than the week.
  const models = new Set(all.flatMap((w) => (w.usedPercent > 0 ? (cappedModel(provider, w.label) ?? []) : [])))
  const caps = [...models].sort().map((model) => sum(model, (windows) => useOf(windows, (label) => isWeek(label) || cappedModel(provider, label) === model)))
  // A provider with no general window (Cursor) has its plan's own pools and no week above them.
  if (GENERAL_LABELS[provider].length === 0)
    for (const pool of new Set(all.map((w) => w.label))) caps.push(sum(windowName(pool), (windows) => useOf(windows, (label) => label === pool)))

  const signedOut = capped.filter((a) => a.report?.expired).length
  const unread = capped.length - read.length - signedOut
  // An account has no room while its week or its 5 hours is spent, and has some again once both have refilled. One not read may have room, so nothing is said.
  const spent = read.map(({ windows }) => windows.filter((w) => (isWeek(w.label) || isHours(w.label)) && w.usedPercent >= 100))
  const out = read.length > 0 && unread === 0 && spent.every((full) => full.length > 0)
  return {
    provider,
    week: all.some((w) => isWeek(w.label)) ? sum('Week', (windows) => useOf(windows, isWeek)) : null,
    hours: all.some((w) => isHours(w.label)) ? sum('5h', (windows) => useOf(windows, isHours)) : null,
    caps,
    out: out ? { resetsAt: soonest(spent.map((full) => (full.some((w) => w.resetsAt === undefined) ? null : Math.max(...full.map((w) => w.resetsAt!))))) } : null,
    leftOut: { signedOut, unread },
    sizeUnknown: read.filter(({ account }) => weights.get(account.id)!.sizeUnknown).length
  }
}

import type { UsageReport } from 'aliax-core/shared/types'
import type { AccountProvider, AccountsSnapshot, ProviderAccounts } from './accounts'
import { CODEX_GATE, codexBucketKey, codexBucketOf, codexModelName, codexScopedLabels } from './codexBuckets'

/*
 * The usage meter at the rail's foot, one per provider: how much is left
 * across every account routing could pick, and when more comes back. No
 * account is named. This file and its tests are the spec the phone ports
 * word for word; keep both pure.
 */

/** What the rail's foot says about one provider. */
export interface UsageMeter {
  /** Pooled room 0..1 over the routable accounts that reported; null before any did. */
  share: number | null
  /** The next refill that raises the share; null when every account is full or nothing says when. */
  resetsAt: number | null
  /** Every routable reporting account is throttled or usage-limited right now; until is the soonest lift. */
  limited: { until: number | null } | null
  /** Routable reporting accounts with room > 0 and not throttled now. */
  withRoom: number
  /** One row per window label, general windows first: the popover's rows. */
  windows: MeterWindow[]
}

export interface MeterWindow {
  label: string
  /** What the popover prints: "Week" for the weekly labels, else the label. */
  name: string
  share: number
  resetsAt: number | null
}

/**
 * The windows every model of a provider spends, in the order the popover
 * lists them. Keep in step with aliax-core's `tiersFor` (gateway/failover.ts);
 * a local table because src/shared takes no aliax-core runtime import. A
 * Codex model's own bucket (`<key>:<span>`, codexBuckets.ts) is no general
 * window: it never moves the pooled share, and draws as a scoped cap does.
 */
export const GENERAL_LABELS: Record<AccountProvider, string[]> = {
  claude: ['5h', 'Weekly'],
  codex: ['5h', 'week'],
  cursor: [],
  // Pay as you go: no window to pool; the meter shows a Meta row only while a key is throttled.
  meta: [],
  muse: ['5h', 'Weekly'],
  // agy usage's two windows (antigravityUsage.ts).
  antigravity: ['5h', 'Weekly']
}

/** The provider as the meter names it: the plan the accounts are on, not the harness. */
export const PROVIDER_NAME: Record<AccountProvider, string> = { claude: 'Claude', codex: 'Codex', cursor: 'Cursor', meta: 'Meta', muse: 'Muse Code', antigravity: 'Antigravity' }

/** Below this share a bar's fill turns amber. */
export const LOW_SHARE = 0.1
export const isLow = (share: number | null): boolean => share !== null && share < LOW_SHARE

/** The word a window label reads as, in sentence case whatever the provider sent ("other models" → "Other models").
 *  A Codex model's own bucket reads as the model and its window: "GPT-6.3 Astra week". */
export function windowName(label: string): string {
  if (label === 'Weekly' || label === 'week') return 'Week'
  const bucket = codexBucketOf(label)
  if (bucket) return `${codexModelName(bucket.key)} ${bucket.span}`
  return label.charAt(0).toUpperCase() + label.slice(1)
}

type Window = UsageReport['windows'][number]

/** A window whose reset is still ahead, or that names none. One whose reset passed is spent no more: every reader asks this. */
export const isLive = (w: Window, now: number): boolean => !(w.resetsAt !== undefined && w.resetsAt <= now)

/** A window as read at `now`: past its reset it is unused and names no reset, whatever it last said. */
export const windowAsOf = (w: Window, now: number): Window => (isLive(w, now) ? w : { label: w.label, usedPercent: 0, ...(w.periodMs !== undefined ? { periodMs: w.periodMs } : {}) })

const GENERAL = new Set(Object.values(GENERAL_LABELS).flat())

/**
 * The windows an account's bars draw at `now`, each as `windowAsOf` reads it.
 * A scoped cap (Fable, a Codex model's own bucket) earns a bar only once
 * something is spent on it: the providers list it at 0% from the start of
 * its week, and a bar for an untouched cap says nothing the weekly bar does
 * not. A Codex model's availability (`<key>:gate`) is full or absent, a fact
 * routing reads and never a bar.
 */
export const drawnWindows = (windows: Window[], now: number): Window[] =>
  windows.map((w) => windowAsOf(w, now)).filter((w) => GENERAL.has(w.label) || (w.usedPercent > 0 && codexBucketOf(w.label)?.span !== CODEX_GATE))
const roomOfWindow = (w: Window): number => Math.min(1, Math.max(0, (100 - w.usedPercent) / 100))

interface AccountRoom {
  room: number
  /** The binding window's reset (a usage limit's until), when it is in the future. */
  resetsAt: number | null
  throttled: boolean
  throttledUntil: number | null
}

/** What a provider answers for a plan with no caps (aliax-core's Cursor
 *  adapter). Any other report with no windows is a failed or pending poll. */
export const NO_CAPS_NOTE = 'no usage caps on this plan'

const usable = (r: UsageReport): boolean => !r.expired && (r.windows.length > 0 || r.rateLimit !== undefined)

/** Whether an account is throttled now (the gateways' cooldown or the provider's own limit), and until when. */
function throttleOf(
  name: string,
  report: UsageReport | undefined,
  accounts: ProviderAccounts,
  now: number
): { throttled: boolean; throttledUntil: number | null } {
  const throttle = accounts.headroom?.[name]?.throttledUntil ?? 0
  const limit = report?.rateLimit
  const limitLive = limit !== undefined && (limit.until === undefined || limit.until > now)
  const lifts = [throttle > now ? throttle : null, limitLive ? (limit?.until ?? null) : null].filter(
    (t): t is number => t !== null
  )
  return { throttled: throttle > now || limitLive, throttledUntil: lifts.length > 0 ? Math.max(...lifts) : null }
}

function accountRoom(report: UsageReport, accounts: ProviderAccounts, general: Set<string> | null, now: number): AccountRoom {
  const { throttled, throttledUntil } = throttleOf(report.profileName, report, accounts, now)
  const limit = report.rateLimit
  if (limit) {
    const until = limit.until !== undefined && limit.until > now ? limit.until : null
    return { room: 0, resetsAt: until, throttled, throttledUntil }
  }
  const live = report.windows.filter((w) => (!general || general.has(w.label)) && isLive(w, now))
  const room = Math.min(1, ...live.map(roomOfWindow))
  // The room rises only once every window at the minimum has refilled: the latest of their resets.
  const binding = room < 1 ? live.filter((w) => roomOfWindow(w) === room) : []
  const resets = binding.map((w) => (w.resetsAt !== undefined && w.resetsAt > now ? w.resetsAt : null))
  const resetsAt = resets.length === 0 || resets.includes(null) ? null : Math.max(...(resets as number[]))
  return { room, resetsAt, throttled, throttledUntil }
}

/**
 * Claude's caps that count one model alone, by the model's name: a twin of
 * aliax-core's `SCOPED_CAPS` (gateway/limits.ts), because src/shared takes no
 * aliax-core runtime import. usageMeter.test.ts fails when the two drift.
 */
export const SCOPED_CAPS: [RegExp, string][] = [[/fable/i, 'Fable']]

/** The windows that can stop `model` on one of a provider's accounts: the account's general ones and the model's own cap. */
export function modelLabels(provider: AccountProvider, model: string): string[] {
  const own =
    provider === 'codex' ? codexScopedLabels(model) : provider === 'claude' ? SCOPED_CAPS.filter(([re]) => re.test(model)).map(([, label]) => label) : []
  return [...GENERAL_LABELS[provider], ...own]
}

/** Whether a window is some other model's cap, which never stops this one. */
function othersCap(provider: AccountProvider, model: string, label: string): boolean {
  if (provider === 'codex') {
    const bucket = codexBucketOf(label)
    return bucket !== null && bucket.key !== codexBucketKey(model)
  }
  return provider === 'claude' && SCOPED_CAPS.some(([re, cap]) => cap === label && !re.test(model))
}

/** One model on one account, among the lines of the models at work (the One Docket foot). */
export interface ModelMeter {
  /** Room 0..1 in the tightest window that applies to the model on this account. */
  share: number
  /** When that window refills, when it is ahead. */
  resetsAt: number | null
  /** The model cannot run here now, by routing's own verdict where the host gave one (`closedFor`): the windows
   *  are empty, or the account is out of routing; from an older host, that window is empty. */
  limited: boolean
}

/**
 * What one model has left on one account: the tightest of the account's
 * general windows and the model's own cap (Claude's weekly cap for the model,
 * a Codex model's bucket, whose `gate` reads as empty while it stands). Every
 * window is the report's own; nothing is estimated. Another model's cap never
 * marks this one. `limited` is routing's verdict, so the line says limited
 * exactly when a pick would pass the account by. Null with nothing to draw.
 */
export function modelMeter(provider: AccountProvider, accounts: ProviderAccounts | undefined, name: string, model: string, now = Date.now()): ModelMeter | null {
  const found = accounts?.reports.find((r) => r.profileName === name)
  if (!accounts || !found || !usable(found)) return null
  const limit = found.rateLimit
  const stale = limit !== undefined && limit.until !== undefined && limit.until <= now
  const own = found.windows.filter((w) => !othersCap(provider, model, w.label))
  const live = own.some((w) => isLive(w, now))
  const shut = closedFor(accounts, name, model)
  // A usage poll's own rate limit is not routing's word: where routing judged the model, the windows say the room and
  // its refill, and an open account with none to read has nothing to draw. Only with no verdict does the limit stand.
  const report = stale || shut === false || (shut === true && live) ? { ...found, rateLimit: undefined } : found
  if (!report.rateLimit && !live) return null
  const labels = new Set(modelLabels(provider, model))
  const named = own.some((w) => labels.has(w.label))
  const { room, resetsAt } = accountRoom(report, accounts, named ? labels : new Set(own.map((w) => w.label)), now)
  // Routing passes the account by for a reason the bars do not show (a setup fault, a cooldown): limited, and the
  // bars' own refill time is not when that lifts, so none is said.
  if (shut === true && room > 0) return { share: room, resetsAt: null, limited: true }
  return { share: room, resetsAt, limited: shut ?? room === 0 }
}

/**
 * Routing's verdict on the model for this account, as the host stamped it on the picture (`ProviderAccounts.routing`):
 * true when a pick would pass the account by now, false when it would take it, null where the host said nothing of
 * this model (an older host, a model outside its catalog) and the windows are the only word.
 */
export function closedFor(accounts: ProviderAccounts, name: string, model: string): boolean | null {
  const routing = accounts.routing
  if (!routing) return null
  const verdict = routing.closed[name]
  if (verdict?.out) return true
  const id = model.replace(/\[1m\]$/i, '')
  if (!routing.models.includes(id)) return null
  return verdict?.models?.includes(id) ?? false
}

const soonest = (times: (number | null)[]): number | null => {
  const known = times.filter((t): t is number => t !== null)
  return known.length > 0 ? Math.min(...known) : null
}

/**
 * The provider's meter, or null when there is nothing to show: no accounts,
 * or every account answered that its plan has no caps (`NO_CAPS_NOTE`).
 * Before the first answer, or while a poll fails, it is an empty track.
 * Pure, so the rail and the phone agree.
 */
export function meterFor(provider: AccountProvider, snapshot: AccountsSnapshot, now = Date.now()): UsageMeter | null {
  const accounts = snapshot.providers[provider]
  if (!accounts || accounts.profiles.length === 0) return null
  if (provider === 'meta') return keyMeter(accounts, now)
  const names = new Set(accounts.profiles.map((p) => p.name))
  const reports = accounts.reports.filter((r) => names.has(r.profileName) && usable(r))
  if (reports.length === 0) {
    const capless = new Set(accounts.reports.filter((r) => !r.expired && r.note === NO_CAPS_NOTE).map((r) => r.profileName))
    if ([...names].every((name) => capless.has(name))) return null
    return { share: null, resetsAt: null, limited: null, withRoom: 0, windows: [] }
  }

  const labels = GENERAL_LABELS[provider]
  const anyGeneral = reports.some((r) => r.windows.some((w) => labels.includes(w.label)))
  const general = anyGeneral ? new Set(labels) : null
  const rooms = reports.map((r) => accountRoom(r, accounts, general, now))

  const share = rooms.reduce((sum, a) => sum + a.room, 0) / rooms.length
  const resetsAt = soonest(rooms.filter((a) => a.room < 1).map((a) => a.resetsAt))
  const limited = rooms.every((a) => a.throttled) ? { until: soonest(rooms.map((a) => a.throttledUntil)) } : null
  const withRoom = rooms.filter((a) => a.room > 0 && !a.throttled).length

  return { share, resetsAt, limited, withRoom, windows: windowsOf(reports, labels, now) }
}

/**
 * A pay-as-you-go provider's meter (Meta's keys): there is no share to pool,
 * so it is null unless every live key is throttled, and then a row with no
 * share that says Limited and the soonest lift. A revoked key is no key.
 */
function keyMeter(accounts: ProviderAccounts, now: number): UsageMeter | null {
  const reports = new Map(accounts.reports.map((r) => [r.profileName, r]))
  const live = accounts.profiles.filter((p) => !reports.get(p.name)?.expired)
  if (live.length === 0) return null
  const throttles = live.map((p) => throttleOf(p.name, reports.get(p.name), accounts, now))
  if (!throttles.every((t) => t.throttled)) return null
  return { share: null, resetsAt: null, limited: { until: soonest(throttles.map((t) => t.throttledUntil)) }, withRoom: 0, windows: [] }
}

function windowsOf(reports: UsageReport[], labels: string[], now: number): MeterWindow[] {
  const seen: string[] = []
  for (const r of reports) for (const w of drawnWindows(r.windows, now)) if (!seen.includes(w.label)) seen.push(w.label)
  const ordered = [...labels.filter((l) => seen.includes(l)), ...seen.filter((l) => !labels.includes(l))]
  return ordered.map((label) => {
    const rows = reports.flatMap((r) => r.windows.filter((w) => w.label === label))
    const rooms = rows.map((w) => (isLive(w, now) ? roomOfWindow(w) : 1))
    const share = rooms.reduce((s, r) => s + r, 0) / rooms.length
    const resetsAt = soonest(rows.map((w, i) => (rooms[i] < 1 && w.resetsAt !== undefined && w.resetsAt > now ? w.resetsAt : null)))
    return { label, name: windowName(label), share, resetsAt }
  })
}

/** Two times that name one reset: the limits strip under a row says it (src/shared/limitStrip.ts), so the row does not say it again. */
export const sameReset = (a: number | null, b: number | null): boolean => a !== null && b !== null && Math.abs(a - b) < 60_000

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** The largest whole unit until a reset, for a narrow row: "3d", "2h", "14m", "<1m". */
/** The same in words, for a label read aloud: "under a minute", else untilShort's. */
export function untilWords(resetsAt: number, now: number): string {
  return resetsAt - now < MINUTE ? 'under a minute' : untilShort(resetsAt, now)
}

export function untilShort(resetsAt: number, now: number): string {
  const ms = resetsAt - now
  if (ms < MINUTE) return '<1m'
  if (ms >= DAY) return `${Math.floor(ms / DAY)}d`
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)}h`
  return `${Math.floor(ms / MINUTE)}m`
}

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { tiersFor, type ServiceId, type UsageReport, type UsageWindow } from 'aliax-core'
import { whenLoopIdle } from './stalls'
import type { AccountHeadroom } from '@shared/accounts'
import { CODEX_GATE, codexBucketOf } from '@shared/codexBuckets'

/**
 * What the gateway sees of each account's rate limits, per host.
 *
 * Every upstream answer the gateway forwards carries the provider's
 * per-request limits: Anthropic's `anthropic-ratelimit-{requests,tokens,
 * input-tokens,output-tokens}-{limit,remaining,reset}` (reset is RFC 3339)
 * plus the unified status and representative claim, OpenAI's
 * `x-ratelimit-{limit,remaining,reset}-{requests,tokens}` (reset is a Go
 * duration, "6m0s"), and `retry-after` on a 429. This store keeps the newest
 * of each per account, the timestamps of the last minute's answers (the
 * request rate), and every 429 or 529 with the time it lifts. Each host
 * keeps its own observations under its environment id and merges what the
 * other hosts push (`accounts.headroom`, remote/accountSync.ts), so the Mac
 * and the box score from the same picture. A small snapshot is written to
 * `<dataDir>/headroom.json` so a relaunch is not blind.
 *
 * The usage windows (5h, Weekly, Fable) are not here: aliax-core's reports
 * carry those, and the score (accountScore.ts) reads both.
 */

export const RATE_WINDOW_MS = 60_000
/** A 429 without a retry-after or a reset keeps the account out for this long. */
export const THROTTLE_DEFAULT_MS = 60_000
/** Labels that are a balance, not a usage window: no usage poll reports one, so its silence is never a reset and an
 *  answer about other windows is no read of it. Only an explicit observation of it counts. */
const BALANCE_LABELS: ReadonlySet<string> = new Set(['Credits'])

/**
 * Whether a whole answer that leaves `label` out says the provider holds no cap there. Never for a balance. Nor for a
 * window of a Codex model's own bucket (`<key>:<span>`) while the answer lists no window of that bucket: the usage
 * poll may not report the bucket at all, and a window a 429 charged then lifts by its own reset, not by a poll that
 * never knew it (a thread would be resumed into the same refusal). The poll is the one source of a model's
 * availability (`<key>:gate`), so leaving that out does say it is back.
 */
function leftOutIsGone(answer: { labels: string[] }, label: string): boolean {
  if (BALANCE_LABELS.has(label)) return false
  const bucket = codexBucketOf(label)
  return !bucket || bucket.span === CODEX_GATE || answer.labels.some((l) => codexBucketOf(l)?.key === bucket.key)
}

/** An overloaded (529) answer says nothing about when; this is the pause. */
export const OVERLOADED_MS = 30_000
/** Throttle events kept per account, per host. */
const THROTTLES_KEPT = 20
/** An observation older than this is dropped at load and never merged in. */
const OBSERVATION_TTL_MS = 24 * 3_600_000
const SAVE_DEBOUNCE_MS = 5_000
export const SNAPSHOT_VERSION = 1

export interface LimitField {
  limit?: number
  remaining?: number
  resetsAt?: number
}

export interface ThrottleEvent {
  at: number
  status: number
  until: number
  model: string | null
  /** Null means a transient rate limit; absent is a legacy event with unknown scope. */
  quotaWindow?: string | null
}

/** One host's view of one account. */
export interface HostObservation {
  /** The newest answer this host saw from the account. */
  seenAt: number
  /** Fresh provider samples, timestamped per window; also the durable proof of a quota lift. `readAt`, when it
   *  differs from `at`: when the sample's reset was read from the provider (0 for never), on a sample that only
   *  says the window is full (`observeUsage` with `resetUnread`). */
  usage?: (UsageWindow & { at: number; readAt?: number })[]
  /** This host's newest whole poll answer: when, and every label it listed. */
  answer?: { at: number; labels: string[] }
  requests?: LimitField
  tokens?: LimitField
  inputTokens?: LimitField
  outputTokens?: LimitField
  /** Anthropic's unified status (allowed, allowed_warning, rejected) or representative claim, OpenAI's nothing. */
  tier?: string
  /** Answer timestamps inside the rate window, oldest first. */
  recent: number[]
  /** 429 and 529 answers, oldest first. */
  throttles: ThrottleEvent[]
}

export type AccountKey = `${ServiceId}:${string}`

export interface HeadroomSnapshot {
  version: typeof SNAPSHOT_VERSION
  /** By environment id, then by `service:account`. */
  hosts: Record<string, Record<string, HostObservation>>
}

export interface ObserveInput {
  service: ServiceId
  account: string
  model: string | null
  status: number
  headers: Pick<Headers, 'get'>
  now?: number
  quotaWindow?: string | null
}

export interface HeadroomDeps {
  environmentId: string
  /** Where the snapshot lives; absent keeps everything in memory (tests). */
  file?: string
  now?: () => number
  /** A 429 or 529 landed: the host pushes its picture at once and re-picks. */
  onThrottle?: (service: ServiceId, account: string, event: ThrottleEvent) => void
  log?: (line: string) => void
}

export const accountKey = (service: ServiceId, account: string): AccountKey => `${service}:${account}`

const LIMIT_FIELDS = ['requests', 'tokens', 'inputTokens', 'outputTokens'] as const
type LimitName = (typeof LIMIT_FIELDS)[number]

/** Anthropic's header stems and OpenAI's suffixes for each field. */
const ANTHROPIC_STEMS: Record<LimitName, string> = { requests: 'requests', tokens: 'tokens', inputTokens: 'input-tokens', outputTokens: 'output-tokens' }
const OPENAI_SUFFIXES: Partial<Record<LimitName, string>> = { requests: 'requests', tokens: 'tokens' }

const num = (v: string | null): number | undefined => {
  if (v === null || v.trim() === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/** RFC 3339 or an epoch in seconds/ms; undefined when neither. */
export function parseResetAt(v: string | null, now: number): number | undefined {
  if (v === null || v.trim() === '') return undefined
  const asNumber = Number(v)
  if (Number.isFinite(asNumber)) {
    // A small number is seconds from now (retry-after's shape), a big one an epoch.
    if (asNumber < 1e9) return now + asNumber * 1000
    return asNumber < 1e12 ? asNumber * 1000 : asNumber
  }
  const parsed = Date.parse(v)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** OpenAI's Go-style duration ("6m0s", "1.5s", "20ms", "1h2m3s") in ms; undefined when it is not one. */
export function parseGoDuration(v: string | null): number | undefined {
  if (v === null) return undefined
  const text = v.trim()
  if (!text) return undefined
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g
  let total = 0
  let matched = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    matched += m[0].length
    const n = Number(m[1])
    total += m[2] === 'h' ? n * 3_600_000 : m[2] === 'm' ? n * 60_000 : m[2] === 's' ? n * 1000 : n
  }
  return matched === text.length && matched > 0 ? total : undefined
}

/** `retry-after`: seconds, or an HTTP date. */
export function parseRetryAfter(v: string | null, now: number): number | undefined {
  if (v === null || v.trim() === '') return undefined
  const secs = Number(v)
  if (Number.isFinite(secs)) return now + Math.max(0, secs) * 1000
  const date = Date.parse(v)
  return Number.isFinite(date) ? date : undefined
}

/** The per-request limits one answer's headers carry, Anthropic's or OpenAI's; empty when it carries none. */
export function parseLimitHeaders(headers: Pick<Headers, 'get'>, now: number): Partial<Record<LimitName, LimitField>> & { tier?: string } {
  const out: Partial<Record<LimitName, LimitField>> & { tier?: string } = {}
  for (const name of LIMIT_FIELDS) {
    const stem = `anthropic-ratelimit-${ANTHROPIC_STEMS[name]}`
    const limit = num(headers.get(`${stem}-limit`))
    const remaining = num(headers.get(`${stem}-remaining`))
    const resetsAt = parseResetAt(headers.get(`${stem}-reset`), now)
    if (limit !== undefined || remaining !== undefined) out[name] = { limit, remaining, resetsAt }
  }
  for (const name of LIMIT_FIELDS) {
    const suffix = OPENAI_SUFFIXES[name]
    if (!suffix || out[name]) continue
    const limit = num(headers.get(`x-ratelimit-limit-${suffix}`))
    const remaining = num(headers.get(`x-ratelimit-remaining-${suffix}`))
    const reset = headers.get(`x-ratelimit-reset-${suffix}`)
    const after = parseGoDuration(reset)
    const resetsAt = after !== undefined ? now + after : parseResetAt(reset, now)
    if (limit !== undefined || remaining !== undefined) out[name] = { limit, remaining, resetsAt }
  }
  const status = headers.get('anthropic-ratelimit-unified-status')
  const claim = headers.get('anthropic-ratelimit-unified-representative-claim')
  const tier = [status, claim].filter((s): s is string => !!s).join(' · ')
  if (tier) out.tier = tier
  return out
}

/** When a 429/529 lifts: retry-after, else the soonest reset of an exhausted field, else the unified reset, else a default. */
export function throttleUntil(status: number, headers: Pick<Headers, 'get'>, fields: Partial<Record<LimitName, LimitField>>, now: number): number {
  const after = parseRetryAfter(headers.get('retry-after'), now)
  if (after !== undefined && after > now) return after
  if (status === 529) return now + OVERLOADED_MS
  const exhausted = LIMIT_FIELDS.map((n) => fields[n])
    .filter((f): f is LimitField => !!f && f.remaining === 0 && f.resetsAt !== undefined && f.resetsAt! > now)
    .map((f) => f.resetsAt!)
  if (exhausted.length) return Math.min(...exhausted)
  const unified = parseResetAt(headers.get('anthropic-ratelimit-unified-reset'), now)
  if (unified !== undefined && unified > now) return unified
  return now + THROTTLE_DEFAULT_MS
}

const emptyObservation = (now: number): HostObservation => ({ seenAt: now, recent: [], throttles: [] })

/** Window lengths for samples that carry no periodMs. */
const WINDOW_MS: Record<string, number> = { '5h': 5 * 3_600_000 }

/**
 * A sample whose reset lies further out than its window is long is not that
 * window: a 429 charged to the wrong label (a weekly limit filed as 5h). No
 * poll ever reports that window again, so it would block the account until
 * its bogus reset; it is never evidence.
 */
export function impossibleSample(w: { label: string; at: number; resetsAt?: number; periodMs?: number }): boolean {
  const period = w.periodMs ?? WINDOW_MS[w.label]
  return w.at > 0 && period !== undefined && w.resetsAt !== undefined && w.resetsAt - w.at > period + 60_000
}

export class HeadroomStore {
  private readonly hosts = new Map<string, Map<string, HostObservation>>()
  private saveTimer: NodeJS.Timeout | null = null
  private dirty = false

  constructor(private readonly deps: HeadroomDeps) {
    this.load()
  }

  get me(): string {
    return this.deps.environmentId
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private mine(): Map<string, HostObservation> {
    let m = this.hosts.get(this.me)
    if (!m) this.hosts.set(this.me, (m = new Map()))
    return m
  }

  /** One upstream answer, as the gateway's onResponse hands it over. */
  observe({ service, account, model, status, headers, now = this.now(), quotaWindow }: ObserveInput): void {
    const key = accountKey(service, account)
    const mine = this.mine()
    const prior = mine.get(key) ?? emptyObservation(now)
    const parsed = parseLimitHeaders(headers, now)
    const next: HostObservation = { ...prior, seenAt: Math.max(prior.seenAt + 1, now) }
    for (const name of LIMIT_FIELDS) if (parsed[name]) next[name] = parsed[name]
    if (parsed.tier) next.tier = parsed.tier
    next.recent = [...prior.recent.filter((t) => now - t < RATE_WINDOW_MS), now]
    if (status === 429 || status === 529) {
      const event: ThrottleEvent = { at: now, status, until: throttleUntil(status, headers, parsed, now), model, ...(quotaWindow !== undefined ? { quotaWindow } : {}) }
      next.throttles = [...prior.throttles, event].slice(-THROTTLES_KEPT)
      mine.set(key, next)
      this.touched()
      this.deps.onThrottle?.(service, account, event)
      return
    }
    mine.set(key, next)
    this.touched()
  }

  /** File a real provider sample. A cache hit or a failed poll must never call this.
   *  `resetUnread`: the provider said only that the window is full (a 429 that names no reset), and the sample's
   *  reset is whatever a cache held. The newest reset any host holds stands in its place, with the date it was
   *  read: an older cached reset never replaces a newer one, nor reads as fresh. */
  observeUsage(service: ServiceId, account: string, window: UsageWindow, opts: { resetUnread?: boolean } = {}): void {
    if (impossibleSample({ ...window, at: this.now() })) return
    const key = accountKey(service, account)
    const prior = this.mine().get(key) ?? emptyObservation(this.now())
    const known = opts.resetUnread ? this.windows(service, account).find(w => w.label === window.label) : undefined
    // Only a sample that carried a reset lends it, and with it the date that reset was read; else the cache's stands, undated.
    const lent = known?.resetsAt !== undefined ? { resetsAt: known.resetsAt, readAt: known.readAt ?? known.at } : { readAt: 0 }
    const sample = opts.resetUnread ? { ...window, ...lent, at: this.now() } : { ...window, at: this.now() }
    const usage = [...(prior.usage ?? []).filter(w => w.label !== window.label), sample]
    this.mine().set(key, { ...prior, seenAt: Math.max(this.now(), prior.seenAt + 1), usage })
    this.touched()
    this.reconcileUsage(service, [{ profileName: account, windows: [] }])
  }

  /**
   * A whole, fresh poll answer (aliax-core's onUsageAnswer): never a cache
   * hit, a failed poll or a lone header window. Its samples came through
   * observeUsage; this files the list, and a label it leaves out is retired
   * on every host's copy older than it (`retired`).
   */
  observeAnswer(service: ServiceId, account: string, labels: string[]): void {
    if (labels.length === 0) return
    const key = accountKey(service, account)
    const now = this.now()
    const prior = this.mine().get(key) ?? emptyObservation(now)
    this.mine().set(key, { ...prior, seenAt: Math.max(now, prior.seenAt + 1), answer: { at: now, labels: [...new Set(labels)] } })
    this.touched()
    this.reconcileUsage(service, [{ profileName: account, windows: [] }])
  }

  /** The newest whole answer any host has for the account. */
  private answer(service: ServiceId, account: string): HostObservation['answer'] {
    let newest: HostObservation['answer']
    for (const rows of this.hosts.values()) {
      const a = rows.get(accountKey(service, account))?.answer
      if (a && (!newest || a.at > newest.at)) newest = a
    }
    return newest
  }

  /** A label the newest whole answer left out is gone for every sample older than that answer, whichever host holds it. */
  private retired(service: ServiceId, account: string): (w: { label: string; at: number }) => boolean {
    const answer = this.answer(service, account)
    // A balance is never retired by an answer that does not name it: no usage endpoint reports one.
    return w => !!answer && w.at <= answer.at && !answer.labels.includes(w.label) && leftOutIsGone(answer, w.label)
  }

  private windows(service: ServiceId, account: string): NonNullable<HostObservation['usage']> {
    type Sample = NonNullable<HostObservation['usage']>[number]
    const latest = new Map<string, Sample>()
    // The newest reset any host read from the provider, by the date of that read.
    const reads = new Map<string, Sample>()
    const readOf = (w: Sample): number => w.readAt ?? w.at
    const retired = this.retired(service, account)
    for (const rows of this.hosts.values()) for (const w of rows.get(accountKey(service, account))?.usage ?? []) {
      // A peer on an older build may still hold one.
      if (impossibleSample(w) || retired(w)) continue
      const prior = latest.get(w.label)
      // Equal clocks prefer the full window: ambiguity must never grant room.
      if (!prior || w.at > prior.at || (w.at === prior.at && w.usedPercent > prior.usedPercent)) latest.set(w.label, w)
      const read = reads.get(w.label)
      if (w.resetsAt !== undefined && readOf(w) > 0 && (!read || readOf(w) > readOf(read))) reads.set(w.label, w)
    }
    // A sample that only says "full now" (it carries `readAt`) is the newest word on fullness and no word on the
    // reset: a reset read after the one it kept, a peer's that arrived late, stands in its place with its own date.
    return [...latest.values()].map(w => {
      if (w.readAt === undefined) return w
      const read = reads.get(w.label)
      const best = read && readOf(read) > w.readAt ? { ...w, resetsAt: read.resetsAt, readAt: readOf(read) } : w
      // The window was full after that reset had passed: it is not this window's reset. None is known, which grants no room.
      if (best.resetsAt === undefined || best.resetsAt > w.at) return best
      const { resetsAt: _stale, ...unknown } = best
      return { ...unknown, readAt: 0 }
    })
  }

  /** When any host last read this reset of the account's window from the provider itself; null with no dated read of
   *  it (a cache, a window only a report lists, a newer sample that names another reset). */
  readAt(service: ServiceId, account: string, label: string, resetsAt: number): number | null {
    const sample = this.windows(service, account).find(w => w.label === label)
    const read = sample ? (sample.readAt ?? sample.at) : 0
    return sample && read > 0 && sample.resetsAt === resetsAt ? read : null
  }

  /** When any host last heard from the provider itself what the account's window `label` holds: its newest whole poll
   *  answer (one that leaves the label out says it holds no cap), or a fresh sample of that label; 0 for never. A
   *  sample that only says "full now" is no read of room, nor is a cache. What the limit resumer vouches by. */
  readOf(service: ServiceId, account: string, label: string): number {
    // An answer about other windows says nothing of a balance: only one that names it reads it.
    const answer = this.answer(service, account)
    const samples: NonNullable<HostObservation['usage']> = []
    for (const rows of this.hosts.values()) for (const w of rows.get(accountKey(service, account))?.usage ?? []) if (w.label === label) samples.push(w)
    // A Codex model's bucket no answer lists: with nothing charged there the answer is the read (no cap on file), and
    // a window a 429 charged is over once an answer comes after its reset, which is all the word there will be.
    const over = !!answer && !BALANCE_LABELS.has(label) && samples.every((w) => w.resetsAt !== undefined && w.resetsAt <= answer.at)
    let at = answer && (answer.labels.includes(label) || leftOutIsGone(answer, label) || over) ? answer.at : 0
    for (const w of samples) if (w.readAt === undefined && !impossibleSample(w)) at = Math.max(at, w.at)
    return at
  }

  /** Apply newer provider windows over a peer's stale cache, and retire proven quota cooldowns.
   *  Evidence stays in the snapshot so an offline host can recover on link-up. */
  reconcileUsage(service: ServiceId, reports: UsageReport[]): UsageReport[] {
    return reports.map(report => {
      const key = accountKey(service, report.profileName)
      let evidence = this.windows(service, report.profileName)
      // A cache may still list a window the newest whole answer left out; an at of 0 makes it older than any answer.
      const retired = this.retired(service, report.profileName)
      const listed = report.windows.filter(w => !retired({ label: w.label, at: 0 }))
      const expiredWindows = listed.filter(w => w.usedPercent >= 100 && w.resetsAt !== undefined && w.resetsAt <= this.now() && !evidence.some(e => e.label === w.label))
      if (expiredWindows.length) {
        const prior = this.mine().get(key) ?? emptyObservation(this.now())
        this.mine().set(key, { ...prior, seenAt: Math.max(this.now(), prior.seenAt + 1), usage: [...(prior.usage ?? []), ...expiredWindows.map(w => ({ ...w, at: 0 }))] })
        this.touched()
        evidence = this.windows(service, report.profileName)
      }
      const windows = listed.map(w => {
        const sample = evidence.find(e => e.label === w.label)
        return sample ? withoutAt(sample) : w
      })
      for (const sample of evidence) if (!windows.some(w => w.label === sample.label)) windows.push(withoutAt(sample))
      const obs = this.mine().get(key)
      if (obs) {
        const throttles = obs.throttles.filter(t => !this.quotaLifted(service, report.profileName, t, evidence, listed))
        if (throttles.length !== obs.throttles.length) {
          this.mine().set(key, { ...obs, throttles, seenAt: Math.max(this.now(), obs.seenAt + 1) })
          this.touched()
        }
      }
      return { ...report, windows }
    })
  }

  private quotaLifted(service: ServiceId, account: string, event: ThrottleEvent, evidence: NonNullable<HostObservation['usage']>, fallback: UsageWindow[] = []): boolean {
    if (event.status !== 429 || event.quotaWindow === null || service === 'meta') return false
    const labels = event.quotaWindow ? [event.quotaWindow] : tiersFor(service, event.model)
    const answer = this.answer(service, account)
    return labels.length > 0 && labels.every(label => {
      // A whole answer after the mark that no longer lists the window: the provider holds no cap there. Never a
      // balance, which no answer lists.
      if (answer && answer.at > event.at && !answer.labels.includes(label) && leftOutIsGone(answer, label)) return true
      const sample = evidence.find(w => w.label === label)
      const window = sample ?? fallback.find(w => w.label === label)
      if (!window) return false
      if (window.resetsAt !== undefined && window.resetsAt > event.at && window.resetsAt <= this.now()) return true
      return !!sample && sample.at > event.at && sample.usedPercent < 100
    })
  }

  /** Forget a host's observations of an account (the account left the vault). */
  forget(service: ServiceId, account: string): void {
    const key = accountKey(service, account)
    for (const m of this.hosts.values()) m.delete(key)
    this.touched()
  }

  /**
   * Another host's picture. Only what that host saw of itself is taken (the
   * sender's own entry), never its copy of ours or of a third host's: each
   * host is the authority on its own gateway.
   */
  merge(from: string, snapshot: HeadroomSnapshot | null | undefined): boolean {
    if (!snapshot || snapshot.version !== SNAPSHOT_VERSION || from === this.me) return false
    const theirs = snapshot.hosts?.[from]
    if (!theirs) return false
    const now = this.now()
    const mine = this.hosts.get(from) ?? new Map<string, HostObservation>()
    let changed = false
    for (const [key, obs] of Object.entries(theirs)) {
      if (!isObservation(obs) || now - obs.seenAt > OBSERVATION_TTL_MS) continue
      const have = mine.get(key)
      if (have && have.seenAt >= obs.seenAt) continue
      mine.set(key, trim(obs, now))
      changed = true
    }
    if (changed) {
      this.hosts.set(from, mine)
      this.touched()
      // The owner retires its own events before answering the peer exchange.
      for (const key of this.mine().keys()) {
        const split = key.indexOf(':')
        this.reconcileUsage(key.slice(0, split) as ServiceId, [{ profileName: key.slice(split + 1), windows: [] }])
      }
    }
    return changed
  }

  /** This host's own observations, the shape the peer push carries. */
  own(): HeadroomSnapshot {
    return { version: SNAPSHOT_VERSION, hosts: { [this.me]: Object.fromEntries(this.mine()) } }
  }

  /** Everything, every host: what the file holds. */
  snapshot(): HeadroomSnapshot {
    const hosts: HeadroomSnapshot['hosts'] = {}
    for (const [host, m] of this.hosts) hosts[host] = Object.fromEntries(m)
    return { version: SNAPSHOT_VERSION, hosts }
  }

  /** The merged picture of one account across hosts. */
  view(service: ServiceId, account: string, now = this.now(), model: string | null = null): AccountHeadroom {
    const key = accountKey(service, account)
    const observations = [...this.hosts.values()].map((m) => m.get(key)).filter((o): o is HostObservation => !!o)
    const evidence = this.windows(service, account)
    return mergeViews(observations.map(o => ({ ...o, throttles: o.throttles.filter(t => !this.quotaLifted(service, account, t, evidence)) })), now, model)
  }

  /** Every account any host has seen for a service, for the snapshot the renderer paints. */
  summary(service: ServiceId, accounts: string[], now = this.now(), model: string | null = null): Record<string, AccountHeadroom> {
    const out: Record<string, AccountHeadroom> = {}
    for (const name of accounts) out[name] = this.view(service, name, now, model)
    return out
  }

  /** The accounts of a service a 429 or 529 keeps out right now. */
  throttled(service: ServiceId, accounts: string[], now = this.now(), model: string | null = null): string[] {
    return accounts.filter((a) => (this.view(service, a, now, model).throttledUntil ?? 0) > now)
  }

  private touched(): void {
    this.dirty = true
    if (!this.deps.file || this.saveTimer) return
    // The write waits for a quiet loop; flush() clears the timer.
    this.saveTimer = setTimeout(() => whenLoopIdle(() => this.flush()), SAVE_DEBOUNCE_MS)
    this.saveTimer.unref()
  }

  /** Write the snapshot now (before-quit, tests). */
  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (!this.deps.file || !this.dirty) return
    this.dirty = false
    try {
      mkdirSync(dirname(this.deps.file), { recursive: true })
      const tmp = `${this.deps.file}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(this.snapshot()))
      renameSync(tmp, this.deps.file)
    } catch (e) {
      this.deps.log?.(`could not write ${this.deps.file}: ${(e as Error).message}`)
    }
  }

  private load(): void {
    if (!this.deps.file) return
    let parsed: HeadroomSnapshot
    try {
      parsed = JSON.parse(readFileSync(this.deps.file, 'utf8')) as HeadroomSnapshot
    } catch {
      return
    }
    if (!parsed || parsed.version !== SNAPSHOT_VERSION || typeof parsed.hosts !== 'object') return
    const now = this.now()
    for (const [host, entries] of Object.entries(parsed.hosts ?? {})) {
      const m = new Map<string, HostObservation>()
      for (const [key, obs] of Object.entries(entries ?? {})) {
        if (!isObservation(obs) || now - obs.seenAt > OBSERVATION_TTL_MS) continue
        m.set(key, trim(obs, now))
      }
      if (m.size) this.hosts.set(host, m)
    }
  }
}

function withoutAt({ at: _at, readAt: _readAt, ...window }: NonNullable<HostObservation['usage']>[number]): UsageWindow {
  return window
}

function isObservation(v: unknown): v is HostObservation {
  if (!v || typeof v !== 'object') return false
  const o = v as HostObservation
  return typeof o.seenAt === 'number' && Array.isArray(o.recent) && Array.isArray(o.throttles)
}

/** Drop what time has made worthless: answers outside the rate window, throttles that lifted an hour ago, impossible samples. */
function trim(obs: HostObservation, now: number): HostObservation {
  return {
    ...obs,
    ...(obs.usage ? { usage: obs.usage.filter((w) => !impossibleSample(w)) } : {}),
    recent: obs.recent.filter((t) => typeof t === 'number' && now - t < RATE_WINDOW_MS),
    throttles: obs.throttles.filter((t) => t && typeof t.until === 'number' && t.until > now - 3_600_000).slice(-THROTTLES_KEPT)
  }
}

/** Newest fields, summed rates, and the furthest cooldown for this model.
 *  With no model, use the account's furthest cooldown. Unknown-model events
 *  apply to every model, since the provider gave no narrower scope. */
export function mergeViews(observations: HostObservation[], now: number, model: string | null = null): AccountHeadroom {
  if (observations.length === 0) return { room: null, ratePerMin: 0, seenAt: null }
  const byNewest = [...observations].sort((a, b) => b.seenAt - a.seenAt)
  let room: number | null = null
  let resetsAt: number | undefined
  for (const name of LIMIT_FIELDS) {
    const field = byNewest.find((o) => o[name])?.[name]
    if (!field || field.limit === undefined || field.limit <= 0 || field.remaining === undefined) continue
    // A field whose reset has passed refilled: full room, and its old numbers say nothing.
    if (field.resetsAt !== undefined && field.resetsAt <= now) continue
    const share = Math.max(0, Math.min(1, field.remaining / field.limit))
    if (room === null || share < room) {
      room = share
      resetsAt = field.resetsAt
    }
  }
  let ratePerMin = 0
  for (const o of observations) ratePerMin += o.recent.filter((t) => now - t < RATE_WINDOW_MS).length
  let throttledUntil: number | undefined
  for (const o of observations) for (const t of o.throttles) {
    if (model && t.model && t.model !== model) continue
    if (t.until > now && (throttledUntil === undefined || t.until > throttledUntil)) throttledUntil = t.until
  }
  const out: AccountHeadroom = { room, ratePerMin, seenAt: byNewest[0].seenAt }
  if (resetsAt !== undefined) out.resetsAt = resetsAt
  if (throttledUntil !== undefined) out.throttledUntil = throttledUntil
  const tier = byNewest.find((o) => o.tier)?.tier
  if (tier) out.tier = tier
  return out
}

import { antigravityAccounts, antigravityRowName, recordAntigravityQuota } from 'aliax-core'
import { environmentId } from 'aliax-core/config'
import type { ProfileView, UsageWindow } from 'aliax-core/shared/types'
import { agyUsageRun, profileDir, profileSlots } from './antigravityProfiles'
import { spawnLowered } from './childPriority'
import { resolveAgyBinary } from './drivers/binaries'
import { AGY_FOREIGN_MODELS_SHOWN, isForeignModel } from './drivers/harness/antigravityCatalog'

/**
 * Each Antigravity account's quota, from `agy usage --json` run in its own
 * profile (agyUsageRun: a private HOME linked to the profile). agy alone
 * talks to Google; this reads its stdout and nothing else. The windows go to
 * the account's Aliax row (`recordAntigravityQuota`), and from there to the
 * Accounts snapshot, the usage meter, the limits strip and limit resume.
 * docs/agents/antigravity.md "Quota".
 */

/** No profile's usage is read more often than this, whatever asks. */
export const USAGE_FLOOR_MS = 5 * 60_000
/** A read this old is read again on the next tick. */
export const USAGE_STALE_MS = 15 * 60_000
const RUN_TIMEOUT_MS = 60_000
const OUT_MAX = 1024 * 1024

/** agy's windows as the shared ladder names them (aliax-core `tiersFor`: `5h`, `Weekly`). */
const WINDOWS: Record<string, { label: string; periodMs: number }> = {
  '5h': { label: '5h', periodMs: 5 * 3_600_000 },
  weekly: { label: 'Weekly', periodMs: 7 * 86_400_000 }
}

const SIGNED_OUT = /not (?:signed|logged) in|sign[- ]?in|log[- ]?in|Authentication required|UNAUTHENTICATED|\b401\b/i

export type AgyUsageRead = { windows: UsageWindow[] } | { signedOut: true } | null

interface Bucket {
  window?: unknown
  remaining_fraction?: unknown
  reset_time?: unknown
}

/**
 * A reset as agy writes it: an ISO time, or epoch seconds or milliseconds.
 * A group never used says 1970-01-01T00:00:00Z: that is no reset.
 */
function resetOf(value: unknown): number | undefined {
  const at = typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(at) && at > 0 ? at : undefined
}

interface Group {
  name?: unknown
  buckets?: Bucket[]
}

/**
 * `agy usage --json`'s output as windows: `5h` and `Weekly`, each the fullest
 * bucket of any group Docket offers (of two as full, the one with a reset), used = 100 × (1 − remaining_fraction).
 * While another lab's models stay hidden (`AGY_FOREIGN_MODELS_SHOWN`), agy's
 * "Claude and GPT models" group is not read: his own use of Claude in the
 * Antigravity IDE on the same Google account must not hold Gemini threads.
 * Signed out when no group came back and agy's words say so; null for anything else.
 */
export function parseAgyUsage(text: string, showForeign = AGY_FOREIGN_MODELS_SHOWN): AgyUsageRead {
  let groups: Group[] | undefined
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      const json = JSON.parse(text.slice(start, end + 1)) as { command?: { data?: { groups?: unknown } } }
      const g = json.command?.data?.groups
      if (Array.isArray(g)) groups = g as Group[]
    } catch {
      groups = undefined
    }
  }
  if (!groups) return SIGNED_OUT.test(text) ? { signedOut: true } : null
  const byLabel = new Map<string, UsageWindow>()
  for (const group of groups) {
    if (!showForeign && typeof group?.name === 'string' && isForeignModel('', group.name)) continue
    for (const b of Array.isArray(group?.buckets) ? group.buckets : []) {
      const kind = typeof b.window === 'string' ? WINDOWS[b.window] : undefined
      if (!kind || typeof b.remaining_fraction !== 'number' || !Number.isFinite(b.remaining_fraction)) continue
      const usedPercent = Math.round(Math.min(100, Math.max(0, 100 * (1 - b.remaining_fraction))) * 10) / 10
      const had = byLabel.get(kind.label)
      const resetsAt = resetOf(b.reset_time)
      if (had && (had.usedPercent > usedPercent || (had.usedPercent === usedPercent && (had.resetsAt !== undefined || resetsAt === undefined)))) continue
      byLabel.set(kind.label, { label: kind.label, usedPercent, periodMs: kind.periodMs, ...(resetsAt !== undefined ? { resetsAt } : {}) })
    }
  }
  return { windows: [...byLabel.values()] }
}

export interface AgyUsageDeps {
  /** This host's signed-up accounts, by profile slot. */
  slots: () => string[]
  /** Whether agy is installed here: with none, the tick reads nothing. */
  installed: () => Promise<boolean>
  /** agy's output for one profile, stdout then stderr. */
  run: (slot: string) => Promise<string>
  /** The read on file for a profile (its Aliax row), with any limit a thread charged since (`chargeAgyLimit`). */
  stored: (slot: string) => { at: number; windows: UsageWindow[] } | null
  record: (slot: string, windows: UsageWindow[], at: number) => void
  signedOut: (slot: string) => void
  /** A read landed: the Accounts snapshot is built again. */
  changed: () => void
  now?: () => number
}

/**
 * Reads the profiles' usage: on a five-minute tick, each profile whose read
 * is 15 minutes old or has a window that reset since; and once after a
 * sign-in. Never more often than `USAGE_FLOOR_MS` per profile, one run at a
 * time per profile.
 */
export class AgyUsage {
  private readonly tried = new Map<string, number>()
  private readonly running = new Map<string, Promise<boolean>>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: AgyUsageDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /** Whether the tick should read this profile: never read, read long ago, or a window reset since its read. */
  due(slot: string): boolean {
    const now = this.now()
    const read = this.deps.stored(slot)
    if (!read) return true
    if (now - read.at >= USAGE_STALE_MS) return true
    return read.windows.some((w) => w.resetsAt !== undefined && w.resetsAt > read.at && w.resetsAt <= now)
  }

  /** One profile read now, unless it was tried inside the floor. True when windows landed. */
  read(slot: string): Promise<boolean> {
    const running = this.running.get(slot)
    if (running) return running
    const now = this.now()
    const tried = this.tried.get(slot) ?? this.deps.stored(slot)?.at
    if (tried !== undefined && now - tried < USAGE_FLOOR_MS) return Promise.resolve(false)
    this.tried.set(slot, now)
    const run = this.readOnce(slot, now).finally(() => this.running.delete(slot))
    this.running.set(slot, run)
    return run
  }

  private async readOnce(slot: string, at: number): Promise<boolean> {
    let out: AgyUsageRead
    try {
      out = parseAgyUsage(await this.deps.run(slot))
    } catch (err) {
      console.error(`[antigravity] usage ${slot}: ${(err instanceof Error ? err.message : String(err)).split('\n', 1)[0]}`)
      return false
    }
    if (!out) {
      console.error(`[antigravity] usage ${slot}: agy's answer had no usage`)
      return false
    }
    if ('signedOut' in out) {
      this.deps.signedOut(slot)
      return false
    }
    this.deps.record(slot, out.windows, at)
    this.deps.changed()
    return true
  }

  /** Every profile that is due, one after another. */
  async tick(): Promise<void> {
    const due = this.deps.slots().filter((slot) => this.due(slot))
    if (!due.length || !(await this.deps.installed())) return
    for (const slot of due) await this.read(slot)
  }

  start(everyMs = USAGE_FLOOR_MS): void {
    if (this.timer) return
    void this.tick()
    this.timer = setInterval(() => void this.tick(), everyMs)
    this.timer.unref?.()
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

/** One `agy usage --json` in a profile, its output whole whatever the exit. */
async function runUsage(slot: string): Promise<string> {
  const binary = (await resolveAgyBinary()).path
  const { args, env } = agyUsageRun(profileDir(slot))
  return new Promise((resolve, reject) => {
    const child = spawnLowered('tool')(binary, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout?.on('data', (d: Buffer) => {
      if (out.length < OUT_MAX) out += d.toString('utf8')
    })
    child.stderr?.on('data', (d: Buffer) => {
      if (err.length < OUT_MAX) err += d.toString('utf8')
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), RUN_TIMEOUT_MS)
    child.once('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.once('close', () => {
      clearTimeout(timer)
      resolve(`${out}\n${err}`)
    })
  })
}

/** The Aliax row an Antigravity thread spends from: its routed account, else the first profile's, as the driver picks (drivers/antigravity.ts `antigravityProfile`). */
export function agyRowOf(account: string | null | undefined): string | null {
  if (account) return account
  const host = environmentId()
  const slot = profileSlots()[0]
  return host && slot ? antigravityRowName(slot, host) : null
}

/** A host's Antigravity rows as the Accounts snapshot lists profiles: no CLI holds one, so none is active. */
export function agyProfileViews(host: string | null): ProfileView[] {
  if (!host) return []
  return antigravityAccounts(host).map((p) => ({
    name: p.name,
    createdAt: p.createdAt,
    active: false,
    ...(p.email ? { email: p.email } : {}),
    ...(p.nickname ? { nickname: p.nickname } : {}),
    ...(p.color ? { color: p.color } : {})
  }))
}

const rowOf = (slot: string) => {
  const host = environmentId()
  return host ? antigravityAccounts(host).find((p) => p.accountId === slot) : undefined
}

/** The reader on this host's real agy and Aliax rows. */
export function antigravityUsage(deps: { signedOut: (slot: string) => void; changed: () => void }): AgyUsage {
  return new AgyUsage({
    slots: () => {
      const host = environmentId()
      return host ? antigravityAccounts(host).map((p) => p.accountId) : []
    },
    installed: () =>
      resolveAgyBinary().then(
        () => true,
        () => false
      ),
    run: runUsage,
    stored: (slot) => rowOf(slot)?.quota ?? null,
    record: (slot, windows, at) => {
      const host = environmentId()
      if (host) recordAntigravityQuota(antigravityRowName(slot, host), windows, at)
    },
    ...deps
  })
}

/**
 * A thread heard agy's limit for one window: that window of the row reads
 * full until `resetsAt`, ahead of the next read (accounts.ts `observeQuota`).
 * The row's windows are the offered group's alone (`parseAgyUsage`), and a
 * thread only runs models of that group, so its limit is that group's.
 */
export function chargeAgyLimit(name: string, window: '5h' | 'weekly', resetsAt: number | undefined, at = Date.now()): void {
  const kind = WINDOWS[window]
  const row = antigravityAccounts(environmentId() ?? undefined).find((p) => p.name === name)
  if (!kind || !row) return
  const windows = (row.quota?.windows ?? []).filter((w) => w.label !== kind.label)
  windows.push({ label: kind.label, usedPercent: 100, periodMs: kind.periodMs, ...(resetsAt ? { resetsAt } : {}) })
  recordAntigravityQuota(name, windows, row.quota?.at ?? at)
}

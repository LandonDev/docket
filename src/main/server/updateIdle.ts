import type { HostUpdateOutcome, UpdatesIdleState } from '@shared/contract-hostUpdate'
import type { DocketUpdate } from '@shared/hostFacts'
import { IdleClock, planHostUpdate, type IdleFacts, type SelfUpdateOutcome } from '../updateTrigger'

/**
 * Update without a click (plan one's D2, docs/agents/releases.md "Update when idle"): this computer's updater, driven
 * by its own idle moment and by another of his computers' word. The rules are updateTrigger.ts's; this keeps the quiet
 * clock on the host's 15 s tick, answers `host.update` and `host.restart`, and holds a one-time "at the next idle
 * moment" that another computer asked for. Platform-neutral: the updater behind `UpdaterPort` installs as its platform
 * does (Squirrel on a Mac, the installer on a PC, G4).
 */
export interface UpdaterPort {
  canApply(): boolean
  waiting(): 'release' | 'code' | null
  downloading(): boolean
  fact(): DocketUpdate | undefined
  /** Restart into what waits, nobody pressing. False when nothing does. */
  install(): boolean
  /** The feed's newer release, or null when this build is the newest. */
  newest(): Promise<string | null>
  /** Download that release now (a failed install's retry from nothing). */
  fetch(version: string): Promise<SelfUpdateOutcome>
  restart(): void
}

export interface UpdateIdleDeps {
  updater: UpdaterPort
  /** What runs here and whether he is at it with Docket in front, read at each tick. */
  activity: () => Omit<IdleFacts, 'waiting'>
  /** The setting "Update when idle", over its default for how this computer joined. */
  setting: () => boolean
  now?: () => number
  log?: (line: string) => void
  /** An install's start waits this long, so the answer that asked for it leaves the socket first. */
  answerMs?: number
}

export class UpdateIdle {
  private readonly clock = new IdleClock()
  /** Another computer asked for the next idle moment (`host.update {when: 'idle'}`); kept until it installs. */
  private once = false
  private readonly now: () => number
  private readonly log: (line: string) => void

  constructor(private readonly deps: UpdateIdleDeps) {
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? ((line) => console.log(`[update] ${line}`))
  }

  /** The host's 15 s tick: installs once the quiet clock says so. */
  tick(): void {
    const { updater } = this.deps
    if (!updater.canApply()) return
    const armed = this.once || this.deps.setting()
    const verdict = this.clock.observe({ ...this.deps.activity(), waiting: updater.waiting() }, armed, this.now())
    if (verdict !== 'install') return
    this.log(`idle for two minutes with ${updater.waiting()} waiting: installing`)
    this.once = false
    updater.install()
  }

  state(): UpdatesIdleState {
    return { offered: this.deps.updater.canApply(), on: this.deps.setting() }
  }

  /** `host.update`: now, or at the next idle moment; with nothing downloaded, the newest is fetched first. */
  async update(when: 'now' | 'idle'): Promise<HostUpdateOutcome> {
    const { updater } = this.deps
    const plan = planHostUpdate(when, { waiting: updater.waiting(), downloading: updater.downloading(), canApply: updater.canApply() })
    if (plan === 'unavailable') return 'unavailable'
    if (plan === 'install') {
      this.later(() => updater.install())
      return 'installing'
    }
    if (plan === 'idle') {
      this.once = true
      return 'idle'
    }
    const version = await updater.newest()
    if (!version) return 'current'
    if (when === 'idle') this.once = true
    void updater.fetch(version).then((outcome) => {
      this.log(`host.update ${when}: ${version} ${outcome}`)
      if (outcome === 'ready' && when === 'now') updater.install()
    })
    return 'fetching'
  }

  /** The version an update brings (Update all, fleet/converge.ts): what is on its way, else the feed's newer release;
   *  null when this build is the newest. */
  async target(): Promise<string | null> {
    const fact = this.deps.updater.fact()
    if (fact && fact.phase !== 'failed') return fact.version ?? 'the newest'
    return this.deps.updater.newest()
  }

  /** Why the last install or download failed, and of what; null when it did not. */
  failure(): { version?: string; why?: string } | null {
    const fact = this.deps.updater.fact()
    return fact?.phase === 'failed' ? { ...(fact.version ? { version: fact.version } : {}), ...(fact.why ? { why: fact.why } : {}) } : null
  }

  /** `host.restart`: Docket again, its threads resuming after the boot. */
  restart(): void {
    this.later(() => this.deps.updater.restart())
  }

  private later(fn: () => void): void {
    const timer = setTimeout(fn, this.deps.answerMs ?? 500)
    timer.unref?.()
  }
}

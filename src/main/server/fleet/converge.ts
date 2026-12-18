import type { AgentAppId } from '@shared/agentApps'
import type { DoctorReport } from '@shared/contract'
import type { FleetItem, FleetWants, FleetWhen, Hold, Want } from '@shared/fleetWant'
import type { WantReport } from './wants'

/**
 * Each computer brings itself to its want (shared/fleetWant.ts; docs/agents/releases.md "Update all"). It reads its
 * want from the box (on the box, from its own book) at link-up, on the box's `fleet.want`, when its updater moves and
 * every minute while one waits; acts; and reports how each item ended, which clears it there. Docket goes through plan
 * one's `host.update` on a Mac or PC and `host.deploy` on the box, and only once the box lets it go (`gated`); agent
 * apps through K2's update, which on Windows waits for the app's threads. A version held after it failed elsewhere is
 * left until he presses again. An ask is remembered across a restart, so an install that restarts Docket is judged by
 * what runs after it, and one that never takes is reported failed after `MAX_TRIES` boots.
 */

export const ASKED_SETTING = 'fleet.asked'
/** Boots a Docket ask may be made in before it counts as failed. */
export const MAX_TRIES = 3
/** How often it looks again while a want waits. */
export const LOOK_MS = 60_000

interface Store {
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
}

/** How this computer updates Docket. `wantId` names the press, so the box's deploy is judged by its own run. */
export interface DocketPort {
  /** The version an update would bring, null when this computer runs the newest. */
  target(wantId: string): Promise<string | null>
  /** Why the last install (of this press, on the box) failed, null when it did not. */
  failure(wantId: string): { version?: string; why?: string } | null
  /** Start it: now, or at the next idle moment. */
  start(when: FleetWhen, wantId: string): Promise<'started' | 'current' | 'unavailable'>
  /** Its words when it cannot. */
  unavailable?: string
}

/** K2's agent apps here. */
export interface AppsPort {
  /** Its Doctor row with the update facts (the newest version read). */
  row(id: AgentAppId): Promise<DoctorReport>
  update(id: AgentAppId, when: FleetWhen): Promise<DoctorReport>
}

export interface ConvergeDeps {
  environmentId: string
  store: Store
  /** The wants this computer may read, from the box; null while it is out of reach. */
  read(): Promise<FleetWants | null>
  report(r: WantReport): Promise<void>
  /** Null where Docket does not update itself here (a dev build): Docket's item is skipped. */
  docket: DocketPort | null
  apps: AppsPort
  /** This process's boot: an ask from an earlier boot is a try made. */
  boot: string
  log?: (line: string) => void
}

interface Asked {
  wantId: string
  version: string
  tries: number
  boot: string
}

const held = (holds: readonly Hold[], item: FleetItem, version: string | undefined): boolean => !!version && holds.some((h) => h.item === item && h.version === version)

export class Converge {
  private running: Promise<void> | null = null
  private again = false
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Agent apps whose update waits on their threads (Windows), by press: asked once, then watched. */
  private readonly waiting = new Set<string>()
  private stopped = false
  /** The last look saw a want of this computer's. */
  private wanted = false

  constructor(private readonly deps: ConvergeDeps) {}

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[fleet] ${l}`)))(line)
  }

  /** Look now; a look asked while one runs runs once more after it. */
  kick(): Promise<void> {
    if (this.stopped) return Promise.resolve()
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = (async () => {
      do {
        this.again = false
        await this.look().catch((err) => this.log(`look failed (${(err as Error).message})`))
      } while (this.again && !this.stopped)
    })().finally(() => {
      this.running = null
    })
    return this.running
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  /** Something here moved (its updater): look again only while a want waits. */
  nudge(): void {
    if (this.wanted) void this.kick()
  }

  /** The box's word that this computer's want moved. */
  onPeerPush(push: { push: string }): boolean {
    if (push.push !== 'fleet.want') return false
    void this.kick()
    return true
  }

  private later(): void {
    if (this.timer || this.stopped) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.kick()
    }, LOOK_MS)
    this.timer.unref?.()
  }

  private asked(): Asked | null {
    try {
      return JSON.parse(this.deps.store.getSetting(ASKED_SETTING) ?? 'null') as Asked | null
    } catch {
      return null
    }
  }

  private setAsked(a: Asked | null): void {
    this.deps.store.setSetting(ASKED_SETTING, a ? JSON.stringify(a) : null)
  }

  private async look(): Promise<void> {
    const answer = await this.deps.read()
    if (!answer) return
    const want = answer.wants[this.deps.environmentId]
    this.wanted = !!want
    if (!want) {
      this.setAsked(null)
      this.waiting.clear()
      return
    }
    const pending = [want.docket && !want.gated ? await this.docket(want, answer.holds) : !!want.docket, ...(await this.apps(want, answer.holds))]
    if (pending.some(Boolean)) this.later()
  }

  private async report(want: Want, item: FleetItem, outcome: WantReport['outcome'], extra: { version?: string; why?: string } = {}): Promise<void> {
    this.log(`${item} ${outcome}${extra.version ? ` ${extra.version}` : ''}${extra.why ? ` (${extra.why})` : ''}`)
    await this.deps.report({ wantId: want.id, item, outcome, ...extra })
  }

  /** Docket's item; true while it still waits. */
  private async docket(want: Want, holds: readonly Hold[]): Promise<boolean> {
    const port = this.deps.docket
    if (!port) {
      await this.report(want, 'docket', 'skipped', { why: 'This build cannot update itself' })
      return false
    }
    const asked = this.asked()?.wantId === want.id ? this.asked() : null
    if (asked) {
      const failed = port.failure(want.id)
      if (failed) {
        this.setAsked(null)
        await this.report(want, 'docket', 'failed', { version: failed.version ?? asked.version, ...(failed.why ? { why: failed.why } : {}) })
        return false
      }
    }
    const version = await port.target(want.id)
    if (!version) {
      this.setAsked(null)
      await this.report(want, 'docket', 'met')
      return false
    }
    if (held(holds, 'docket', version)) return true
    // Asked in this boot for the same version: it is on its way (a download, the idle moment, a deploy).
    if (asked && asked.boot === this.deps.boot && asked.version === version) return true
    if (asked && asked.version === version && asked.tries >= MAX_TRIES) {
      this.setAsked(null)
      await this.report(want, 'docket', 'failed', { version, why: 'It did not install' })
      return false
    }
    const started = await port.start(want.docket!.when, want.id)
    if (started === 'current') {
      this.setAsked(null)
      await this.report(want, 'docket', 'met')
      return false
    }
    if (started === 'unavailable') {
      this.setAsked(null)
      await this.report(want, 'docket', 'skipped', { why: port.unavailable ?? 'This build cannot update itself' })
      return false
    }
    this.setAsked({ wantId: want.id, version, tries: (asked?.version === version ? asked.tries : 0) + 1, boot: this.deps.boot })
    this.log(`docket: ${version} asked (${want.docket!.when})`)
    return true
  }

  /** Each agent app's item; true for each that still waits. */
  private async apps(want: Want, holds: readonly Hold[]): Promise<boolean[]> {
    const out: boolean[] = []
    const when: FleetWhen = want.docket?.when ?? 'idle'
    for (const id of want.apps ?? []) {
      const key = `${want.id}:${id}`
      const row = await this.deps.apps.row(id)
      const u = row.update
      if (!row.found || !row.version) {
        await this.report(want, id, 'skipped', { why: 'Not installed' })
        out.push(false)
        continue
      }
      if (!u?.behind) {
        this.waiting.delete(key)
        await this.report(want, id, 'met')
        out.push(false)
        continue
      }
      if (held(holds, id, u.newest)) {
        out.push(true)
        continue
      }
      if (this.waiting.has(key)) {
        out.push(true)
        continue
      }
      if (!u.canUpdate) {
        await this.report(want, id, 'skipped', { why: u.why ?? 'Updated by hand' })
        out.push(false)
        continue
      }
      const after = await this.deps.apps.update(id, when)
      // Judged on the app and its version: a found row's `error` may be a standing note (managed settings, the Codex
      // bridge), so it is the reason only for an app the update lost.
      if (!after.found) {
        await this.report(want, id, 'failed', { ...(u.newest ? { version: u.newest } : {}), why: after.error ?? 'It is gone after the update' })
        out.push(false)
      } else if (after.update?.waitingOn) {
        this.waiting.add(key)
        out.push(true)
      } else if (!after.update?.behind) {
        await this.report(want, id, 'met')
        out.push(false)
      } else {
        await this.report(want, id, 'failed', { ...(u.newest ? { version: u.newest } : {}), why: 'It is still behind' })
        out.push(false)
      }
    }
    return out
  }
}

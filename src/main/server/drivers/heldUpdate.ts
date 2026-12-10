import type { ProviderId } from '@shared/catalog'
import type { DoctorReport } from './binaries'

/**
 * The Windows rule for an agent app's update (plan-CX-KHTVYn5-u "One click, every machine: updates", K2): Windows
 * will not replace an .exe a process holds, so there an app updates once none of its threads is mid-turn. The
 * harnesses of its threads at rest and its warm pool are put down inside the install gate first (they boot again on
 * the next message, after the gate opens). "Now" pauses the threads that are mid-turn, updates, and resumes them.
 * Elsewhere a running thread keeps the binary it started with, and the update runs at once.
 */

export interface HeldDeps {
  platform: NodeJS.Platform
  /** The threads with a live harness of the provider that cannot be put down now (mid-turn, or something due). */
  busy: (provider: ProviderId) => string[]
  /** Put down the provider's harnesses at rest, `paused` ones too, and its warm pool. */
  release: (provider: ProviderId, paused: readonly string[]) => void
  pause: (ids: readonly string[]) => Promise<void>
  resume: (ids: readonly string[]) => Promise<void>
  /** binaries.ts `updateProvider`, `before` run inside its install gate. */
  update: (provider: ProviderId, before: () => void | Promise<void>) => Promise<DoctorReport>
  /** The provider's Doctor row as it stands. */
  row: (provider: ProviderId) => Promise<DoctorReport>
  log?: (line: string) => void
  /** How often a waiting update looks again. */
  everyMs?: number
}

export class HeldUpdates {
  private readonly waiting = new Map<ProviderId, ReturnType<typeof setInterval>>()

  constructor(private readonly deps: HeldDeps) {}

  /**
   * His press: off Windows, or with none of its threads mid-turn, the update runs now. On Windows `idle` answers at
   * once with the row's `update.waitingOn` and runs the update when the last of those threads is done; `now` pauses
   * them, updates and resumes them, the update's failure included.
   */
  async update(provider: ProviderId, when: 'idle' | 'now' = 'idle'): Promise<DoctorReport> {
    const { deps } = this
    if (deps.platform !== 'win32') return deps.update(provider, () => {})
    if (when === 'now') {
      this.forget(provider)
      const held = deps.busy(provider)
      await deps.pause(held)
      try {
        return await deps.update(provider, () => deps.release(provider, held))
      } finally {
        await deps.resume(held)
      }
    }
    if (deps.busy(provider).length === 0) return deps.update(provider, () => deps.release(provider, []))
    if (!this.waiting.has(provider)) {
      const timer = setInterval(() => {
        if (deps.busy(provider).length > 0) return
        this.forget(provider)
        deps.update(provider, () => deps.release(provider, [])).catch((err: unknown) => (deps.log ?? console.log)(`[held-update] ${provider}: ${(err as Error).message}`))
      }, deps.everyMs ?? 10_000)
      timer.unref?.()
      this.waiting.set(provider, timer)
    }
    return this.withWaiting(provider, await deps.row(provider))
  }

  /** The row with the threads a waiting update waits on, while one does. */
  withWaiting(provider: string, row: DoctorReport): DoctorReport {
    if (!this.waiting.has(provider as ProviderId) || !row.update) return row
    return { ...row, update: { ...row.update, waitingOn: this.deps.busy(provider as ProviderId).length } }
  }

  private forget(provider: ProviderId): void {
    clearInterval(this.waiting.get(provider))
    this.waiting.delete(provider)
  }

  close(): void {
    for (const provider of [...this.waiting.keys()]) this.forget(provider)
  }
}

import type { DeviceBinding, DevicesPush } from '@shared/contract-devices'
import { readRun, SetupRunSchema, type SetupRun } from '@shared/setupRun'

/**
 * The box's setup records (plan two, "One-stop setup"; docs/agents/pc-setup.md "One checklist"): one a computer,
 * `setup.run.<envId>`, the checklist the computer being set up writes and the giver's page of it reads, so it stands
 * while either is away and across a restart of any of the three.
 *
 * - **Its own id only.** `devices.run` put writes the record of the env id the calling socket proved
 *   (binding.ts `provedEnv`), never one it names, and only while that computer's binding is live.
 * - **Left and picked up from either side.** `devices.run` leave sets or clears `leftAt`: the computer for its own
 *   id, the giver for any. A put never moves it, so the computer's next write keeps his choice, and its answer
 *   tells the computer what the box holds.
 * - **Remove drops it** at once (`drop`, from devices.remove and the binding's retire).
 *
 * Each write tells the giver's sockets (`device-setup-run`), whose windows read it again.
 */

export const runKey = (envId: string): string => `setup.run.${envId}`

export interface SetupRunsDeps {
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  bindings: { get(envId: string): Pick<DeviceBinding, 'state'> | null; list(): Pick<DeviceBinding, 'envId'>[] }
  toGiver: (push: DevicesPush) => void
  now?: () => number
}

const live = (b: Pick<DeviceBinding, 'state'> | null): boolean => b?.state === 'active' || b?.state === 'stopped'

export class SetupRuns {
  constructor(private readonly deps: SetupRunsDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  get(envId: string): SetupRun | null {
    const raw = this.deps.store.getSetting(runKey(envId))
    if (!raw) return null
    try {
      return readRun(JSON.parse(raw))
    } catch {
      return null
    }
  }

  /** Every live computer's record, for the giver's pages. */
  list(): SetupRun[] {
    return this.deps.bindings.list().flatMap((b) => {
      const run = live(this.deps.bindings.get(b.envId)) ? this.get(b.envId) : null
      return run ? [run] : []
    })
  }

  private save(run: SetupRun): void {
    this.deps.store.setSetting(runKey(run.envId), JSON.stringify(run))
    this.deps.toGiver({ push: 'device-setup-run', envId: run.envId })
  }

  /** devices.run put: `caller` is the env id its socket proved; the record must be its own. */
  put(caller: string | null, raw: unknown): { ok: true; leftAt: number | null } {
    if (!caller) throw new Error("forbidden: devices.run put is a computer's proved socket's")
    const parsed = SetupRunSchema.safeParse(raw)
    if (!parsed.success) throw new Error('refused: the setup record does not read')
    const run = parsed.data as SetupRun
    if (run.envId !== caller) throw new Error(`forbidden: this socket speaks for ${caller}, not ${run.envId}`)
    if (!live(this.deps.bindings.get(caller))) throw new Error(`refused: ${caller} is not bound here`)
    const was = this.get(caller)
    // His leave stands whoever wrote last; the start is the first write's.
    const leftAt = was?.leftAt ?? null
    this.save({ ...run, startedAt: was?.startedAt ?? run.startedAt, leftAt })
    // The computer hears his leave from the giver in the answer.
    return { ok: true, leftAt }
  }

  /**
   * devices.run leave: `caller` is the proved env id of a computer's socket (its own record only), or null for the
   * giver's key, which may leave or pick up any.
   */
  leave(caller: string | null, envId: string, left: boolean): { run: SetupRun | null } {
    if (caller !== null && caller !== envId) throw new Error(`forbidden: this socket speaks for ${caller}, not ${envId}`)
    const was = this.get(envId)
    if (!was) return { run: null }
    const run = { ...was, leftAt: left ? this.now() : null }
    this.save(run)
    return { run }
  }

  /** Remove: the record goes with the computer. */
  drop(envId: string): void {
    if (this.deps.store.getSetting(runKey(envId)) === null) return
    this.deps.store.setSetting(runKey(envId), null)
    this.deps.toGiver({ push: 'device-setup-run', envId })
  }
}

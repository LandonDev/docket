import type { VmFacts } from '@shared/readiness'
import type { WinvmState } from '@shared/contract-work-winvm'

/**
 * What the box's Ready for work reads of its Windows VM (shared/readiness.ts `vmRows`), kept to the VM's Work rules:
 * nothing here wakes it, takes its lease or starts its helper. Null while Work is off (no keeper).
 */
export interface VmReadSource {
  keeper(): { state(): WinvmState; doorUp(): boolean | null; points(): { at: number }[] } | null
  helper(): { answers(): Promise<boolean | null> }
}

export async function vmReadyFacts(src: VmReadSource): Promise<VmFacts | null> {
  const keeper = src.keeper()
  if (!keeper) return null
  const state = keeper.state()
  if (state.cannot) return { state, door: null, helper: null, points: [] }
  return {
    state,
    door: keeper.doorUp(),
    helper: await src
      .helper()
      .answers()
      .catch(() => null),
    points: state.state === 'none' ? [] : keeper.points().map((p) => p.at)
  }
}

/** The running pillar's keeper and helper door (index.ts). */
export async function liveVmFacts(): Promise<VmFacts | null> {
  const { winvmKeeper, vmHelper } = await import('./index')
  return vmReadyFacts({ keeper: winvmKeeper, helper: vmHelper })
}

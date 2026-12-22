import type { LifeosStateName } from '@shared/contract-work-lifeos'

/** His words for a real sign-out: nothing brings LifeOS back but a sign-in. */
export const JOB_SIGN_IN = 'Sign in to LifeOS on this computer to run this job.'

/**
 * A thread that carries a job cannot ask the job's home yet, so it cannot start. Not a refusal: once `line`, what it
 * waits for, is over, the same ask goes through. A link that was removed or a job of another account is another error,
 * and holds nothing.
 */
export class JobNotReady extends Error {
  constructor(
    message: string,
    /** What a waiting thread's row says. */
    readonly line = message,
    readonly signedOut = false
  ) {
    super(message)
    this.name = 'JobNotReady'
  }
}

/** The states only he ends. Every other one (connecting, unreachable, not started yet) ends by itself: a boot is not a sign-out. */
const HIS: readonly LifeosStateName[] = ['signed-out', 'pairing', 'refused']

/** What LifeOS keeps a job waiting for, null once it is connected. No state to read is taken as signed out. */
export function lifeosWait(lifeos: { connected(): boolean; state?(): LifeosStateName }): JobNotReady | null {
  if (lifeos.connected()) return null
  const state = lifeos.state?.() ?? 'signed-out'
  return HIS.includes(state) ? new JobNotReady(JOB_SIGN_IN, JOB_SIGN_IN, true) : new JobNotReady('LifeOS is not connected on this computer yet.', 'Waiting for LifeOS')
}

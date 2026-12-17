import { PUBLISH_OFFER, type PublishRun, type PublishStartArgs } from '@shared/contract-publish'
import { ANY_MAC, type MacChoice } from './macChoice'
import { PeerCalls, PeerOfflineError } from './peerCalls'

export interface PeerPublishDeps {
  environmentId: string
  calls: PeerCalls
  macPeerOf: (sessionId: string) => string | null
  /** What `mac` means here (macChoice.ts); unset, every registered host is a Mac. */
  macs?: MacChoice
  offlineMac?: (own: string | null) => string | null
}

/** The box half: one publish call carries the Mac job's output and final status. */
export class PeerPublish {
  constructor(private readonly deps: PeerPublishDeps) {}

  /** The Mac a thread's publish runs on: the one releases run on, else its own Mac, else the giver's (macChoice.ts `release`). */
  resolveMac(sessionId: string): string {
    const macs = this.deps.macs ?? ANY_MAC
    const { calls } = this.deps
    const online = calls.registeredIds(PUBLISH_OFFER)
    const own = this.deps.macPeerOf(sessionId)
    const mac = macs.release(online, own)
    if (mac) return mac

    const offline = this.deps.offlineMac?.(own)
    const reasons = offline ? [`${offline} is not linked`] : []
    for (const id of online.filter(macs.isMac)) {
      const name = calls.info(id)?.name ?? calls.nameOf(id) ?? id
      reasons.push(`${name} has no checkout to publish from`)
    }
    if (!reasons.length) throw new Error('No linked Mac can publish (no Mac paired).')
    throw new Error(`No linked Mac can publish. ${reasons.join('. ')}.`)
  }

  start(
    sessionId: string,
    args: PublishStartArgs,
    onLine: (line: string) => void
  ): { done: Promise<PublishRun>; stop: () => Promise<void> } {
    const envId = this.resolveMac(sessionId)
    const caller = { environmentId: this.deps.environmentId, sessionId }
    const callId = PeerCalls.newCallId()
    let partial = ''
    const done = this.deps.calls
      .call<PublishRun>(envId, 'publish.start', { caller, args }, 90 * 60_000, {
        callId,
        onProgress: ({ chunk }) => {
          const lines = (partial + chunk).split('\n')
          partial = lines.pop() ?? ''
          for (const line of lines) onLine(line.replace(/\r$/, ''))
        }
      })
      .catch((err: unknown) => {
        if (err instanceof PeerOfflineError)
          throw new Error('the Mac went offline during the publish')
        throw err
      })
      .finally(() => {
        if (partial) onLine(partial.replace(/\r$/, ''))
      })
    return {
      done,
      stop: async () => {
        try {
          await this.deps.calls.call(envId, 'publish.stop', { caller, args: {} }, 30_000)
        } finally {
          this.deps.calls.cancel(callId, 'stopped')
        }
      }
    }
  }
}

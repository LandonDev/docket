import { MacCannotSign, MacWentOffline, PUBLISH_DEADLINE_MS, PUBLISH_LEAVES_WINDOWS_OFFER, PUBLISH_OFFER, PublishWaits, readNoSigningIdentity, type PublishRun, type PublishStartArgs } from '@shared/contract-publish'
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

  /** The Mac a thread's publish runs on: the one releases run on, else its own Mac, else the giver's, among those
   *  that can publish (macChoice.ts `release`). With none linked that can, it throws `PublishWaits` naming the Mac
   *  the step waits for and why (the batch's step waits and looks again when a computer links); with no Mac known
   *  at all, a plain error. */
  resolveMac(sessionId: string): string {
    const macs = this.deps.macs ?? ANY_MAC
    const { calls } = this.deps
    const online = calls.registeredIds(PUBLISH_OFFER)
    const own = this.deps.macPeerOf(sessionId)
    const mac = macs.release(online, own)
    if (mac) return mac

    const offline = this.deps.offlineMac?.(own)
    if (offline) return waitFor(offline, 'it is not linked')
    const linked = online.filter(macs.isMac)
    const nameOf = (id: string): string => calls.info(id)?.name ?? calls.nameOf(id) ?? id
    const unable = linked.map((id) => {
      const info = calls.info(id)
      return `${nameOf(id)} has ${info?.hasReleaseCheckout === false ? 'no checkout to publish from' : 'no signing identity'}`
    })
    if (unable.length) return waitFor('a Mac that can publish', unable.join('; '))
    throw new Error('No linked Mac can publish (no Mac paired).')
  }

  /** Told when a computer registers on a link: a publish waiting for its Mac looks again at once. */
  onMacs(listener: () => void): () => void {
    return this.deps.calls.onRegister(() => listener())
  }

  /** Whether that Mac can be told to leave the Windows files to this host (`leaveWindows`). */
  leavesWindows(mac: string): boolean {
    return this.deps.calls.offersOf(mac)?.has(PUBLISH_LEAVES_WINDOWS_OFFER) ?? false
  }

  start(
    sessionId: string,
    args: PublishStartArgs,
    onLine: (line: string) => void,
    /** the Mac `resolveMac` chose for this run: asked, and no other */
    mac?: string
  ): { done: Promise<PublishRun>; stop: () => Promise<void> } {
    const envId = mac ?? this.resolveMac(sessionId)
    const caller = { environmentId: this.deps.environmentId, sessionId }
    const callId = PeerCalls.newCallId()
    let partial = ''
    const done = this.deps.calls
      .call<PublishRun>(envId, 'publish.start', { caller, args }, PUBLISH_DEADLINE_MS, {
        callId,
        onProgress: ({ chunk }) => {
          const lines = (partial + chunk).split('\n')
          partial = lines.pop() ?? ''
          for (const line of lines) onLine(line.replace(/\r$/, ''))
        }
      })
      .catch((err: unknown) => {
        if (err instanceof PeerOfflineError) throw new MacWentOffline()
        // Asked of its Keychain at the publish, the Mac has no signing identity: it said otherwise when it linked.
        // It is not chosen again until it registers with another answer; the step picks again or waits.
        const why = err instanceof Error ? err.message : String(err)
        if (readNoSigningIdentity(why)) {
          this.deps.calls.cannotSign(envId)
          throw new MacCannotSign(envId, why)
        }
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

const waitFor = (mac: string, why: string): never => {
  throw new PublishWaits(mac, why)
}

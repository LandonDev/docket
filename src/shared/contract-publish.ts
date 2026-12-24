import { z } from 'zod'
import { CrossHostCallerSchema } from './contract-crosshost'

/** How long a Mac's publish may run: the peer call's timeout and the Mac's own deadline (macPublish.ts), and how long a
 *  publish step follows the feed after its Mac dropped off the link mid-run (batch.ts). */
export const PUBLISH_DEADLINE_MS = 90 * 60_000

/** A Mac that can publish a release already cut on the box. */
export const PUBLISH_OFFER = 'publish'
/** That Mac takes `leaveWindows`. One from before it would build the Windows files all the same, so it is never told to
 *  leave them, and the box does not build them beside it. */
export const PUBLISH_LEAVES_WINDOWS_OFFER = 'publish-leaves-windows'
export const PUBLISH_PEER_METHODS = ['publish.start', 'publish.stop'] as const
export type PublishPeerMethod = (typeof PUBLISH_PEER_METHODS)[number]
export const isPublishPeerMethod = (method: string): method is PublishPeerMethod =>
  (PUBLISH_PEER_METHODS as readonly string[]).includes(method)

export const PublishCallerSchema = CrossHostCallerSchema.pick({
  environmentId: true,
  sessionId: true
})
export const PublishStartArgsSchema = z.object({
  sha: z.string().regex(/^[a-fA-F0-9]{40}$/),
  branch: z.string().min(1).max(200),
  version: z.string().regex(/^1\.0\.\d+$/),
  notes: z.string(),
  /** The caller builds and uploads this release's Windows files itself: the Mac leaves them out. */
  leaveWindows: z.literal(true).optional(),
  /** The caller can build the zip from its changed blocks (server/publishRelay.ts). An older Mac drops the word and sends it whole. */
  relay: z.literal(true).optional()
})
export const PublishStartParamsSchema = z.object({
  caller: PublishCallerSchema,
  args: PublishStartArgsSchema
})
export const PublishStopParamsSchema = z.object({
  caller: PublishCallerSchema,
  args: z.object({}).strict()
})
export type PublishStartArgs = z.infer<typeof PublishStartArgsSchema>
export type PublishCallParams =
  z.infer<typeof PublishStartParamsSchema> | z.infer<typeof PublishStopParamsSchema>

export interface PublishRun {
  ok: boolean
  exit: number | null
  version: string | null
  text: string
}

/**
 * No Mac that can publish is reachable now (remote/peerPublish.ts `resolveMac`): the publish step waits for `mac`
 * and starts by itself when it is linked again (batch.ts), instead of failing or falling to a Mac that cannot sign.
 * `why` is the reason in a few words: "it is not linked", "it has no signing identity".
 */
export class PublishWaits extends Error {
  constructor(
    readonly mac: string,
    readonly why: string
  ) {
    super(`waiting for ${mac}: ${why}`)
    this.name = 'PublishWaits'
  }
}

/**
 * The Mac that was asked answered that its Keychain holds no signing identity: what it said when it linked was stale.
 * Nothing was built there. The box has noted it (peerCalls.ts `cannotSign`), so the step chooses again: another Mac
 * that can publish, or a wait for one (batch.ts).
 */
export class MacCannotSign extends Error {
  constructor(readonly mac: string, why: string) {
    super(why)
    this.name = 'MacCannotSign'
  }
}

/** The Mac dropped off the link while its publish ran: the release may be out all the same, so the feed is read. */
export class MacWentOffline extends Error {
  constructor() {
    super('the Mac went offline during the publish')
    this.name = 'MacWentOffline'
  }
}

/** A Mac's refusal while it already runs a publish, naming that publish's version when it knows it: the batch's step
 *  follows the feed when it is its own version, and asks again (or stands down for a later one) when it is not. */
export const alreadyRunning = (version: string | null | undefined): string =>
  version ? `a publish of v${version.replace(/^v/, '')} is already running` : 'a publish is already running'

/** The refusal above, read: whether it is one, and the version it names (null when it names none). */
export function readAlreadyRunning(text: string): { version: string | null } | null {
  const m = /a publish (?:of v(1\.0\.\d+) )?is already running/.exec(text)
  return m ? { version: m[1] ?? null } : null
}

/** A Mac's refusal when its Keychain holds no signing identity at the moment a publish is asked of it. */
export const noSigningIdentity = (host: string): string =>
  `On ${host}, the Keychain holds no Developer ID Application identity (security find-identity -v -p codesigning): this Mac cannot sign a release.`

/** The refusal above, read on the box. */
export const readNoSigningIdentity = (text: string): boolean => /the Keychain holds no Developer ID Application identity/.test(text)

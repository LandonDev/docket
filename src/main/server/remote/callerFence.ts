import type { ClientRequest } from '@shared/contract'
import type { Principal } from '@shared/capabilities'
import { fenceDenied, fenceRequest, requestBases } from './fence'
import { OWNER_READ_METHODS, OWNER_WIDE_METHODS, ownerReader } from './ownerReads'

/** What the listener's path fence knows of this host (server/index.ts `fenceCaller`). */
export interface CallerFence {
  /** what a remote key may name by path (the managed roots and the kept Word documents) */
  roots: readonly string[]
  /** the attachment directories, for a turn's files alone */
  attachmentRoots: readonly string[]
  /** directories no remote request names, inside a root or not (the computer history) */
  denied: readonly string[]
  /** this host's own id (`ctx.host`) */
  self: string
  /** a real path his own desktop may not read even so (remote/ownerReads.ts `ownerSecret`) */
  secret: (real: string) => boolean
  /** a folder that holds a key or sign-in folder or the app's data (remote/ownerReads.ts `ownerHolds`) */
  holds?: (real: string) => boolean
  projectCwd: (projectId: string) => string | undefined
}

const OWNER_METHODS: ReadonlySet<string> = new Set([...OWNER_READ_METHODS, ...OWNER_WIDE_METHODS])

/**
 * The path fence exactly as the listener runs it for one request (remote/fence.ts, docs/agents/remote-access.md "The
 * path fence"): nothing for this machine's own socket; for a remote key, the roots, his own desktop's wider reads
 * (`ownerReader`), then the denied directories through every file method. Throws `FenceError`.
 */
export function fenceCaller(req: ClientRequest, principal: Principal, f: CallerFence): void {
  if (principal.kind === 'local') return
  const owner = ownerReader(principal) ? { methods: OWNER_METHODS, plain: OWNER_WIDE_METHODS, secret: f.secret, ...(f.holds ? { holds: f.holds } : {}) } : undefined
  fenceRequest(req, f.roots, f.attachmentRoots, f.denied, f.self, owner)
  fenceDenied(req, requestBases(req, f.projectCwd), f.denied)
}

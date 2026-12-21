/**
 * The launch mirror's wire between renderer and main process (preload
 * `launch-mirror:read` / `launch-mirror:write`; the store is
 * src/main/server/launchMirror.ts). Summaries only, never transcript rows.
 */

/** The launch mirror's per-host cap and archived retention window, shared by
 *  renderer and main so the renderer never ships rows the host will prune. */
export const MIRROR_MAX_SESSIONS = 2_000
export const MIRROR_ARCHIVED_KEEP_MS = 30 * 24 * 60 * 60_000

/** The renderer's summary of one thread: a SessionMeta without its
 *  transient fields. The main process reads only these three keys. */
export type MirrorSummary = { id: string; archived: boolean; updatedAt: number } & Record<string, unknown>

/** Where a host's list stood when the mirror was written: what
 *  `session.changes` resumes from (src/main/server/listChanges.ts). */
export type MirrorCursor = { seq: number; generation: string }

export type MirrorHost = {
  environmentId: string
  cursor: MirrorCursor | null
  workspaces: unknown[]
  projects: unknown[]
  sessions: MirrorSummary[]
  writtenAt: number
}

/** One coalesced write from the renderer. `full` means the upserts are the
 *  host's whole list: every other summary of that host leaves. A field left
 *  out is left alone. */
export type MirrorWrite = {
  environmentId: string
  /** A far computer's environment, written with its first list so the next launch paints it before the box answers. */
  environment?: MirrorEnvironment
  full?: boolean
  upserts?: MirrorSummary[]
  removed?: string[]
  cursor?: MirrorCursor | null
  workspaces?: unknown[]
  projects?: unknown[]
}

/** A saved remote host as the renderer's registry needs it at boot. */
export type MirrorEnvironment = {
  id: string
  name: string
  routes: { url: string; kind: 'loopback' | 'lan' | 'tunnel' }[]
  keyId?: string
  /** The host's platform from its last hello, for the host glyph. */
  platform?: string
  /** Another of his computers reached through this saved host (the box): its lanes ride that host's routes and key
   *  (src/renderer/src/lib/farHosts.ts). The renderer names it in a write; the boot read lists it while that host is saved. */
  via?: string
}

/** The boot answer: the hosts to register and what each one last showed. */
export type LaunchMirrorSnapshot = {
  environments: MirrorEnvironment[]
  hosts: MirrorHost[]
}

/** Decode a launch-mirror write arriving over IPC (either raw object or JSON string). */
export function parseMirrorWrite(raw: unknown): MirrorWrite | null {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  if (!value || typeof value !== 'object' || typeof (value as { environmentId?: unknown }).environmentId !== 'string') return null
  return value as MirrorWrite
}

/** A far computer's environment as a write carries it, or null when it is not one: its own id, a `via`, routes. */
export function farEnvironmentOf(value: unknown, environmentId: string): MirrorEnvironment | null {
  const e = value as Partial<MirrorEnvironment> | null | undefined
  if (!e || e.id !== environmentId || typeof e.via !== 'string' || !e.via || typeof e.name !== 'string' || !Array.isArray(e.routes)) return null
  const routes = e.routes.filter((r) => typeof r?.url === 'string' && (r.kind === 'loopback' || r.kind === 'lan' || r.kind === 'tunnel')).map((r) => ({ url: r.url, kind: r.kind }))
  if (routes.length === 0) return null
  return {
    id: e.id,
    name: e.name,
    routes,
    via: e.via,
    ...(typeof e.keyId === 'string' ? { keyId: e.keyId } : {}),
    ...(typeof e.platform === 'string' && e.platform ? { platform: e.platform } : {})
  }
}

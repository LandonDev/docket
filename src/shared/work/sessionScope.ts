/**
 * Zero-dependency session scope and project-thread predicates shared by both
 * main and One Docket first-paint code (re-exported by `src/shared/work/ids.ts`).
 */

export type SessionScope = 'code' | 'work'

/** A row from before the column, or one a code path wrote, reads as code. */
export const sessionScopeOf = (session: { scope?: SessionScope | null }): SessionScope => (session.scope === 'work' ? 'work' : 'code')

// A project thread stays a marked code thread even on a host that predates projectSector.
export const projectThread = (session: { linkFrom?: { by: string; projectSector?: string } | null }): boolean =>
  session.linkFrom?.by === 'thread' && session.linkFrom.projectSector !== undefined

/** A delegated Work thread keeps its own scope. The flag only withholds automatic release. */
export const projectPressRequired = (session: { openedRepo?: unknown; projectPress?: true; linkFrom?: { by: string; projectSector?: string; projectPress?: true } | null }): boolean =>
  !!session.openedRepo || !!session.projectPress || projectThread(session) || session.linkFrom?.projectPress === true

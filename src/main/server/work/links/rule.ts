import type { WorkspaceLink } from '@shared/contract-work-links'

/**
 * The one rule every check across a link asks (docs/agents/workspace-links.md).
 * Pure: it reads the rows the host doing the act holds, its own and its
 * copies, and loads nothing.
 */

/** A workspace as a link names it: the host it lives on, its id there and its cross-host link id. */
export interface LinkSide {
  host: string
  workspaceId: string
  linkId?: string | null
}

/** Whether a row's code side is this workspace: the same row on the same host, or the same workspace linked across hosts. */
export const codeSideIs = (row: WorkspaceLink, code: LinkSide): boolean =>
  (row.codeHost === code.host && row.codeWorkspaceId === code.workspaceId) || (!!row.codeLinkId && row.codeLinkId === code.linkId)

const workSideIs = (row: WorkspaceLink, work: LinkSide): boolean => row.workHost === work.host && row.workWorkspaceId === work.workspaceId

/** Whether a row joins the two workspaces, whichever order they come in. */
export function linked(rows: readonly WorkspaceLink[], a: LinkSide, b: LinkSide): boolean {
  return rows.some((row) => (workSideIs(row, a) && codeSideIs(row, b)) || (workSideIs(row, b) && codeSideIs(row, a)))
}

/** The links of one code workspace. */
export const linksOfCode = (rows: readonly WorkspaceLink[], code: LinkSide): WorkspaceLink[] => rows.filter((row) => codeSideIs(row, code))

/** The links of one Work workspace. */
export const linksOfWork = (rows: readonly WorkspaceLink[], work: LinkSide): WorkspaceLink[] => rows.filter((row) => workSideIs(row, work))

/** A linked code workspace's sectors: its jobs' sectors, once each, sorted. Empty: it has no link with a sector. */
export function linkedSectors(rows: readonly WorkspaceLink[], code: LinkSide): string[] {
  return [...new Set(linksOfCode(rows, code).flatMap((row) => (row.workSector ? [row.workSector] : [])))].sort()
}

/**
 * The sectors a workspace's LifeOS key holds (lifeos/ctx.ts `wanted`): a code workspace with a link takes its
 * jobs' sectors and none of its own; any other its own sector, or none.
 */
export function keySectorsOf(workspace: { id: string; linkId?: string | null; sector?: string | null; work: boolean }, rows: readonly WorkspaceLink[], host: string): string[] {
  const side = { host, workspaceId: workspace.id, linkId: workspace.linkId ?? null }
  if (!workspace.work && linksOfCode(rows, side).length) return linkedSectors(rows, side)
  return workspace.sector ? [workspace.sector] : []
}

/** Two rows that name one pair: a code workspace linked across hosts is one. */
export const samePair = (a: WorkspaceLink, b: WorkspaceLink): boolean =>
  a.workHost === b.workHost && a.workWorkspaceId === b.workWorkspaceId && codeSideIs(a, { host: b.codeHost, workspaceId: b.codeWorkspaceId, linkId: b.codeLinkId })

// ── the words a model or a screen reads ──

export const ONLY_HE_LINKS = 'refused: only he links workspaces.'
export const notLinkedWords = (code: string, job: string): string => `refused: ${code} is not linked to ${job}; he links them in the job's settings.`
export const linksLiveElsewhere = (job: string, host: string, offline: boolean): string =>
  offline ? `refused: links of ${job} live on ${host}; it is offline` : `refused: links of ${job} live on ${host}; link them there`
export const SECTOR_FROM_LINKS = 'refused: its job comes from its links'
/** The other host keeps the link and could not be asked: say so, never that he must link them. */
export const unaskedWords = (code: string, job: string, host: string): string =>
  `refused: ${host} keeps the links of ${job} and could not be asked whether ${code} is linked to it; nothing was started. Retry in a moment.`

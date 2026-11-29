import type { WorkspaceLink } from "@shared/contract-work-links";

/**
 * What the settings rows and the picker show of workspace links (docs/agents/workspace-links.md "Where he makes
 * it"), from the rows a host answered. Pure: hosts are named by their host ids, the window's link ids are the
 * caller's to turn into them (`hostIdOfLink`).
 */

/** A workspace as the window names it, with its host id. */
export type LinkPlace = { host: string; workspaceId: string; linkId?: string | null; name: string };

const isCode = (row: WorkspaceLink, code: Omit<LinkPlace, "name">): boolean =>
  (row.codeHost === code.host && row.codeWorkspaceId === code.workspaceId) || (!!row.codeLinkId && row.codeLinkId === code.linkId);

/** A job's linked code workspaces, in the order they were linked. */
export function codeOfJob(rows: readonly WorkspaceLink[], job: Omit<LinkPlace, "name">): WorkspaceLink[] {
  return rows.filter((r) => r.workHost === job.host && r.workWorkspaceId === job.workspaceId).sort((a, b) => a.madeAt - b.madeAt);
}

/** A code workspace's jobs, once each, in the order they were linked. */
export function jobsOfCode(rows: readonly WorkspaceLink[], code: Omit<LinkPlace, "name">): WorkspaceLink[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => isCode(r, code))
    .sort((a, b) => a.madeAt - b.madeAt)
    .filter((r) => {
      const key = `${r.workHost}\0${r.workWorkspaceId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** The code workspaces the picker offers a job: every one not linked to it yet (a workspace linked across hosts is one). */
export function codeToOffer<P extends LinkPlace>(candidates: readonly P[], linked: readonly WorkspaceLink[]): P[] {
  return candidates.filter((c) => !linked.some((r) => isCode(r, c)));
}

/** The jobs the picker offers a code workspace: every one not linked to it yet. */
export function jobsToOffer<P extends LinkPlace>(candidates: readonly P[], linked: readonly WorkspaceLink[]): P[] {
  return candidates.filter((c) => !linked.some((r) => r.workHost === c.host && r.workWorkspaceId === c.workspaceId));
}

/** The picker's rows matching what he typed, by name. */
export function matching<P extends LinkPlace>(rows: readonly P[], query: string): P[] {
  const words = query.trim().toLowerCase();
  return words ? rows.filter((r) => r.name.toLowerCase().includes(words)) : [...rows];
}

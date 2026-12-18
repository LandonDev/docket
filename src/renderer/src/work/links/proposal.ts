import type { LinksAnswer } from "@shared/contract-work-links";
import type { WorkspaceMeta } from "@shared/domain";
import type { LinkProposal, ProposedLink } from "@shared/linkProposal";
import { hostRequest } from "../../surfaces/settings/parts/hostRpc";
import { linkIdOfHost } from "../shell/actions";
import { jobsOfCode } from "./model";
import { setWorkspaceLink } from "./useLinks";

export type Result = { state: "ready" | "already" | "linked" | "removed" | "unavailable"; grant?: string; reason?: string };

function resultOf(row: ProposedLink, index: number, answer: LinksAnswer): Result {
  const grant = answer.receipts?.find(r => r.index === index)?.grant;
  const link = jobsOfCode(answer.links, row.repo).find(l => l.workHost === row.job.host && l.workWorkspaceId === row.job.workspaceId);
  if (grant && grant === link?.id) return { state: "linked", grant };
  if (link) return { state: "already", grant };
  if (grant) return { state: "removed", grant };
  if (row.linked) return { state: "unavailable", reason: "Link changed" };
  if (!answer.receipts) return { state: "unavailable", reason: "Update Docket" };
  return { state: "ready" };
}

export function readProposal(proposal: LinkProposal, local: string | null): Promise<Result[]> {
  const homes = new Map<string, Promise<LinksAnswer>>();
  return Promise.all(proposal.rows.map(async (row, index): Promise<Result> => {
    const env = linkIdOfHost(row.job.host, local);
    if (env) {
      try {
        if (!homes.has(env)) homes.set(env, hostRequest(env, "work.links.list", { proposalId: proposal.id }));
        return resultOf(row, index, await homes.get(env)!);
      } catch { /* keep the snapshot visible without offering a write */ }
    }
    return { state: "unavailable", reason: "Couldn’t check links" };
  }));
}

/** Called only by the button. Never take the destination or a display label from a tool block. */
export async function pressRow(proposal: LinkProposal, index: number, local: string | null, undo?: string): Promise<Result> {
  const row = proposal.rows[index];
  const { job, repo } = row;
  const home = linkIdOfHost(job.host, local);
  const env = linkIdOfHost(repo.host, local);
  if (!home || !env) throw new Error("Computer out of reach");
  // Only the repo computer pulls copies from every job home that links it.
  // A new job elsewhere invalidates rest, even when this home has no link.
  if (row.rest && !undo) {
    const current = await hostRequest<LinksAnswer>(env, "work.links.list", { refresh: true });
    if (jobsOfCode(current.links, repo).length) throw new Error("Repo already has a job");
  }
  const live = await hostRequest<WorkspaceMeta[]>(env, "workspace.list");
  const copy = live.find(w => w.id === repo.workspaceId && w.kind !== "work");
  if (!copy || copy.name !== repo.name || (copy.linkId ?? null) !== repo.linkId) throw new Error("Repo changed");
  const answer = await setWorkspaceLink({ environmentId: home, id: job.workspaceId }, {
    environmentId: env, host: repo.host, workspaceId: copy.id, name: copy.name, linkId: copy.linkId,
  }, !undo, { id: proposal.id, index, job: job.name, sector: job.sector, rest: row.rest, undo });
  const result = resultOf(row, index, answer);
  if (undo ? result.state !== "removed" : !["linked", "already"].includes(result.state)) throw new Error("Link changed");
  return result;
}

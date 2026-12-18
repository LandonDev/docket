import { useEffect, useMemo, useState } from "react";
import type { LinksAnswer, ProposalPress, WorkspaceLink } from "@shared/contract-work-links";

type Unreached = NonNullable<LinksAnswer["unreached"]>[number];
import { useHostRead, type HostRead } from "../../lib/connection/hostRead";
import { hostLink, hostRequest } from "../../surfaces/settings/parts/hostRpc";
import { hostIdOfLink, localHostId } from "../shell/actions";
import type { LinkPlace } from "./model";

/**
 * The links one computer holds, its own and its copies (`work.links.list`), kept fresh by its `work.links` push. A
 * page reads the computer the workspace lives on: a job's own host for its code workspaces, a code workspace's for
 * its jobs (the copy it pulls).
 */
export function useLinks(environmentId: string, opts: { refresh?: boolean } = {}): HostRead<WorkspaceLink[]> & { unreached: Unreached[] } {
  // The job computers the last pull could not reach (`refresh` alone asks): his page says so, with Retry.
  const [unreached, setUnreached] = useState<Unreached[]>([]);
  // One link for the page's life: a new object each render would start the read over each render.
  const link = useMemo(() => hostLink(environmentId), [environmentId]);
  // A code workspace's computer pulls its copy first (`refresh`): a link made on the job's computer reaches its page at once.
  const params = opts.refresh ? { refresh: true } : {};
  const read = useHostRead<WorkspaceLink[]>(
    link,
    async () => {
      const answer = await hostRequest<LinksAnswer>(environmentId, "work.links.list", params);
      setUnreached(answer.unreached ?? []);
      return answer.links;
    },
    environmentId,
  );
  const { set } = read;
  useEffect(() => link?.onPush((push) => push.push === "work.links" && set((push as { links: WorkspaceLink[] }).links)), [link, set]);
  return { ...read, unreached };
}

/** This machine's host id, once known: the window calls its own computer "local", the links name it by its id. */
export function useLocalHost(): string | null | undefined {
  const [local, setLocal] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void localHostId().then((id) => live && setLocal(id));
    return () => {
      live = false;
    };
  }, []);
  return local;
}

/** A workspace as the links name it: its host by id. */
export function useLinkPlace(workspace: { id: string; name: string; environmentId: string; linkId?: string | null }): LinkPlace | null {
  const local = useLocalHost();
  return useMemo(
    () => (local === undefined ? null : { host: hostIdOfLink(workspace.environmentId, local), workspaceId: workspace.id, linkId: workspace.linkId ?? null, name: workspace.name }),
    [local, workspace.environmentId, workspace.id, workspace.linkId, workspace.name],
  );
}

/**
 * His press: links or unlinks a job and a code workspace on the job's own computer, then has the code workspace's
 * computer pull its copy, so its page and its threads see the change at once.
 */
export async function setWorkspaceLink(job: { environmentId: string; id: string }, code: LinkPlace & { environmentId: string }, linked: boolean, proposal?: ProposalPress): Promise<LinksAnswer> {
  const answer = await hostRequest<LinksAnswer>(job.environmentId, "work.links.set", {
    workWorkspaceId: job.id,
    code: { host: code.host, workspaceId: code.workspaceId, linkId: code.linkId ?? null, name: code.name },
    linked,
    ...(proposal && { proposal }),
  });
  if (code.environmentId !== job.environmentId) await hostRequest<LinksAnswer>(code.environmentId, "work.links.list", { refresh: true }).catch(() => undefined);
  return answer;
}

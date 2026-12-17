import { useLayoutEffect, useRef, useState } from "react";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { isConnectionFailure, registry, useEnvironments } from "../../../lib/connection";
import { useLinksMay } from "../../../lib/linkMay";
import { loadToast } from "../../../components/ui/toaster";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import {
  codeForLink, workspaceGroups, workspaceIdentity, type CodeGroup, type GroupInput,
  type JobGroup, type WorkspaceIdentity,
} from "../../identity";
import { watchHome, type Read, type ReadState } from "./links";

type Home = ReturnType<typeof watchHome>;
export type Pair = { job: JobGroup; code: CodeGroup };
export type WorkspaceLinks = {
  identity: WorkspaceIdentity;
  links: WorkspaceLink[];
  state(job: JobGroup): ReadState | "readonly";
  retry(...jobs: JobGroup[]): void;
  add(pair: Pair): Promise<void>;
  remove(pair: Pair, row: WorkspaceLink): Promise<void>;
};

function belongsTo(identity: WorkspaceIdentity, job: JobGroup, row: WorkspaceLink) {
  return job.home && row.workHost === identity.wireHost(job.home.environmentId) && row.workWorkspaceId === job.home.id;
}

/** Keep the same row through confirmation even if a push reorders the group. */
export function repoLinks(model: WorkspaceLinks, job: JobGroup) {
  const rows = new Map<CodeGroup["key"], WorkspaceLink>();
  for (const row of model.links) {
    if (!belongsTo(model.identity, job, row)) continue;
    const repo = codeForLink(model.identity, row);
    if (!repo) continue;
    const first = rows.get(repo.key);
    if (!first || row.madeAt < first.madeAt) rows.set(repo.key, row);
  }
  return rows;
}

export function linkError(error: unknown, job: JobGroup) {
  const message = error instanceof Error ? error.message : String(error);
  if (isConnectionFailure(error) || /not connected|connection closed|socket closed|link down/i.test(message)) {
    return `${job.label} is out of reach.`;
  }
  return dialogErrorWords(error, job.label);
}

function sameHome(a: JobGroup, b: JobGroup) {
  return a.home?.environmentId === b.home?.environmentId && a.home?.id === b.home?.id;
}

/** Mount once above the tabs and Pages. Render tabs from identity. */
export function useWorkspaceLinks(input: GroupInput): WorkspaceLinks {
  const may = useLinksMay();
  const environments = useEnvironments();
  const homes = useRef(new Map<string, Home>());
  const [reads, setReads] = useState(new Map<string, Read>());
  const jobs = [...workspaceGroups({ ...input, workspaces: input.workspaces.filter((w) => w.kind === "work") }).groups.values()]
    .filter((group) => group.kind === "job");
  const ids = JSON.stringify([...new Set(jobs.flatMap(({ home }) => home ? [home.environmentId] : []))].sort());

  useLayoutEffect(() => {
    syncHomes(homes.current, new Set(JSON.parse(ids)), setReads);
  }, [ids, environments]);
  useLayoutEffect(() => {
    const active = homes.current;
    return () => {
      for (const source of active.values()) source.dispose();
      active.clear();
    };
  }, []);

  // A code host's cached copy cannot override the job home's answer,
  // including an empty answer immediately after Remove.
  const wire = (id: string) => input.hostIds?.get(id) ?? id;
  const links = jobs.flatMap(({ home }) => home
    ? reads.get(home.environmentId)?.rows.filter((row) =>
        row.workHost === wire(home.environmentId) && row.workWorkspaceId === home.id) ?? []
    : []);
  const identity = workspaceIdentity({ ...input, links });
  const state: WorkspaceLinks["state"] = (job) => {
    const id = job.home?.environmentId;
    if (!id || !registry.link(id)?.connected) return "offline";
    const status = reads.get(id)?.state ?? "loading";
    return status === "ready" && !may(id, "work.links.set") ? "readonly" : status;
  };
  function retry(...jobs: JobGroup[]) {
    const ids = new Set(jobs.flatMap((job) => (job.home ? [job.home] : job.copies).map((copy) => copy.environmentId)));
    for (const id of ids) {
      const source = homes.current.get(id);
      if (source?.link.connected) source.read();
      else registry.retry(id);
    }
  }

  // A toast outlives its menu and can outlive a change of home. Only
  // revoke the exact grant that Add created, never a later re-add.
  const current = useRef<WorkspaceLinks | null>(null);
  const apply = (pair: Pair, remove?: WorkspaceLink) =>
    change(pair, remove, { identity, links, state }, homes.current, () => current.current);
  const result: WorkspaceLinks = {
    identity, links, state, retry,
    add: (pair) => apply(pair),
    remove: (pair, row) => apply(pair, row),
  };
  useLayoutEffect(() => {
    current.current = result;
    return () => { current.current = null; };
  });
  return result;
}

async function change(
  { job, code }: Pair,
  remove: WorkspaceLink | undefined,
  { identity, links, state }: Pick<WorkspaceLinks, "identity" | "links" | "state">,
  active: ReadonlyMap<string, Home>,
  getCurrent: () => WorkspaceLinks | null,
) {
  const home = job.home;
  const source = home && active.get(home.environmentId);
  if (!home || !source || state(job) !== "ready") throw new Error(`${job.label} is out of reach.`);
  const matches = (row: WorkspaceLink) => belongsTo(identity, job, row) && codeForLink(identity, row)?.key === code.key;
  const exact = (row: WorkspaceLink) => row.id === remove?.id && row.codeHost === remove.codeHost
    && row.codeWorkspaceId === remove.codeWorkspaceId && row.codeLinkId === remove.codeLinkId && matches(row);
  if (remove ? !links.some(exact) : links.some(matches)) throw new Error("This link changed. Check the list again.");
  const copy = code.copies.find((c) => c.environmentId === home.environmentId) ?? code.leader;
  const host = identity.wireHost(copy.environmentId);
  if (!remove && (host === "local" || host === "web")) throw new Error("The repo is still connecting. Try again.");
  const answer = await source.set({
    workWorkspaceId: home.id,
    code: remove
      ? { host: remove.codeHost, workspaceId: remove.codeWorkspaceId, linkId: remove.codeLinkId, name: remove.codeName }
      : { host, workspaceId: copy.id, linkId: copy.linkId ?? null, name: copy.name },
    linked: !remove,
  }).catch((error) => { throw new Error(linkError(error, job)); });
  if (remove) {
    if (answer.confirmed.some(exact) || answer.latest.some(exact)) throw new Error("Couldn’t remove the repo. Try again.");
    return;
  }
  const saved = answer.confirmed.find((row) => matches(row) && row.codeHost === host && row.codeWorkspaceId === copy.id);
  if (!saved || !answer.latest.some((row) => row.id === saved.id && matches(row))) {
    throw new Error("The link changed. Check the list again.");
  }

  const undo = async () => {
    const latest = getCurrent();
    const owner = latest?.identity.groups.get(job.key);
    const repo = latest?.identity.groups.get(code.key);
    if (owner?.kind === "job" && !owner.home) throw new Error(`${owner.label} is out of reach.`);
    if (!latest || owner?.kind !== "job" || repo?.kind !== "code" || !sameHome(owner, job)) {
      throw new Error("The link changed. Check the project’s Code section.");
    }
    await latest.remove({ job: owner, code: repo }, saved);
  };
  showAdded(job, code, undo);
}

export function showAdded(job: JobGroup, code: CodeGroup, undo: () => Promise<void>) {
  void loadToast().then((toast) => toast(`Added ${code.label} to ${job.label}`, {
    action: { label: "Undo", onClick: () => void undo().catch((error) => toast.error(linkError(error, job))) },
  }));
}

function syncHomes(
  active: Map<string, Home>,
  wanted: Set<string>,
  setReads: (update: (reads: Map<string, Read>) => Map<string, Read>) => void,
) {
  for (const [id, source] of active) {
    if (wanted.has(id) && source.link === registry.link(id)) continue;
    source.dispose();
    active.delete(id);
    setReads((previous) => {
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  }
  for (const id of wanted) {
    const link = registry.link(id);
    if (!link || active.has(id)) continue;
    active.set(id, watchHome(link, (read) => setReads((previous) => new Map(previous).set(id, read))));
  }
}

import { useLayoutEffect, useRef, useState } from "react";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { registry, useEnvironments } from "../../../lib/connection";
import { useLinksMay } from "../../../lib/linkMay";
import { loadToast } from "../../../components/ui/toaster";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import {
  workspaceGroups, workspaceIdentity, type CodeGroup, type GroupInput,
  type JobGroup, type WorkspaceIdentity,
} from "../../identity";
import { watchHome, type Read, type ReadState } from "./links";

type Home = ReturnType<typeof watchHome>;
export type Pair = { job: JobGroup; code: CodeGroup };
export type WorkspaceLinks = {
  identity: WorkspaceIdentity;
  links: WorkspaceLink[];
  state(job: JobGroup): ReadState | "readonly";
  retry(job: JobGroup): void;
  set(pair: Pair, linked: boolean): Promise<void>;
};

function member(identity: WorkspaceIdentity, row: WorkspaceLink) {
  return identity.groupFor({ host: row.codeHost, workspaceId: row.codeWorkspaceId })
    ?? (row.codeLinkId ? identity.groups.get(`code:${row.codeLinkId}`) : undefined);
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
  const ids = new Set(jobs.flatMap(({ home }) => home ? [home.environmentId] : []));

  useLayoutEffect(() => {
    syncHomes(homes.current, ids, setReads);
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
  function retry(job: JobGroup) {
    if (!job.home) {
      for (const copy of job.copies) registry.retry(copy.environmentId);
      return;
    }
    const id = job.home.environmentId;
    const source = homes.current.get(id);
    if (source?.link.connected) source.read();
    else registry.retry(id);
  }

  // A toast outlives its menu and can outlive a change of home. Only
  // revoke the exact grant that Add created, never a later re-add.
  const current = useRef<WorkspaceLinks | null>(null);
  const set: WorkspaceLinks["set"] = (pair, linked) => {
    return change(pair, linked, { identity, links, state }, homes.current, () => current.current);
  };
  const result = { identity, links, state, retry, set };
  useLayoutEffect(() => {
    current.current = result;
    return () => { current.current = null; };
  });
  return result;
}

async function change(
  { job, code }: Pair,
  linked: boolean,
  { identity, links, state }: Pick<WorkspaceLinks, "identity" | "links" | "state">,
  active: ReadonlyMap<string, Home>,
  getCurrent: () => WorkspaceLinks | null,
) {
  const home = job.home;
  const source = home && active.get(home.environmentId);
  if (!home || !source || state(job) !== "ready") throw new Error(`${job.label} is out of reach.`);
  const matches = (row: WorkspaceLink) => row.workHost === identity.wireHost(home.environmentId)
    && row.workWorkspaceId === home.id && member(identity, row)?.key === code.key;
  const existing = links.find(matches);
  if (Boolean(existing) === linked) throw new Error("This link changed. Check the list again.");
  const copy = code.copies.find((c) => c.environmentId === home.environmentId) ?? code.leader;
  const host = identity.wireHost(copy.environmentId);
  if (!existing && (host === "local" || host === "web")) throw new Error("The repo is still connecting. Try again.");
  const answer = await source.set({
    workWorkspaceId: home.id,
    code: existing
      ? { host: existing.codeHost, workspaceId: existing.codeWorkspaceId, linkId: existing.codeLinkId, name: existing.codeName }
      : { host, workspaceId: copy.id, linkId: copy.linkId ?? null, name: copy.name },
    linked,
  });
  const saved = answer.confirmed.find(matches);
  if (saved?.id !== answer.latest.find(matches)?.id) throw new Error("The link changed. Check the list again.");
  if (Boolean(saved) !== linked) throw new Error("The link didn’t change. Check the list again.");
  if (!saved) return;

  async function undo() {
    const latest = getCurrent();
    const owner = latest?.identity.groups.get(job.key);
    const repo = latest?.identity.groups.get(code.key);
    if (!latest || owner?.kind !== "job" || repo?.kind !== "code" || !sameHome(owner, job)
      || !latest.links.some((row) => row.id === saved?.id && member(latest.identity, row)?.key === code.key)) {
      throw new Error("The link changed. Check the project’s Code section.");
    }
    await latest.set({ job: owner, code: repo }, false);
  }
  void loadToast().then((toast) => toast(`Added ${code.label} to ${job.label}`, {
    action: { label: "Undo", onClick: () => void undo().catch((error) => toast.error(dialogErrorWords(error))) },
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

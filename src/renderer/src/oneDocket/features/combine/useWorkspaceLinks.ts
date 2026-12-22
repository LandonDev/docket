import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { isConnectionFailure, registry, useEnvironments } from "../../../lib/connection";
import { useLinksMay } from "../../../lib/linkMayCore";
import { loadToast } from "../../../components/ui/toaster";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import {
  codeForLink, workspaceGroups, workspaceIdentity, type CodeGroup, type GroupInput,
  type JobGroup, type WorkspaceIdentity,
} from "../../identity";
import { offlineLinks, savedReads, saveLinks } from "./rememberedLinks";
import { watchHome, type Read, type ReadState } from "./links";

type Home = ReturnType<typeof watchHome>;
export type Pair = { job: JobGroup; code: CodeGroup };
export type WorkspaceLinks = {
  identity: WorkspaceIdentity;
  links: WorkspaceLink[];
  state(job: JobGroup): ReadState | "readonly";
  retry(...jobs: JobGroup[]): void;
  add(pair: Pair): Promise<void>;
  remove(pair: Pair): Promise<void>;
  /** The shell's folder dialog, where the window has one: Add code brings in a folder through it. */
  pickFolder?: (environmentId: string | undefined, onPick: (path: string, environmentId: string) => void, title?: string) => void;
};

function belongsTo(identity: WorkspaceIdentity, job: JobGroup, row: WorkspaceLink) {
  return job.home && row.workHost === identity.wireHost(job.home.environmentId) && row.workWorkspaceId === job.home.id;
}

export function linkError(error: unknown, job: JobGroup) {
  const message = error instanceof Error ? error.message : String(error);
  if (isConnectionFailure(error) || /not connected|connection closed|socket closed|link down/i.test(message)) {
    return { kind: "offline", key: job.key, message: `${job.label} is out of reach.` } as const;
  }
  return { kind: "failed", key: job.key, message: dialogErrorWords(error, job.label) } as const;
}

function sameHome(a: JobGroup, b: JobGroup) {
  return a.home?.environmentId === b.home?.environmentId && a.home?.id === b.home?.id;
}

/** Mount once above the tabs and Pages. Render tabs from identity. */
export function useWorkspaceLinks(input: GroupInput): WorkspaceLinks {
  const may = useLinksMay();
  const environments = useEnvironments();
  const homes = useRef(new Map<string, Home>());
  const [reads, setReads] = useState(savedReads);
  const registering = environments.length > 0;
  const [loaded, setLoaded] = useState(false);
  // As in workSwitch, give saved and relayed computers time to register.
  useEffect(() => {
    if (!registering || loaded) return;
    const timer = setTimeout(() => setLoaded(true), 15_000);
    return () => clearTimeout(timer);
  }, [registering, loaded]);
  useEffect(() => {
    if (!loaded) return;
    const hosts = new Set(environments.map(({ id }) => input.hostIds?.get(id) ?? id));
    // Before hello, either alias could still resolve to a saved wire ID.
    if (hosts.has("local") || hosts.has("web")) return;
    const removed = [...reads.keys()].filter((host) => !hosts.has(host));
    if (!removed.length) return;
    for (const host of removed) saveLinks(host, []);
    setReads((previous) => {
      const next = new Map(previous);
      for (const host of removed) next.delete(host);
      return next;
    });
  }, [loaded, environments, input.hostIds, reads]);

  const jobs = [...workspaceGroups({ ...input, workspaces: input.workspaces.filter((w) => w.kind === "work") }).groups.values()]
    .filter((group) => group.kind === "job");
  const wire = (id: string) => input.hostIds?.get(id) ?? id;
  const offline = new Map<JobGroup["key"], string>();
  const wanted = new Map<string, string>();
  const links = jobs.flatMap((job) => {
    const saved = offlineLinks(job, input, reads);
    if (saved) {
      offline.set(job.key, saved.id);
      return saved.rows;
    }
    const home = job.home;
    if (!home) return [];
    const host = wire(home.environmentId);
    wanted.set(home.environmentId, host);
    return reads.get(host)?.rows.filter((row) => row.workWorkspaceId === home.id) ?? [];
  });
  const ids = JSON.stringify([...wanted].sort(([a], [b]) => a.localeCompare(b)));

  useLayoutEffect(() => {
    syncHomes(homes.current, new Map(JSON.parse(ids)), setReads);
  }, [ids, environments]);
  useLayoutEffect(() => {
    const active = homes.current;
    return () => {
      for (const source of active.values()) source.dispose();
      active.clear();
    };
  }, []);

  const identity = workspaceIdentity({ ...input, links });
  const state: WorkspaceLinks["state"] = (job) => {
    const id = job.home?.environmentId;
    if (offline.has(job.key) || !id || !registry.link(id)?.connected) return "offline";
    const status = reads.get(wire(id))?.state ?? "loading";
    return status === "ready" && !may(id, "work.links.set") ? "readonly" : status;
  };
  function retry(...jobs: JobGroup[]) {
    const ids = new Set(jobs.flatMap((job) => {
      const saved = offline.get(job.key);
      return saved ? [saved] : (job.home ? [job.home] : job.copies).map((copy) => copy.environmentId);
    }));
    for (const id of ids) {
      const source = homes.current.get(id);
      if (source?.link.connected) source.read();
      else registry.retry(id);
    }
  }

  // A toast outlives its menu and can outlive a change of home. Only
  // revoke the exact grant that Add created, never a later re-add.
  const current = useRef<WorkspaceLinks | null>(null);
  const result: WorkspaceLinks = {
    identity, links, state, retry,
    add: (pair) => addRepo(pair, result, homes.current, () => current.current),
    remove: (pair) => removeRepo(pair, result, homes.current),
  };
  useLayoutEffect(() => {
    current.current = result;
    return () => { current.current = null; };
  });
  return result;
}

function projectLinks(
  { job, code }: Pair, { identity, state }: WorkspaceLinks, active: ReadonlyMap<string, Home>,
) {
  const home = job.home;
  const source = home && active.get(home.environmentId);
  if (!home || !source || state(job) !== "ready") throw new Error("not connected");
  const matches = (row: WorkspaceLink) => belongsTo(identity, job, row) && codeForLink(identity, row)?.key === code.key;
  return { home, source, matches };
}

export const removeFailed = "Couldn’t remove the repo. Try again.";

// Remove covers the whole repo. Undo covers just the grant returned by Add.
// A push or a single server deletion can clear more than one saved pair.
async function removeRepo(pair: Pair, model: WorkspaceLinks, active: ReadonlyMap<string, Home>, undo?: WorkspaceLink) {
  const { job, code } = pair;
  const { home, source, matches } = projectLinks(pair, model, active);
  // Recheck once for pairs that arrived while the first requests were in flight.
  const passes = undo ? 1 : 2;
  for (let pass = 0; pass < passes; pass++) {
    const rows = undo ? [undo] : source.rows.filter(matches);
    for (const row of rows) {
      const exact = (other: WorkspaceLink) => other.id === row.id && other.codeHost === row.codeHost
        && other.codeWorkspaceId === row.codeWorkspaceId && other.codeLinkId === row.codeLinkId && matches(other);
      if (!source.rows.some(exact)) {
        if (undo) throw new Error("This link changed. Check the list again.");
        continue;
      }
      if (!source.link.connected || active.get(home.environmentId) !== source) {
        throw new Error(`${job.label} is out of reach.`);
      }
      const answer = await source.set({
        workWorkspaceId: home.id,
        code: { host: row.codeHost, workspaceId: row.codeWorkspaceId, linkId: row.codeLinkId, name: row.codeName },
        linked: false,
      }).catch((error) => {
        const failure = linkError(error, job);
        if (failure.kind === "offline") throw new Error(failure.message);
        throw new Error(pass > 0 || rows.length > 1 ? removeFailed : failure.message);
      });
      if (answer.confirmed.some(exact) || answer.latest.some(exact)) throw new Error(removeFailed);
    }
    if (!source.rows.some(matches)) return;
  }
  if (!undo) throw new Error("The link changed. Check the list again.");
  void loadToast().then((toast) => toast(`${code.label} is still in ${job.label}.`));
}

async function addRepo(
  pair: Pair, model: WorkspaceLinks, active: ReadonlyMap<string, Home>, getCurrent: () => WorkspaceLinks | null,
) {
  const { job, code } = pair;
  const { home, source, matches } = projectLinks(pair, model, active);
  if (source.rows.some(matches)) throw new Error("This link changed. Check the list again.");
  const copy = code.copies.find((c) => c.environmentId === home.environmentId) ?? code.leader;
  const host = model.identity.wireHost(copy.environmentId);
  if (host === "local" || host === "web") throw new Error("The repo is still connecting. Try again.");
  const answer = await source.set({
    workWorkspaceId: home.id,
    code: { host, workspaceId: copy.id, linkId: copy.linkId ?? null, name: copy.name },
    linked: true,
  });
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
      throw new Error("The link changed. Check the project’s Repos section.");
    }
    await removeRepo({ job: owner, code: repo }, latest, active, saved);
  };
  showAdded(job, code, undo);
}

export function showAdded(job: JobGroup, code: CodeGroup, undo: () => Promise<void>) {
  void loadToast().then((toast) => toast(`Added ${code.label} to ${job.label}`, {
    action: { label: "Undo", onClick: () => void undo().catch((error) => toast.error(linkError(error, job).message)) },
  }));
}

function syncHomes(
  active: Map<string, Home>,
  wanted: Map<string, string>,
  setReads: (update: (reads: Map<string, Read>) => Map<string, Read>) => void,
) {
  for (const [id, source] of active) {
    if (wanted.get(id) === source.host && source.link === registry.link(id)) continue;
    source.dispose();
    active.delete(id);
    setReads((previous) => new Map(previous).set(source.host, {
      state: "offline", rows: previous.get(source.host)?.rows ?? [],
    }));
  }
  for (const [id, host] of wanted) {
    const link = registry.link(id);
    if (!link || active.has(id)) continue;
    const source = watchHome(link, host, ({ state, rows }) => {
      // Only an answer from the owner replaces its rows, including an empty
      // answer. A connecting socket, failed read or close says nothing.
      const confirmed = state === "ready" ? rows.filter((row) => row.workHost === host) : null;
      if (confirmed) saveLinks(host, confirmed);
      setReads((previous) => new Map(previous).set(host, {
        state, rows: confirmed ?? previous.get(host)?.rows ?? [],
      }));
    });
    active.set(id, source);
  }
}

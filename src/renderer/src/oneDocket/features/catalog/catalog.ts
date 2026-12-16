import { settingsHomeOf } from "@shared/linkHomes";
import {
  isProjectLink,
  isWorkspaceLink,
  keyOf,
  oldestFirst,
  projectAddress,
  workspaceAddress,
  type JobKey,
  type NativeProjectKey,
  type RepoKey,
  type WorkspaceRef,
} from "@shared/oneDocket/identity";
import { applyShared } from "./shared";
import type {
  CatalogHost,
  CatalogInput,
  CatalogLink,
  CatalogProject,
  CatalogSnapshot,
  CatalogWorkspace,
  HostState,
  ProjectCopy,
  WorkspaceCopy,
} from "./types";

type Workspace = CatalogWorkspace & { key: JobKey | RepoKey; copies: WorkspaceCopy[]; repoKeys: RepoKey[]; projectKeys: NativeProjectKey[] };
type Project = CatalogProject & { key: NativeProjectKey; copies: ProjectCopy[] };

export function availability(copies: readonly { state: HostState }[]): HostState {
  if (copies.some((c) => c.state === "online")) return "online";
  if (copies.some((c) => c.state === "stale")) return "stale";
  return copies.length && copies.every((c) => c.state === "unsupported") ? "unsupported" : "offline";
}

function attachLinks(input: CatalogInput, byAddress: Map<string, Workspace>, groups: Map<string, Workspace>): CatalogLink[] {
  const links = new Map<string, CatalogLink>();
  for (const link of input.links) {
    const row: CatalogLink = "sourceHost" in link ? link : { ...link, sourceHost: link.workHost, state: "online", asOf: null };
    const id = JSON.stringify([row.workHost, row.id]);
    if (row.sourceHost === row.workHost || !links.has(id)) links.set(id, row);
  }
  for (const row of links.values()) {
    const job = byAddress.get(workspaceAddress({ host: row.workHost, workspaceId: row.workWorkspaceId }));
    if (!job?.job) continue;
    // An exact native address outranks a stamp. Never transfer a link on a conflicting stamp.
    const native = byAddress.get(workspaceAddress({ host: row.codeHost, workspaceId: row.codeWorkspaceId }));
    const stamped = isWorkspaceLink(row.codeLinkId) ? groups.get(keyOf(["repo", row.codeLinkId])) : undefined;
    if (native && row.codeLinkId && native !== stamped) continue;
    const repo = native ?? stamped;
    if (!repo || repo.key[0] === "job") continue;
    if (!job.repoKeys.includes(repo.key)) job.repoKeys.push(repo.key);
  }
  return [...links.values()];
}

/** The projection owns no native row. In particular a job only *references* a repo:
 * it cannot take its checkout, settings, projects or sessions. */
export function projectCatalog(input: CatalogInput): CatalogSnapshot {
  const hosts = new Map(input.hosts.map((h) => [h.environmentId, h]));
  const hostOf = (environmentId: string): CatalogHost =>
    hosts.get(environmentId) ?? {
      host: JSON.stringify(["pending", environmentId]),
      environmentId,
      name: environmentId,
      state: "offline",
      asOf: null,
      provisional: true,
    };
  const groups = new Map<string, Workspace>();
  const byAddress = new Map<string, Workspace>();
  const aliases: CatalogSnapshot["aliases"][number][] = [];
  for (const w of [...input.workspaces].sort(oldestFirst)) {
    const { environmentId, id: workspaceId, path, name, git, sector, linkId } = w;
    const h = hostOf(environmentId);
    const work = w.kind === "work";
    if (!workspaceId || !h.host || (work && h.workEnabled === false)) continue;
    const ref = { host: h.host, workspaceId };
    const address = workspaceAddress(ref);
    if (byAddress.has(address)) continue;
    const local: JobKey | RepoKey = [work ? "job" : "repoLocal", h.host, workspaceId];
    let key = local;
    let reason: string | undefined;
    if (!work && linkId) {
      if (!isWorkspaceLink(linkId)) reason = "Invalid workspace link.";
      else if (h.provisional) reason = "Waiting for the host ID.";
      else if (groups.get(keyOf(["repo", linkId]))?.copies.some((c) => c.host === h.host)) reason = "Another copy on this host has the same link.";
      else key = ["repo", linkId];
    }
    const group: Workspace = groups.get(keyOf(key)) ?? {
      key,
      label: name,
      job: work ? ref : null,
      repoKeys: key[0] === "job" ? [] : [key],
      projectKeys: [],
      copies: [],
      state: h.state,
    };
    group.copies.push({
      ...ref,
      environmentId,
      path,
      name,
      git,
      sector,
      linkId,
      kind: work ? "work" : "code",
      state: h.state,
      settingsHome: false,
      reason,
    });
    byAddress.set(address, group);
    groups.set(keyOf(key), group);
    if (local !== key) aliases.push({ source: local, key: group.key });
  }

  const projects = new Map<string, Project>();
  const included = new Map<Workspace, Set<NativeProjectKey>>();
  function addProject(parent: Workspace, key: NativeProjectKey, label: string, lifeosProjectId: string | null): Project {
    let project = projects.get(keyOf(key));
    if (!project) {
      project = {
        key,
        label,
        workspaceKey: parent.key,
        kind: !parent.job ? "code" : key[0] === "lifeos" ? "lifeos" : "work",
        copies: [],
        repoKeys: parent.job ? [] : parent.repoKeys,
        lifeosProjectId,
      };
      projects.set(keyOf(key), project);
    }
    let keys = included.get(parent);
    if (!keys) included.set(parent, (keys = new Set()));
    if (!keys.has(project.key)) {
      keys.add(project.key);
      parent.projectKeys.push(project.key);
    }
    return project;
  }

  // An unmirrored LifeOS card has no native address. Match a mirror only within the
  // same job's actual sector list, never by its title or a display key.
  const lifeos = new Map<string, Project>();
  const cardId = (ref: WorkspaceRef, id: string): string => projectAddress({ ...ref, projectId: id });
  for (const row of input.lifeosProjects) {
    const job = byAddress.get(workspaceAddress(row));
    if (!job?.job || !row.ownerId || !row.sector || !row.id || job.copies[0].sector !== row.sector) continue;
    const key: NativeProjectKey = ["lifeos", row.ownerId, row.sector, row.id];
    lifeos.set(cardId(row, row.id), addProject(job, key, row.name, row.id));
  }
  const seen = new Set<string>();
  const stamped = new Map<string, Set<Project>>();
  for (const p of [...input.projects].sort(oldestFirst)) {
    const { environmentId, id: projectId, workspaceId, name, cwd, mode, branch, archived, linkId } = p;
    const h = hostOf(environmentId);
    const ref = { host: h.host, workspaceId, projectId };
    const parent = byAddress.get(workspaceAddress(ref));
    if (!parent || !projectId) continue; // The host lists workspaces and projects independently.
    const local: NativeProjectKey = ["projectLocal", h.host, projectId];
    if (seen.has(keyOf(local))) continue;
    seen.add(keyOf(local));
    const mirrorId = parent.job ? (p.lifeosProjectId ?? null) : null;
    const card = mirrorId && lifeos.get(cardId(ref, mirrorId));
    let key: NativeProjectKey = local;
    let reason: string | undefined;
    if (card) {
      if (card.copies.some((c) => workspaceAddress(c) === workspaceAddress(ref))) reason = "Another mirror in this job has the same ID.";
      else key = card.key;
    } else if (!parent.job && linkId) {
      if (!isProjectLink(linkId)) reason = "Invalid project link.";
      else if (parent.key[0] !== "repo") reason = "No matching workspace link.";
      else {
        const linked: NativeProjectKey = ["project", parent.key, linkId];
        if (projects.get(keyOf(linked))?.copies.some((c) => c.host === h.host)) reason = "Another copy on this host has the same link.";
        else key = linked;
      }
    }
    const project = addProject(parent, key, name, mirrorId);
    project.copies.push({ ...ref, environmentId, name, cwd, mode, branch, archived, linkId, state: h.state, settingsHome: false, reason });
    if (key[0] === "project") {
      let rows = stamped.get(key[2]);
      if (!rows) stamped.set(key[2], (rows = new Set()));
      rows.add(project);
    }
    if (key !== local) aliases.push({ source: local, key: project.key });
  }

  // A project stamp alone cannot identify a project across unrelated repositories.
  for (const rows of stamped.values()) {
    if (rows.size < 2) continue;
    for (const row of rows) {
      for (const copy of row.copies) copy.reason = "This project link also appears in another repository.";
    }
  }
  const links = attachLinks(input, byAddress, groups);
  const workspaces: Workspace[] = [];
  const repos: Workspace[] = [];
  const referenced = new Set([...groups.values()].flatMap((w) => (w.job ? w.repoKeys : [])));
  for (const group of groups.values()) {
    group.state = availability(group.copies);
    if (group.key[0] !== "job") repos.push(group);
    if (group.key[0] === "job" || !referenced.has(group.key)) workspaces.push(group);
  }
  for (const row of [...groups.values(), ...projects.values()]) {
    const home = settingsHomeOf(row.copies, (env) => hosts.get(env)?.build);
    for (const copy of row.copies) {
      copy.settingsHome = row.key[0] === "lifeos" || copy.environmentId === home;
      if (copy.settingsHome && row.key[0] !== "lifeos") row.label = copy.name;
    }
  }
  const native: CatalogSnapshot = {
    version: 1,
    revision: null,
    hosts: input.hosts,
    workspaces,
    repos,
    projects: [...projects.values()],
    links,
    aliases,
  };
  return input.shared ? applyShared(native, input.shared) : native;
}

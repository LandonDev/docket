import { keyOf, type CatalogKey, type ProjectRef, type WorkspaceRef } from "@shared/oneDocket/identity";
import type { CatalogSnapshot, ProjectCopy, Resolution, Target, WorkspaceCopy } from "./types";

const missing = { status: "missing", reason: "This item is no longer listed." } as const;
const choose = { status: "choose", reason: "Choose a workspace or checkout first." } as const;
const isKey = (ref: Target): ref is CatalogKey => Array.isArray(ref);

/** Resolve an address, never an authorization. A host-specific source key stays
 * exact even when a newer layout aliases it to a group with other live copies. */
export function resolveTarget(snapshot: CatalogSnapshot, ref: Target): Resolution {
  if (!ref || typeof ref !== "object") return missing;
  const workspaces = [...snapshot.workspaces, ...snapshot.repos];
  const projects = snapshot.nativeProjects ?? snapshot.projects;
  let copy: WorkspaceCopy | ProjectCopy | undefined;
  if (!isKey(ref)) {
    const exact = (c: WorkspaceRef): boolean => c.host === ref.host && c.workspaceId === ref.workspaceId;
    if (ref.projectId != null) {
      const matches = (c: ProjectRef): boolean => exact(c) && c.projectId === ref.projectId;
      copy = projects.find((p) => p.copies.some(matches))?.copies.find(matches);
    } else {
      copy = workspaces.find((w) => w.copies.some(exact))?.copies.find(exact);
    }
  } else if (ref[0] === "projectLocal") {
    const matches = (c: ProjectRef): boolean => c.host === ref[1] && c.projectId === ref[2];
    copy = projects.find((p) => p.copies.some(matches))?.copies.find(matches);
  } else if (ref[0] === "repoLocal" || ref[0] === "job") {
    const matches = (c: WorkspaceCopy): boolean => c.host === ref[1] && c.workspaceId === ref[2] && (c.kind === "work") === (ref[0] === "job");
    copy = workspaces.find((w) => w.copies.some(matches))?.copies.find(matches);
  } else {
    const id = keyOf(ref);
    const row = [...workspaces, ...projects, ...snapshot.projects].find((r) => keyOf(r.key) === id);
    if (!row || row.archived) return missing;
    if (row.copies.length !== 1) return choose;
    copy = row.copies[0];
  }
  if (!copy || ("archived" in copy && copy.archived)) return missing;
  const { host, environmentId, workspaceId } = copy;
  const owner = snapshot.hosts.find((h) => h.host === host && h.environmentId === environmentId);
  if (owner?.denied) return { status: "denied", reason: "This computer refused the connection." };
  if (owner?.state === "unsupported") return { status: "unsupported", reason: "Use this computer’s existing workspace list." };
  if (!owner || owner.provisional || owner.state !== "online") return { status: "offline", reason: "Reconnect to this computer and try again." };
  return { status: "ready", host, environmentId, workspaceId, ...("projectId" in copy ? { projectId: copy.projectId } : {}) };
}

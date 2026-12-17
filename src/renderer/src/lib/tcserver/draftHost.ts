import type { Session } from "../session";
import type { WorkspaceCatalog } from "./workspaces";

/**
 * The host a draft's create goes to. A draft in a project or a workspace goes
 * to the host the catalog names for it, never the one it was minted for: a
 * draft made before a host's lists arrived (first paint, a return record, a
 * kept draft) took the window's own host, and its create there answered
 * "unknown workspace". A draft in neither goes where it was minted.
 */

type Draft = Pick<Session, "environmentId" | "projectId" | "workspaceId">;
type Catalog = Pick<WorkspaceCatalog, "workspaces" | "projects">;
type CatalogSource = { getSnapshot(): Catalog; subscribe(listener: () => void): () => void };

/** How long a send waits for the catalog to name its draft's host before it refuses. */
export const DRAFT_HOST_WAIT_MS = 15_000;

export const DRAFT_HOST_UNKNOWN = "This thread's host is not connected yet. Try again in a moment.";

/** A frame draft already has an owner. Never use a different computer's
 * row to route its first message, even if that row has the same ID. */
export const DRAFT_OWNER_CHANGED = "This draft belongs to another computer or workspace. Open its original copy to send.";
export function draftRefusal(draft: Draft, catalog: Catalog): string | null {
  const { environmentId, projectId, workspaceId } = draft;
  const project = projectId ? catalog.projects.find(p => p.id === projectId && p.environmentId === environmentId) : undefined;
  if (project?.archived) return "This project is archived. Restore it before sending.";
  const id = workspaceId ?? project?.workspaceId;
  if (!id) return projectId ? DRAFT_HOST_UNKNOWN : null;
  const rows = catalog.workspaces.filter(w => w.id === id);
  if (!rows.length) return DRAFT_HOST_UNKNOWN;
  if (rows.length > 1) return "More than one computer has this workspace ID. Choose a different workspace.";
  if (rows[0]!.environmentId !== environmentId || (project && project.workspaceId !== id)) return DRAFT_OWNER_CHANGED;
  if (projectId && !project) return "This project is unavailable on the selected computer. Check the project before sending.";
  return null;
}

/** The draft's host by the catalog; null while the catalog does not know its project or workspace. */
export function draftHostOf(draft: Draft, catalog: Catalog): string | null {
  if (draft.projectId) return catalog.projects.find((p) => p.id === draft.projectId)?.environmentId ?? null;
  if (draft.workspaceId) return catalog.workspaces.find((w) => w.id === draft.workspaceId)?.environmentId ?? null;
  return draft.environmentId;
}

/** The draft's host, waiting up to `waitMs` for the catalog to name it; past that, a plain refusal. */
export function draftHost(draft: Draft, source: CatalogSource, waitMs = DRAFT_HOST_WAIT_MS): Promise<string> {
  const now = draftHostOf(draft, source.getSnapshot());
  if (now) return Promise.resolve(now);
  return new Promise((resolve, reject) => {
    const off = source.subscribe(() => {
      const host = draftHostOf(draft, source.getSnapshot());
      if (!host) return;
      clearTimeout(timer);
      off();
      resolve(host);
    });
    const timer = setTimeout(() => {
      off();
      reject(new Error(DRAFT_HOST_UNKNOWN));
    }, waitMs);
  });
}

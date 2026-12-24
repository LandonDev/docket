import type { DraftPlace } from "../../../lib/projectDrafts";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { filingOf } from "../../../work/composer/filing";
import type { CodeGroup, WorkspaceGroup, WorkspaceTab } from "../../identity";
import { NO_PROJECT } from "../projects/filing";
import { orderPlaces } from "../sidebar/column";

// Every place of a workspace a new thread can start in (docs/agents/one-docket.md "Where a new thread files"): loose in
// the job, and each of its projects, once. A repo linked to the job is one of its projects: the rows the host keeps
// under a repo are the repo's own here, never a place. Pure: the control (PlaceControl.tsx) reads the catalog, LifeOS
// and the side column's order and hands them here.

export type ThreadPlace = {
  key: string;
  name: string;
  /** Whose place it is: the job's, or the repo's own. */
  group: WorkspaceGroup;
  /** Loose in the job, in no project. */
  loose?: true;
  /** Every row this place is, on each computer (`rowKey`): which place a draft is in. */
  rows: readonly string[];
  /** Where a draft goes. A LifeOS project no thread was started in yet is made first. */
  to: DraftPlace | { lifeosProjectId: string };
};

type Row = { environmentId: string; workspaceId?: string | null; projectId?: string | null };
export const rowKey = ({ environmentId, workspaceId, projectId }: Row): string =>
  projectId ? `${environmentId}:p:${projectId}` : `${environmentId}:w:${workspaceId ?? ""}`;

export type PlaceInput = {
  tab: Pick<WorkspaceTab, "job" | "code" | "label">;
  projects: readonly ProjectMeta[];
  /** The job's live LifeOS projects, with their target dates. */
  lifeos: readonly { id: string; name: string; targetDate: number | null }[];
  /** The side column's order of the tab's places, by workspace key; a place absent from it follows, as linked. */
  order: readonly string[];
};

export function placesOf({ tab, projects, lifeos, order }: PlaceInput): ThreadPlace[] {
  const { job } = tab;
  const home = job ? job.home ?? job.copies[0] : undefined;
  const loose: ThreadPlace[] = [];
  const blocks = new Map<string, ThreadPlace[]>(tab.code.map(group => [group.key, [repoPlace(group, projects, home?.environmentId)]]));
  if (job && home) {
    loose.push({ key: job.key, name: NO_PROJECT, group: job, loose: true, rows: job.copies.map(w => rowKey({ environmentId: w.environmentId, workspaceId: w.id })), to: at(home) });
    blocks.set(job.key, filingOf({ workspaceId: home.id }, [home], projects.filter(p => !p.archived), lifeos, lifeos).projects.map((p): ThreadPlace => ({
      key: `${job.key} ${p.id}`, name: p.name, group: job,
      rows: p.card ? [] : [rowKey({ environmentId: home.environmentId, projectId: p.id })],
      to: p.card && p.lifeosProjectId ? { lifeosProjectId: p.lifeosProjectId } : at(home, p.id),
    })));
  }
  const keys = [...(job ? [job.key as string] : []), ...tab.code.map(group => group.key as string)];
  return [...loose, ...orderPlaces(keys, order).flatMap(key => blocks.get(key) ?? [])];
}

const at = (w: Pick<WorkspaceMeta, "environmentId" | "id" | "path">, projectId: string | null = null): DraftPlace =>
  ({ environmentId: w.environmentId, projectId, workspaceId: w.id, cwd: w.path });

/** A repo, every row under it on any computer its own: worktrees, folders, and ones he put away since. */
function repoPlace(group: CodeGroup, projects: readonly ProjectMeta[], home: string | undefined): ThreadPlace {
  const own = new Set(group.copies.map(w => rowKey({ environmentId: w.environmentId, workspaceId: w.id })));
  return {
    key: group.key, name: group.label, group,
    rows: [...own, ...projects.filter(p => own.has(rowKey({ environmentId: p.environmentId, workspaceId: p.workspaceId })))
      .map(p => rowKey({ environmentId: p.environmentId, projectId: p.id }))],
    to: at(group.copies.find(w => w.environmentId === home) ?? group.leader),
  };
}

/** The places that hold what he typed, names that begin with it first, then the menu's own order. */
export function findPlaces(places: readonly ThreadPlace[], query: string): readonly ThreadPlace[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return places;
  const text = (p: ThreadPlace) => p.name.toLowerCase();
  // He may look for "No project" by the job's name.
  const hits = places.filter(p => words.every(word => text(p).includes(word) || (p.loose && p.group.label.toLowerCase().includes(word))));
  const starts = (p: ThreadPlace) => text(p).startsWith(words.join(" "));
  return [...hits.filter(starts), ...hits.filter(p => !starts(p))];
}

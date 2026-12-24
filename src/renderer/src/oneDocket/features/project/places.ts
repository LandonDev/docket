import type { DraftPlace } from "../../../lib/projectDrafts";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { filingOf } from "../../../work/composer/filing";
import type { CodeGroup, WorkspaceGroup, WorkspaceTab } from "../../identity";

// Every place of a workspace a new thread can start in (docs/agents/one-docket.md "Where a new thread files"): the
// job itself, its projects, and each linked repo with its projects, whether or not a thread lives there. Pure: the
// control (PlaceControl.tsx) reads the catalog, LifeOS and the side column's order and hands them here.

export type ThreadPlace = {
  key: string;
  name: string;
  /** Whose place it is: the job, or the repo. */
  group: WorkspaceGroup;
  /** The job or the repo itself, which leads its projects; a project stands under it. */
  head: boolean;
  /** Its projects follow it. */
  leads?: boolean;
  /** A repo's one project, where the repo's row stands for it and its name says more than the repo's. */
  only?: string;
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
  /** A project's rank in the side column of a workspace he reads by project; none, and it stands by name. */
  rank?: (project: ProjectMeta) => number | undefined;
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

export function placesOf({ tab, projects, lifeos, order, rank }: PlaceInput): ThreadPlace[] {
  const { job } = tab;
  const home = job ? job.home ?? job.copies[0] : undefined;
  const live = projects.filter(p => !p.archived);
  const repos = tab.code.map(group => ({ group, projects: repoProjects(group, live, home?.environmentId, rank) }));
  const blocks = new Map<string, ThreadPlace[]>(repos.map(repo => [repo.group.key, repoPlaces(repo.group, repo.projects, home?.environmentId)]));
  if (job && home) {
    // A LifeOS project whose code row lives in a repo of the job is listed there, once.
    const inRepo = new Set(repos.flatMap(repo => repo.projects.flatMap(copies => copies.map(p => p.lifeosProjectId))));
    const own = filingOf({ workspaceId: home.id }, [home], live, lifeos, lifeos).projects.filter(p => !p.card || !inRepo.has(p.lifeosProjectId));
    blocks.set(job.key, [
      { key: job.key, name: tab.label, group: job, head: true, leads: own.length > 0, rows: job.copies.map(w => rowKey({ environmentId: w.environmentId, workspaceId: w.id })), to: at(home) },
      ...own.map((p): ThreadPlace => ({
        key: `${job.key} ${p.id}`, name: p.name, group: job, head: false,
        rows: p.card ? [] : [rowKey({ environmentId: home.environmentId, projectId: p.id })],
        to: p.card && p.lifeosProjectId ? { lifeosProjectId: p.lifeosProjectId } : at(home, p.id),
      })),
    ]);
  }
  const keys = [...(job ? [job.key as string] : []), ...tab.code.map(group => group.key as string)];
  const ranked = new Map(order.map((key, index) => [key, index]));
  const place = (key: string) => ranked.get(key) ?? order.length + keys.indexOf(key);
  return keys.toSorted((a, b) => place(a) - place(b)).flatMap(key => blocks.get(key) ?? []);
}

const at = (w: Pick<WorkspaceMeta, "environmentId" | "id" | "path">, projectId: string | null = null, cwd = w.path): DraftPlace =>
  ({ environmentId: w.environmentId, projectId, workspaceId: w.id, cwd });

/** A repo's live projects, each as its copies across computers: the one on the job's home computer first, where its
 *  thread will run, else the one on the computer the repo's own row is on. */
function repoProjects(group: CodeGroup, live: readonly ProjectMeta[], home: string | undefined, rank: PlaceInput["rank"]): ProjectMeta[][] {
  const linked = new Map<string, ProjectMeta[]>();
  for (const p of live) {
    if (!group.copies.some(w => w.environmentId === p.environmentId && w.id === p.workspaceId)) continue;
    const key = p.linkId ?? rowKey({ environmentId: p.environmentId, projectId: p.id });
    linked.set(key, [...linked.get(key) ?? [], p]);
  }
  const near = (p: ProjectMeta) => p.environmentId === home ? 0 : p.environmentId === group.leader.environmentId ? 1 : 2;
  const at = (copies: ProjectMeta[]) => Math.min(...copies.map(p => rank?.(p) ?? Infinity));
  return [...linked.values()].map(copies => copies.toSorted((a, b) => near(a) - near(b)))
    .sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)) || byName(a[0]!, b[0]!));
}

function repoPlaces(group: CodeGroup, projects: ProjectMeta[][], home: string | undefined): ThreadPlace[] {
  const own = group.copies.map(w => rowKey({ environmentId: w.environmentId, workspaceId: w.id }));
  const rows = (copies: ProjectMeta[]) => copies.map(p => rowKey({ environmentId: p.environmentId, projectId: p.id }));
  const to = (p: ProjectMeta) => at({ environmentId: p.environmentId, id: p.workspaceId, path: p.cwd }, p.id);
  const head: ThreadPlace = {
    key: group.key, name: group.label, group, head: true, rows: own,
    to: at(group.copies.find(w => w.environmentId === home) ?? group.leader),
  };
  const [only, more] = projects;
  if (only && !more) {
    const { name } = only[0]!;
    return [{ ...head, rows: [...own, ...rows(only)], to: to(only[0]!), ...(name.toLowerCase() === group.label.toLowerCase() ? {} : { only: name }) }];
  }
  return [{ ...head, leads: projects.length > 0 }, ...projects.map((copies): ThreadPlace => ({
    key: `${group.key} ${copies[0]!.linkId ?? copies[0]!.id}`, name: copies[0]!.name, group, head: false, rows: rows(copies), to: to(copies[0]!),
  }))];
}

/** The places that hold what he typed, in a word of the place's name or its job's or repo's: names that begin with it
 *  first, then the menu's own order. */
export function findPlaces(places: readonly ThreadPlace[], query: string): readonly ThreadPlace[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return places;
  const hits = places.filter(p => {
    const text = `${p.name} ${p.only ?? ""} ${p.group.label}`.toLowerCase();
    return words.every(word => text.includes(word));
  });
  const starts = (p: ThreadPlace) => [p.name, p.only].some(name => name?.toLowerCase().startsWith(words.join(" ")));
  return [...hits.filter(starts), ...hits.filter(p => !starts(p))];
}

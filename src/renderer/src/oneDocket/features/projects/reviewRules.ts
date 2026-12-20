import type { MemberKey, ProjectEdit, ProjectMember, ProjectProposal, ProjectRepo, WorkspaceProject } from "@shared/work/workspaceProjects";
import { dayShort } from "../../../lib/duration";

// The words and edits of the Review projects sheet (ReviewProjects.tsx): everything it says or sends that needs no
// screen. The host's contract is src/shared/work/workspaceProjects.ts.

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** "Maps", "Maps and Print", "Maps, Print and Photos". */
function listed(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Each name once, as first written. */
function once(names: readonly string[]): string[] {
  return names.filter((name, at) => names.findIndex(other => same(other, name)) === at);
}

/**
 * Where a project came from, by its members' source names. Members named like the project say only their kind:
 * "From code", "From LifeOS", "From code and LifeOS". A member under another name is named, a LifeOS one with its
 * kind: "From Maps 2 and Spring atlas in LifeOS". A name the row already shows (the project's own, its home repo's
 * as `shown`) is never said again. Nothing for a project with no members.
 */
export function cameFrom(project: Pick<WorkspaceProject, "name" | "members">, shown?: string | null): string | null {
  const { members } = project;
  if (!members.length) return null;
  const said = (name: string) => same(name, project.name) || (!!shown && same(name, shown));
  const names = (kind: MemberKey["kind"]) => once(members.filter(m => m.kind === kind && !said(m.name)).map(m => m.name.trim()));
  const code = names("code");
  const lifeos = names("lifeos");
  if (!code.length && !lifeos.length) {
    const kinds = new Set(members.map(m => m.kind));
    return kinds.size === 2 ? "From code and LifeOS" : kinds.has("code") ? "From code" : "From LifeOS";
  }
  if (!lifeos.length) return `From ${listed(code)}`;
  return `From ${listed([...code, `${listed(lifeos)} in LifeOS`])}`;
}

/** The row's line of where it came from, only when it says something new: a repo line already says "code". */
export function originLine(project: Pick<WorkspaceProject, "name" | "members" | "homeLinkId">, repo: string | null): string | null {
  const words = cameFrom(project, repo);
  return words === "From code" && project.homeLinkId ? null : words;
}

export const repoName = (repos: readonly ProjectRepo[], homeLinkId: string | null): string | null =>
  (homeLinkId ? repos.find(repo => repo.homeLinkId === homeLinkId)?.name : null) ?? null;

/** A row's second line: its repo and branch, one comma sentence ("Site, main"). */
export function repoLine(repos: readonly ProjectRepo[], at: { homeLinkId: string | null; branch: string | null; kind?: MemberKey["kind"] }): string {
  const name = repoName(repos, at.homeLinkId);
  if (!name) return at.kind === "lifeos" ? "LifeOS" : "No repo";
  return at.branch ? `${name}, ${at.branch}` : name;
}

export const threadsWords = (count: number): string => (count === 1 ? "1 thread" : `${count} threads`);

/** The word under a row's count, only for a project that is not simply active. */
export function stateWord(project: Pick<WorkspaceProject, "state" | "pending">): string | null {
  if (project.pending.length) return "Still being made";
  return project.state === "done" ? "Done" : project.state === "archived" ? "Archived" : null;
}

/** Why a row was left out of the list. */
export function earlierReason(member: ProjectProposal["earlier"][number], now = Date.now(), zone?: string): string {
  if (member.reason === "archived") return "Archived";
  if (member.reason === "finished") return "Finished";
  return member.lastUsed === null ? "Idle" : `Idle since ${dayShort(member.lastUsed, now, undefined, zone)}`;
}

/** The projects the sheet lists: Earlier's own groups stand in its Earlier section. */
export const reviewed = (proposal: Pick<ProjectProposal, "projects">): WorkspaceProject[] =>
  proposal.projects.filter(project => project.state !== "earlier");

/**
 * Apply would change nothing: no edit of his, no LifeOS project to make, and every project already saved. A preview
 * LifeOS did not answer is partial, so it never says so: the sheet keeps Apply, held, with the reason.
 */
export function nothingToApply(
  edits: readonly ProjectEdit[],
  proposal: Pick<ProjectProposal, "projects" | "toCreate" | "lifeosUnavailable">,
  savedIds: Iterable<string>,
): boolean {
  if (edits.length || proposal.toCreate.length || proposal.lifeosUnavailable) return false;
  const saved = new Set(savedIds);
  return reviewed(proposal).every(project => saved.has(project.id));
}

/** The host's refusal of an Apply made on an older list: the sheet previews again and keeps his edits. */
export const listChanged = (words: string): boolean => /review it again/i.test(words);

const key = ({ kind, ref }: MemberKey): MemberKey => ({ kind, ref });

export const renameEdit = (projectId: string, name: string): ProjectEdit => ({ op: "rename", projectId, name: name.trim() });

export const mergeEdit = (projectId: string, into: string): ProjectEdit => ({ op: "merge", projectId, into });

/**
 * The edit Move out sends. One ticked member that came from a merge (`undo`) goes alone and with no name: the host
 * restores the whole project it came from. Otherwise the first plain member leads the new project and every other
 * ticked member goes with it, so nothing he ticked is dropped.
 */
export function moveOutEdit(projectId: string, ticked: readonly Pick<ProjectMember, "kind" | "ref" | "undo">[], name: string): ProjectEdit {
  if (ticked.length === 1 && ticked[0]!.undo) return { op: "moveOut", projectId, member: key(ticked[0]!) };
  const lead = ticked.find(member => !member.undo) ?? ticked[0]!;
  const rest = ticked.filter(member => member !== lead);
  return { op: "moveOut", projectId, member: key(lead), ...(rest.length ? { with: rest.map(key) } : {}), name: name.trim() };
}

/**
 * What Move out lets him tick now, as the ids it holds. A restore is a choice of its own: a ticked member with
 * `undo` holds every other box, and a ticked plain member holds the members with `undo`.
 */
export function heldMembers(members: readonly Pick<ProjectMember, "kind" | "ref" | "undo">[], ticked: readonly string[]): Set<string> {
  const on = members.filter(member => ticked.includes(memberId(member)));
  const restoring = on.find(member => member.undo);
  if (restoring) return new Set(members.filter(member => member !== restoring).map(memberId));
  return new Set(on.length ? members.filter(member => member.undo).map(memberId) : []);
}

/** No repo carries no branch; an empty branch is the repo's current one. */
export function homeEdit(projectId: string, homeLinkId: string | null, branch: string): ProjectEdit {
  return { op: "setHome", projectId, homeLinkId, branch: homeLinkId ? branch.trim() || null : null };
}

export const archiveEdit = (project: Pick<WorkspaceProject, "id" | "state">): ProjectEdit =>
  ({ op: "archive", projectId: project.id, archived: project.state !== "archived" });

/** Undo's words for the last edit he staged: "Undo rename", "Undo restore". */
export function undoWords(edit: ProjectEdit): string {
  if (edit.op === "archive") return edit.archived ? "Undo archive" : "Undo restore";
  return { rename: "Undo rename", merge: "Undo merge", moveOut: "Undo move out", setHome: "Undo home repo", rules: "Undo rules" }[edit.op];
}

/** A move out needs one member ticked and one left behind. */
export const mayMoveOut = (ticked: number, members: number): boolean => ticked > 0 && ticked < members;

export const memberId = ({ kind, ref }: MemberKey): string => `${kind}:${ref}`;

/** Earlier shows this many rows before "Show N more". */
export const EARLIER_SHOWN = 10;

const member = (name: string, kind: MemberKey["kind"] = "code"): ProjectMember =>
  ({ kind, ref: name, name, rowId: null, homeLinkId: null, branch: null, mode: null, threads: 4, lastUsed: null, archived: false });
const sample = (name: string, threads: number): WorkspaceProject => ({
  id: name, name, lifeosProjectId: null, homeLinkId: null, branch: null, state: "active", steps: [], rules: "",
  updatedAt: 0, members: [member(name)], threads, pending: [],
});

/** The list's shape while the first preview is out: three rows of sample words, drawn as bones. */
export const SAMPLE_PROPOSAL: ProjectProposal = {
  sector: "", host: "", revision: "", savedRevision: "", lifeosUnavailable: false, looseThreads: 0, repos: [], earlier: [], toCreate: [],
  projects: [sample("Trail guide site", 12), sample("Ridge maps", 7), sample("Print edition", 3)],
};

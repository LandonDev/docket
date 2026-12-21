import type { BranchList } from "@server/shared/domain";
import { useSyncExternalStore } from "react";
import { segmentsText } from "../../../lib/composerText";
import { registry } from "../../../lib/connection";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { nameInLine } from "../../../lib/hostWords";
import { draftKeyOf, movedDraftKey, projectDrafts, projectDraftsStore, type DraftPlace } from "../../../lib/projectDrafts";
import { newThreadContext } from "../../../lib/projectHostChoice";
import type { Session } from "../../../lib/session";
import { sessionStore } from "../../../lib/tcserver/store";
import type { ProjectMeta, WireProjectMeta } from "../../../lib/tcserver/types";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { withDraftProgress } from "../../../lib/workspacePolicy";
import { fileWorkDraft } from "../../../stores/project";

/**
 * A new thread's own worktree (docs/agents/one-docket.md "A thread's own worktree"). A repo draft works in the
 * repo's folder unless he says otherwise in the draft's branch control:
 *
 * - a worktree he made before: the draft is filed in that worktree project at once (`fileWorkDraft`), as a Classic
 *   window files a thread in it;
 * - a new one: the pick is kept here by the draft's id and made at the first send, on the computer the thread
 *   starts on (`makeWorktree`, called by `projectPolicy.prepare` after the checkout is chosen). A pick names a
 *   branch and a ref, never a folder or a computer, so `place` and the computer picker move the draft and lose
 *   nothing.
 */
export type NewWorktree = {
  /** The branch the worktree is on: made when no such branch exists, opened when one does; "" names one for him. */
  branch: string;
  /** What a new branch forks from (a local or remote branch); null is the repo's current HEAD. */
  baseRef: string | null;
};

const STORAGE_KEY = "docket.draftWorktree";
/** Drafts whose pick is kept; the oldest go first. */
const CAP = 32;
/** `repo`: the repo the pick was made in (`repoKey`); a draft he then moves to another repo leaves it behind. */
type Kept = NewWorktree & { at: number; repo?: string };

/** A repo as every copy of it: its link id, else the one copy it has. */
export const repoKey = (w: { environmentId: string; id: string; linkId?: string | null }): string =>
  w.linkId ? `link:${w.linkId}` : `${w.environmentId}:${w.id}`;

function load(): Map<string, Kept> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!raw || typeof raw !== "object") return new Map();
    return new Map(Object.entries(raw as Record<string, Kept>).filter(([, pick]) =>
      pick && typeof pick.branch === "string" && (pick.baseRef === null || typeof pick.baseRef === "string")));
  } catch {
    return new Map();
  }
}

let picks = load();
const listeners = new Set<() => void>();
function write() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(picks))); } catch { /* The pick holds for this run. */ }
  for (const listener of listeners) listener();
}

export const worktreePicks = {
  /** The draft's pick; with `repo`, only while the draft is still in the repo it was made in. */
  get(id: string, repo?: string): NewWorktree | undefined {
    const pick = picks.get(id);
    if (!pick || (repo !== undefined && pick.repo !== undefined && pick.repo !== repo)) return undefined;
    return { branch: pick.branch, baseRef: pick.baseRef };
  },
  /** The repo the draft's pick was made in, when it said. */
  repoOf(id: string): string | undefined {
    return picks.get(id)?.repo;
  },
  set(id: string, pick: NewWorktree | null, repo?: string, now = Date.now()): void {
    if (!pick && !picks.has(id)) return;
    const next = new Map(picks);
    next.delete(id);
    if (pick) next.set(id, { branch: pick.branch.trim(), baseRef: pick.baseRef, at: now, ...(repo ? { repo } : {}) });
    picks = new Map([...next].sort(([, a], [, b]) => b.at - a.at).slice(0, CAP));
    write();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** Tests: read localStorage again. */
  reload(): void {
    picks = load();
  },
};

// One object per pick: a snapshot must hold still between two reads.
const shown = new Map<string, { of: Kept; pick: NewWorktree }>();
function snapshot(id: string | undefined, repo?: string): NewWorktree | undefined {
  const kept = id ? picks.get(id) : undefined;
  if (!id || !kept || (repo !== undefined && kept.repo !== undefined && kept.repo !== repo)) return undefined;
  const last = shown.get(id);
  if (last?.of === kept) return last.pick;
  const pick = { branch: kept.branch, baseRef: kept.baseRef };
  shown.set(id, { of: kept, pick });
  return pick;
}
/** The draft's pick, live; with `repo`, only while the draft is in the repo the pick was made in. */
export function useWorktreePick(id: string | undefined, repo?: string): NewWorktree | undefined {
  return useSyncExternalStore(worktreePicks.subscribe, () => snapshot(id, repo));
}

type Row = Pick<ProjectMeta, "id" | "environmentId" | "workspaceId" | "mode" | "branch" | "archived" | "name" | "createdAt">;

/** The repo copy's worktrees he can start another thread in: its worktree projects on that computer, newest first. */
export function worktreesOf<P extends Row>(projects: readonly P[], at: { environmentId: string; workspaceId: string }): P[] {
  return projects
    .filter(p => p.environmentId === at.environmentId && p.workspaceId === at.workspaceId && p.mode === "worktree" && !p.archived && !!p.branch)
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** A remote pick (origin/fix) opens the local branch of that name, as the host does. */
export const localBranch = (name: string): string => name.trim().replace(/^origin\//, "");

/**
 * What a typed branch name would open, read from the lists the form holds: a worktree he has, the repo's own
 * folder, a branch with no folder yet, or nothing (a new branch). A branch exists as the host will judge it
 * (git.ts `branchExists`): local, or on origin. Another remote's name is a new local branch of that name.
 */
export function opens<P extends Row>(name: string, list: BranchList | null | undefined, worktrees: readonly P[]):
  { kind: "worktree"; project: P } | { kind: "folder" } | { kind: "branch" } | null {
  const branch = localBranch(name);
  if (!branch) return null;
  const project = worktrees.find(p => p.branch === branch);
  if (project) return { kind: "worktree", project };
  if (list?.current === branch) return { kind: "folder" };
  return list && (list.locals.includes(branch) || list.remotes.includes(`origin/${branch}`)) ? { kind: "branch" } : null;
}

/** The name a worktree with no branch of his takes: the thread's typed name, else his message's first words. */
export function autoName(title: string | undefined, words: string): string {
  const named = title?.trim();
  if (named) return named;
  const first = words.replace(/[^\p{L}\p{N}\s-]+/gu, " ").trim().split(/\s+/).filter(Boolean).slice(0, 5).join(" ");
  return first || "thread";
}

/**
 * Why the worktree was not made, in his words: git's and the host's own lines each get a sentence. A failed send
 * reads it after "Not sent: " (lib/dialogErrorWords.ts `notSentWords`), so each stands as a sentence of its own.
 */
export function worktreeFailure(err: unknown, pick: NewWorktree, host: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const on = nameInLine(host);
  const On = on.charAt(0).toUpperCase() + on.slice(1);
  if (/invalid reference|not a valid object name|unknown revision|bad revision|not a commit/i.test(raw)) {
    const ref = pick.baseRef ?? pick.branch;
    // A repo with no commit yet has no HEAD to start from: git names HEAD, and he named no start.
    if (!ref || (!pick.baseRef && /\bHEAD\b/.test(raw))) return "This repo has no commit yet, so a worktree has nothing to start from.";
    return `“${ref}” is not a branch on ${on}. Pick another start for the worktree.`;
  }
  if (/not a valid branch name|invalid branch name/i.test(raw)) {
    return `“${pick.branch}” is not a name git takes for a branch. Change the worktree's branch.`;
  }
  if (/already (checked out|used by worktree)/i.test(raw)) {
    return `“${localBranch(pick.branch)}” is open in another worktree on ${on}. Pick another branch.`;
  }
  if (/need a git workspace|not a git repository/i.test(raw)) {
    return "This folder is not a git repository, so it has no worktrees.";
  }
  // The box's gate, or the far computer's own, on a build older than this request's place on the relay.
  if (/does not relay to another host|is not carried by a relayed lane/i.test(raw)) {
    return `${On} takes no new worktree from this computer yet. Update Docket there.`;
  }
  const why = dialogErrorWords(err, host);
  return why ? `The worktree was not made. ${why}` : "The worktree was not made.";
}

const hostOf = (environmentId: string) => registry.environment(environmentId)?.name ?? "its computer";

/** His message's words as the held send kept them, for a worktree's name. */
function wordsOf(id: string): string {
  const record = Object.values(projectDraftsStore.getState().records).find(r => r.id === id);
  return record ? segmentsText(record.segments) : "";
}

/** The draft filed in `project`: its session, and its record under the project's key, whatever send holds it. */
function fileIn(draft: Session, project: Pick<ProjectMeta, "id" | "environmentId" | "workspaceId" | "cwd">): Session {
  if (sessionStore.metaOf(draft.id)) throw new Error("This thread has already started.");
  const place = { environmentId: project.environmentId, projectId: project.id, workspaceId: project.workspaceId, cwd: project.cwd };
  const records = projectDraftsStore.getState().records;
  const from = Object.keys(records).find(key => records[key]!.id === draft.id);
  if (from) {
    projectDrafts.move(from, movedDraftKey({
      fromKey: from, toScope: draftKeyOf(place, workspaceStore.getSnapshot()), id: draft.id,
      record: key => projectDrafts.get(key), sent: id => !!sessionStore.metaOf(id),
    }));
  }
  const moved = { ...place, branch: undefined, worktreeCwd: undefined };
  sessionStore.mutate(rows => rows.map(row => (row.id === draft.id ? { ...row, ...moved } : row)));
  return { ...draft, ...moved };
}

/**
 * The draft's pick made real, just before its first create: the worktree on the draft's own computer (the caller
 * has chosen the checkout), the draft filed in it, the pick dropped. A branch that already has a folder opens that
 * folder and makes nothing: a worktree project he has, or the repo's own checkout. A failure throws his words and
 * leaves the draft and its pick as they were.
 */
export async function makeWorktree(draft: Session, pick: NewWorktree): Promise<Session> {
  const env = draft.environmentId;
  const host = hostOf(env);
  const { workspaces, projects } = workspaceStore.getSnapshot();
  const filed = draft.projectId ? projects.find(p => p.id === draft.projectId && p.environmentId === env) : undefined;
  const workspaceId = filed ? filed.workspaceId : draft.workspaceId;
  const repo = workspaces.find(w => w.id === workspaceId && w.environmentId === env);
  // A pick is its repo's. He moved the draft since (another repo, a folder that is no repo, a job's own folder, a
  // chat): the pick is dropped and the thread starts where the draft now is. It never stops a send it has no
  // control left on screen to change.
  const madeIn = worktreePicks.repoOf(draft.id);
  if (!repo || !workspaceId || !repo.git || repo.kind === "work" || (madeIn !== undefined && madeIn !== repoKey(repo))) {
    worktreePicks.set(draft.id, null);
    return draft;
  }
  const link = registry.link(env);
  if (!link?.connected) throw new Error(worktreeFailure("not connected", pick, host));
  const branch = localBranch(pick.branch);

  const made = await withDraftProgress(draft.id, "Making the worktree…", async () => {
    if (branch) {
      const has = worktreesOf(projects, { environmentId: env, workspaceId }).find(p => p.branch === branch);
      if (has) return has;
      // The repo's own folder on that branch is the place itself, and the host would hand that folder back as the
      // worktree: a named branch is never made without knowing which branch the folder is on.
      let list: BranchList;
      try {
        list = await link.request<BranchList>("project.branches", { workspaceId });
      } catch (err) {
        throw new Error(worktreeFailure(err, pick, host));
      }
      if (list.current === branch) return null;
    }
    try {
      const meta = await link.request<WireProjectMeta>("project.create", {
        workspaceId,
        name: branch || autoName(draft.draftTitle, wordsOf(draft.id)),
        mode: "worktree",
        ...(branch ? { branch: pick.branch.trim() } : {}),
        ...(pick.baseRef ? { baseRef: pick.baseRef } : {}),
      });
      await workspaceStore.refresh(link).catch(() => undefined);
      return { ...meta, environmentId: env };
    } catch (err) {
      throw new Error(worktreeFailure(err, pick, host));
    }
  });
  const next = made ? fileIn(draft, made) : draft;
  worktreePicks.set(draft.id, null);
  return next;
}

const placeOf = (p: Pick<ProjectMeta, "id" | "environmentId" | "workspaceId" | "cwd">): DraftPlace =>
  ({ environmentId: p.environmentId, projectId: p.id, workspaceId: p.workspaceId, cwd: p.cwd });

/** The repo copy a draft's project belongs to, when that project is a worktree. */
export function worktreeRepo(sessionId: string) {
  const draft = sessionStore.get(sessionId);
  // New master from this… keeps the old master's place, a worktree included (lib/successorDraft.ts): not ours.
  if (!draft?.projectId || draft.draftSuccessor) return undefined;
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const filed = projects.find(p => p.id === draft.projectId && p.environmentId === draft.environmentId);
  if (filed?.mode !== "worktree") return undefined;
  return workspaces.find(w => w.id === filed.workspaceId && w.environmentId === filed.environmentId);
}

/** The draft works in a worktree he made before: filed in its project now, his words and picks with it. */
export function workInWorktree(sessionId: string, project: Pick<ProjectMeta, "id" | "environmentId" | "workspaceId" | "cwd">): void {
  worktreePicks.set(sessionId, null);
  const draft = sessionStore.get(sessionId);
  if (draft?.projectId === project.id && draft.environmentId === project.environmentId) return;
  fileWorkDraft(sessionId, placeOf(project));
}

/**
 * The draft works in the repo's own folder again. A draft filed in a worktree goes back to the repo's home project
 * (`place`, start.ts), on the computer it is on where the home project has a copy there.
 */
export function workInFolder(sessionId: string): void {
  worktreePicks.set(sessionId, null);
  const repo = worktreeRepo(sessionId);
  if (!repo) return;
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const placed = newThreadContext({ projectId: null, workspaceId: repo.id, cwd: repo.path }, projects, null);
  const home = placed.projectId ? projects.find(p => p.id === placed.projectId && p.workspaceId === placed.workspaceId) : undefined;
  const here = home && (home.environmentId === repo.environmentId ? home : projects.find(p =>
    !p.archived && p.environmentId === repo.environmentId && p.workspaceId === repo.id && !!home.linkId && p.linkId === home.linkId));
  if (here ?? home) return void fileWorkDraft(sessionId, placeOf((here ?? home)!));
  const at = workspaces.find(w => w.id === placed.workspaceId && w.path === placed.cwd) ?? repo;
  fileWorkDraft(sessionId, { environmentId: at.environmentId, projectId: null, workspaceId: at.id, cwd: at.path });
}

/** The draft works in a worktree made at its first send; a draft filed in another worktree leaves it first. */
export function workInNew(sessionId: string, pick: NewWorktree, repo: string): void {
  workInFolder(sessionId);
  worktreePicks.set(sessionId, pick, repo);
}

import { useMemo, useSyncExternalStore } from "react";
import type { SessionRepo } from "@shared/events";
import { openedReposOf, reposOpenTo } from "@shared/openedRepos";
import { subscribeCheckpointChanged } from "./checkpoint";
import { registry } from "./connection";
import { notifyDirsChanged } from "./fileTree";
import { notifyGitChanged } from "./gitChanged";
import { rightPanel, useRightPanel } from "./rightPanel";
import { setCheckoutOwner } from "./tcserver/projects";
import { sessionStore } from "./tcserver/store";
import type { SessionMeta, WorkspaceMeta } from "./tcserver/types";
import { useWorkspaces, workspaceStore } from "./tcserver/workspaces";

/**
 * The repos a thread opened (`repo_open`), as the window shows them (docs/agents/workspace-links.md "In the window"):
 * the panel's Changes and Files, the undo strip, a terminal, Dev server, edit from a row. One Docket turns this on as
 * it loads (`drawOpenedRepos`); the old app never does, so it reads no opened repo and draws what it always drew.
 */

/** One repo open to a thread, named as his lists name it. */
export type ThreadRepo = SessionRepo & { environmentId: string; name: string };

let drawn = false;
const NONE: readonly ThreadRepo[] = [];

export function drawOpenedRepos(): () => void {
  drawn = true;
  setCheckoutOwner((path) => openedCheckoutAt(path)?.environmentId);
  // No project watches a private checkout, so its thread's own rows say when to read it again: a tool's result, a turn's
  // end, and the checkpoint its host settles, which also holds what a shell or a landing did.
  const offRows = sessionStore.onEvent((id, { event }) => {
    if (event.type === "tool-result" || event.type === "turn-complete" || event.type === "status") changed(id, event.type !== "tool-result");
  });
  const offCheckpoints = subscribeCheckpointChanged((id) => changed(id, true));
  return () => {
    drawn = false;
    setCheckoutOwner(null);
    offRows();
    offCheckpoints();
  };
}

function changed(id: string, settled: boolean): void {
  const repos = rawRepos(id);
  for (const repo of repos) notifyGitChanged(repo.cwd);
  if (settled && repos.length) notifyDirsChanged();
}

const rawRepos = (id: string | null | undefined): SessionRepo[] => {
  const meta = drawn && id ? sessionStore.metaOf(id) : null;
  return meta ? reposOpenTo(meta, (each) => sessionStore.metaOf(each)) : [];
};

const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? "Repo";

const named = (repo: SessionRepo, environmentId: string, workspaces: readonly WorkspaceMeta[]): ThreadRepo => ({
  ...repo,
  environmentId,
  // The repo's own name: two projects of one repo are never both open to a thread.
  name: workspaces.find((w) => w.id === repo.workspaceId && w.environmentId === environmentId)?.name ?? folderName(repo.base),
});

export function threadRepos(id: string | null | undefined): readonly ThreadRepo[] {
  const repos = rawRepos(id);
  return repos.length ? repos.map((repo) => named(repo, sessionStore.metaOf(id!)!.environmentId, workspaceStore.getSnapshot().workspaces)) : NONE;
}

/** The repos open to a thread; the same list until one opens or its name changes. */
export function useThreadRepos(id: string | null | undefined): readonly ThreadRepo[] {
  const key = useSyncExternalStore(sessionStore.subscribe, () => {
    const repos = rawRepos(id);
    return repos.length ? JSON.stringify([sessionStore.metaOf(id!)!.environmentId, repos]) : "";
  });
  const workspaces = useWorkspaces();
  return useMemo(() => {
    if (!key) return NONE;
    const [environmentId, repos] = JSON.parse(key) as [string, SessionRepo[]];
    return repos.map((repo) => named(repo, environmentId, workspaces));
  }, [key, workspaces]);
}

/** Whether a thread of this row has code to show beside its own folder. */
export const hasOpenedRepo = (id: string | null | undefined): boolean => rawRepos(id).length > 0;
export const useHasOpenedRepo = (id: string | null | undefined): boolean => useSyncExternalStore(sessionStore.subscribe, () => hasOpenedRepo(id));

/** The repo the thread's panel shows: his pick, else the first. `own`: the thread has a checkout of its own, which stands first. */
const shownOf = (repos: readonly ThreadRepo[], picked: string | undefined, own: boolean): ThreadRepo | null =>
  repos.find((r) => r.linkId === picked) ?? (own ? null : (repos[0] ?? null));

export function useShownRepo(id: string, repos: readonly ThreadRepo[], own: boolean): ThreadRepo | null {
  return shownOf(repos, useRightPanel(id).repo, own);
}

/** The repo a job's thread works in now: what a terminal, a dev server and the branch reads of it stand on. Null for a code thread. */
export function workRepoOf(id: string | null | undefined): ThreadRepo | null {
  if (!drawn || !id || sessionStore.metaOf(id)?.scope !== "work") return null;
  return shownOf(threadRepos(id), rightPanel.get(id).repo, false);
}
export function useWorkRepo(id: string | null | undefined): ThreadRepo | null {
  const repos = useThreadRepos(id);
  const picked = useRightPanel(id ?? "").repo;
  const work = useSyncExternalStore(sessionStore.subscribe, () => drawn && !!id && sessionStore.metaOf(id)?.scope === "work");
  return work ? shownOf(repos, picked, false) : null;
}

/** The repo a terminal opens in: `workRepoOf` where it is on this computer, since a terminal runs here (lib/pty.ts). */
export const terminalRepoOf = (id: string | null | undefined): ThreadRepo | null => {
  const repo = workRepoOf(id);
  return repo?.environmentId === registry.primaryEnvironmentId ? repo : null;
};
/** Where a terminal opens for the thread on screen: the repo a job's thread opened, else its own folder. */
export const terminalCwdOf = (active: { id: string; cwd: string } | null | undefined): string | undefined => terminalRepoOf(active?.id)?.cwd ?? active?.cwd;
export function useTerminalRepo(id: string | null | undefined): ThreadRepo | null {
  const repo = useWorkRepo(id);
  return repo?.environmentId === registry.primaryEnvironmentId ? repo : null;
}

const inside = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir.replace(/\/+$/, "")}/`);

/** Point the panel at the repo that holds these files, unless the one it shows holds some. */
export function showRepoHolding(id: string, paths: readonly string[]): void {
  const repos = threadRepos(id);
  if (!repos.length) return;
  const holds = (cwd: string): boolean => paths.some((p) => inside(p, cwd));
  const own = sessionStore.metaOf(id)?.scope !== "work";
  const shown = shownOf(repos, rightPanel.get(id).repo, own);
  if (shown ? holds(shown.cwd) : paths.some((p) => !repos.some((r) => inside(p, r.cwd)))) return;
  rightPanel.set(id, { repo: repos.find((r) => holds(r.cwd))?.linkId ?? "" });
}

/** The checkouts these files are in, by name, the thread's own first; empty where no repo is open. */
export function checkoutNames(id: string, paths: readonly string[]): string[] {
  const repos = threadRepos(id);
  const names = repos.filter((r) => paths.some((p) => inside(p, r.cwd))).map((r) => r.name);
  if (!repos.length) return names;
  const meta = sessionStore.metaOf(id);
  return meta && paths.some((p) => !repos.some((r) => inside(p, r.cwd))) ? [ownCheckoutName(meta), ...names] : names;
}

/** A code thread's own checkout by its repo's name, as RepoHead lists it. */
export function ownCheckoutName(thread: { environmentId: string; projectId?: string | null; workspaceId?: string | null; cwd: string }): string {
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const here = <T extends { environmentId: string }>(row: T): boolean => row.environmentId === thread.environmentId;
  const workspaceId = projects.find((p) => p.id === thread.projectId && here(p))?.workspaceId ?? thread.workspaceId;
  return workspaces.find((w) => w.id === workspaceId && here(w))?.name ?? folderName(thread.cwd);
}

/** The worktree made for a code thread alone (`session.create` `worktree`), which no catalog row holds; none for a job's
 *  thread, whose checkout the repo's pages follow, nor for a subagent. */
export function ownTreeOf(id: string | null | undefined): string | undefined {
  const meta = drawn && id ? sessionStore.metaOf(id) : null;
  if (!meta?.cwd || meta.parentId || meta.scope === "work" || meta.linkFrom) return undefined;
  const { projects, workspaces } = workspaceStore.getSnapshot();
  const project = projects.find((p) => p.id === meta.projectId && p.environmentId === meta.environmentId);
  const root = project?.cwd ?? workspaces.find((w) => w.id === meta.workspaceId && w.environmentId === meta.environmentId)?.path;
  return root && root !== meta.cwd && /[\\/]\.temp-code[\\/]worktrees[\\/]/.test(meta.cwd) ? meta.cwd : undefined;
}

let index: { metas: readonly SessionMeta[]; checkouts: { cwd: string; environmentId: string; readOnly: boolean }[] } | null = null;
/** The opened checkout a path lies in: its root, its host and whether it was opened to read. These worktrees are in no catalog, so only the threads name them. */
export function openedCheckoutAt(path: string): { cwd: string; environmentId: string; readOnly: boolean } | undefined {
  if (!drawn) return undefined;
  const metas = sessionStore.metas();
  if (index?.metas !== metas)
    index = { metas, checkouts: metas.flatMap((m) => {
      const own = ownTreeOf(m.id);
      return [...openedReposOf(m).map((r) => ({ cwd: r.cwd, environmentId: m.environmentId, readOnly: r.mode === "read" })), ...(own ? [{ cwd: own, environmentId: m.environmentId, readOnly: false }] : [])];
    }) };
  return index.checkouts.find((c) => inside(path, c.cwd));
}

/** The repo open to this thread that a file is in; none for its job's files. */
export const inOpenedRepo = (id: string | null | undefined, path: string | undefined): SessionRepo | undefined =>
  path ? rawRepos(id).find((r) => inside(path, r.cwd)) : undefined;

import { useMemo, useSyncExternalStore } from "react";
import type { SessionRepo } from "@shared/events";
import { openedReposOf, reposOpenTo } from "@shared/openedRepos";
import { registry } from "./connection";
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
  return () => {
    drawn = false;
    setCheckoutOwner(null);
  };
}

const rawRepos = (id: string | null | undefined): SessionRepo[] => {
  const meta = drawn && id ? sessionStore.metaOf(id) : null;
  return meta ? reposOpenTo(meta, (each) => sessionStore.metaOf(each)) : [];
};

const named = (repo: SessionRepo, environmentId: string, workspaces: readonly WorkspaceMeta[]): ThreadRepo => ({
  ...repo,
  environmentId,
  // The repo's own name: two projects of one repo are never both open to a thread.
  name: workspaces.find((w) => w.id === repo.workspaceId && w.environmentId === environmentId)?.name ?? repo.base.split(/[\\/]/).filter(Boolean).at(-1) ?? "Repo",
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
export function useTerminalRepo(id: string | null | undefined): ThreadRepo | null {
  const repo = useWorkRepo(id);
  return repo?.environmentId === registry.primaryEnvironmentId ? repo : null;
}

const inside = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir.replace(/\/+$/, "")}/`);

let index: { metas: readonly SessionMeta[]; checkouts: { cwd: string; environmentId: string }[] } | null = null;
/** The opened checkout a path lies in: its root and its host. These worktrees are in no catalog, so only the threads name them. */
export function openedCheckoutAt(path: string): { cwd: string; environmentId: string } | undefined {
  if (!drawn) return undefined;
  const metas = sessionStore.metas();
  if (index?.metas !== metas)
    index = { metas, checkouts: metas.flatMap((m) => openedReposOf(m).map((r) => ({ cwd: r.cwd, environmentId: m.environmentId }))) };
  return index.checkouts.find((c) => inside(path, c.cwd));
}

/** Whether a file is in a repo open to this thread, not among its job's files. */
export const inOpenedRepo = (id: string | null | undefined, path: string | undefined): string | undefined =>
  path ? rawRepos(id).find((r) => inside(path, r.cwd))?.cwd : undefined;

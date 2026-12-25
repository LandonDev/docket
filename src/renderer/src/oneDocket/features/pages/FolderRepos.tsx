import { useEffect, useState } from "react";
import type { FsPathInfo } from "@server/shared/contract-fsgit";
import { Counts } from "../../../chrome/rail/changeRows";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { gitDiffStats, listDir, type GitDiffStats } from "../../../lib/fs";
import { invokeOn } from "../../../lib/native";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { folderPath } from "../project/folders";
import type { Checkout } from "./RepoChanges";

export type InnerRepo = { name: string; path: string };

// Added as a project while it was no repo. He may have made it one since: `reposInside` asks the disk.
export const plainPlace = (target: Checkout): boolean => workspaceStore.getSnapshot().workspaces.some(w =>
  w.environmentId === target.environmentId && w.id === target.workspaceId && !w.git && folderPath(w.path) === folderPath(target.cwd));

/** The repos directly inside a folder; null when the folder is a repo itself. */
export async function reposInside(environmentId: string, cwd: string): Promise<InnerRepo[] | null> {
  const gitAt = (path: string) => folderPath(path) + "/.git";
  const inside = (await listDir(environmentId, cwd)).filter(entry => entry.isDir);
  const found = new Set((await invokeOn<FsPathInfo[]>(environmentId, "inspect_paths", { paths: [cwd, ...inside.map(entry => entry.path)].map(gitAt) }))
    .map(info => info.path));
  return found.has(gitAt(cwd)) ? null : inside.filter(entry => found.has(gitAt(entry.path))).map(({ name, path }) => ({ name, path }));
}

/** What a place holds, read once a dialog opens on it: null for a repo, undefined while it is read. */
export function useReposInside(target: Checkout | undefined): InnerRepo[] | null | undefined {
  const plain = !!target && plainPlace(target);
  const key = plain ? JSON.stringify([target.environmentId, target.cwd]) : null;
  const [read, set] = useState<{ key: string; repos: InnerRepo[] | null }>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    const [environmentId, cwd] = JSON.parse(key) as [string, string];
    // A folder that cannot be read says so in the page under this one.
    void reposInside(environmentId, cwd).catch(() => null).then(repos => { if (live) set({ key, repos }); });
    return () => { live = false; };
  }, [key]);
  return !key ? null : read?.key === key ? read.repos : undefined;
}

export function LoadingRepos() {
  return (
    <Bones label="Loading repos">
      {["Website", "Server"].map(name => <div key={name} className="flex h-7 items-center px-3 text-[13px]">{name}</div>)}
    </Bones>
  );
}

/** A project that is a folder and no repo: one line, and the repos in it. With `open` each leads to its changes. */
export function FolderRepos({ label, repos, environmentId, open }: {
  label: string; repos: readonly InnerRepo[]; environmentId: string; open?(repo: InnerRepo): void;
}) {
  const stats = useStats(environmentId, open ? repos : []);
  return (
    <div className="flex min-h-0 flex-col gap-2 overflow-x-hidden overflow-y-auto">
      <p className="px-3 text-[13px] text-muted-foreground">
        {label} is a folder, not a repo.{repos.length ? "" : " It holds no repos."}
      </p>
      {repos.length > 0 && (
        <ul aria-label={"Repos in " + label}>
          {repos.map(repo => {
            const changed = stats.get(repo.path);
            return (
              <li key={repo.path}>
                {open ? (
                  <Button size="sm" variant="ghost" className="w-full min-w-0 justify-between gap-2 px-3 font-normal"
                    aria-label={"Changes in " + repo.name} onClick={() => open(repo)}>
                    <span className="min-w-0 truncate">{repo.name}</span>
                    {changed && changed.files > 0 && <Counts additions={changed.additions} deletions={changed.deletions} />}
                  </Button>
                ) : <span className="flex h-7 items-center px-3 text-[13px]"><span className="min-w-0 truncate">{repo.name}</span></span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function useStats(environmentId: string, repos: readonly InnerRepo[]): ReadonlyMap<string, GitDiffStats> {
  const [stats, set] = useState<ReadonlyMap<string, GitDiffStats>>(new Map());
  const paths = repos.map(repo => repo.path).join("\n");
  useEffect(() => {
    if (!paths) return;
    let live = true;
    // One repo that does not answer leaves its row with no count.
    void Promise.all(paths.split("\n").map(async path => [path, await gitDiffStats(environmentId, path).catch(() => null)] as const))
      .then(all => { if (live) set(new Map(all.flatMap(([path, found]) => found ? [[path, found] as const] : []))); });
    return () => { live = false; };
  }, [environmentId, paths]);
  return stats;
}

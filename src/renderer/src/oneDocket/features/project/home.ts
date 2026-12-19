import { normalizeProjectPath } from "../../../lib/recents";

type Copy = { id: string; environmentId: string; path: string };
type Project = {
  id: string; environmentId: string; workspaceId: string; cwd: string; createdAt?: number;
  mode?: string; archived?: boolean; linkId?: string | null;
};
type Thread = {
  environmentId: string; projectId?: string | null; createdAt: number;
  parentId?: string | null; masterId?: string | null; isMaster?: boolean;
};

const linkOf = (p: Project) => p.linkId ? `link:${p.linkId}` : `${p.environmentId}:${p.id}`;

/**
 * The project a new thread in a repo is filed in, as every copy of it: its
 * rows across the computers that hold the repo, [] when the repo has no root
 * project. A root project is unarchived, `local` and at its copy's own folder.
 *
 * 1. The project of the thread he stands in, when it is one of these.
 * 2. Else the one holding the newest thread he started himself: a master or a
 *    thread with no master, never a batch thread or a subagent.
 * 3. Else the oldest.
 *
 * Copies are matched by link id, so every computer answers the same project.
 */
export function homeProject<P extends Project>(input: {
  repo: readonly Copy[];
  projects: readonly P[];
  threads: readonly Thread[];
  standing?: { environmentId: string; projectId?: string | null } | null;
}): P[] {
  const homes = new Map<string, P[]>();
  const byRow = new Map<string, string>();
  for (const p of input.projects) {
    const copy = input.repo.find(w => w.environmentId === p.environmentId && w.id === p.workspaceId);
    if (!copy || p.archived || p.mode !== "local" || normalizeProjectPath(p.cwd) !== normalizeProjectPath(copy.path)) continue;
    const key = linkOf(p);
    byRow.set(`${p.environmentId}:${p.id}`, key);
    homes.set(key, [...homes.get(key) ?? [], p]);
  }
  const keyOf = (row: { environmentId: string; projectId?: string | null }) =>
    row.projectId ? byRow.get(`${row.environmentId}:${row.projectId}`) : undefined;

  const stood = input.standing && keyOf(input.standing);
  if (stood) return homes.get(stood)!;

  let newest: { key: string; at: number } | undefined;
  for (const t of input.threads) {
    if (t.parentId || (t.masterId && !t.isMaster)) continue;
    const key = keyOf(t);
    if (key && (!newest || t.createdAt > newest.at)) newest = { key, at: t.createdAt };
  }
  if (newest) return homes.get(newest.key)!;

  const born = (rows: readonly P[]) => Math.min(...rows.map(p => p.createdAt ?? 0));
  return [...homes].sort(([a, x], [b, y]) => born(x) - born(y) || (a < b ? -1 : 1))[0]?.[1] ?? [];
}

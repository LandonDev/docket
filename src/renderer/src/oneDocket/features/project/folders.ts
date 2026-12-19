import { normalizeProjectPath } from "../../../lib/recents";

type Project = { cwd: string; mode?: string };

/** A project at its repo's own folder: what One Docket folds into the repo. Any other is a folder of its own. */
export function atRepoRoot(project: Project, repo: { path: string }): boolean {
  return project.mode === "local" && normalizeProjectPath(project.cwd) === normalizeProjectPath(repo.path);
}

/** The name a folder goes by: its last part, on a Mac, the box or a PC. */
export function folderName(cwd: string): string {
  return cwd.split(/[\\/]+/).filter(Boolean).pop() ?? cwd;
}

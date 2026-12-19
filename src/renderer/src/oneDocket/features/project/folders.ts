type Project = { cwd: string; mode?: string };

/** A path with no slash at its end, a Mac's or a PC's, so two spellings of one folder compare equal. */
export function folderPath(path: string): string {
  return path.replace(/[\\/]+$/, "") || "/";
}

/**
 * A project at its repo's own folder: what One Docket folds into the repo. Any other is a folder of
 * its own. The menu, the plan page and search all ask this, so a project is the repo in all or none.
 */
export function atRepoRoot(project: Project, repo: { path: string }): boolean {
  return project.mode === "local" && folderPath(project.cwd) === folderPath(repo.path);
}

/** The name a folder goes by: its last part, on a Mac, the box or a PC. */
export function folderName(cwd: string): string {
  return cwd.split(/[\\/]+/).filter(Boolean).pop() ?? cwd;
}

/**
 * Which host a path opens on. A path alone says nothing about where it
 * lives: `/tmp/shot.png` exists on the box when a box thread wrote it, and
 * the Mac has nothing there. The catalog knows the roots each host holds
 * (its projects and workspaces), and a thread knows its own host; this is
 * the one rule the file tabs, the media viewer, the transcript's path chips
 * and "Open on the Mac" all follow. Pure: no store, no registry.
 */

export type PathHostInput = {
  /** Hosts whose catalog roots (a project cwd or a workspace path) hold the path. */
  owners: readonly string[];
  /** The host of the thread that named the path, when a thread did. */
  threadHost?: string;
  /** Environment zero: this machine. */
  primary: string;
};

/**
 * A catalog root is a definite answer: a box project's file is on the box,
 * a Mac project's file the box thread fetched through the bridge is on the
 * Mac. Outside every root the thread's host is the only thing that knows
 * the path, so it wins over this machine; with no thread (the file tree,
 * search, a drop) the path is one the person opened here. A press on a link
 * asks the computers instead (lib/links/find.ts).
 */
export function hostForPath({ owners, threadHost, primary }: PathHostInput): string {
  if (threadHost && owners.includes(threadHost)) return threadHost;
  return owners[0] ?? threadHost ?? primary;
}

/** A file under a Mac's home. */
const MAC_HOME = /^\/Users\/[^/]+\/./;
export const underMacHome = (path: string): boolean => MAC_HOME.test(path);

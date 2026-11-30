import { nameInLine } from "./hostWords";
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
  /** The Mac that thread's bridge reaches, when the thread runs on a host that is not a Mac (lib/macBridge.ts). */
  bridgeMac?: string;
  /** The path itself, read only with `bridgeMac`. */
  path?: string;
  /** Environment zero: this machine. */
  primary: string;
};

/**
 * A catalog root is a definite answer: a box project's file is on the box,
 * a Mac project's file the box thread fetched through the bridge is on the
 * Mac. Outside every root the thread's host is the only thing that knows
 * the path, so it wins over this machine; with no thread (the file tree,
 * search, a drop) the path is one the person opened here. One exception:
 * a box thread with the Mac bridge that names a file under a Mac home
 * (`/Users/<name>/…`: its Downloads, its Desktop) found it on that Mac, the
 * one Mac it can reach, since its own host has no such folder.
 */
export function hostForPath({ owners, threadHost, primary, bridgeMac, path }: PathHostInput): string {
  if (threadHost && owners.includes(threadHost)) return threadHost;
  if (owners[0]) return owners[0];
  return bridgeMac && path && MAC_HOME.test(path) ? bridgeMac : (threadHost ?? primary);
}

/** A file under a Mac's home. */
const MAC_HOME = /^\/Users\/[^/]+\/./;
export const underMacHome = (path: string): boolean => MAC_HOME.test(path);

/**
 * The line under "Couldn't open <name>" when a read failed on `hostName`
 * (null for this machine). The server's message carries the path and
 * node's spelling; the header already names the file, so a missing one
 * says where it is missing from and nothing else.
 */
export function openFailureText(message: string, hostName: string | null): string {
  if (/\bENOENT\b/.test(message)) return missingFileText(hostName);
  return fenceWords(message, hostName) ?? message;
}

/**
 * The path fence's refusal of a read (remote/fence.ts) as one line, or null for anything else: his own desktop reads
 * any file but keys and sign-ins, so a refusal is either one of those or a key that may read only project files.
 * The Code viewer and Work's error words both say it this way.
 */
export function fenceWords(message: string, hostName: string | null): string | null {
  const Host = hostName ?? "That computer";
  if (/^forbidden: \S+ names a key or sign-in/i.test(message)) return `${Host} does not share keys or sign-ins.`;
  if (/^forbidden: fs\.\S+ is outside app-managed roots/i.test(message)) return `${Host} lets this device open only the files of its projects.`;
  return null;
}

/** A missing file, said the same way by the editor and the media viewer. */
export function missingFileText(hostName: string | null): string {
  return hostName ? `No such file on ${nameInLine(hostName)}.` : "No such file.";
}

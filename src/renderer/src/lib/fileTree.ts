import { hostOfCwd } from "./tcserver/projects";
import { listDir, type FsEntry } from "./fs";
import { pathSegments } from "./fileName";
import { joinPath, parentPath } from "./paths";

const expandedByProject = new Map<string, Set<string>>();
const selectedByProject = new Map<string, string | null>();
const dirs = new Map<string, FsEntry[]>();
/** Each folder's last listing that came back: a tree draws these first, and under its retry line after a failed ask. */
const lastGood = new Map<string, FsEntry[]>();
/** The newest ask still out for each folder. Only its answer is kept: an ask that a refresh passed answers its caller alone. */
const asks = new Map<string, Promise<FsEntry[]>>();
const listeners = new Set<() => void>();

const REFRESH_MS = 150;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

export function loadExpanded(cwd: string): Set<string> {
  const saved = expandedByProject.get(cwd);
  return saved ? new Set(saved) : new Set([cwd]);
}

export function saveExpanded(cwd: string, expanded: Set<string>) {
  expandedByProject.set(cwd, new Set(expanded));
}

export function loadSelected(cwd: string): string | null {
  return selectedByProject.get(cwd) ?? null;
}

export function saveSelected(cwd: string, path: string | null) {
  selectedByProject.set(cwd, path);
}

/** Cached `listDir` — same path stays instant when the tree remounts. */
export function peekDir(path: string): FsEntry[] | null {
  return dirs.get(path) ?? null;
}

/** The folder's last good rows, kept through a refresh and a failed ask; gone only when the folder is forgotten. */
export function lastListed(path: string): FsEntry[] | null {
  return lastGood.get(path) ?? null;
}

export function listCachedDir(path: string): Promise<FsEntry[]> {
  const hit = dirs.get(path);
  if (hit) return Promise.resolve(hit);
  const out = asks.get(path);
  if (out) return out;
  const newest = () => asks.get(path) === ask && asks.delete(path);
  const ask: Promise<FsEntry[]> = listDir(hostOfCwd(path), path).then(
    (entries) => {
      if (newest()) {
        dirs.set(path, entries);
        lastGood.set(path, entries);
      }
      return entries;
    },
    (err: unknown) => {
      newest();
      throw err;
    },
  );
  asks.set(path, ask);
  return ask;
}

export function refreshDir(path: string): Promise<FsEntry[]> {
  dirs.delete(path);
  asks.delete(path);
  return listCachedDir(path);
}

export function forgetDir(path: string) {
  for (const key of [...dirs.keys(), ...lastGood.keys(), ...asks.keys()]) {
    if (key === path || key.startsWith(`${path}/`)) {
      dirs.delete(key);
      lastGood.delete(key);
      asks.delete(key);
    }
  }
}

export function subscribeDirsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** After an agent's write and on window focus (debounced): every listing is out of date, and each tree on screen asks
 *  again for the folders it shows. A folder no tree shows is asked for when one opens it. */
export function notifyDirsChanged() {
  if (typeof document !== "undefined" && document.hidden) return;
  refreshTimer ??= setTimeout(() => void refresh(), REFRESH_MS);
}

async function refresh() {
  // The asks still out answer first, so steady writes on a slow link never keep a listing from being drawn.
  await Promise.allSettled(asks.values());
  refreshTimer = null;
  dirs.clear();
  asks.clear();
  for (const listener of listeners) listener();
}

/** Folder that VS Code would create into, given the explorer selection. */
export function createParentOf(cwd: string, selectedPath: string | null): string {
  if (!selectedPath || selectedPath === cwd) return cwd;
  const parent = parentPath(selectedPath);
  const entry = lastListed(parent)?.find((e) => e.path === selectedPath);
  if (entry?.isDir) return selectedPath;
  if (entry && !entry.isDir) return parent;
  if (peekDir(selectedPath)) return selectedPath;
  return parent;
}

/** Directories whose children change when creating `name` under `parent`. */
export function dirsTouchedByCreate(parent: string, name: string): string[] {
  const segments = pathSegments(name);
  const out = [parent];
  let cur = parent;
  for (let i = 0; i < segments.length - 1; i++) {
    cur = joinPath(cur, segments[i]);
    out.push(cur);
  }
  return out;
}

export function dirsTouchedByMove(from: string, to: string): string[] {
  const fromParent = parentPath(from);
  const toParent = parentPath(to);
  return fromParent === toParent ? [fromParent] : [fromParent, toParent];
}

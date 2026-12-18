import { useSyncExternalStore } from "react";
import type { LayoutEntry, WorkspaceLayout } from "@shared/workspaceLayout";
import { isWindowKey, mergeLayoutEntry, mergeWorkspaceLayout } from "@shared/workspaceLayoutMerge";
import type { WorkspaceLayoutPush } from "@shared/contract-workspaceLayout";
import type { EnvLink } from "./connection/link";
import { registry } from "./connection/registry";
import type { WorkspaceMeta } from "./tcserver/types";
import { workspacePolicy } from "./workspacePolicy";
import type { ColorScheme, ThemePreference } from "./appearance";

/**
 * Light or dark is a choice of each workspace, kept in the workspace layout
 * record by workspace key (src/shared/workspaceLayout.ts), newest wins on
 * every computer. With no choice a workspace is dark, Purdue's job light; a
 * place in no workspace is dark. Both layouts read it here: the key names
 * the workspace the same way One Docket's tabs do.
 */

/** A rule, not a saved choice: his own choice of the workspace wins. */
const LIGHT_BY_DEFAULT = "job:purdue";
export const defaultScheme = (key: string | null): ColorScheme => (key === LIGHT_BY_DEFAULT ? "light" : "dark");

type Answer = Omit<WorkspaceLayoutPush, "push">;
type Link = Pick<EnvLink, "connected" | "request" | "onPush" | "onOpen">;

/** The host's record, or null before its first answer. */
let record: WorkspaceLayout | null = null;
let follow = true;
/** The window's own host's wire id: what "local" and "web" are named in a key. */
let wire: string | null = null;
/** One Docket's key moves (identity): a copy's wire key to its link's, a window key to its wire key. */
let moves: ReadonlyMap<string, string> = new Map();
/** The choices folded through the moves, by the key a workspace is worn under. Null when stale. */
let folded: { fold: ReadonlyMap<string, string>; entries: ReadonlyMap<string, LayoutEntry> } | null = null;
const listeners = new Set<() => void>();
const notify = (): void => {
  folded = null;
  for (const listener of listeners) listener();
};

export function onWorkspaceSchemes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * A choice is kept under the key it was made on, and a key moves: a repo gains a link, a job's window
 * key gets its host's id. Fold the record the way One Docket's layout does (snapshot.ts `moveSavedState`
 * with `mergeLayoutEntry`): the record's own link hints (what Classic has), then the identity's moves.
 */
function foldOf(source: WorkspaceLayout): NonNullable<typeof folded> {
  const fold = new Map<string, string>();
  for (const [from, to] of Object.entries(source.links ?? {})) if (to.value) fold.set(from, to.value);
  for (const [from, to] of moves) fold.set(from, to);
  const entries = new Map<string, LayoutEntry>();
  for (const [key, entry] of Object.entries(source.workspaces ?? {})) {
    if (!entry.scheme) continue;
    const at = fold.get(key) ?? key;
    const row: LayoutEntry = { scheme: entry.scheme };
    const old = entries.get(at);
    entries.set(at, old ? mergeLayoutEntry(old, row) : row);
  }
  return { fold, entries };
}

/** One Docket names its key moves here as its identity learns them. */
export function moveSchemeKeys(next: ReadonlyMap<string, string>): void {
  if (next.size === moves.size && [...next].every(([from, to]) => moves.get(from) === to)) return;
  moves = next;
  notify();
  if (record) writeCache();
}

/** A copy of the folded choices kept for the next window, so it need not wait on the host to wear one. */
const CACHE = "docket.workspaceSchemes.v1";
/** As long as a paired computer may read the layout record's cache after its last confirmation. */
const CACHE_MS = 30 * 24 * 60 * 60 * 1000;
let cached: ReadonlyMap<string, ThemePreference> | null | undefined;

function readCache(): ReadonlyMap<string, ThemePreference> | null {
  if (cached !== undefined) return cached;
  cached = null;
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE) ?? "null") as { at?: unknown; schemes?: unknown } | null;
    if (!saved || typeof saved.at !== "number" || Date.now() - saved.at > CACHE_MS || typeof saved.schemes !== "object" || !saved.schemes) {
      if (saved) localStorage.removeItem(CACHE);
      return cached;
    }
    const schemes = new Map<string, ThemePreference>();
    for (const [key, value] of Object.entries(saved.schemes))
      if (value === "light" || value === "dark" || value === "system") schemes.set(key, value);
    cached = schemes;
  } catch {
    // Storage can be disabled or hold an old shape.
  }
  return cached;
}

function writeCache(): void {
  try {
    if (!record || follow) {
      localStorage.removeItem(CACHE);
      cached = null;
      return;
    }
    const schemes: Record<string, ThemePreference> = {};
    for (const [key, entry] of entriesNow().entries) if (entry.scheme) schemes[key] = entry.scheme.value;
    localStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), schemes }));
    cached = new Map(Object.entries(schemes));
  } catch {
    // Storage can be disabled.
  }
}

function entriesNow(): NonNullable<typeof folded> {
  return (folded ??= foldOf(record ?? {}));
}

/** The workspace's choice, its default where it has none, or undefined while neither the record nor this window's copy can say (the window keeps what it wears). */
export function workspaceChoice(key: string | null): ThemePreference | undefined {
  if (key === null) return defaultScheme(null);
  if (record === null) {
    const cache = readCache();
    return cache ? (cache.get(key) ?? defaultScheme(key)) : undefined;
  }
  const { fold, entries } = entriesNow();
  return entries.get(fold.get(key) ?? key)?.scheme?.value ?? defaultScheme(key);
}

/** May this window change the workspace's choice: a key the record holds, on a computer that writes the layout. */
export const schemeEditable = (key: string | null): boolean =>
  key !== null && key.includes(":") && !isWindowKey(key) && record !== null && !follow;

let send: ((change: WorkspaceLayout) => void) | null = null;

export function setWorkspaceScheme(key: string, value: ThemePreference): void {
  if (!schemeEditable(key) || !record || !send) return;
  const { fold, entries } = entriesNow();
  const target = fold.get(key) ?? key;
  const old = entries.get(target)?.scheme;
  if (old?.value === value) return;
  const change: WorkspaceLayout = { workspaces: { [target]: { scheme: { value, at: Math.max(Date.now(), (old?.at ?? 0) + 1) } } } };
  record = mergeWorkspaceLayout(record, change);
  notify();
  writeCache();
  send(change);
}

export function useWorkspaceScheme(key: string | null): { choice: ThemePreference | undefined; editable: boolean } {
  useSyncExternalStore(onWorkspaceSchemes, entriesNow);
  return { choice: workspaceChoice(key), editable: schemeEditable(key) };
}

/** A window id ("local", "web") as the record names its host. Null while unknown. */
function wireHost(env: string): string | null {
  if (env === "local" || env === "web") return wire;
  return env;
}

/** The key of the workspace a row belongs to: its job (a repo linked into one counts as the job's), else the repo's group. */
export function workspaceKeyOf(row: WorkspaceMeta): string | null {
  const job = row.kind === "work" ? row : workspacePolicy()?.job(row);
  if (job) {
    if (job.sector) return `job:${job.sector}`;
    const host = wireHost(job.environmentId);
    return host && `job:${host}:${job.id}`;
  }
  if (row.linkId) return `code:${row.linkId}`;
  const host = wireHost(row.environmentId);
  return host && `code:${host}:${row.id}`;
}

/** Read the record from the window's primary host and follow its pushes. Answers its stop. */
export function startWorkspaceSchemes(link: Link): () => void {
  let closed = false;
  let generation = 0;
  // The schema carries zod, which the first paint does not. Answers wait on it; every change keeps the order it came in.
  const schema = import("@shared/workspaceLayout");
  let queue = Promise.resolve();
  const inOrder = (step: () => void | Promise<void>): void => {
    queue = queue.then(step).catch(() => {});
  };
  const wear = (next: WorkspaceLayout, nextFollow: boolean): void => {
    if (closed || (next === record && follow === nextFollow)) return;
    record = next;
    follow = nextFollow;
    notify();
    writeCache();
  };
  const take = (answer: Answer): void =>
    inOrder(async () => {
      const incoming = (await schema).parseWorkspaceLayout(answer.workspaceLayout);
      wear(answer.follow || !record ? incoming : mergeWorkspaceLayout(record, incoming), answer.follow);
    });
  // A computer that may not read the layout wears the defaults.
  const refused = (error: unknown): void => {
    if (/forbidden/.test(String(error))) inOrder(() => wear({}, true));
  };
  send = (change) => {
    if (!link.connected) return;
    const sent = generation;
    void link.request<Answer>("workspaceLayout.set", { workspaceLayout: change }).then(
      (answer) => sent === generation && take(answer),
      refused,
    );
  };
  async function exchange(): Promise<void> {
    const opened = ++generation;
    if (wire === null)
      void link.request<{ environmentId: string }>("remote.status", {}).then(
        (status) => {
          if (closed || wire === status.environmentId) return;
          wire = status.environmentId;
          notify();
        },
        () => {},
      );
    try {
      const answer = await link.request<Answer>("workspaceLayout.get", {});
      if (opened === generation) take(answer);
    } catch (error) {
      refused(error);
    }
  }
  const offPush = link.onPush((push) => {
    if (push.push === "workspaceLayout.clear") inOrder(() => wear({}, true));
    if (push.push === "workspaceLayout") take(push);
  });
  const offOpen = link.onOpen(() => void exchange());
  if (link.connected) void exchange();
  return () => {
    closed = true;
    send = null;
    offOpen();
    offPush();
  };
}

/** Follow the primary host's record for the window's life. */
export function followWorkspaceSchemes(): () => void {
  let stop: (() => void) | undefined;
  const off = registry.onLink((link, event) => {
    if (link.environmentId !== registry.primaryEnvironmentId) return;
    stop?.();
    stop = event === "added" ? startWorkspaceSchemes(link) : undefined;
  });
  return () => {
    off();
    stop?.();
  };
}

import {
  MIRROR_ARCHIVED_KEEP_MS,
  MIRROR_MAX_SESSIONS,
  type LaunchMirrorSnapshot,
  type MirrorCursor,
  type MirrorEnvironment,
  type MirrorSummary,
  type MirrorWrite,
} from "@server/shared/launchMirror";
import { isWebMode, readLaunchMirror, writeLaunchMirror } from "../native";
import { registry, savedEnvironment } from "../connection";
import { metaEqual, sessionStore } from "./store";
import { workspaceStore } from "./workspaces";
import type { ProjectMeta, SessionMeta, WorkspaceMeta } from "./types";

/**
 * The launch mirror on the renderer side (CLAUDE.md "Launch: the rail
 * paints from the launch mirror"). At boot `askLaunchMirror` asks preload once
 * for what every host last showed and `hydrateFromLaunchMirror` registers
 * the saved hosts so the rail has their sections, and seeds the session and
 * workspace stores, all before the first render and before any socket.
 * Then `installLaunchMirrorWriter` keeps the mirror current: after every
 * meta or catalog change it diffs each listed host's rows against what it
 * last wrote and sends the difference, coalesced, to the main process.
 */

/** Fields a meta carries only while a turn runs; the mirror leaves them out. */
const TRANSIENT: readonly (keyof SessionMeta)[] = ["activity", "activityKind", "background", "busyWith"];
const TRANSIENT_SET: ReadonlySet<string> = new Set<string>(TRANSIENT);

export const MIRROR_WRITE_DELAY_MS = 750;

/** Whether a meta belongs in the mirror: every live thread, and archived threads within the retention window. */
function keptForMirror(meta: SessionMeta, cutoff: number): boolean {
  return !meta.archived || meta.updatedAt >= cutoff;
}

/** Cap a host's mirror set to `MIRROR_MAX_SESSIONS`: live threads first, then newest `updatedAt` desc. */
function capForMirror(rows: Map<string, SessionMeta>): Map<string, SessionMeta> {
  if (rows.size <= MIRROR_MAX_SESSIONS) return rows;
  const sorted = [...rows.values()].sort(
    (a, b) => Number(a.archived) - Number(b.archived) || b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const kept = new Map<string, SessionMeta>();
  for (let i = 0; i < MIRROR_MAX_SESSIONS; i++) {
    const meta = sorted[i]!;
    kept.set(meta.id, meta);
  }
  return kept;
}

/** Two metas the mirror keeps the same: equal but for the transient fields. A
 *  running thread's push moves its activity and nothing the mirror holds. */
export function sameSummary(a: SessionMeta, b: SessionMeta): boolean {
  if (a === b) return true;
  const left = a as unknown as Record<string, unknown>;
  const right = b as unknown as Record<string, unknown>;
  for (const key in left) {
    if (TRANSIENT_SET.has(key)) continue;
    if (!metaEqual(left[key], right[key])) return false;
  }
  for (const key in right) {
    if (TRANSIENT_SET.has(key) || Object.prototype.hasOwnProperty.call(left, key)) continue;
    if (!metaEqual(undefined, right[key])) return false;
  }
  return true;
}

/** A meta as the mirror keeps it: the same object minus its transient fields. */
export function summarize(meta: SessionMeta): MirrorSummary {
  const out = { ...meta } as Record<string, unknown>;
  for (const key of TRANSIENT) delete out[key];
  return out as unknown as MirrorSummary;
}

/** The mirror's one ask, started at module top (main.tsx) so it rides beside
 *  the index chunk's evaluation; main answers it from its own read while the
 *  server boots. Null at /ui, in a test, or when the read fails. */
export function askLaunchMirror(): Promise<LaunchMirrorSnapshot | null> {
  if (isWebMode() || typeof window === "undefined") return Promise.resolve(null);
  return readLaunchMirror().catch((err: unknown) => {
    console.error("[launch-mirror] read failed", err);
    return null;
  });
}

/** Paint from the mirror. Returns what was read, or null when there is
 *  nothing to paint from (the /ui page, a first launch, a test). */
export function hydrateFromLaunchMirror(snapshot: LaunchMirrorSnapshot | null): LaunchMirrorSnapshot | null {
  if (!snapshot) return null;
  // The saved hosts first, so the rail groups their rows under their own
  // sections from the first frame; loadSavedEnvironments confirms them later.
  // Relayed computers start paused while their carrier box is not yet open (preventing ticket storms at boot);
  // farHosts unpauses them immediately once the carrier opens unless the box's last word said down.
  for (const env of snapshot.environments) {
    const paused = !!env.via && registry.statusOf(env.via).transport !== "open";
    registry.add(savedEnvironment(env), paused ? { paused: true } : undefined);
  }
  sessionStore.hydrate(snapshot.hosts);
  workspaceStore.hydrate(snapshot.hosts);
  return snapshot;
}

export type WriterSessionSource = {
  /** A flush's changed ids, when the source names them: the writer then visits those alone. */
  onMetaChange(listener: (changes?: { ids: ReadonlySet<string> }) => void): () => void;
  metas(): SessionMeta[];
  /** One meta of `metas()` by id; a source without it is diffed whole at each write. */
  listedMetaOf?(id: string): SessionMeta | null;
  cursorOf(environmentId: string): MirrorCursor | null;
  listedEnvironmentIds(): string[];
};
export type WriterCatalogSource = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): { workspaces: readonly WorkspaceMeta[]; projects: readonly ProjectMeta[] };
};
export type WriterDeps = {
  sessions: WriterSessionSource;
  catalog: WriterCatalogSource;
  write(write: MirrorWrite): void;
  delayMs?: number;
  /** Clock for archived retention filtering (defaults to `Date.now`). */
  now?: () => number;
  /** A far computer's environment (lib/farHosts.ts), written with its first list; null for any other host. */
  environmentOf?(environmentId: string): MirrorEnvironment | null;
  /** The document whose `visibilitychange` flushes a pending write at once. */
  doc?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState"> | null;
};

type HostState = {
  /** The metas last written, by id, as the objects they were: identity is the diff. */
  written: Map<string, SessionMeta>;
  /** Whether the host's last write dropped eligible rows to stay under `MIRROR_MAX_SESSIONS`. */
  capped: boolean;
  workspaces: readonly WorkspaceMeta[] | null;
  projects: readonly ProjectMeta[] | null;
  cursor: MirrorCursor | null;
};

/**
 * Keep the mirror current. Only a host whose list has landed this boot is
 * written (a host still painted from the mirror would be rewritten from
 * itself); its first write is `full`, every later one the rows whose meta
 * object changed and the ids that left. Pending writes flush after a quiet
 * `delayMs`, or at once when the page hides.
 */
export function installLaunchMirrorWriter(deps: WriterDeps): () => void {
  const delay = deps.delayMs ?? MIRROR_WRITE_DELAY_MS;
  const clock = deps.now ?? Date.now;
  const hosts = new Map<string, HostState>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;

  /** The ids changed since the last write; null when a change named none (diff every row). */
  let changed: Set<string> | null = new Set();
  /** The hosts listed at the last write: one listed again may have missed changes while it was not. */
  let wasListed = new Set<string>();

  /** Whether a meta moves what the mirror holds for it. */
  const moves = (was: SessionMeta | undefined, now: SessionMeta): boolean => was !== now && (!was || !sameSummary(was, now));

  const flush = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!dirty) return;
    dirty = false;
    const listed = new Set(deps.sessions.listedEnvironmentIds());
    if (listed.size === 0) return;
    const ids = changed;
    changed = new Set();
    const metaOf = deps.sessions.listedMetaOf ? (id: string) => deps.sessions.listedMetaOf!(id) : null;
    // A host's first write, a change that named no ids or a source that cannot
    // look one up diffs every row; otherwise only the changed ids are visited.
    let byHost: Map<string, Map<string, SessionMeta>> | null = null;
    const cutoff = clock() - MIRROR_ARCHIVED_KEEP_MS;
    const needsFullHost = (environmentId: string): boolean => {
      const state = hosts.get(environmentId);
      if (!state || !wasListed.has(environmentId)) return true;
      if (!ids || !metaOf) return true;
      if (!state.capped) return false;
      // When the mirror previously dropped eligible rows to stay under the cap,
      // deleting or archiving a mirrored row frees a slot (or lowers its rank
      // below an excluded live row), so re-evaluate this host's full set once.
      for (const id of ids) {
        const was = state.written.get(id);
        if (!was) continue;
        const raw = metaOf(id);
        const here = raw && raw.environmentId === environmentId && keptForMirror(raw, cutoff) ? raw : null;
        if (!here || (!was.archived && here.archived)) return true;
      }
      return false;
    };
    const fullHosts = new Set<string>();
    for (const environmentId of listed) if (needsFullHost(environmentId)) fullHosts.add(environmentId);
    wasListed = listed;
    if (fullHosts.size > 0) {
      byHost = new Map();
      for (const meta of deps.sessions.metas()) {
        if (!fullHosts.has(meta.environmentId) || !keptForMirror(meta, cutoff)) continue;
        let rows = byHost.get(meta.environmentId);
        if (!rows) byHost.set(meta.environmentId, (rows = new Map()));
        rows.set(meta.id, meta);
      }
    }
    const catalog = deps.catalog.getSnapshot();
    for (const environmentId of listed) {
      let state = hosts.get(environmentId);
      const first = !state;
      if (!state) hosts.set(environmentId, (state = { written: new Map(), capped: false, workspaces: null, projects: null, cursor: null }));
      const write: MirrorWrite = { environmentId };
      const upserts: MirrorSummary[] = [];
      const removed: string[] = [];
      if (fullHosts.has(environmentId)) {
        const rawHost = byHost!.get(environmentId) ?? new Map<string, SessionMeta>();
        state.capped = rawHost.size > MIRROR_MAX_SESSIONS;
        const current = capForMirror(rawHost);
        for (const [id, meta] of current) if (moves(state.written.get(id), meta)) upserts.push(summarize(meta));
        for (const id of state.written.keys()) if (!current.has(id)) removed.push(id);
        state.written = current;
      } else {
        const prev = new Map<string, SessionMeta | undefined>();
        for (const id of ids!) {
          const raw = metaOf!(id);
          const here = raw && raw.environmentId === environmentId && keptForMirror(raw, cutoff) ? raw : null;
          const was = state.written.get(id);
          if (here) {
            if (here !== was) {
              prev.set(id, was);
              state.written.set(id, here);
            }
          } else if (was) {
            prev.set(id, was);
            state.written.delete(id);
          }
        }
        const removedSet = new Set<string>();
        if (state.written.size > MIRROR_MAX_SESSIONS) {
          state.capped = true;
          const capped = capForMirror(state.written);
          for (const id of state.written.keys()) {
            if (capped.has(id)) continue;
            // Only previously-written rows need removal; newly arrived rows
            // that lose the cap are dropped before summarizing or IPC.
            if (!prev.has(id) || prev.get(id) !== undefined) removedSet.add(id);
          }
          state.written = capped;
        }
        for (const [id, was] of prev) {
          const nowMeta = state.written.get(id);
          if (nowMeta) {
            if (moves(was, nowMeta)) upserts.push(summarize(nowMeta));
          } else if (was) {
            removedSet.add(id);
          }
        }
        for (const id of removedSet) removed.push(id);
      }
      if (first) write.full = true;
      const environment = first ? deps.environmentOf?.(environmentId) : null;
      if (environment) write.environment = environment;
      if (upserts.length > 0) write.upserts = upserts;
      if (removed.length > 0) write.removed = removed;
      const cursor = deps.sessions.cursorOf(environmentId);
      if (first || cursor?.seq !== state.cursor?.seq || cursor?.generation !== state.cursor?.generation) {
        write.cursor = cursor;
      }
      const workspaces = catalog.workspaces.filter((w) => w.environmentId === environmentId);
      const projects = catalog.projects.filter((p) => p.environmentId === environmentId);
      if (first || !sameRows(workspaces, state.workspaces)) write.workspaces = workspaces;
      if (first || !sameRows(projects, state.projects)) write.projects = projects;
      const wrote = first || upserts.length > 0 || removed.length > 0 || "cursor" in write || "workspaces" in write || "projects" in write;
      if (!wrote) continue;
      state.cursor = cursor;
      state.workspaces = workspaces;
      state.projects = projects;
      try {
        deps.write(write);
      } catch (err) {
        console.error("[launch-mirror] write failed", err);
      }
    }
  };

  const schedule = (): void => {
    dirty = true;
    if (timer) return;
    timer = setTimeout(flush, delay);
  };
  const onVisibility = (): void => {
    if (deps.doc?.visibilityState === "hidden") flush();
  };
  const onMetas = (changes?: { ids: ReadonlySet<string> }): void => {
    if (!changes || changes.ids.size === 0) changed = null;
    else if (changed) for (const id of changes.ids) changed.add(id);
    schedule();
  };
  const offs = [deps.sessions.onMetaChange(onMetas), deps.catalog.subscribe(schedule)];
  deps.doc?.addEventListener("visibilitychange", onVisibility);
  // The lists that landed before the writer was installed.
  schedule();
  return () => {
    for (const off of offs) off();
    deps.doc?.removeEventListener("visibilitychange", onVisibility);
    if (timer) clearTimeout(timer);
    timer = null;
  };
}

function sameRows<T>(a: readonly T[], b: readonly T[] | null): boolean {
  if (!b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The desktop wiring: the stores, the registry's primary and preload's write. */
export function installLaunchMirror(): () => void {
  if (isWebMode() || typeof window === "undefined") return () => {};
  return installLaunchMirrorWriter({
    sessions: sessionStore,
    catalog: workspaceStore,
    write: writeLaunchMirror,
    environmentOf: (id) => {
      const env = registry.environment(id);
      if (!env?.via) return null;
      return { id, name: env.name, routes: env.routes.map((r) => ({ url: r.url, kind: r.kind })), via: env.via, ...(env.keyId !== undefined ? { keyId: env.keyId } : {}), ...(env.platform ? { platform: env.platform } : {}) };
    },
    doc: document,
  });
}

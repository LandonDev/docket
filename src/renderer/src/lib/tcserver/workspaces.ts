import { useEffect, useSyncExternalStore } from "react";
import { normalizeProjectPath } from "../recents";
import { aliasKeys } from "../linkedRail";
import { resolveTabGroupLabel } from "../tabGroups";
import { registry, type Link } from "../connection";
import { whenOpen, withDeadline } from "../connection/openRead";
import type { ProjectMeta, ServerPush, ThreadDefaults, WireProjectMeta, WireWorkspaceMeta, WorkspaceIcon, WorkspaceMeta } from "./types";
import { BUILT_IN_SCOPE, modelSeed, parseDefaultsScope, type DefaultsScope } from "./defaults";
import { modeForPolicy } from "./access";
import { setNewThreadAccess, setNewThreadModel } from "../session";
import { useRecheckWhileOffline } from "../settingsHome";
import { sameData } from "../keptValue";

/**
 * The server's workspace and project lists, beside `sessionStore`. Both
 * lists load when the socket opens and follow the `workspaces` and
 * `projects` pushes; `refresh()` re-reads them for callers that cannot
 * wait on a push. Icons load lazily, once per workspace per launch.
 */

export type WorkspaceCatalog = {
  workspaces: WorkspaceMeta[];
  projects: ProjectMeta[];
  /** One map for the window's life, filled in place: an icon that lands leaves the catalog as it was and is heard
   *  through `subscribeIcons` alone (`useWorkspaceIcon`). */
  icons: ReadonlyMap<string, WorkspaceIcon>;
  /** Thread defaults per workspace id ("" = global): the set in force there
   *  and whether the scope stores its own. Absent until loaded. */
  defaults: ReadonlyMap<string, DefaultsScope>;
  /** Why a scope's defaults have not loaded (NO_ANSWER past the deadline, a
   *  refusal), until it is asked again or a late answer lands. */
  defaultsErrors: ReadonlyMap<string, string>;
  /** Why a scope's last read failed while an earlier answer is still held in
   *  `defaults`, until a read answers: the value stands, and the failure is said. */
  defaultsStale: ReadonlyMap<string, string>;
  loaded: boolean;
};

const EMPTY: WorkspaceCatalog = {
  workspaces: [],
  projects: [],
  icons: new Map(),
  defaults: new Map(),
  defaultsErrors: new Map(),
  defaultsStale: new Map(),
  loaded: false,
};

const GLOBAL = "";

/** Defaults and rules scopes are per environment: `env|workspaceId` or `env|`. */
export function scopeKey(environmentId: string, workspaceId: string | null | undefined): string {
  return `${environmentId}|${workspaceId ?? GLOBAL}`;
}

type SessionLike = {
  cwd: string;
  projectId?: string | null;
  workspaceId?: string | null;
  /** "work" on a Work thread's row (SessionMeta.scope); absent on a code thread. */
  scope?: string;
};

/** The Work Chats: the Work threads outside every workspace, as "~" is the
 *  code chats' home (the host's WORK_HOME; docs/agents/work-scope.md). No
 *  row and no folder carries it: it is the rail's and the column's key. */
export const WORK_CHATS = "~work";

// ── pure helpers ───────────────────────────────────────────────────────

/**
 * Lookups over a catalog array, built once per array identity: the
 * catalog store hands out the same arrays until a push replaces them, so
 * every consumer that places sessions per meta push pays O(1) per
 * session instead of a linear scan over the projects and workspaces.
 */
type WorkspaceIndex = {
  byId: ReadonlyMap<string, WorkspaceMeta>;
  /** keyed by normalized path; the first workspace at a path wins, as find() did */
  byKey: ReadonlyMap<string, WorkspaceMeta>;
};
const projectIndexes = new WeakMap<readonly ProjectMeta[], ReadonlyMap<string, ProjectMeta>>();
const workspaceIndexes = new WeakMap<readonly WorkspaceMeta[], WorkspaceIndex>();

export function projectIndex(projects: readonly ProjectMeta[]): ReadonlyMap<string, ProjectMeta> {
  let index = projectIndexes.get(projects);
  if (!index) {
    index = new Map(projects.map((p) => [p.id, p]));
    projectIndexes.set(projects, index);
  }
  return index;
}

export function workspaceIndex(workspaces: readonly WorkspaceMeta[]): WorkspaceIndex {
  let index = workspaceIndexes.get(workspaces);
  if (!index) {
    const byId = new Map<string, WorkspaceMeta>();
    const byKey = new Map<string, WorkspaceMeta>();
    for (const w of workspaces) {
      byId.set(w.id, w);
      const key = normalizeProjectPath(w.path);
      if (!byKey.has(key)) byKey.set(key, w);
    }
    index = { byId, byKey };
    workspaceIndexes.set(workspaces, index);
  }
  return index;
}

/** Whether a path is a project that is a folder and no repo (several repos inside, say): nothing there lands a branch. */
export const plainFolderAt = (environmentId: string, path: string): boolean => {
  const found = workspaceByPath(workspaceStore.workspaces, path);
  return !!found && found.environmentId === environmentId && !found.git && found.kind !== "work";
};

export function workspaceByPath(
  workspaces: readonly WorkspaceMeta[],
  path: string | null | undefined,
): WorkspaceMeta | undefined {
  if (!path || path === "~" || path === WORK_CHATS) return undefined;
  return workspaceIndex(workspaces).byKey.get(normalizeProjectPath(path));
}

/**
 * The key a workspace's label, colour and mascot are stored under. Workspace
 * ids keep two folders with the same basename apart; a path the catalog does
 * not know yet (a fresh pick, an archived project) falls back to the basename
 * so nothing is lost before the catalog catches up. A copy linked across
 * hosts answers to its leader's id (lib/linkedRail.ts), so the copies share
 * one label, colour and mascot.
 */
export function workspaceLabelKey(
  workspaces: readonly WorkspaceMeta[],
  path: string,
  fallback: string,
): string {
  const id = workspaceByPath(workspaces, path)?.id;
  return id ? aliasKeys(workspaces).workspaceId(id) : fallback;
}

/**
 * The name the rail gives the workspace at `path` (a label this window saved, else the workspace's own name,
 * `workspace.rename`), or null when no workspace is that folder: then a surface says the folder's name.
 * Search and Notes name a workspace by it, so one thing has one name (LAYOUT "Workspace row").
 */
export function workspaceNameAt(
  workspaces: readonly WorkspaceMeta[],
  path: string | null | undefined,
  labels: Record<string, string>,
): string | null {
  const workspace = workspaceByPath(workspaces, path);
  if (!workspace) return null;
  return resolveTabGroupLabel(aliasKeys(workspaces).workspaceId(workspace.id), labels, workspace.name);
}

export function projectOf(
  projects: readonly ProjectMeta[],
  session: Pick<SessionLike, "projectId">,
): ProjectMeta | undefined {
  return session.projectId ? projectIndex(projects).get(session.projectId) : undefined;
}

/** The workspace a session is filed in: its project's, else its own. A thread
 *  under a project carries no workspace id of its own, so a thread's job is
 *  asked here, never of `workspaceId` alone. */
export function filedWorkspaceIdOf(
  session: Pick<SessionLike, "projectId" | "workspaceId">,
  projects: readonly ProjectMeta[],
): string | null {
  return projectOf(projects, session)?.workspaceId ?? session.workspaceId ?? null;
}

/** Where a session belongs: where it is filed (`filedWorkspaceIdOf`), else the
 *  workspace whose path is its cwd (sessions from before ids). */
export function workspaceIdOf(
  session: SessionLike,
  projects: readonly ProjectMeta[],
  workspaces: readonly WorkspaceMeta[],
): string | null {
  const filed = filedWorkspaceIdOf(session, projects);
  if (filed) return filed;
  // A Work thread outside every workspace is a Work Chat, never a code chat.
  if (session.scope === "work") return WORK_CHATS;
  return workspaceByPath(workspaces, session.cwd)?.id ?? null;
}

// ── store ──────────────────────────────────────────────────────────────

class WorkspaceStore {
  private icons = new Map<string, WorkspaceIcon>();
  private state: WorkspaceCatalog = { ...EMPTY, icons: this.icons };
  private listeners = new Set<() => void>();
  private iconListeners = new Set<() => void>();
  private links = new Map<string, { link: Link; detach: (() => void)[] }>();
  /** Hosts with a re-read out, each with the workspaces of a push that came meanwhile (null: none came). */
  private rereads = new Map<string, string[] | null>();
  /** Writes made to each scope's defaults, by scope: a read that started before the newest write is not stored when
   *  it lands, so an answer older than a save never puts the set it replaced back. */
  private defaultsWrites = new Map<string, number>();
  private writesAt = (key: string): number => this.defaultsWrites.get(key) ?? 0;
  private offRegistry: (() => void) | null = null;
  private iconRequests = new Set<string>();

  /** Follow the registry: one catalog slice per environment. */
  connect(registry: { onLink(listener: (link: Link, event: "added" | "removed") => void): () => void }): void {
    this.offRegistry?.();
    this.offRegistry = registry.onLink((link, event) => {
      if (event === "added") this.attach(link);
      else this.detach(link.environmentId);
    });
  }

  attach(link: Link): void {
    const current = this.links.get(link.environmentId);
    if (current?.link === link) return;
    if (current) this.detach(link.environmentId);
    const detach = [
      link.onPush((push) => this.onPush(push, link.environmentId)),
      link.onOpen(() => void this.refresh(link)),
      // An ask the fall cut off is made again when the link is back: its mark has to see it go.
      link.onClose(() => this.tellIcons()),
    ];
    this.links.set(link.environmentId, { link, detach });
    if (link.connected) void this.refresh(link);
  }

  /** The environment is gone: its workspaces, projects, icons and defaults leave. */
  detach(environmentId: string): void {
    const current = this.links.get(environmentId);
    if (!current) return;
    for (const off of current.detach) off();
    this.links.delete(environmentId);
    const gone = new Set(this.state.workspaces.filter((w) => w.environmentId === environmentId).map((w) => w.id));
    for (const id of gone) this.icons.delete(id);
    const defaults = new Map([...this.state.defaults].filter(([key]) => !key.startsWith(`${environmentId}|`)));
    this.set({
      ...this.state,
      workspaces: this.state.workspaces.filter((w) => w.environmentId !== environmentId),
      projects: this.state.projects.filter((p) => p.environmentId !== environmentId),
      defaults,
    });
    this.tellIcons();
  }

  linkOf(environmentId: string): Link | undefined {
    return this.links.get(environmentId)?.link;
  }

  /** The link a workspace's requests ride on. */
  linkOfWorkspace(workspaceId: string | null | undefined): Link | undefined {
    const workspace = this.workspace(workspaceId);
    return workspace ? this.linkOf(workspace.environmentId) : undefined;
  }

  /** Its computer's link is open: an ask of it now is sent, not refused. Told by `subscribeIcons` as the link's lists come in, and as it closes. */
  inReach(workspaceId: string | null | undefined): boolean {
    return this.linkOfWorkspace(workspaceId)?.connected === true;
  }

  /** Test seam. */
  reset(): void {
    this.offRegistry?.();
    this.offRegistry = null;
    for (const { detach } of this.links.values()) for (const off of detach) off();
    this.links.clear();
    this.iconRequests.clear();
    this.defaultsWrites.clear();
    this.rereads.clear();
    this.icons.clear();
    this.set({ ...EMPTY, icons: this.icons });
    this.tellIcons();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Hears an icon that lands or goes, which the catalog's own listeners do not: each asks for its own, so an account of
   *  many workspaces would draw the whole window once an icon. */
  subscribeIcons = (listener: () => void): (() => void) => {
    this.iconListeners.add(listener);
    return () => {
      this.iconListeners.delete(listener);
    };
  };

  getSnapshot = (): WorkspaceCatalog => this.state;

  /** Restore native path readers to the saved computer even if another host answered first. */
  restorePathOwner(path: string, owner: { id?: string; environmentId: string }) {
    const rows = this.state.workspaces;
    const first = workspaceByPath(rows, path);
    if (!first || ((!owner.id || first.id === owner.id) && first.environmentId === owner.environmentId)) return;
    const matches = owner.id ? rows.filter(row => row.id === owner.id) :
      rows.filter(row => row.environmentId === owner.environmentId && normalizeProjectPath(row.path) === normalizeProjectPath(path));
    const selected = matches.length === 1 ? matches[0] : undefined;
    if (!selected || selected.environmentId !== owner.environmentId || normalizeProjectPath(selected.path) !== normalizeProjectPath(path)) return;
    const workspaces = rows.filter(w => w !== selected);
    workspaces.splice(workspaces.indexOf(first), 0, selected);
    this.set({ ...this.state, workspaces });
  }

  get workspaces(): WorkspaceMeta[] {
    return this.state.workspaces;
  }

  get projects(): ProjectMeta[] {
    return this.state.projects;
  }

  project(id: string | null | undefined): ProjectMeta | undefined {
    return id ? this.state.projects.find((p) => p.id === id) : undefined;
  }

  workspace(id: string | null | undefined): WorkspaceMeta | undefined {
    return id ? this.state.workspaces.find((w) => w.id === id) : undefined;
  }

  /** Paint one host's lists from the launch mirror before its socket is up;
   *  the first `refresh` replaces them. A host the mirror had nothing for
   *  leaves the catalog as it was (so `loaded` stays honest). */
  hydrate(hosts: readonly { environmentId: string; workspaces: unknown[]; projects: unknown[] }[]): void {
    for (const host of hosts) {
      if (host.workspaces.length === 0 && host.projects.length === 0) continue;
      this.merge(
        host.environmentId,
        (host.workspaces as WireWorkspaceMeta[]).map((w) => ({ ...w, environmentId: host.environmentId })),
        (host.projects as WireProjectMeta[]).map((p) => ({ ...p, environmentId: host.environmentId })),
      );
    }
  }

  /** Re-read one environment's lists, then every scope's thread defaults there. */
  async refresh(link: Link): Promise<void> {
    const environmentId = link.environmentId;
    const [workspaces, projects] = await Promise.all([
      link.request<WireWorkspaceMeta[]>("workspace.list"),
      link.request<WireProjectMeta[]>("project.list"),
    ]);
    this.merge(
      environmentId,
      workspaces.map((w) => ({ ...w, environmentId })),
      projects.map((p) => ({ ...p, environmentId })),
    );
    // Its copies can be asked for their icons now, whether or not its lists moved.
    this.tellIcons();
    await this.readDefaults(link, workspaces.map((w) => w.id));
  }

  /** Every scope's thread defaults on one host: one ask where the host takes it (its hello lists `defaults.list`),
   *  else one a scope. */
  private async readDefaults(link: Link, ids: string[]): Promise<void> {
    const environmentId = link.environmentId;
    if (registry.statusOf(environmentId).lastHello?.features?.includes("defaults.list")) await this.loadAllDefaults(link, ids);
    else await Promise.all([null, ...ids].map((id) => this.loadDefaults(environmentId, id)));
  }

  /** Read a host's defaults again after its push. A burst of pushes (a sync pull sends several) makes one read while
   *  one is out, of the newest push's workspaces, never one a push. */
  private reread(environmentId: string, ids: string[]): void {
    if (this.rereads.has(environmentId)) {
      this.rereads.set(environmentId, ids);
      return;
    }
    const link = this.links.get(environmentId)?.link;
    if (!link) return;
    this.rereads.set(environmentId, null);
    void this.readDefaults(link, ids).finally(() => {
      const again = this.rereads.get(environmentId);
      this.rereads.delete(environmentId);
      if (again) this.reread(environmentId, again);
    });
  }

  /** Every scope's defaults on a host in one `defaults.list`; a scope it did not answer, or a failed ask, is read alone. */
  private async loadAllDefaults(link: Link, ids: string[]): Promise<void> {
    const environmentId = link.environmentId;
    const asked = new Map([null, ...ids].map((id) => [scopeKey(environmentId, id), this.writesAt(scopeKey(environmentId, id))] as const));
    let answer: Record<string, unknown>;
    try {
      answer = await withDeadline(link.request<Record<string, unknown>>("defaults.list", { workspaceIds: ids }));
    } catch {
      await Promise.all([null, ...ids].map((id) => this.loadDefaults(environmentId, id)));
      return;
    }
    const next = new Map<string, DefaultsScope>();
    const missing: (string | null)[] = [];
    for (const id of [null, ...ids]) {
      const raw = answer[id ?? ""];
      if (raw === undefined) missing.push(id);
      // Asked before a write to the scope that has since gone out: the write's set stands.
      else if (this.writesAt(scopeKey(environmentId, id)) !== asked.get(scopeKey(environmentId, id))) continue;
      else {
        next.set(scopeKey(environmentId, id), parseDefaultsScope(raw));
        // An answer clears what an earlier read failed with, a first read's or a refresh's.
        this.setDefaultsError(scopeKey(environmentId, id), null);
        this.setDefaultsError(scopeKey(environmentId, id), null, "defaultsStale");
      }
    }
    this.setDefaults(next);
    await Promise.all(missing.map((id) => this.loadDefaults(environmentId, id)));
  }

  /** Replace one environment's slice of the lists; the other hosts' rows stay. An answer that says what is held (each
   *  return of a link brings one) keeps the catalog, so nobody draws for it. */
  private merge(environmentId: string, workspaces?: WorkspaceMeta[], projects?: ProjectMeta[]): void {
    // Path lookups take the first match. Refresh unchanged addresses in place
    // so another computer at the same path cannot take over on a list push.
    function replace(before: WorkspaceMeta[], fresh: WorkspaceMeta[]) {
      const remaining = new Map(fresh.map(row => [row.id, row]));
      const next: WorkspaceMeta[] = [];
      for (const row of before) {
        if (row.environmentId !== environmentId) {
          next.push(row);
          continue;
        }
        const updated = remaining.get(row.id);
        if (updated && normalizeProjectPath(updated.path) === normalizeProjectPath(row.path)) {
          next.push(updated);
          remaining.delete(row.id);
        }
      }
      return next.concat([...remaining.values()]);
    }
    // A computer's projects keep their place in the list, whichever computer answers last.
    function inPlace(before: ProjectMeta[], fresh: ProjectMeta[]) {
      const at = before.findIndex(row => row.environmentId === environmentId);
      const rest = before.filter(row => row.environmentId !== environmentId);
      return at < 0 ? [...rest, ...fresh] : [...rest.slice(0, at), ...fresh, ...rest.slice(at)];
    }
    const held = this.state;
    const nextWorkspaces = workspaces ? replace(held.workspaces, workspaces) : held.workspaces;
    const nextProjects = projects ? inPlace(held.projects, projects) : held.projects;
    const sameWorkspaces = sameData(held.workspaces, nextWorkspaces);
    const sameProjects = sameData(held.projects, nextProjects);
    if (held.loaded && sameWorkspaces && sameProjects) return;
    this.set({
      ...held,
      workspaces: sameWorkspaces ? held.workspaces : nextWorkspaces,
      projects: sameProjects ? held.projects : nextProjects,
      loaded: true,
    });
  }

  /** The thread defaults in force for a workspace on an environment (its
   *  own override, else that host's global set); undefined while nothing
   *  has loaded. */
  defaultsFor(environmentId: string, workspaceId: string | null | undefined): ThreadDefaults | undefined {
    return (
      (workspaceId ? this.state.defaults.get(scopeKey(environmentId, workspaceId)) : undefined) ??
      this.state.defaults.get(scopeKey(environmentId, null))
    )?.defaults;
  }

  /** The scope as the server reports it: effective set + override bit. */
  defaultsAt(environmentId: string, workspaceId: string | null): DefaultsScope | undefined {
    return this.state.defaults.get(scopeKey(environmentId, workspaceId));
  }

  /** Read a scope's defaults once the socket is open. A failure (a refusal,
   *  or no answer past LOAD_DEADLINE_MS) never stores a made-up set: the
   *  scope stays absent with its error for the page to show with Retry, the
   *  caller gets what was there before (else the built-in set), and a late
   *  answer still lands. */
  async loadDefaults(environmentId: string, workspaceId: string | null): Promise<DefaultsScope> {
    const link = this.linkOf(environmentId);
    if (!link) return BUILT_IN_SCOPE;
    const key = scopeKey(environmentId, workspaceId);
    this.setDefaultsError(key, null);
    const asked = this.writesAt(key);
    const read = whenOpen(link)
      .then(() => link.request<unknown>("defaults.get", { workspaceId }))
      .then(parseDefaultsScope)
      .then((scope) => {
        // Asked before a write that has since gone out: the write's set stands; this answer is older than it.
        if (this.writesAt(key) !== asked) return this.state.defaults.get(key) ?? scope;
        this.setDefaults(new Map([[key, scope]]));
        this.setDefaultsError(key, null);
        this.setDefaultsError(key, null, "defaultsStale");
        return scope;
      });
    return withDeadline(read).catch((err: unknown) => {
      const had = this.state.defaults.get(key);
      // A write went out since this read was asked: its answer, not this failure, says what the set is.
      if (this.writesAt(key) !== asked) return had ?? BUILT_IN_SCOPE;
      const why = err instanceof Error ? err.message : String(err);
      // A failed refresh over a held answer keeps the answer and is kept apart, for a page that says both.
      this.setDefaultsError(key, why, had ? "defaultsStale" : "defaultsErrors");
      return had ?? BUILT_IN_SCOPE;
    });
  }

  private setDefaultsError(key: string, error: string | null, which: "defaultsErrors" | "defaultsStale" = "defaultsErrors"): void {
    if ((this.state[which].get(key) ?? null) === error) return;
    const errors = new Map(this.state[which]);
    if (error === null) errors.delete(key);
    else errors.set(key, error);
    this.set({ ...this.state, [which]: errors });
  }

  /** Store a set at the scope, or null to clear it: a workspace falls back
   *  to the global set, the global set to the built-in one. A global change
   *  reaches every workspace without an override of its own. A cleared
   *  workspace is not guessed at: its entry goes until the computer says
   *  what it now follows, read at once, and a failed read leaves it absent
   *  with its error, so every summary of it says so with Retry. */
  async saveDefaults(
    environmentId: string,
    workspaceId: string | null,
    defaults: ThreadDefaults | null,
  ): Promise<void> {
    const link = this.linkOf(environmentId);
    if (!link) return;
    // The one set reaches every place that follows it: a write to it outdates those places' reads too.
    const written = workspaceId === null ? [...this.state.defaults.keys()].filter((key) => key.startsWith(`${environmentId}|`)) : [];
    for (const key of new Set([scopeKey(environmentId, workspaceId), ...written])) this.defaultsWrites.set(key, this.writesAt(key) + 1);
    await link.request("defaults.set", { workspaceId, defaults });
    const next = new Map<string, DefaultsScope>();
    const globalKey = scopeKey(environmentId, null);
    // Where the copy lives does not move with a write.
    const homeOf = (key: string): Pick<DefaultsScope, "home"> => {
      const home = this.state.defaults.get(key)?.home;
      return home ? { home } : {};
    };
    if (workspaceId && !defaults) {
      const key = scopeKey(environmentId, workspaceId);
      const kept = new Map(this.state.defaults);
      kept.delete(key);
      this.set({ ...this.state, defaults: kept });
      this.setDefaultsError(key, null, "defaultsStale");
      void this.loadDefaults(environmentId, workspaceId);
      return;
    }
    if (workspaceId) {
      const key = scopeKey(environmentId, workspaceId);
      next.set(key, { defaults: defaults!, overridden: true, ...homeOf(key) });
    } else {
      const global = defaults ? { defaults, overridden: true } : BUILT_IN_SCOPE;
      next.set(globalKey, { ...global, ...homeOf(globalKey) });
      for (const [key, scope] of this.state.defaults) {
        if (key !== globalKey && key.startsWith(`${environmentId}|`) && !scope.overridden)
          next.set(key, { defaults: global.defaults, overridden: false, ...homeOf(key) });
      }
    }
    this.setDefaults(next);
  }

  private setDefaults(changes: ReadonlyMap<string, DefaultsScope>): void {
    const moved = [...changes].filter(([id, scope]) => !sameData(this.state.defaults.get(id), scope));
    if (moved.length === 0) return;
    const defaults = new Map(this.state.defaults);
    for (const [id, scope] of moved) defaults.set(id, scope);
    this.set({ ...this.state, defaults });
  }

  /** The cached icon, fetching it the first time it is asked for. */
  icon(workspaceId: string): WorkspaceIcon | undefined {
    const cached = this.state.icons.get(workspaceId);
    const link = this.linkOfWorkspace(workspaceId);
    if (cached || !link || this.iconRequests.has(workspaceId)) return cached;
    this.iconRequests.add(workspaceId);
    link
      .request<WorkspaceIcon>("workspace.icon", { workspaceId })
      .then((icon) => {
        this.icons.set(workspaceId, icon);
        this.tellIcons();
      })
      .catch(() => this.iconRequests.delete(workspaceId));
    return undefined;
  }

  private onPush(push: ServerPush, environmentId: string): void {
    if (push.push === "workspaces") {
      this.merge(environmentId, push.workspaces.map((w) => ({ ...w, environmentId })));
      // The host re-sends its workspaces when a synced setting changes (its thread defaults followed the box,
      // remote/rulesSync.ts), and says nothing else: read the defaults again, or a new draft shows the old access.
      this.reread(environmentId, push.workspaces.map((w) => w.id));
    } else if (push.push === "projects") {
      this.merge(environmentId, undefined, push.projects.map((p) => ({ ...p, environmentId })));
    }
  }

  private tellIcons(): void {
    for (const l of this.iconListeners) l();
  }

  private set(next: WorkspaceCatalog): void {
    this.state = next;
    for (const l of this.listeners) l();
  }
}

export const workspaceStore = new WorkspaceStore();

// A new thread's access is his defaults for its host and workspace (lib/session.ts `newThreadAccess`).
setNewThreadAccess((environmentId, workspaceId, projectId) => {
  const d = workspaceStore.defaultsFor(environmentId, workspaceId ?? workspaceStore.project(projectId)?.workspaceId);
  return d ? modeForPolicy(d.permission) : undefined;
});

// And its provider, model and effort: his defaults as loaded, else the built-in (lib/session.ts `withNewThreadModel`).
setNewThreadModel((environmentId, workspaceId, projectId, threadType) =>
  modelSeed(workspaceStore.defaultsFor(environmentId, workspaceId ?? workspaceStore.project(projectId)?.workspaceId) ?? BUILT_IN_SCOPE.defaults, threadType, environmentId),
);

export function useWorkspaceCatalog(): WorkspaceCatalog {
  // The same snapshot serves a static render (bun run ui:preview).
  return useSyncExternalStore(workspaceStore.subscribe, workspaceStore.getSnapshot, workspaceStore.getSnapshot);
}

export function useWorkspaces(): WorkspaceMeta[] {
  return useWorkspaceCatalog().workspaces;
}

export function useProjects(): ProjectMeta[] {
  return useWorkspaceCatalog().projects;
}

export function useWorkspaceIcon(workspaceId: string | null | undefined): WorkspaceIcon | undefined {
  const read = (): WorkspaceIcon | undefined => (workspaceId ? workspaceStore.getSnapshot().icons.get(workspaceId) : undefined);
  const icon = useSyncExternalStore(workspaceStore.subscribeIcons, read, read);
  // A row painted from the launch mirror is there before its computer's link: asked then, it would never have one.
  const lacks = (): boolean => !read() && workspaceStore.inReach(workspaceId);
  const ask = useSyncExternalStore(workspaceStore.subscribeIcons, lacks, lacks);
  useEffect(() => {
    if (workspaceId && ask) workspaceStore.icon(workspaceId);
  }, [workspaceId, ask]);
  return icon;
}

/** A scope's thread defaults on one environment, loading them the first
 *  time they are asked for. `fresh` (the editors) asks again at mount, the
 *  cached set shown meanwhile, and keeps asking while its home reads offline
 *  (settingsHome.ts `useRecheckWhileOffline`): the launch's read may predate
 *  the host's link to the box. */
export function useThreadDefaults(
  environmentId: string,
  workspaceId: string | null | undefined,
  fresh = false,
): DefaultsScope | undefined {
  const { defaults } = useWorkspaceCatalog();
  const scope = defaults.get(scopeKey(environmentId, workspaceId));
  useEffect(() => {
    if (fresh) void workspaceStore.loadDefaults(environmentId, workspaceId ?? null);
  }, [fresh, environmentId, workspaceId]);
  useEffect(() => {
    if (!scope && !fresh) void workspaceStore.loadDefaults(environmentId, workspaceId ?? null);
  }, [scope, fresh, environmentId, workspaceId]);
  useRecheckWhileOffline(fresh ? scope?.home : null, () => void workspaceStore.loadDefaults(environmentId, workspaceId ?? null));
  return scope;
}

/** Why a scope's defaults have not loaded, with a retry; null while they load or once they have. */
export function useThreadDefaultsError(
  environmentId: string,
  workspaceId: string | null | undefined,
): { error: string; retry: () => void } | null {
  const { defaultsErrors } = useWorkspaceCatalog();
  const error = defaultsErrors.get(scopeKey(environmentId, workspaceId));
  if (error === undefined) return null;
  return { error, retry: () => void workspaceStore.loadDefaults(environmentId, workspaceId ?? null) };
}

/** Why the last refresh of a scope's defaults failed while an earlier answer is still held (`defaultsStale`), with a
 *  retry; null while none has failed. The held set is then shown as last read, never as current. */
export function useThreadDefaultsStale(
  environmentId: string,
  workspaceId: string | null | undefined,
): { error: string; retry: () => void } | null {
  const { defaultsStale } = useWorkspaceCatalog();
  const error = defaultsStale.get(scopeKey(environmentId, workspaceId));
  if (error === undefined) return null;
  return { error, retry: () => void workspaceStore.loadDefaults(environmentId, workspaceId ?? null) };
}

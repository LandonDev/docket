import { CONTRACT_VERSION } from "@shared/capabilities";
import { lastSeenAt, LOCAL_ENVIRONMENT_ID, registry, WEB_ENVIRONMENT_ID } from "../../../lib/connection";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { workSwitch } from "../../../lib/workSwitch";
import { hostIdOfLink, localHostId } from "../../../work/shell/actions";
import { projectCatalog } from "./catalog";
import { lifeosFeeds } from "./lifeos";
import { currentLinks, watchLinks, type LinkSource } from "./links";
import { resolveTarget } from "./resolve";
import type { SharedCatalog } from "./shared";
import type { CatalogHost, CatalogSnapshot, Target } from "./types";

export { projectCatalog, resolveTarget };
export type * from "./types";
export type { SharedCatalog } from "./shared";

function readHost(environmentId: string, name: string, local: string | null): CatalogHost {
  const { transport, lastHello: hello } = registry.statusOf(environmentId);
  const id = environmentId === WEB_ENVIRONMENT_ID ? hello?.environmentId : hostIdOfLink(environmentId, hello?.environmentId || local || null);
  const provisional = !id || id === LOCAL_ENVIRONMENT_ID || id === WEB_ENVIRONMENT_ID;
  const host = provisional ? JSON.stringify(["pending", environmentId]) : id;
  const supported = hello && hello.contract >= CONTRACT_VERSION;
  return {
    host,
    environmentId,
    name: hello?.name || name,
    provisional,
    state: transport !== "open" ? "offline" : !supported ? "unsupported" : provisional ? "stale" : "online",
    denied: transport === "unauthorized",
    asOf: lastSeenAt(environmentId),
    workEnabled: workSwitch.hosts().has(environmentId),
    build: hello?.build ?? { platform: registry.environment(environmentId)?.platform },
  };
}

/** Only the frame's enabled lazy provider calls connect. No listeners, reads
 * or mirror creation at module load, and no per-project or per-thread RPC. */
export interface CatalogStore {
  getSnapshot(): CatalogSnapshot;
  subscribe(listener: () => void): () => void;
  resolveTarget(ref: Target): ReturnType<typeof resolveTarget>;
  setShared(value: SharedCatalog | null): void;
  dispose(): void;
}

export function connect(): CatalogStore {
  let disposed = false;
  let snapshot: CatalogSnapshot;
  let shared: SharedCatalog | null = null;
  let local: string | null = null;
  let localRead = false;
  const listeners = new Set<() => void>();
  const sources = new Map<string, LinkSource>();
  const feeds = lifeosFeeds(rebuild);
  function rebuild(): void {
    if (disposed) return;
    const { workspaces, projects } = workspaceStore.getSnapshot();
    const hosts = registry.environmentsSnapshot().map((env) => readHost(env.id, env.name, local));
    for (const host of hosts) {
      const { environmentId: env } = host;
      if (env === LOCAL_ENVIRONMENT_ID && host.provisional && !localRead && registry.link(env)?.connected) {
        localRead = true;
        void localHostId().then((id) => {
          if (disposed || !id) return;
          local = id;
          rebuild();
        });
      }
      host.linksState = sources.get(env)?.state;
    }
    snapshot = projectCatalog({
      hosts,
      workspaces,
      projects,
      links: currentLinks(hosts, sources),
      lifeosProjects: feeds.read(hosts, workspaces),
      shared,
    });
    for (const listener of listeners) listener();
  }

  function sync(): void {
    const enabled = workSwitch.anyOn();
    for (const [id, source] of sources) {
      if (enabled && registry.has(id) && registry.statusOf(id).transport !== "unauthorized") continue;
      source.dispose();
      sources.delete(id);
    }
    if (enabled) {
      for (const link of registry.links()) {
        const id = link.environmentId;
        if (sources.has(id) || registry.statusOf(id).transport === "unauthorized") continue;
        sources.set(id, watchLinks(link, rebuild));
      }
    }
    rebuild();
  }

  // The registry also reports slow requests, and the workspace store loads
  // icons and defaults. None of those events invalidate this projection.
  let native = workspaceStore.getSnapshot();
  let enabled = workSwitch.hosts();
  let statuses = registry.statuses();
  let environments = registry.environmentsSnapshot();
  const detach = [
    workspaceStore.subscribe(() => {
      const next = workspaceStore.getSnapshot();
      if (native.workspaces === next.workspaces && native.projects === next.projects) return;
      native = next;
      rebuild();
    }),
    workSwitch.subscribe(() => {
      if (enabled === workSwitch.hosts()) return;
      enabled = workSwitch.hosts();
      sync();
    }),
    registry.subscribe(() => {
      if (statuses === registry.statuses() && environments === registry.environmentsSnapshot()) return;
      statuses = registry.statuses();
      environments = registry.environmentsSnapshot();
      if (!registry.link(LOCAL_ENVIRONMENT_ID)?.connected) localRead = false;
      sync();
    }),
  ];
  sync();
  return {
    getSnapshot: () => snapshot,
    resolveTarget: (ref: Target) => resolveTarget(snapshot, ref),
    subscribe(listener: () => void) {
      if (!disposed) listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setShared(next: SharedCatalog | null) {
      if (disposed || shared === next) return;
      if (next && snapshot.revision !== null && next.revision < snapshot.revision) return;
      shared = next;
      rebuild();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of detach) off();
      for (const source of sources.values()) source.dispose();
      sources.clear();
      feeds.dispose();
      listeners.clear();
    },
  };
}

export default { version: 1, id: "catalog", connect } as const;

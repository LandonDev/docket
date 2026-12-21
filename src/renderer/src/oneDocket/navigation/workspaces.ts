import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { headlessOf } from "@shared/linkHomes";
import { useWorkspaceLinks } from "../features/combine/useWorkspaceLinks";
import { SECTOR_DIRECTORY_FEATURE } from "@shared/sectorFeature";
import type { SectorResult, SectorSnapshot } from "@shared/work/sectors";
import { registry, useEnvironmentStatuses, useEnvironments, type EnvironmentStatus } from "../../lib/connection";
import { hostFactsStore, useInHisOrder } from "../../lib/hostFacts";
import { useWorkspaceCatalog, workspaceStore } from "../../lib/tcserver/workspaces";
import { useWorkHosts, workSwitch } from "../../lib/workSwitch";
import { localHostId } from "../../work/shell/actions";
import { workspaceIdentity } from "../identity";

import { hostOf, provisional } from "./host";

type Directory = SectorSnapshot["rows"];

function useDirectories(workOn: ReadonlySet<string>) {
  const [directories, set] = useState(new Map<string, Directory>());
  const workKey = [...workOn].sort().join("\n");
  useEffect(() => {
    const allowed = new Set(workKey ? workKey.split("\n") : []);
    const stops = new Map<string, () => void>();
    const off = registry.onLink((link, event) => {
      const env = link.environmentId;
      stops.get(env)?.();
      stops.delete(env);
      if (event === "removed") {
        set(old => {
          if (!old.has(env)) return old;
          const next = new Map(old);
          next.delete(env);
          return next;
        });
        return;
      }
      if (!allowed.has(env)) return;
      let live = true;
      let labels = 0;
      let lastSig: string | null = null;
      function sectors() {
        if (!link.transport?.hello?.features?.includes(SECTOR_DIRECTORY_FEATURE)) return;
        labels += 1;
        const ticket = labels;
        void link.request<SectorResult<SectorSnapshot>>("work.lifeos.sectors", { version: 1 }).then(answer => {
          if (live && ticket === labels) set(old => new Map(old).set(env, answer?.ok ? answer.value.rows : []));
        }).catch(() => {});
      }
      const opened = link.onOpen(() => {
        lastSig = null;
        sectors();
      });
      const pushed = link.onPush(push => {
        if (push.push !== "work.lifeos") return;
        const st = push.status as { lifeos?: { state?: string }; sectorGeneration?: number } | undefined;
        const sig = `${st?.lifeos?.state ?? ""}|${st?.sectorGeneration ?? ""}`;
        if (sig === lastSig) return;
        lastSig = sig;
        if (st?.lifeos?.state && st.lifeos.state !== "connected") {
          // Bump ticket to invalidate any in-flight `sectors()` call and clear stale custom sectors immediately.
          labels += 1;
          set(old => (old.get(env)?.length ? new Map(old).set(env, []) : old));
          return;
        }
        sectors();
      });
      if (link.connected) sectors();
      stops.set(env, () => { live = false; opened(); pushed(); });
    });
    return () => { off(); for (const stop of stops.values()) stop(); };
  }, [workKey]);
  return directories;
}

export { ownerTab as tabFor } from "../identity";

export function useWorkspaces() {
  const native = useWorkspaceCatalog();
  const statuses = useEnvironmentStatuses();
  const workHosts = useWorkHosts();
  const directories = useDirectories(workHosts);
  const ordered = useInHisOrder(useEnvironments());
  const rows = useStore(hostFactsStore, s => s.rows);
  const [local, setLocal] = useState<string | null>(null);
  const localStatus = statuses.get("local");
  useEffect(() => {
    if (localStatus?.transport !== "open" || localStatus.lastHello?.environmentId) return;
    let current = true;
    void localHostId().then(id => { if (current) setLocal(id); });
    return () => { current = false; };
  }, [localStatus]);
  const host = useMemo(() => (env: string) => hostOf(env, statuses.get(env), local), [statuses, local]);
  const input = useMemo(() => {
    const hostIds = new Map<string, string>();
    for (const env of ["local", "web"]) if (!provisional(host(env))) hostIds.set(env, host(env));
    const box = [...statuses].find(([, status]) => headlessOf(status.lastHello?.build))?.[0] ?? null;
    const ownOrder = ordered.filter(e => {
      const kind = box && rows[box]?.[host(e.id)]?.kind;
      return kind === "giver" || kind === "own";
    }).map(e => e.id);
    const sectors: SectorSnapshot["rows"] = [];
    for (const env of new Set([box, registry.primaryEnvironmentId, ...ownOrder])) {
      if (!env || !workHosts.has(env) || statuses.get(env)?.transport === "unauthorized") continue;
      const directory = directories.get(env);
      if (!directory) continue;
      sectors.push(...directory);
    }
    return { primary: registry.primaryEnvironmentId, hostIds, box, ownOrder, sectors };
  }, [host, statuses, ordered, rows, directories, workHosts]);

  const model = useWorkspaceLinks({
    ...input, workspaces: native.workspaces, reachable: reachableHosts(statuses), workOn: workHosts,
  });
  // Re-read live reachability at a press and after a deferred theme change.
  function snapshot() {
    return workspaceIdentity({
      ...input, links: model.links, workspaces: workspaceStore.getSnapshot().workspaces,
      reachable: reachableHosts(registry.statuses()), workOn: workSwitch.hosts(),
    });
  }
  return { native, statuses, workHosts, identity: model.identity, workspaceLinks: model, snapshot, host, local };
}

function reachableHosts(statuses: ReadonlyMap<string, EnvironmentStatus>) {
  const reachable = new Set<string>();
  for (const [env, status] of statuses) {
    if (status.transport === "open" && registry.holds(env) && registry.statusOf(env).transport === "open") reachable.add(env);
  }
  return reachable;
}

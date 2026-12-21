import { useEffect, useState } from "react";
import { headlessOf } from "@shared/linkHomes";
import type { Copy, Home, HomeList } from "@shared/contract-work-home";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import { capsMay } from "../../../lib/linkMayCore";
import type { JobGroup, WorkspaceIdentity } from "../../identity";
import type { WorkspaceLinks } from "../combine";

export function matchingHome(list: HomeList | undefined, job: JobGroup) {
  return list?.homes.find(h => job.key === "job:" + h.sector);
}

export function canRelease(home: Home) {
  return home.status === "missing" || home.status === "removed";
}

export function outOfReach(job: JobGroup, links: WorkspaceLinks, home?: Home) {
  return !job.home || links.state(job) === "offline" || !!home?.status ||
    (!!home && home.home !== links.identity.wireHost(job.home.environmentId));
}

// A window reads the box's claims. Its own process also compares the
// claims with its local rows. No other computer gets asked for local rows.
async function read(env: string | undefined) {
  if (!env) return;
  const link = registry.link(env);
  if (!link?.connected) return;
  try {
    const answer = await link.request<HomeList>("work.home.list", {}, { retry: false });
    if (Array.isArray(answer?.homes) && Array.isArray(answer.copies)) return answer;
  } catch { /* A read-only window may have no access to claims. */ }
}

export function useHomes(open: boolean, identity: WorkspaceIdentity) {
  const statuses = useEnvironmentStatuses();
  const box = [...statuses].find(([, status]) => headlessOf(status.lastHello?.build))?.[0];
  const boxHello = box && statuses.get(box)?.transport === "open" ? statuses.get(box)?.lastHello : null;
  const primary = registry.primaryEnvironmentId;
  const local = primary === "local" && statuses.get(primary)?.transport === "open" ? primary : undefined;
  const localKind = boxHello?.kinds?.[identity.wireHost("local")]?.kind;
  const own = !!local && (localKind === "giver" || localKind === "own");
  const [attempt, retry] = useState(0);
  const [answer, set] = useState<{ list?: HomeList; box?: string }>();
  const direct = boxHello && box && !registry.environment(box)?.via ? box : undefined;
  useEffect(() => {
    if (!open) { set(undefined); return; }
    let live = true;
    set(undefined);
    void Promise.all([read(direct), read(local !== direct ? local : undefined)]).then(([claims, here]) => {
      if (!live) return;
      const list = claims && here ? { ...here, homes: claims.homes, copies: [...claims.copies, ...here.copies] } : claims ?? here;
      set({ list, box: claims ? direct : undefined });
    });
    return () => { live = false; };
  }, [open, attempt, direct, local]);
  return {
    list: answer?.list, loading: !answer, own, local,
    releaseOn: boxHello && direct && answer?.box === direct && capsMay(boxHello, "work.home.release") ? direct : undefined,
    reload() {
      if (box && !boxHello) registry.retry(box);
      retry(n => n + 1);
    },
  };
}
export type Homes = ReturnType<typeof useHomes>;

export async function releaseHome(env: string, home: Home) {
  const link = registry.link(env);
  if (!link?.connected || !canRelease(home)) throw new Error("Check the project’s home again.");
  const { sector, sectorOwner, home: id } = home;
  const result = await link.request<{ released: boolean }>("work.home.release",
    { sector, home: id, ...(sectorOwner ? { sectorOwner } : {}) }, { retry: false });
  if (!result.released) throw new Error("The project’s home changed. Check again.");
}

export async function foldCopy(copy: Copy & { home: string }) {
  const link = registry.link("local");
  if (registry.primaryEnvironmentId !== "local" || !link?.connected) throw new Error("Open this project on the computer with the second copy.");
  const { workspaceId, sector, home, sectorOwner } = copy;
  const result = await link.request<{ folded: boolean }>("work.home.fold",
    { workspaceId, sector, home, ...(sectorOwner ? { sectorOwner } : {}) }, { retry: false });
  if (!result.folded) throw new Error("The project changed. Check its home again.");
}

export type PreviousAddon = { id: string; name: string };

function localCopy() {
  const link = registry.link("local");
  if (registry.primaryEnvironmentId !== "local" || !link?.connected) throw new Error("Open this copy on its own computer.");
  return link;
}

export async function previousAddons(workspaceId: string) {
  const result = await localCopy().request<{ addons: PreviousAddon[] }>("work.home.previous", { workspaceId }, { retry: false });
  return result.addons;
}

export async function removePreviousAddon(workspaceId: string, addonId: string) {
  const result = await localCopy().request<{ removed: boolean }>("work.home.removeAddon", { workspaceId, addonId }, { retry: false });
  if (!result.removed) throw new Error("Check the add-on in Previous settings again.");
}

export async function removeStandIn(workspaceId: string) {
  const link = registry.link("local");
  if (registry.primaryEnvironmentId !== "local" || !link?.connected) throw new Error("The stand-in is out of reach.");
  const result = await link.request<{ removed: boolean }>("work.standIn.remove", { workspaceId }, { retry: false });
  if (!result.removed) throw new Error("Check this stand-in for threads or pending sends.");
}

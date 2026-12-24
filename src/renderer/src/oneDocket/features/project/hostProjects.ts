import { useEffect, useSyncExternalStore } from "react";
import type { TrackerOverview, TrackerProject } from "@shared/work/tracker";
import { registry } from "../../../lib/connection";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";

/** `rows`: null until the home first answers. `failed`: its last answer had no word from LifeOS. */
type Read = { rows: readonly TrackerProject[] | null; reading: boolean; failed: boolean };
const NONE: Read = { rows: null, reading: false, failed: false };
const reads = new Map<string, Read>();
const listeners = new Set<() => void>();

function put(key: string, next: Partial<Read>) {
  reads.set(key, { ...(reads.get(key) ?? NONE), ...next });
  for (const listener of listeners) listener();
}

/** Tests: forget every answer. */
export const resetHostProjectsForTest = () => reads.clear();

async function ask(key: string, environmentId: string, workspaceId: string) {
  if (reads.get(key)?.reading) return;
  put(key, { reading: true });
  try {
    const { jobs } = await registry.linkOf(environmentId).request<TrackerOverview>("work.projects.overview", { workspaceIds: [workspaceId] });
    const job = jobs.find(each => each.workspaceId === workspaceId);
    put(key, job && !job.down ? { rows: job.projects, reading: false, failed: false } : { reading: false, failed: !!job?.down });
  } catch {
    put(key, { reading: false, failed: true });
  }
}

/**
 * A job's live LifeOS projects by its home computer's word (`work.projects.overview`, the tracker's own read), asked
 * each time `on` turns true and kept while the window lives. The host answers it for every computer of his; a LifeOS
 * session of the window's own is handed to some of them only.
 */
export function useHostProjects(job: Pick<WorkspaceMeta, "id" | "environmentId" | "sector"> | null | undefined, on: boolean): Read {
  const environmentId = job?.sector ? job.environmentId : undefined;
  const workspaceId = job?.id;
  const key = `${environmentId}:${workspaceId}`;
  useEffect(() => {
    if (on && environmentId && workspaceId) void ask(key, environmentId, workspaceId);
  }, [on, key, environmentId, workspaceId]);
  return useSyncExternalStore(
    listener => (listeners.add(listener), () => void listeners.delete(listener)),
    () => reads.get(key) ?? NONE,
  );
}

import type { BatchStepSpec } from "@shared/contract-batch";
import type { ProjectEdit, ProjectList, ProjectProposal, ProjectReview } from "@shared/work/workspaceProjects";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import type { JobGroup, JobKey } from "../../identity";

// A workspace's saved project list, as its job home answers `work.projects.list`. The host sends no push for it,
// so the window reads it when a tab's column mounts, when the home's link opens, when the window comes forward
// and after each of his own writes. The last answer is kept across launches: the column draws by project from its
// first frame, and a home out of reach leaves it as he last saw it.

export type Listed = { list: ProjectList | null; state: "loading" | "ready" | "failed" };

const prefix = "docket.oneDocket.projects.v1.";
/** Mount reads reuse a recent answer within this window; window focus, reconnect and writes still refresh immediately. */
const MOUNT_FRESH_MS = 30_000;
const reads = new Map<JobKey, Listed>();
const fetchedAt = new Map<JobKey, number>();
const listeners = new Set<() => void>();
const flights = new Map<JobKey, Promise<void>>();

function saved(key: JobKey): ProjectList | null {
  try {
    const list = JSON.parse(localStorage.getItem(prefix + key) ?? "null");
    return list && Array.isArray(list.projects) && Array.isArray(list.repos) && typeof list.host === "string" ? list : null;
  } catch {
    return null;
  }
}

let version = 0;
/** Counts every change of any list: one stable read for a part that looks lists up by job. */
export const projectsVersion = () => version;

function publish(key: JobKey, next: Listed) {
  reads.set(key, next);
  version++;
  for (const listener of listeners) listener();
}

/** The list as this window holds it. Stable until it changes. */
export function listed(key: JobKey): Listed {
  let read = reads.get(key);
  if (!read) reads.set(key, read = { list: saved(key), state: "loading" });
  return read;
}

/** Tests: forget every list this window holds. */
export function resetProjectsForTest() {
  reads.clear();
  fetchedAt.clear();
  flights.clear();
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Take a list the home just answered: a read's, or a write's reply. */
export function putProjects(key: JobKey, list: ProjectList) {
  try { localStorage.setItem(prefix + key, JSON.stringify(list)); } catch { /* This window still holds it. */ }
  fetchedAt.set(key, Date.now());
  const { projects, repos, looseThreads, host, sector, revision } = list;
  publish(key, { list: { projects, repos, looseThreads, host, sector, revision }, state: "ready" });
}

function homeOf(job: JobGroup) {
  const link = job.home ? registry.link(job.home.environmentId) : undefined;
  return job.home && link?.connected ? { link, workspaceId: job.home.id } : undefined;
}

/** Read the list from the job's home. One read at a time a job; a home out of reach keeps what is held. */
export function readProjects(job: JobGroup, options?: { freshMs?: number }): Promise<void> {
  const home = homeOf(job);
  if (!home) return Promise.resolve();
  const freshMs = options?.freshMs ?? 0;
  const last = fetchedAt.get(job.key);
  if (freshMs > 0 && last !== undefined && Date.now() - last < freshMs && listed(job.key).state === "ready") {
    return Promise.resolve();
  }
  const flying = flights.get(job.key);
  if (flying) return flying;
  const flight = home.link.request<ProjectList>("work.projects.list", { workspaceId: home.workspaceId }).then(
    list => putProjects(job.key, list),
    () => publish(job.key, { list: listed(job.key).list, state: "failed" }),
  ).finally(() => flights.delete(job.key));
  flights.set(job.key, flight);
  return flight;
}

/** The workspace's saved list, read while the caller is mounted. Undefined for a tab with no job. */
/** `reading`: the home is in reach and its first answer is on its way, with nothing kept from before. */
export function useProjects(job: JobGroup | null | undefined): (Listed & { reading: boolean }) | undefined {
  const env = job?.home?.environmentId;
  const statuses = useEnvironmentStatuses();
  const open = !!env && statuses.get(env)?.transport === "open";
  // The job's identity changes on every catalog push: its home is what a read depends on, so the
  // effect keys on that and reads the latest job through an effect event.
  const key = job?.key;
  const homeId = job?.home?.id;
  const readLatest = useEffectEvent((freshMs = 0) => {
    if (job) void readProjects(job, { freshMs });
  });
  const wasOpen = useRef(open);
  useEffect(() => {
    const reconnected = open && !wasOpen.current;
    wasOpen.current = open;
    if (!key || !open) return;
    // Refresh immediately on link reconnect (false -> true); reuse a fresh mount read within MOUNT_FRESH_MS.
    readLatest(reconnected ? 0 : MOUNT_FRESH_MS);
    const onFocus = () => readLatest(0);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [key, env, homeId, open]);
  const read = useSyncExternalStore(subscribe, () => (job ? listed(job.key) : undefined));
  return read && { ...read, reading: open && read.state === "loading" && !read.list };
}

// His press alone: only a control in his own window calls these (the host checks `mustBePerson`).

function ask<T>(job: JobGroup, method: string, params: object): Promise<T> {
  const home = homeOf(job);
  if (!home) return Promise.reject(new Error(job.label + " is out of reach."));
  return home.link.request<T>(method, { workspaceId: home.workspaceId, ...params });
}

type Review = Omit<ProjectReview, "workspaceId">;

/** Preview the list with his edits so far. Writes nothing. */
export const proposeProjects = (job: JobGroup, review: Review) => ask<ProjectProposal>(job, "work.projects.propose", review);

export async function applyProjects(job: JobGroup, review: Review, revision: string) {
  const list = await ask<ProjectList>(job, "work.projects.apply", { ...review, revision });
  putProjects(job.key, list);
  return list;
}

export async function editProject(job: JobGroup, revision: string, edit: ProjectEdit) {
  const list = await ask<ProjectList>(job, "work.projects.edit", { revision, edit });
  putProjects(job.key, list);
  return list;
}

/** His project's whole list of ship steps (docs/agents/ship-steps.md), against the list revision he read. */
export async function setSteps(job: JobGroup, revision: string, projectId: string, steps: BatchStepSpec[]) {
  const list = await ask<ProjectList>(job, "work.projects.setSteps", { revision, projectId, steps });
  putProjects(job.key, list);
  return list;
}

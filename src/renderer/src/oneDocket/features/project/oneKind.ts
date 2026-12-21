import type { WorkspaceWorkSettings } from "@shared/work";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import type { JobGroup, JobKey } from "../../identity";

// His flip for one kind of thread, as this window last read it from the job's home (`work.workspace.get`). The
// new shape's screens (docs/agents/one-docket.md) draw only for a flipped workspace; with it off, or not
// yet read, One Docket looks as it did. The last answer is kept across launches so the first frame matches.

const prefix = "docket.oneDocket.oneKind.v1.";
/** Mount reads reuse a recent answer within this window so tab switches do not re-fetch `work.workspace.get`. */
const FRESH_MS = 30_000;
const held = new Map<JobKey, boolean>();
/** Freshness timestamps keyed by `${key}\0${env}\0${workspaceId}` (or bare `key` after a local `putOneKind`). */
const fetchedAt = new Map<string, number>();
const flights = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

function saved(key: JobKey) {
  try { return localStorage.getItem(prefix + key) === "1"; } catch { return false; }
}

/** Tests: forget cached oneKind read timestamps and in-flight requests. */
export function resetOneKindForTest() {
  held.clear();
  fetchedAt.clear();
  flights.clear();
}

/** Whether a job's workspace is flipped, as held. Off until read. */
export function readOneKind(key: JobKey): boolean {
  let on = held.get(key);
  if (on === undefined) held.set(key, on = saved(key));
  return on;
}

/** Take the flip the home answered: a read's, or his switch's save. */
export function putOneKind(key: JobKey, on: boolean, reqKey?: string) {
  try {
    if (on) localStorage.setItem(prefix + key, "1");
    else localStorage.removeItem(prefix + key);
  } catch { /* This window still holds it. */ }
  const now = Date.now();
  if (reqKey) fetchedAt.set(reqKey, now);
  else {
    fetchedAt.set(key, now);
    const keyPrefix = `${key}\0`;
    for (const existing of fetchedAt.keys()) {
      if (existing.startsWith(keyPrefix)) fetchedAt.set(existing, now);
    }
  }
  if (readOneKind(key) === on) return;
  held.set(key, on);
  for (const listener of listeners) listener();
}

export function subscribeOneKind(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The flip of a job's workspace, read from its home while mounted. False for a tab with no job. */
export function useOneKind(job: JobGroup | null | undefined): boolean {
  const env = job?.home?.environmentId;
  const workspaceId = job?.home?.id;
  const key = job?.key;
  const open = useEnvironmentStatuses().get(env ?? "")?.transport === "open";
  const wasOpen = useRef(open);
  useEffect(() => {
    const reconnected = open && !wasOpen.current;
    wasOpen.current = open;
    if (!key || !env || !workspaceId || !open) return;
    const reqKey = `${key}\0${env}\0${workspaceId}`;
    const last = fetchedAt.get(reqKey) ?? fetchedAt.get(key);
    if (!reconnected && last !== undefined && Date.now() - last < FRESH_MS) return;
    if (flights.has(reqKey)) return;
    const link = registry.link(env);
    if (!link) return;
    const req = link.request<WorkspaceWorkSettings>("work.workspace.get", { workspaceId }, { retry: false })
      .then(
        settings => {
          putOneKind(key, settings?.oneKind === true, reqKey);
        },
        () => { /* Keep what is held. */ },
      )
      .finally(() => {
        if (flights.get(reqKey) === req) flights.delete(reqKey);
      });
    flights.set(reqKey, req);
  }, [key, env, workspaceId, open]);
  return useSyncExternalStore(subscribeOneKind, () => (key ? readOneKind(key) : false));
}

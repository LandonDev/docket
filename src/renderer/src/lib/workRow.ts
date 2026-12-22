import { useSyncExternalStore } from "react";
import { carriesJob } from "@shared/work/sessionScope";
import type { SessionMeta } from "@shared/events";
import { sessionStore } from "./tcserver/store";
import { useWorkspaces } from "./tcserver/workspaces";

// Whether a row is Work's, read from the row, never the Work switch: every surface that hides a code part asks here.

type ThreadRow = { scope?: string | null; workspaceId?: string | null } | null | undefined;

export const isWorkThread = (row: ThreadRow): boolean => row?.scope === "work";

/** The row says it carries a job, in the job or in one of its repos: what shows a job's things on a thread (its items, head and Results) asks this. What hides a code part asks `isWorkThread`. */
export const isJobThread = (row: Pick<SessionMeta, "scope" | "linkFrom"> | null | undefined): boolean => !!row && carriesJob(row);

export const isWorkWorkspace = (row: { kind?: string | null } | null | undefined): boolean => row?.kind === "work";

/** Stamped Work, or a draft in a Work workspace before the host stamps it. */
export const isWorkSession = (session: ThreadRow, workspaces: readonly { id: string; kind?: string | null }[]): boolean =>
  isWorkThread(session) || (!!session?.workspaceId && isWorkWorkspace(workspaces.find((w) => w.id === session.workspaceId)));

export const useWorkSession = (session: ThreadRow): boolean => isWorkSession(session, useWorkspaces());

/** By id, without asking for the thread's rows. */
export function useWorkSessionId(id: string | null | undefined): boolean {
  const workspaces = useWorkspaces();
  return useSyncExternalStore(sessionStore.subscribe, () => isWorkSession(id ? sessionStore.get(id) : undefined, workspaces));
}

/** `isJobThread` by id, a draft in a Work workspace included, without asking for the thread's rows. */
export function useJobSessionId(id: string | null | undefined): boolean {
  const work = useWorkSessionId(id);
  const job = useSyncExternalStore(sessionStore.subscribe, () => isJobThread(id ? sessionStore.metaOf(id) : undefined));
  return work || job;
}

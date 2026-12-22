import { useSyncExternalStore } from "react";
import type { ResolvedContext } from "./projectContext";
import type { Session } from "./session";
import type { ProjectMeta, WorkspaceMeta, SessionMeta } from "./tcserver/types";

// A layout can constrain a new draft to a particular linked checkout.
// The sender asks again after placement, just before the first create.
export type WorkspacePolicy = {
  job(row: WorkspaceMeta): WorkspaceMeta | undefined;
  subscribeSteps?(listener: () => void): () => void;
  step?(id: string): string | undefined;
  heading(id: string): WorkspaceMeta | undefined;
  needsPress(row: SessionMeta): boolean;
  place(context: ResolvedContext, projects: readonly ProjectMeta[]): ResolvedContext | undefined;
  prepare?(draft: Session): Promise<Session> | undefined;
  origin(draft: Pick<Session, "id" | "projectId" | "workspaceId">, environmentId: string): { host: string; workspaceId: string } | undefined;
  /** A job's own thread or draft, or a Work Chat's, takes every thread type and may be a master with no project. The host has the last word. */
  everyType?(row: Place): boolean;
  /** One Docket, in a workspace with one kind of thread: the project a thread lives in, for its head's crumb. */
  projectName?(id: string): string | undefined;
  subscribePlace?(listener: () => void): () => void;
};

/** Where a thread or draft stands, as much as a policy needs to say whose it is. */
export type Place = { environmentId: string; workspaceId?: string | null; projectId?: string | null; scope?: string | null };

const listeners = new Set<() => void>();
export function onWorkspacePolicy(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

let policy: WorkspacePolicy | undefined;
export const workspacePolicy = () => policy;
export function registerWorkspacePolicy(next: WorkspacePolicy) {
  policy = next;
  for (const listener of listeners) listener();
  return () => {
    if (policy !== next) return;
    policy = undefined;
    // Replacing a policy in the same React commit must not flash the old theme.
    queueMicrotask(() => {
      if (!policy) for (const listener of listeners) listener();
    });
  };
}

const CLASSIC_REPO_THREAD = { item: "Open a code thread…", title: "Open a code thread" } as const;
const REPO_THREAD = { item: "Start a thread in a repo…", title: "Start a thread in a repo" } as const;
/** What a task's start in a repo is called: a layout with a policy (One Docket) names no kind of thread; the classic
 *  app, which registers none, keeps its words. */
export const repoThreadWords = () => (policy ? REPO_THREAD : CLASSIC_REPO_THREAD);
/** The same, live. */
export function useRepoThreadWords() {
  return useSyncExternalStore(onWorkspacePolicy, repoThreadWords);
}

/** Whether this place takes every thread type. No layout that says so (the classic app registers none): never. */
export const everyTypeAt = (row: Place | null | undefined): boolean => !!row && !!policy?.everyType?.(row);

/** The same, live: a draft's row follows the policy as a layout registers or drops it. */
export function useEveryType(row: Place): boolean {
  return useSyncExternalStore(onWorkspacePolicy, () => everyTypeAt(row));
}

const progress = new Map<string, string>();
const watching = new Set<() => void>();
export function onDraftProgress(listener: () => void) {
  watching.add(listener);
  return () => { watching.delete(listener); };
}
export const draftProgress = (id: string) => progress.get(id);
export async function withDraftProgress<T>(id: string, line: string, run: () => Promise<T>): Promise<T> {
  progress.set(id, line);
  for (const notify of watching) notify();
  try { return await run(); }
  finally {
    progress.delete(id);
    for (const notify of watching) notify();
  }
}

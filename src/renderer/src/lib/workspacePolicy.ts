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
  /** A draft was opened for a new thread: a layout keeps whose it is before the first picture. */
  opened?(id: string, at: { environmentId: string; workspaceId?: string | null }): void;
  /** A job's repo draft: the computer it will run on. Undefined for any other draft. */
  seat?(draft: DraftPlace): DraftSeat | undefined;
  /** He picked the computer an unsent draft runs on. */
  picked?(id: string, environmentId: string): void;
  origin(draft: Pick<Session, "id" | "projectId" | "workspaceId">, environmentId: string): { host: string; workspaceId: string } | undefined;
  /** A job's own thread or draft, or a Work Chat's, takes every thread type and may be a master with no project. The host has the last word. */
  everyType?(row: Place): boolean;
  /** One Docket, in a workspace with one kind of thread: the project a thread lives in, for its head's crumb. */
  projectName?(id: string): string | undefined;
  subscribePlace?(listener: () => void): () => void;
};

type DraftPlace = Pick<Session, "id" | "environmentId" | "projectId" | "workspaceId">;

export type DraftSeat = {
  /** The computer the thread will run on. */
  on: string;
  /** Why no other computer can take it; absent where another may. */
  only?: string;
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

/** Whether this place takes every thread type. No layout that says so (the classic app registers none): never. */
export const everyTypeAt = (row: Place | null | undefined): boolean => !!row && !!policy?.everyType?.(row);

/** The same, live: a draft's row follows the policy as a layout registers or drops it. */
export function useEveryType(row: Place): boolean {
  return useSyncExternalStore(onWorkspacePolicy, () => everyTypeAt(row));
}

/** He picked the computer a draft runs on; what shows it hears, since the draft itself may not have changed. */
export function pickDraftHost(id: string, environmentId: string): void {
  policy?.picked?.(id, environmentId);
  for (const listener of listeners) listener();
}

/** A draft's seat, live: read again on each render, as his picks and the repo's copies move it. */
export function useDraftSeat(draft: DraftPlace | undefined): DraftSeat | undefined {
  const seat = useSyncExternalStore(onWorkspacePolicy, () => JSON.stringify((draft && policy?.seat?.(draft)) ?? null));
  return (JSON.parse(seat) as DraftSeat | null) ?? undefined;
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

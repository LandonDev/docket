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
};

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

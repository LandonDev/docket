import { useEffect, useState } from "react";
import type { ProjectPlanState } from "@server/shared/contract-projectplan";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { usePlanFile } from "../../../hooks/usePlanFile";
import { registry } from "../../../lib/connection";
import { sessionStore } from "../../../lib/tcserver/store";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { dialogsChunk } from "../../../surfaces/chunks";
import { folderName, folderPath } from "../project/folders";
import type { Checkout } from "./RepoChanges";

const ProjectPlanOptions = dialogsChunk.surface("ProjectPlanOptions");

/**
 * The folders that may hold a plan in a checkout: the repo's own first, each with every project in it.
 * A plan is its folder's file, so this groups by folder alone and asks no project's mode, where
 * `atRepoRoot` does: any project standing in the repo's folder shares the repo's plan.
 */
export function planFolders(projects: readonly { id: string; cwd: string; createdAt?: number }[], repo?: { name: string; path: string }) {
  const folders = new Map<string, { key: string; label: string; ids: string[] }>();
  const root = repo && folderPath(repo.path);
  for (const p of [...projects].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))) {
    const key = folderPath(p.cwd);
    const row = folders.get(key) ?? { key, label: key === root ? repo!.name : folderName(key), ids: [] };
    row.ids.push(p.id);
    folders.set(key, row);
  }
  return [...folders.values()].sort((a, b) => Number(b.key === root) - Number(a.key === root));
}

/** One answer for a folder: the plan is the folder's file, and its thread is the newest any project there holds. */
export function planOf(states: readonly (ProjectPlanState | null)[], startedAt: (sessionId: string) => number) {
  const found = states.filter(s => s !== null);
  const held = found.filter(s => s.sessionId).sort((a, b) => startedAt(b.sessionId!) - startedAt(a.sessionId!));
  return held[0] ?? found[0] ?? null;
}

export function RepoPlan({ target, close }: { target: Checkout; close(): void }) {
  const [picked, pick] = useState<string>();
  const catalog = useWorkspaceCatalog();
  const folders = planFolders(
    catalog.projects.filter(p => !p.archived && p.environmentId === target.environmentId && p.workspaceId === target.workspaceId),
    catalog.workspaces.find(w => w.environmentId === target.environmentId && w.id === target.workspaceId));
  // Projects that share a folder share its plan: he is asked only where the folders differ.
  const folder = folders.length === 1 ? folders[0] : folders.find(f => f.key === picked);
  if (folder) return <Plan key={folder.key} projectIds={folder.ids} env={target.environmentId} close={close} />;
  if (!folders.length) return <p className="text-[13px] text-muted-foreground">No project plan</p>;
  return folders.map(f => (
    <Button key={f.key} variant="ghost" size="sm" className="justify-start" onClick={() => pick(f.key)}>
      <span className="truncate">{f.label}</span>
    </Button>
  ));
}

function Plan({ projectIds, env, close }: { projectIds: readonly string[]; env: string; close(): void }) {
  const [state, set] = useState<ProjectPlanState | null | "offline">();
  const ids = projectIds.join("\n");
  useEffect(() => {
    let live = true;
    const link = registry.link(env);
    if (!link) { set("offline"); return; }
    // One project's failed answer hides no other's plan: the error shows only when none came back.
    void Promise.allSettled(ids.split("\n").map(projectId => link.request<ProjectPlanState | null>("projectPlan.get", { projectId })))
      .then(all => {
        if (!live) return;
        const answers = all.flatMap(a => a.status === "fulfilled" ? [a.value] : []);
        set(answers.length ? planOf(answers, id => sessionStore.get(id)?.createdAt ?? 0) : "offline");
      });
    return () => { live = false; };
  }, [env, ids]);
  const plan = state === "offline" ? null : state;
  const doc = usePlanFile(plan?.exists ? plan.path : null, false);
  if (state === undefined) return <Bones label="Loading plan"><div>Open the plan</div></Bones>;
  if (!plan?.sessionId) return (
    <p role="status" className="text-[13px] text-muted-foreground">
      {state === "offline" ? "Could not load the plan." : "No project plan"}
    </p>
  );
  const id = plan.sessionId;
  const session = sessionStore.get(id);
  function open(sessionId: string) {
    if (!registry.link(env)?.connected) return;
    close();
    sessionStore.requestOpen(sessionId);
  }
  return (
    <>
      <Button size="sm" variant="ghost" className="justify-start" onClick={() => open(id)}>Open the plan</Button>
      {session && doc && <ProjectPlanOptions session={session} doc={doc} state={plan} compact onStarted={open} onChanged={close} />}
    </>
  );
}

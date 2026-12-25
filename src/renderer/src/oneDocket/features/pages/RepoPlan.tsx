import { useEffect, useState, type ReactNode } from "react";
import type { ProjectPlanState } from "@server/shared/contract-projectplan";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { usePlanFile } from "../../../hooks/usePlanFile";
import { registry } from "../../../lib/connection";
import { sessionStore, useSessionMetaValue, useSessionTitles, useWanted } from "../../../lib/tcserver/store";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { dialogsChunk } from "../../../surfaces/chunks";
import { folderName, folderPath } from "../project/folders";
import { FolderRepos, LoadingRepos, useReposInside } from "./FolderRepos";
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

/** `_titles` moves as the plans' threads land: when each began is read again then. */
const newestOf = (answers: readonly (ProjectPlanState | null)[], _titles: string) => planOf(answers, id => sessionStore.get(id)?.createdAt ?? 0);

export function RepoPlan({ target, close }: { target: Checkout; close(): void }) {
  const catalog = useWorkspaceCatalog();
  const place = catalog.workspaces.find(w => w.environmentId === target.environmentId && w.id === target.workspaceId);
  const folders = planFolders(
    catalog.projects.filter(p => !p.archived && p.environmentId === target.environmentId && p.workspaceId === target.workspaceId), place);
  // The repo's own plan, or the one of the folder the thread on screen works in: he is never asked which.
  const at = folderPath(target.cwd);
  const folder = folders.find(f => f.key === at) ?? folders[0];
  const none = <NoPlan target={target} label={place?.name ?? folderName(at)} />;
  if (!folder) return none;
  return <Plan key={folder.key} projectIds={folder.ids} env={target.environmentId} none={none} close={close} />;
}

/** No plan here. A folder of repos says what it is and what it holds. */
function NoPlan({ target, label }: { target: Checkout; label: string }) {
  const inside = useReposInside(target);
  if (inside === undefined) return <LoadingRepos />;
  if (inside) return <div role="status" className="-mx-3"><FolderRepos label={label} repos={inside} environmentId={target.environmentId} /></div>;
  return <p role="status" className="text-[13px] text-muted-foreground">No project plan</p>;
}

function Plan({ projectIds, env, none, close }: { projectIds: readonly string[]; env: string; none: ReactNode; close(): void }) {
  const [answers, set] = useState<(ProjectPlanState | null)[] | "offline">();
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
        set(answers.length ? answers : "offline");
      });
    return () => { live = false; };
  }, [env, ids]);
  // Which plan is newest, and its options, are its thread's to say, archived by now or not.
  const threads = Array.isArray(answers) ? answers.flatMap(a => a?.sessionId ?? []) : [];
  useWanted(threads);
  const titles = useSessionTitles(threads);
  const plan = Array.isArray(answers) ? newestOf(answers, titles) : null;
  const held = useSessionMetaValue(plan?.sessionId, () => true);
  const doc = usePlanFile(plan?.exists ? plan.path : null, false);
  if (answers === undefined) return <Bones label="Loading plan"><div>Open the plan</div></Bones>;
  if (!plan?.sessionId) return answers === "offline"
    ? <p role="status" className="text-[13px] text-muted-foreground">Could not load the plan.</p> : none;
  const id = plan.sessionId;
  const session = held && sessionStore.get(id);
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

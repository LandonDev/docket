import { useEffect, useState } from "react";
import type { ProjectPlanState } from "@server/shared/contract-projectplan";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { usePlanFile } from "../../../hooks/usePlanFile";
import { registry } from "../../../lib/connection";
import { sessionStore } from "../../../lib/tcserver/store";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { dialogsChunk } from "../../../surfaces/chunks";
import type { Checkout } from "./RepoChanges";

const ProjectPlanOptions = dialogsChunk.surface("ProjectPlanOptions");

export function RepoPlan({ target, close }: { target: Checkout; close(): void }) {
  const [picked, pick] = useState<string>();
  const projects = useWorkspaceCatalog().projects.filter(p => !p.archived &&
    p.environmentId === target.environmentId && p.workspaceId === target.workspaceId);
  const project = projects.length === 1 ? projects[0] : projects.find(p => p.id === picked);
  if (project) return <Plan key={project.id} projectId={project.id} env={target.environmentId} close={close} />;
  if (!projects.length) return <p className="text-[13px] text-muted-foreground">No project plan</p>;
  return projects.map(p => (
    <Button key={p.id} variant="ghost" size="sm" className="justify-start" onClick={() => pick(p.id)}>
      <span className="truncate">{p.name}</span>
    </Button>
  ));
}

function Plan({ projectId, env, close }: { projectId: string; env: string; close(): void }) {
  const [state, set] = useState<ProjectPlanState | null | "offline">();
  useEffect(() => {
    let live = true;
    const link = registry.link(env);
    if (!link) { set("offline"); return; }
    void link.request<ProjectPlanState | null>("projectPlan.get", { projectId })
      .then(value => { if (live) set(value); }, () => { if (live) set("offline"); });
    return () => { live = false; };
  }, [env, projectId]);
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

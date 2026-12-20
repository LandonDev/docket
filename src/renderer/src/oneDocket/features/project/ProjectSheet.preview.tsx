import type { BatchStepSpec } from "@shared/contract-batch";
import type { WorkspaceLink } from "@shared/contract-work-links";
import type { ProjectList } from "@shared/work/workspaceProjects";
import { workspaceIdentity } from "../../identity";
import { listed, putProjects } from "../projects/store";
import { ProjectSheet } from "./ProjectSheet";

// A project's sheet in a flipped workspace, on made-up names, for `bun run ui:preview
// src/renderer/src/oneDocket/features/project/ProjectSheet.preview.tsx#ProjectSheetPreview`. Rendered by nothing in the app.

type Scene = "loading" | "failed" | "steps" | "none";
const computer = "preview-box";
const sector = "garden";
const name = "Garden";
const job = { environmentId: computer, id: sector, name, path: "/garden", kind: "work", git: false, sector, createdAt: 1 } as const;
const repo = { id: "repo0", environmentId: computer, name: "Plant guide", path: "/sites/0", git: true, createdAt: 1 };
const links: WorkspaceLink[] = [{
  id: repo.id, workHost: computer, workWorkspaceId: sector, workName: name, workSector: sector,
  codeHost: computer, codeWorkspaceId: repo.id, codeName: repo.name, codeLinkId: null, madeAt: 1,
}];
const identity = workspaceIdentity({
  primary: "local", box: computer, reachable: new Set([computer]), workOn: new Set([computer]),
  ownOrder: [], workspaces: [job, repo], links,
});
const group = identity.tabs.find(tab => tab.job)!.job!;
const STEPS: BatchStepSpec[] = [
  { id: "gate", kind: "gate", name: "Gate" },
  { id: "links", kind: "shell", name: "Check links", run: "bun run check:links" },
  { id: "release", kind: "release", name: "Release" },
  { id: "deploy", kind: "deploy", name: "Deploy" },
];
const list = (scene: Scene): ProjectList => ({
  sector, host: computer, revision: "r1", looseThreads: 0,
  repos: [{ homeLinkId: "plant-guide", name: repo.name, workspaceId: repo.id }],
  projects: [{
    id: "beds", name: scene === "none" ? "Seed swaps" : "Raised beds", lifeosProjectId: null,
    homeLinkId: scene === "none" ? null : "plant-guide", branch: null, state: "active",
    steps: scene === "none" ? [] : STEPS, rules: "", updatedAt: 1, members: [], threads: 0, pending: [],
  }],
});
const idle = () => {};

export function ProjectSheetPreview({ scene = "steps" }: { scene?: Scene }) {
  // A loading sheet asks a job no list was put for.
  const shown = scene === "loading" || scene === "failed" ? { ...group, key: `${group.key}:${scene === "loading" ? "unread" : "failed"}` as typeof group.key } : group;
  // A failed read: a job whose read came back refused.
  if (scene === "failed") Object.assign(listed(`${group.key}:failed` as typeof group.key), { list: null, state: "failed" });
  else if (scene !== "loading") putProjects(group.key, list(scene));
  return <ProjectSheet job={shown} projectId="beds" identity={identity} close={idle} />;
}

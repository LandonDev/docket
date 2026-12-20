// bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/projects/ReviewProjects.preview.tsx#ReviewProjectsPreview --fresh --shot --shot-widths 1440,390
// The Review projects sheet drawn from made-up previews: no host is asked. A scene with a dialog open stands in a
// stage, so the dialog lies over the sheet as it does in the window; the others show the whole sheet.
import type { ProjectMember, ProjectProposal, WorkspaceProject } from "@shared/work/workspaceProjects";
import { useState } from "react";
import { workspaceIdentity } from "../../identity";
import { StopMaking } from "./ReviewDialogs";
import { ReviewSheet } from "./ReviewSheet";

export const previewClock = Date.UTC(2026, 11, 19, 18);

const DAY = 86_400_000;
const box = "preview-box";
const REPOS = ["Site", "Maps", "Photos", "Print"];
const link = (repo: string) => "wl_" + repo.toLowerCase();

const identity = workspaceIdentity({
  primary: box, box, ownOrder: [], workOn: new Set([box]), reachable: new Set([box]),
  workspaces: [
    { environmentId: box, id: "atlas", kind: "work", sector: "atlas", name: "Atlas", path: "/atlas", git: false, createdAt: 1 },
    ...REPOS.map((name, index) => ({ environmentId: box, id: name.toLowerCase(), linkId: link(name), name, path: "/" + name.toLowerCase(), git: true, createdAt: index + 2 })),
  ] as Parameters<typeof workspaceIdentity>[0]["workspaces"],
  links: REPOS.map((name, index) => ({
    id: name, workHost: box, workWorkspaceId: "atlas", workName: "Atlas", workSector: "atlas",
    codeHost: box, codeWorkspaceId: name.toLowerCase(), codeLinkId: link(name), codeName: name, madeAt: index + 1,
  })),
});

const code = (name: string, repo: string, branch: string, threads: number, daysAgo = 2): ProjectMember => ({
  kind: "code", ref: `${link(repo)}:${branch}`, name, rowId: null, homeLinkId: link(repo), branch, mode: "worktree",
  threads, lastUsed: previewClock - daysAgo * DAY, archived: false,
});
const lifeos = (name: string, threads = 0): ProjectMember => ({
  kind: "lifeos", ref: "life_" + name.toLowerCase().replace(/\W+/g, "_"), name, rowId: null, homeLinkId: null, branch: null, mode: null,
  threads, lastUsed: null, archived: false,
});
function project(name: string, members: ProjectMember[], partial: Partial<WorkspaceProject> = {}): WorkspaceProject {
  const home = members.find(member => member.kind === "code");
  const life = members.find(member => member.kind === "lifeos");
  return {
    id: "p_" + name.toLowerCase().replace(/\W+/g, "_"), name, lifeosProjectId: life?.ref ?? null, homeLinkId: home?.homeLinkId ?? null,
    branch: home?.branch ?? null, state: "active", steps: [], rules: "", updatedAt: previewClock,
    members, threads: members.reduce((sum, member) => sum + member.threads, 0), pending: [], ...partial,
  };
}

// Eleven projects across four repos: one merged from two code rows and a LifeOS project, one with no repo, one
// done, one the host is still making.
const PROJECTS: WorkspaceProject[] = [
  project("Trail guide site", [code("Site", "Site", "main", 31), lifeos("Trail guide site", 3)]),
  project("Spring maps", [code("Spring maps", "Maps", "spring", 12), { ...code("Maps 2", "Maps", "spring-2", 7), undo: { id: "p_spring_maps_2", name: "Spring maps 2" } }, lifeos("Spring atlas", 2)]),
  project("Ridge trail redraw", [code("Ridge trail redraw", "Maps", "ridge-trail", 12)]),
  project("Ferry timetable", [code("Ferry timetable", "Site", "ferry", 8)]),
  project("Photo credits", [code("Photos", "Photos", "main", 6), lifeos("Photo credits")]),
  project("Cover shoot", [code("Cover shoot", "Photos", "cover", 4), lifeos("Cover photo shoot", 1)]),
  project("Print edition", [code("Print", "Print", "main", 9), lifeos("Print edition")]),
  project("Winter corrections", [code("Winter corrections", "Print", "winter", 14), lifeos("Winter corrections")], { state: "done" }),
  project("Lodge listings", [lifeos("Lodge listings", 3)]),
  project("Weather pages", [lifeos("Weather pages", 1)], { homeLinkId: link("Site"), branch: "weather", pending: ["repo"] }),
  project("Glossary", [code("Glossary", "Maps", "glossary", 2)]),
];

const left = (member: ProjectMember, reason: "archived" | "idle" | "finished"): ProjectProposal["earlier"][number] =>
  ({ ...member, reason, archived: reason === "archived" });
const EARLIER: ProjectProposal["earlier"] = [
  left(code("Autumn reprint", "Print", "autumn", 22, 96), "archived"),
  left(code("Old index", "Site", "index", 5, 168), "idle"),
  left(code("Lake loop draft", "Maps", "lake-loop", 3, 184), "idle"),
  left(lifeos("Harbour walk", 6), "finished"),
  left(code("Summer postcards", "Print", "postcards", 11, 141), "archived"),
  left(code("Caption pass", "Photos", "captions", 2, 203), "idle"),
  left(lifeos("Volunteer day", 1), "finished"),
  left(code("Old glossary", "Maps", "glossary-old", 4, 230), "idle"),
  left(code("Spine test", "Print", "spine", 1, 251), "idle"),
  left(code("Shop banner", "Site", "banner", 2, 135), "archived"),
  left(code("Map legend trial", "Maps", "legend", 1, 277), "idle"),
  left(lifeos("Trail count", 2), "finished"),
  left(code("Night photos", "Photos", "night", 3, 312), "idle"),
  left(code("First draft", "Site", "draft", 9, 340), "idle"),
];

const list = { sector: "atlas", host: box, revision: "r1", savedRevision: "s1", lifeosUnavailable: false, looseThreads: 4, repos: REPOS.map(name => ({ homeLinkId: link(name), name, workspaceId: name.toLowerCase() })) };
const PROPOSED: ProjectProposal = {
  ...list,
  projects: PROJECTS,
  earlier: EARLIER,
  toCreate: PROJECTS.filter(each => !each.lifeosProjectId && !each.pending.length).map(each => ({ projectId: each.id, name: each.name })),
};
// After an Apply: every project is saved and has its LifeOS project, so nothing is left to apply.
const SAVED: ProjectProposal = { ...PROPOSED, projects: PROJECTS.map(each => ({ ...each, lifeosProjectId: each.lifeosProjectId ?? "life_" + each.id, pending: [] })), toCreate: [] };
const EMPTY: ProjectProposal = { ...list, projects: [], earlier: [], toCreate: [] };

// LifeOS did not answer: the list as the host could read it, nothing to make in LifeOS, Apply held.
const PARTIAL: ProjectProposal = { ...PROPOSED, lifeosUnavailable: true, toCreate: [] };

export type Scene = "proposed" | "staged" | "saved" | "readOnly" | "loading" | "failed" | "empty" | "lifeos" | "dialog";

export function ReviewProjectsPreview({ scene = "proposed" }: { scene?: Scene }) {
  const [stopping, setStopping] = useState<WorkspaceProject | null>(null);
  const proposal = scene === "loading" || scene === "failed" ? null : scene === "saved" || scene === "readOnly" ? SAVED
    : scene === "empty" ? EMPTY : scene === "lifeos" ? PARTIAL : PROPOSED;
  const sheet = (
    <ReviewSheet
      open
      label="Atlas"
      identity={identity}
      proposal={proposal}
      failed={scene === "failed" ? "The box is not connected. Try again once it is back." : null}
      onReload={() => {}}
      mayApply={scene !== "readOnly"}
      dirty={scene === "staged"}
      lastEdit={scene === "staged" ? { op: "rename", projectId: "p_glossary", name: "Map glossary" } : null}
      idle={scene === "saved" || scene === "empty"}
      busy={null}
      error={scene === "staged" ? "The project list changed. Review it again before applying." : null}
      onEdit={async () => {}}
      onQuickEdit={() => {}}
      onUndo={() => {}}
      onApply={() => {}}
      onCheckAgain={() => {}}
      onStop={setStopping}
      onRequestClose={() => {}}
      onClosed={() => {}}
      now={previewClock}
    >
      {stopping ? <StopMaking name={stopping.name} onStop={async () => {}} onCancel={() => setStopping(null)} onDone={() => setStopping(null)} /> : null}
    </ReviewSheet>
  );
  return scene === "dialog" ? <div data-preview-stage className="relative h-[760px] w-full bg-background">{sheet}</div> : sheet;
}

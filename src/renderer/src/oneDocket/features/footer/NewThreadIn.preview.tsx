import { readFileSync } from "node:fs";
import type { ProjectList, WorkspaceProject } from "@shared/work/workspaceProjects";
import { ChevronDown } from "../../../chrome/icons";
import { RowsMenu } from "../../../chrome/menuRows";
import { Button } from "../../../components/ui/button";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceStore, type WorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { workspaceIdentity } from "../../identity";
import { projectMarkIcon } from "../layout/ProjectMark";
import { repoImage } from "../sidebar/ProjectColumn.preview.fixtures";
import { scopeIndex } from "./scopes";

// The footer's New thread in, opened, in a workspace he has applied a project list for: the menu's rows as
// `ScopeMenu` draws them from `choices`. Made-up names only.
// bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/footer/NewThreadIn.preview.tsx#NewThreadInPreview --fresh --shot

const styles = readFileSync(new URL("./footer.css", import.meta.url), "utf8");
const box = "preview-box";
const REPOS = ["Site", "Maps", "Photos", "Print"];
const workspaces = [
  { environmentId: box, id: "job", kind: "work", sector: "atlas", name: "Atlas", path: "/atlas", git: false, createdAt: 1 },
  ...REPOS.map((name, index) => ({ environmentId: box, id: name.toLowerCase(), name, path: "/" + name.toLowerCase(), git: true, createdAt: index + 2 })),
] as WorkspaceMeta[];
const identity = workspaceIdentity({
  primary: box, box, ownOrder: [], workOn: new Set([box]), reachable: new Set([box]), workspaces,
  links: REPOS.map((name, index) => ({
    id: name, workHost: box, workWorkspaceId: "job", workName: "Atlas", workSector: "atlas",
    codeHost: box, codeWorkspaceId: name.toLowerCase(), codeLinkId: null, codeName: name, madeAt: index + 1,
  })),
});
const MADE: { name: string; repo?: string }[] = [
  { name: "Spring atlas", repo: "Site" }, { name: "Trail maps", repo: "Maps" }, { name: "Cover photos", repo: "Photos" },
  { name: "Print run", repo: "Print" }, { name: "Ferry timetable", repo: "Site" }, { name: "Lodge guide" },
];
const slug = (name: string) => name.toLowerCase().replace(/\s+/g, "-");
const projects: WorkspaceProject[] = MADE.map(({ name, repo }) => ({
  id: slug(name), name, lifeosProjectId: "life-" + slug(name), homeLinkId: repo ? "local:" + box + ":" + repo.toLowerCase() : null,
  branch: repo ? "main" : null, state: "active", steps: [], rules: "", updatedAt: 1, threads: 0, pending: [],
  members: [
    ...(repo ? [{ kind: "code" as const, ref: "pl_" + slug(name), rowId: "p-" + slug(name), name, homeLinkId: "local:" + box + ":" + repo.toLowerCase(), branch: "main", mode: "local" as const, threads: 0, lastUsed: 1, archived: false }] : []),
    { kind: "lifeos" as const, ref: "life-" + slug(name), rowId: null, name, homeLinkId: null, branch: null, mode: null, threads: 0, lastUsed: 1, archived: false },
  ],
}));
const list: ProjectList = {
  sector: "atlas", host: box, revision: "preview", looseThreads: 0, projects,
  repos: REPOS.map(name => ({ homeLinkId: "local:" + box + ":" + name.toLowerCase(), name, workspaceId: name.toLowerCase() })),
};
const rows = MADE.flatMap(({ name, repo }) => repo
  ? [{ id: "p-" + slug(name), environmentId: box, workspaceId: repo.toLowerCase(), name, cwd: "/" + repo.toLowerCase(), mode: "local", archived: false, linkId: "pl_" + slug(name), createdAt: 1, branch: "main" }]
  : []) as ProjectMeta[];

export function NewThreadInPreview() {
  workspaceStore.hydrate([{ environmentId: box, workspaces: workspaces as unknown[], projects: rows }]);
  const store = workspaceStore as unknown as { set(state: WorkspaceCatalog): void };
  store.set({ ...workspaceStore.getSnapshot(), icons: new Map(REPOS.map((name, index) => [name.toLowerCase(), { dataUrl: repoImage(name, index), host: null }])) });
  const { scopeOf, choices } = scopeIndex(workspaces, rows, identity, () => list);
  // He stands in a thread of Spring atlas: its row carries the tick.
  const scope = scopeOf({ environmentId: box, workspaceId: "site", projectId: "p-spring-atlas", cwd: "/site" })!;
  const options = choices(scope, true);
  return (
    <div className="flex h-[420px] items-end">
      <style>{styles}</style>
      <div className="od-chat-scope">
        <RowsMenu
          side="top"
          align="start"
          open
          label="New thread in"
          trigger={<Button size="sm" variant="ghost" aria-label="New thread in"><span className="truncate">{scope.label}</span><ChevronDown aria-hidden /></Button>}
          rows={options.flatMap(({ key, label, description, project }, index) => [
            ...(key === "chats" && index > 0 ? [{ kind: "sep" as const }] : []),
            { kind: "item" as const, id: key, label, description, checked: key === scope.choice, icon: project && projectMarkIcon(project) },
          ])}
          onPick={() => {}}
        />
      </div>
    </div>
  );
}

import { expect, it } from "vitest";
import type { ProjectList, WorkspaceProject } from "@shared/work/workspaceProjects";
import { workspaceIdentity } from "../../identity";
import { applied, bandOf, filer, homeRepo, liveProjects } from "./filing";

const space = (id: string, environmentId: string, extra = {}) => ({ id, name: id, path: "/" + id, environmentId, createdAt: 1, git: true, ...extra });
const identity = workspaceIdentity({
  primary: "mac", box: "box", ownOrder: [], workOn: new Set(["box"]), reachable: new Set(["box", "mac"]), links: [],
  workspaces: [
    space("job", "box", { kind: "work", sector: "lab", git: false }),
    space("site-box", "box", { linkId: "wl_site", name: "Site" }),
    space("site-mac", "mac", { linkId: "wl_site", name: "Site" }),
    space("maps", "box", { name: "Maps" }),
  ] as Parameters<typeof workspaceIdentity>[0]["workspaces"],
});
const project = (id: string, extra: Partial<WorkspaceProject>): WorkspaceProject =>
  ({ id, name: id, lifeosProjectId: null, homeLinkId: null, branch: null, state: "active", steps: [], rules: "", updatedAt: 1, members: [], threads: 0, pending: [], ...extra });
const member = (kind: "code" | "lifeos", ref: string, rowId: string | null = null) =>
  ({ kind, ref, rowId, name: ref, homeLinkId: null, branch: null, mode: null, threads: 0, lastUsed: null, archived: false });
const list: ProjectList = {
  sector: "lab", host: "box", revision: "r", looseThreads: 0,
  repos: [{ homeLinkId: "wl_site", name: "Site", workspaceId: "site-box" }, { homeLinkId: "local:box:maps", name: "Maps", workspaceId: "maps" }],
  projects: [
    project("atlas", { homeLinkId: "wl_site", members: [member("code", "pl_atlas", "p1"), member("lifeos", "life-atlas")] }),
    project("legend", { homeLinkId: "local:box:maps", members: [member("code", "local:box:p2", "p2")] }),
    project("old", { state: "earlier" }),
  ],
};

it("reads where a project stands from its state", () => {
  expect(["active", "paused", "backlog", "done", "archived", "earlier"].map(bandOf))
    .toEqual(["live", "paused", "paused", "finished", "finished", "earlier"]);
  expect(liveProjects(list).map(p => p.id)).toEqual(["atlas", "legend"]);
});

it("counts a workspace as applied once its list holds a project that is not earlier", () => {
  expect(applied(null)).toBe(false);
  expect(applied({ ...list, projects: [] })).toBe(false);
  expect(applied({ ...list, projects: list.projects.filter(p => p.state === "earlier") })).toBe(false);
  expect(applied(list)).toBe(true);
});

it("finds a project's home repo by its link, else by the home's own row", () => {
  expect(homeRepo(identity, list, "wl_site")?.key).toBe("code:wl_site");
  expect(homeRepo(identity, list, "local:box:maps")?.key).toBe("code:box:maps");
  expect(homeRepo(identity, list, null)).toBeUndefined();
  expect(homeRepo(identity, list, "wl_gone")).toBeUndefined();
});

it("files a thread by its row: a copy on another computer by link, a local row on the home alone, a mirror by its LifeOS project", () => {
  const rows = [
    { id: "p1-mac", environmentId: "mac", workspaceId: "site-mac", linkId: "pl_atlas" },
    { id: "p2", environmentId: "box", workspaceId: "maps" },
    { id: "p2", environmentId: "mac", workspaceId: "site-mac" },
    { id: "mirror", environmentId: "box", workspaceId: "job", lifeosProjectId: "life-atlas" },
    { id: "stamped", environmentId: "box", workspaceId: "maps", lifeosProjectId: "life-atlas" },
  ];
  const of = filer(list, rows, identity);
  const at = (environmentId: string, projectId: string | null) => of({ environmentId, projectId })?.id;
  expect(at("mac", "p1-mac")).toBe("atlas");
  expect(at("box", "p2")).toBe("legend");
  // The same row id on another computer is another row.
  expect(at("mac", "p2")).toBeUndefined();
  expect(at("box", "mirror")).toBe("atlas");
  // A repo's row is matched as code, whatever LifeOS project it is stamped with.
  expect(at("box", "stamped")).toBeUndefined();
  expect(at("box", null)).toBeUndefined();
  expect(at("box", "unknown")).toBeUndefined();
});

// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { draftKeyOf } from "../../../lib/projectDrafts";
import { resolveSessionContext } from "../../../lib/projectContext";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import type { ProjectList, WorkspaceProject } from "@shared/work/workspaceProjects";
import { scopeIndex } from "./scopes";

const repo = { environmentId: "box", name: "Source", id: "r", path: "/src", git: true } as WorkspaceMeta;
const job = { environmentId: "mac", name: "Lab", id: "w", path: "/lab", kind: "work" } as WorkspaceMeta;
const project = { environmentId: "box", name: "Alpha", id: "a", workspaceId: "r", cwd: "/src", linkId: "shared" } as ProjectMeta;
const linked = { ...project, id: "b", environmentId: "mac", workspaceId: "s" };
const workspaces = [{ ...repo, linkId: "wl_repo" }, { ...repo, linkId: "wl_repo", environmentId: "mac", id: "s", path: "/s" }, job];
const projects = [project, linked, { ...project, id: "gone", archived: true, linkId: null }];
const catalog = { projects, workspaces };
const identity = workspaceIdentity({
  primary: "mac", box: "box", ownOrder: [], workOn: new Set(["mac"]), reachable: new Set(["mac"]), workspaces,
  links: [{ id: "link", madeAt: 1, workHost: "mac", workWorkspaceId: "w", workSector: null, workName: "Lab",
    codeHost: "box", codeWorkspaceId: "r", codeLinkId: "wl_repo", codeName: "Source" }],
});
const { scopeOf } = scopeIndex(workspaces, projects, identity);
const loose = { environmentId: "box", workspaceId: null, projectId: null, cwd: "/src" };
const filed = { ...loose, projectId: "a" };

it("keeps four native targets and draft keys separate even with the repo's cwd", () => {
  const rows = [loose, { ...loose, scope: "work" }, { ...loose, workspaceId: "r" }, filed];
  expect(rows.map(row => scopeOf(row)?.key)).toEqual(["chats", "workChats", "job:mac:w", "job:mac:w"]);
  expect(new Set(rows.map((row) => draftKeyOf(row, catalog))).size).toBe(4);
  for (const workspacePath of ["~", "~work"]) {
    expect(resolveSessionContext({ ...catalog, workspacePath, projectId: null })).toEqual({
      projectId: null,
      workspaceId: null,
      cwd: "~",
      ...(workspacePath === "~work" && { scope: "work" }),
    });
  }
  expect(resolveSessionContext({ ...catalog, workspacePath: repo.path, projectId: null })).toMatchObject({
    workspaceId: "r",
    projectId: null,
  });
  expect(scopeOf({ ...loose, workspaceId: undefined })?.key).toBe("job:mac:w");
});

it("joins the copies of a repo and never guesses a missing copy", () => {
  const active = scopeOf(filed)!;
  expect(scopeOf({ ...filed, environmentId: "mac", projectId: "b" })?.key).toBe(active.key);
  expect(scopeOf({ ...filed, environmentId: "mac" })).toBeUndefined();
  expect(scopeOf({ ...loose, workspaceId: "gone" })).toBeUndefined();
  const copy = scopeOf({ ...filed, environmentId: "mac", projectId: "b" })!;
  expect(copy.choice).toBe("code:wl_repo");
  expect(scopeOf({ ...loose, environmentId: "mac", workspaceId: "w" })?.choice).toBe(active.key);
  // A thread of the repo checks the repo's row, whatever project it is filed in.
  expect(scopeOf({ ...loose, workspaceId: "r" })?.choice).toBe(copy.choice);
});

it("keeps a repo's actions linked, folds the archive under Earlier projects and skips unlinked computers", async () => {
  const { registry } = await import("../../../lib/connection");
  const { workspaceStore } = await import("../../../lib/tcserver/workspaces");
  const { projectRows } = await import("../doors/Projects");
  const show = vi.fn();
  const key = identity.tabs.find(t => t.code.length)!.key;
  // Root projects: each at its own copy's folder.
  const root = { ...project, mode: "local" } as ProjectMeta;
  const rooted = [root, { ...root, id: "b", environmentId: "mac", workspaceId: "s", cwd: "/s" }, { ...root, id: "gone", archived: true, linkId: null }];
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ projects: rooted, workspaces } as never);
  const link = vi.spyOn(registry, "link").mockReturnValue(undefined);
  try {
    expect(projectRows(identity, key, undefined, show).rows).toEqual([]);
    link.mockReturnValue({ connected: true } as never);
    const { rows, pick } = projectRows(identity, key, undefined, show);
    expect(rows.map(r => "label" in r && r.label)).toEqual(["Manage"]);
    const [manage] = rows;
    const earlier = manage.kind === "sub" && manage.items.find(r => r.kind === "sub" && r.label === "Earlier projects");
    if (manage.kind !== "sub" || !earlier || earlier.kind !== "sub") throw Error("Missing actions");
    const create = manage.items.find(r => r.kind === "item" && r.label === "New folder…");
    if (create?.kind !== "item") throw Error("Missing actions");
    // The linked copies are one project, and it is the repo's own: nothing lists it again.
    expect(earlier.items.map(r => "label" in r && r.label)).toEqual(["Archived"]);
    pick(create.id);
    expect(show).toHaveBeenCalledWith({ kind: "new", workspace: workspaces[1] });
    const settings = manage.items[0];
    if (settings.kind !== "item") throw Error("Missing settings");
    pick(settings.id);
    expect(show).toHaveBeenLastCalledWith({ kind: "settings", project: root, workspace: workspaces[0] });
    // Each repo's logo and mascot are one row away, where this window may change it.
    expect(JSON.stringify(rows)).not.toContain("Customize");
    const open = vi.fn();
    const asked = vi.fn(() => open);
    const withLook = projectRows(identity, key, undefined, show, asked);
    const tab = identity.tabs.find(t => t.key === key)!;
    expect(asked.mock.calls).toEqual(tab.code.map(code => [tab, code]));
    const [actions] = withLook.rows;
    if (actions.kind !== "sub") throw Error("Missing actions");
    const customize = actions.items.find(r => r.kind === "item" && r.label === "Customize…");
    if (customize?.kind !== "item") throw Error("Missing Customize");
    withLook.pick(customize.id);
    expect(open).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(projectRows(identity, key, undefined, show, () => null).rows)).not.toContain("Customize");
  } finally {
    vi.restoreAllMocks();
  }
});

// A job he has applied a project list for: the choices are its projects.
const member = (kind: "code" | "lifeos", ref: string, extra = {}) =>
  ({ kind, ref, rowId: null, name: ref, homeLinkId: null, branch: null, mode: null, threads: 0, lastUsed: null, archived: false, ...extra });
const made = (id: string, name: string, extra: Partial<WorkspaceProject> = {}): WorkspaceProject =>
  ({ id, name, lifeosProjectId: null, homeLinkId: null, branch: null, state: "active", steps: [], rules: "", updatedAt: 1, members: [], threads: 0, pending: [], ...extra });
const saved: ProjectList = {
  sector: "", host: "mac", revision: "r", looseThreads: 0,
  repos: [{ homeLinkId: "wl_repo", name: "Source", workspaceId: "s" }],
  projects: [
    made("alpha", "Alpha", { homeLinkId: "wl_repo", members: [member("code", "shared", { homeLinkId: "wl_repo" })] }),
    made("bare", "Bare", { homeLinkId: "wl_repo" }),
    made("notes", "Notes", { lifeosProjectId: "life-notes", members: [member("lifeos", "life-notes")] }),
    made("mirrored", "Mirrored", { lifeosProjectId: "life-m", members: [member("lifeos", "life-m")] }),
    made("unmade", "Unmade", { pending: ["lifeos"] }),
    made("shipped", "Shipped", { state: "done", homeLinkId: "wl_repo", members: [member("code", "done-link", { homeLinkId: "wl_repo" })] }),
    made("old", "Old", { state: "earlier" }),
  ],
};
const mirror = { environmentId: "mac", name: "Mirrored", id: "m", workspaceId: "w", cwd: "/lab", lifeosProjectId: "life-m" } as ProjectMeta;
const byProject = scopeIndex(workspaces, [...projects, mirror], identity, () => saved);

it("ticks the project a thread is filed in, and the tab for a thread in none", () => {
  const tab = byProject.scopeOf(filed)!.key;
  expect(byProject.scopeOf(filed)?.choice).toBe("alpha");
  expect(byProject.scopeOf({ ...filed, environmentId: "mac", projectId: "b" })?.choice).toBe("alpha");
  expect(byProject.scopeOf({ ...loose, environmentId: "mac", workspaceId: "w", projectId: "m" })?.choice).toBe("mirrored");
  expect(byProject.scopeOf({ ...loose, workspaceId: "r" })?.choice).toBe(tab);
  expect(byProject.scopeOf({ ...loose, environmentId: "mac", workspaceId: "w" })?.choice).toBe(tab);
});

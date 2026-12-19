// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { draftKeyOf } from "../../../lib/projectDrafts";
import { resolveSessionContext } from "../../../lib/projectContext";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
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
const { scopeOf, choices } = scopeIndex(workspaces, projects, identity);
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

it("joins the copies of a repo, offers the job first, then its repos, and never guesses a missing copy", () => {
  const active = scopeOf(filed)!;
  expect(scopeOf({ ...filed, environmentId: "mac", projectId: "b" })?.key).toBe(active.key);
  expect(scopeOf({ ...filed, environmentId: "mac" })).toBeUndefined();
  expect(scopeOf({ ...loose, workspaceId: "gone" })).toBeUndefined();
  const copy = scopeOf({ ...filed, environmentId: "mac", projectId: "b" })!;
  expect(copy.choice).toBe(choices(active, true)[1].key);
  expect(scopeOf({ ...loose, environmentId: "mac", workspaceId: "w" })?.choice).toBe(active.key);
  // A thread of the repo checks the repo's row, whatever project it is filed in.
  expect(scopeOf({ ...loose, workspaceId: "r" })?.choice).toBe(copy.choice);
  expect(choices(active, true).map(x => x.label)).toEqual(["Lab", "Source", "Chats", "Work Chats"]);
  expect(choices(active, false).map(x => x.label)).toEqual(["Lab", "Source", "Chats"]);
  expect(choices(active, true).slice(0, 2).map(x => x.route)).toEqual([
    { version: 2, kind: "chats", workspaceKey: "job:mac:w" },
    { version: 2, kind: "chats", workspaceKey: "code:wl_repo" },
  ]);
});

it("lists no code project among the choices, however many a repo holds", () => {
  const more = [...projects, { ...project, id: "c", name: "Beta", linkId: "second" }, { ...project, id: "d", name: "Tree", mode: "worktree", linkId: null }];
  const many = scopeIndex(workspaces, more as ProjectMeta[], identity);
  const rows = many.choices(many.scopeOf({ ...filed, projectId: "c" })!, true);
  expect(rows.map(x => x.label)).toEqual(["Lab", "Source", "Chats", "Work Chats"]);
  expect(JSON.stringify(rows)).not.toMatch(/projectId|Alpha|Beta|Tree/);
  // A repo that is its own tab is one choice: the tab.
  const alone = workspaceIdentity({ primary: "mac", box: "box", ownOrder: [], workOn: new Set(), reachable: new Set(["mac"]),
    workspaces: workspaces.slice(0, 2), links: [] });
  const solo = scopeIndex(workspaces.slice(0, 2), more as ProjectMeta[], alone);
  const at = solo.scopeOf({ ...filed, projectId: "c" })!;
  expect(solo.choices(at, false).map(x => x.label)).toEqual(["Source", "Chats"]);
  expect(at.choice).toBe(solo.choices(at, false)[0].key);
});

it("makes the job's draft without a repo and hands the repo's draft to the shell with no project", async () => {
  const { pick } = await import("./ScopeMenu");
  const { workspaceStore } = await import("../../../lib/tcserver/workspaces");
  const { registry } = await import("../../../lib/connection");
  const { workStartPort } = await import("../../../lib/workSwitch");
  const start = vi.fn(() => "draft");
  const ports = { identity, navigate: vi.fn(), openThread: vi.fn() };
  const [lab, site] = choices(scopeOf(filed)!, true);
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), ...catalog });
  const link = vi.spyOn(registry, "link").mockReturnValue({ connected: true } as ReturnType<typeof registry.link>);
  vi.spyOn(workStartPort, "get").mockReturnValue(start);
  try {
    pick(ports, lab);
    pick(ports, site);
    expect(start.mock.calls).toEqual([[null, "/lab"], [null, "/s"]]);
    link.mockReturnValue(undefined);
    pick(ports, site);
    expect(start).toHaveBeenCalledTimes(2);
    expect(ports.navigate).toHaveBeenCalledWith(site.route);
  } finally {
    vi.restoreAllMocks();
  }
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

it("names the repo on a choice inside a tab of several places, and on no other", () => {
  const rows = choices(scopeOf(filed)!, true);
  expect(rows.map(row => row.project?.key)).toEqual([undefined, identity.tabs[0].code[0].key, undefined, undefined]);
  const alone = workspaceIdentity({ primary: "mac", box: "box", ownOrder: [], workOn: new Set(), reachable: new Set(["mac"]),
    workspaces: workspaces.slice(0, 2), links: [] });
  const solo = scopeIndex(workspaces.slice(0, 2), projects, alone);
  expect(solo.choices(solo.scopeOf(filed)!, false).every(row => !row.project)).toBe(true);
});

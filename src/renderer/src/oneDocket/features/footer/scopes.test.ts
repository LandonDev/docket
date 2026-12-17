// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { draftKeyOf } from "../../../lib/projectDrafts";
import { resolveSessionContext } from "../../../lib/projectContext";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import { scopeIndex } from "./scopes";

const repo = { environmentId: "box", name: "Source", id: "r", path: "/src" } as WorkspaceMeta;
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

it("joins only linked projects, offers the job first and never guesses a missing copy", () => {
  const active = scopeOf(filed)!;
  expect(scopeOf({ ...filed, environmentId: "mac", projectId: "b" })?.key).toBe(active.key);
  expect(scopeOf({ ...filed, environmentId: "mac" })).toBeUndefined();
  expect(scopeOf({ ...loose, workspaceId: "gone" })).toBeUndefined();
  const copy = scopeOf({ ...filed, environmentId: "mac", projectId: "b" })!;
  expect(copy.choice).toBe(choices(active, true)[1].key);
  expect(scopeOf({ ...loose, environmentId: "mac", workspaceId: "w" })?.choice).toBe(active.key);
  expect(choices(active, true).map(x => x.label)).toEqual(["Lab", "Alpha", "Chats", "Work Chats"]);
  expect(choices(active, false).map(x => x.label)).toEqual(["Lab", "Alpha", "Chats"]);
  expect(choices(active, true).slice(0, 2).map(x => x.route)).toEqual([
    { version: 2, kind: "chats", workspaceKey: "job:mac:w" },
    { version: 2, kind: "workspace", workspaceKey: "code:wl_repo", projectId: "a" },
  ]);
});

it("makes the project draft without a repo and delegates the linked code draft to the shell", async () => {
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
    expect(start.mock.calls).toEqual([[null, "/lab"], ["a", "/s"]]);
    link.mockReturnValue(undefined);
    pick(ports, site);
    expect(start).toHaveBeenCalledTimes(2);
    expect(ports.navigate).toHaveBeenCalledWith(site.route);
  } finally {
    vi.restoreAllMocks();
  }
});

it("keeps code project actions linked, separates the archive and skips unlinked computers", async () => {
  const { registry } = await import("../../../lib/connection");
  const { workspaceStore } = await import("../../../lib/tcserver/workspaces");
  const { projectRows } = await import("../doors/Projects");
  const show = vi.fn();
  const key = identity.tabs.find(t => t.code.length)!.key;
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue(catalog as never);
  const link = vi.spyOn(registry, "link").mockReturnValue(undefined);
  try {
    expect(projectRows(identity, key, undefined, show).rows).toEqual([]);
    link.mockReturnValue({ connected: true } as never);
    const { rows, pick } = projectRows(identity, key, undefined, show);
    expect(rows.map(r => "label" in r && r.label)).toEqual(["Project actions", "Archived projects", "New project…"]);
    const [manage, archived, create] = rows;
    if (manage.kind !== "sub" || archived.kind !== "sub" || create.kind !== "item") throw Error("Missing actions");
    expect(manage.items).toHaveLength(1);
    expect(archived.items).toHaveLength(1);
    pick(create.id);
    expect(show).toHaveBeenCalledWith({ kind: "new", workspace: workspaces[1] });
    const entry = manage.items[0];
    if (entry.kind !== "sub") throw Error("Missing code project");
    const settings = entry.items[0];
    if (settings.kind !== "item") throw Error("Missing settings");
    pick(settings.id);
    expect(show).toHaveBeenLastCalledWith({ kind: "settings", project, workspace: workspaces[0] });
  } finally {
    vi.restoreAllMocks();
  }
});

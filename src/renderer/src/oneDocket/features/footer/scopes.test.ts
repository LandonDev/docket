// @vitest-environment jsdom
import { expect, it } from "vitest";
import { draftKeyOf } from "../../../lib/projectDrafts";
import { resolveSessionContext } from "../../../lib/projectContext";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { scopeIndex } from "./scopes";

const repo = { environmentId: "box", name: "Source", id: "r", path: "/src" } as WorkspaceMeta;
const job = { environmentId: "mac", name: "Lab", id: "w", path: "/lab", kind: "work" } as WorkspaceMeta;
const project = { environmentId: "box", name: "Alpha", id: "a", workspaceId: "r", cwd: "/src", linkId: "shared" } as ProjectMeta;
const linked = { ...project, id: "b", environmentId: "mac", workspaceId: "w" };
const workspaces = [repo, job];
const projects = [project, linked];
const catalog = { projects, workspaces };
const copy = { host: "box", workspaceId: "r" };
const home = { host: "mac", workspaceId: "w" };
const { scopeOf, choices } = scopeIndex(workspaces, projects, (env) => env, {
  version: 1,
  revision: null,
  hosts: [],
  links: [],
  aliases: [],
  projects: [],
  workspaces: [{ key: ["lab"], label: "Lab", job: home, copies: [copy, home], state: "online", repoKeys: [], projectKeys: [] }],
});
const loose = { environmentId: "box", workspaceId: null, projectId: null, cwd: "/src" };
const filed = { ...loose, projectId: "a" };

it("keeps four native targets and draft keys separate even with the repo's cwd", () => {
  const rows = [loose, { ...loose, scope: "work" }, { ...loose, workspaceId: "r" }, filed];
  expect(new Set(rows.map((row) => scopeOf(row)?.key)).size).toBe(4);
  expect(new Set(rows.map((row) => draftKeyOf(row, catalog))).size).toBe(4);
  expect(rows.map((row) => scopeOf(row)?.route)).toEqual([
    { version: 1, kind: "chats", scope: "global", target: null },
    { version: 1, kind: "chats", scope: "work", target: null },
    { version: 1, kind: "chats", scope: "workspace", target: { ...copy, projectId: null } },
    { version: 1, kind: "workspace", target: { ...copy, projectId: "a" } },
  ]);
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
  expect(scopeOf({ ...loose, workspaceId: undefined })?.copy).toEqual(copy);
});

it("joins only linked projects, offers the job first and never guesses a missing copy", () => {
  const active = scopeOf(filed)!;
  expect(scopeOf({ ...filed, environmentId: "mac", projectId: "b" })?.key).toBe(active.key);
  expect(scopeOf({ ...filed, environmentId: "mac" })).toBeUndefined();
  expect(scopeOf({ ...loose, workspaceId: "gone" })).toBeUndefined();
  expect(choices(active, true).map((x) => x.place)).toEqual([
    "Chats outside workspaces",
    "Work Chats outside workspaces",
    "Lab workspace chats",
    "Source workspace chats",
    "Alpha in Source",
  ]);
  expect(choices(active, false).map((x) => x.label)).toEqual(["Chats", "Source", "Alpha"]);
});

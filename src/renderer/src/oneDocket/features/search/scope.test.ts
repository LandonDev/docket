import { afterEach, expect, it, vi } from "vitest";
import type { EnvironmentStatus } from "../../../lib/connection/types";
import { parseSearchQuery } from "../../../lib/crossHostSearch";
import { checkoutPairs, permitted, projectResults } from "../../../lib/search/scope";
import { openHostLink, projectPickerHost, publishSearchFrame } from "../../../lib/search/bridge";
import type { FramePorts } from "../../ports";

const location = { environmentId: "local", workspaceId: "a" };
function catalog(repo?: string, project?: string) {
  const copies = ["local", "box"].map((environmentId, i) => ({
    environmentId,
    host: i ? "box" : "mac",
    workspaceId: i ? "b" : "a",
    name: "Tools",
    path: "/tools",
    state: "online",
  }));
  const projects = copies.map((c) => ({ ...c, name: "Parser", projectId: "p" + c.workspaceId, cwd: c.path, archived: false }));
  return {
    repos: [{ key: [repo ?? "a"], label: "Tools", copies: repo ? copies : copies.slice(0, 1) }],
    projects: [{ key: [project ?? "pa"], label: "Parser", kind: "code", copies: project ? projects : projects.slice(0, 1) }],
  };
}

it("only searches a second repository or checkout through a valid catalog group", () => {
  const copies = (repo?: string, project?: string, projectId?: string) =>
    checkoutPairs(catalog(repo, project), { ...location, projectId }, "/tools")[0]?.members.map((m) => m.environmentId);
  expect(copies()).toEqual(["local"]);
  expect(copies("wl_tools")).toEqual(["local", "box"]);
  expect(copies("wl_tools", undefined, "pa")).toEqual(["local"]);
  expect(copies("wl_tools", "pl_parser", "pa")).toEqual(["local", "box"]);
  expect(copies("wl_tools", "pl_parser", "gone")).toBeUndefined();
  expect(checkoutPairs(catalog(), location, "/other")).toEqual([]);
});

it("keeps same-path project IDs distinct, browses empty filters and drops archived copies", () => {
  const c = catalog("wl_tools", "pl_parser");
  const a = projectResults(c, "local", "parser")[0];
  const b = projectResults(c, "box", "parser")[0];
  expect(a.target).toEqual({ host: "mac", workspaceId: "a", projectId: "pa" });
  expect(b.target).toEqual({ host: "box", workspaceId: "b", projectId: "pb" });
  expect(a.id).not.toBe(b.id);
  expect(projectResults(c, "local", "")).toHaveLength(2);
  c.projects[0].copies[0].archived = true;
  expect(projectResults(c, "local", "parser")).toEqual([]);
});

it("uses the connected key's separate native and Work rights", () => {
  const status = (caps: string[]) => ({ transport: "open", lastHello: { key: { id: "key" }, caps } }) as EnvironmentStatus;
  expect(permitted(status(["pending"]))).toBe(false);
  expect(permitted(status(["read"]))).toBe(true);
  expect(permitted(status(["read"]), true)).toBe(false);
  expect(permitted(status(["approve"]), true)).toBe(true);
  expect(permitted({ ...status(["admin"]), transport: "unauthorized" })).toBe(false);
});

it("adds Work tokens only to the enabled parser", () => {
  const raw = "host:box type:tasks,mail invoice";
  expect(parseSearchQuery(raw).types).toBeNull();
  expect(parseSearchQuery(raw, true)).toMatchObject({ types: ["task", "mail"], text: "invoice", hosts: ["box"] });
});

afterEach(() => publishSearchFrame(null));
it("keeps a named tray or Masters link on its owner and leaves hostless and legacy links alone", () => {
  const openThread = vi.fn();
  expect(openHostLink("t", "box")).toBe(false);
  publishSearchFrame({ openThread } as unknown as FramePorts);
  expect(openHostLink("t", "")).toBe(false);
  expect(openHostLink("t", "box", 19)).toBe(true);
  expect(openThread).toHaveBeenCalledExactlyOnceWith({ host: "box", sessionId: "t" }, 19);
});

it("uses the active host for Open Project unless the picker names a computer", () => {
  expect(projectPickerHost(undefined, "box", true)).toBe("box");
  expect(projectPickerHost("local", "box", true)).toBe("local");
  expect(projectPickerHost(undefined, "box", false)).toBeUndefined();
});

it("builds checkout scope from stamped members, excludes unavailable copies and resolves a job page by key", async () => {
  const { workspaceIdentity } = await import("../../identity");
  const { searchScope } = await import("./scope");
  const { searchPorts } = await import("../../ports/search");
  const workspaces = ["local", "box", "gone"].map((environmentId, i) =>
    ({ id: String(i), environmentId, name: "Tools", path: "/tools", linkId: "wl_tools", createdAt: i }));
  const identity = workspaceIdentity({
    primary: "local", box: "box", ownOrder: [], reachable: new Set(["box"]), workOn: new Set(["box"]),
    hostIds: new Map([["local", "mac"]]), links: [],
    workspaces: [...workspaces, { id: "job", environmentId: "box", kind: "work", sector: "school" }] as never,
  });
  const projects = workspaces.map(w => ({ environmentId: w.environmentId, workspaceId: w.id, id: "p" + w.id,
    name: "Parser", linkId: "pl_parser", cwd: "/tools" }));
  const scope = searchScope(identity, projects as never, env => env !== "gone");
  expect(scope.repos?.map(r => r.key)).toEqual([["code:wl_tools"]]);
  expect(checkoutPairs(scope, { environmentId: "local", workspaceId: "0", projectId: "p0" }, "/tools")[0].members
    .map(m => m.environmentId)).toEqual(["local", "box"]);
  const navigate = vi.fn();
  const frame = searchPorts({ identity, navigate } as unknown as FramePorts);
  frame.navigate({ version: 1, kind: "workspace", target: projectResults(scope, "local", "parser")[0].target });
  expect(navigate).toHaveBeenCalledWith({ version: 2, kind: "workspace", workspaceKey: "code:wl_tools", projectId: "p0" });
  frame.navigate({ version: 1, kind: "page", target: { host: "box", workspaceId: "job" }, page: { view: "mail" } });
  expect(navigate).toHaveBeenCalledWith({ version: 2, kind: "page", workspaceKey: "job:school", page: { view: "mail" } });
});

it("lists a repo once and a folder once, keeps both file sources and falls back when the leader goes offline", async () => {
  const { workspaceIdentity } = await import("../../identity");
  const { searchScope } = await import("./scope");
  const workspaces = [
    { environmentId: "box", id: "b", name: "Site", path: "/srv/site", linkId: "wl_site", createdAt: 1 },
    { environmentId: "local", id: "a", name: "Site", path: "C:\\dev\\site", linkId: "wl_site", createdAt: 2 },
  ];
  const identity = workspaceIdentity({ workspaces: workspaces as never, primary: "local", box: "box",
    ownOrder: [], reachable: new Set(["local", "box"]), workOn: new Set(), links: [] });
  // Three projects at the repo's own folder, one of them under another name, and one worktree folder.
  const projects = workspaces.flatMap(w => [
    { environmentId: w.environmentId, workspaceId: w.id, name: "Parser work", cwd: w.path + "/src/parser", id: "p" + w.id },
    { environmentId: w.environmentId, workspaceId: w.id, name: "Site", cwd: w.path, id: "root" + w.id, mode: "local" },
    { environmentId: w.environmentId, workspaceId: w.id, name: "Old name", cwd: w.path + (w.path.includes("\\") ? "\\" : "/"), id: "old" + w.id, mode: "local" },
    { environmentId: w.environmentId, workspaceId: w.id, name: "Third", cwd: w.path, id: "third" + w.id, mode: "local" },
  ]);
  const scope = searchScope(identity, projects as never, () => true);
  const hits = (s: typeof scope) => ["local", "box"].flatMap(env => projectResults(s.destinations, env, ""));
  expect(hits(scope).map(r => [r.name, r.target.projectId])).toEqual([["Site", undefined], ["parser", "pa"]]);
  expect(scope.projects.map(p => p.copies.length)).toEqual([2, 6]);
  expect(checkoutPairs(scope, { ...location, projectId: "pa" }, projects[4].cwd)[0].members).toHaveLength(2);
  const remote = searchScope(identity, projects as never, env => env === "box");
  expect(hits(remote).map(r => [r.target.host, r.target.projectId])).toEqual([["box", undefined], ["box", "pb"]]);
  const outside = projects.map(p => ({ ...p, cwd: "/srv/site-other/" + p.id }));
  expect(hits(searchScope(identity, outside as never, () => true)).map(r => r.name))
    .toEqual(["Site", "pa", "roota", "olda", "thirda", "pb", "rootb", "oldb", "thirdb"]);
});

it("adds the project's name to two folders of one name, and to no other", async () => {
  const { workspaceIdentity } = await import("../../identity");
  const { searchScope } = await import("./scope");
  const workspaces = [{ environmentId: "local", id: "a", name: "Site", path: "/dev/site", createdAt: 1 }];
  const identity = workspaceIdentity({ workspaces: workspaces as never, primary: "local", box: "box",
    ownOrder: [], reachable: new Set(["local"]), workOn: new Set(), links: [] });
  const at = (id: string, name: string, cwd: string) =>
    ({ environmentId: "local", workspaceId: "a", id, name, cwd, mode: "worktree" });
  const projects = [at("one", "First try", "/trees/one/parser"), at("two", "Second try", "/trees/two/parser"), at("three", "Docs", "/trees/docs")];
  const scope = searchScope(identity, projects as never, () => true);
  expect(projectResults(scope.destinations, "local", "").map(r => r.name))
    .toEqual(["Site", "parser (First try)", "parser (Second try)", "docs"]);
});

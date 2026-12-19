import { expect, it } from "vitest";
import { homeProject } from "./home";

const repo = [{ id: "site", environmentId: "mac", path: "/site" }, { id: "copy", environmentId: "box", path: "/srv/site/" }];
const root = (id: string, createdAt: number, linkId: string | null = id, at = "mac") => ({
  id: `${id}-${at}`, environmentId: at, workspaceId: at === "mac" ? "site" : "copy", cwd: at === "mac" ? "/site" : "/srv/site",
  mode: "local", archived: false, linkId, createdAt,
});
const thread = (projectId: string, createdAt: number, more: object = {}, environmentId = "mac") =>
  ({ environmentId, projectId, createdAt, ...more });
const ids = (rows: { id: string }[]) => rows.map(p => p.id);
const projects = [root("old", 1), root("mid", 2), root("new", 3)];

it("takes the project of the thread he stands in when it is a root project of this repo", () => {
  const threads = [thread("new-mac", 9)];
  expect(ids(homeProject({ repo, projects, threads, standing: { environmentId: "mac", projectId: "mid-mac" } }))).toEqual(["mid-mac"]);
  // A thread of another repo, or of no project, decides nothing.
  expect(ids(homeProject({ repo, projects, threads, standing: { environmentId: "mac", projectId: "elsewhere" } }))).toEqual(["new-mac"]);
  expect(ids(homeProject({ repo, projects, threads, standing: { environmentId: "box", projectId: "mid-mac" } }))).toEqual(["new-mac"]);
  expect(ids(homeProject({ repo, projects, threads, standing: { environmentId: "mac", projectId: null } }))).toEqual(["new-mac"]);
});

it("else takes the project of the newest thread he started himself", () => {
  const threads = [
    thread("old-mac", 5), thread("mid-mac", 7, { isMaster: true }),
    thread("new-mac", 8, { masterId: "m" }), thread("new-mac", 9, { parentId: "t" }),
  ];
  expect(ids(homeProject({ repo, projects, threads }))).toEqual(["mid-mac"]);
  // A master under a master is still a master.
  expect(ids(homeProject({ repo, projects, threads: [...threads, thread("old-mac", 8, { isMaster: true, masterId: "m" })] })))
    .toEqual(["old-mac"]);
});

it("else takes the oldest root project", () => {
  expect(ids(homeProject({ repo, projects: [root("new", 3), root("old", 1)], threads: [] }))).toEqual(["old-mac"]);
  expect(ids(homeProject({ repo, projects, threads: [thread("new-mac", 9, { masterId: "m" })] }))).toEqual(["old-mac"]);
  expect(homeProject({ repo, projects: [], threads: [] })).toEqual([]);
});

it("gives one answer for every copy of a linked project", () => {
  const linked = [root("a", 4), root("a", 1, "a", "box"), root("b", 2), root("b", 3, "b", "box")];
  // The oldest copy dates the project, whichever computer holds it.
  expect(ids(homeProject({ repo, projects: linked, threads: [] }))).toEqual(["a-mac", "a-box"]);
  // A thread on one computer names the same project on the other.
  const threads = [thread("b-box", 9, {}, "box")];
  expect(ids(homeProject({ repo, projects: linked, threads }))).toEqual(["b-mac", "b-box"]);
  expect(ids(homeProject({ repo, projects: [...linked].reverse(), threads }))).toEqual(["b-box", "b-mac"]);
  expect(ids(homeProject({ repo, projects: linked, threads, standing: { environmentId: "box", projectId: "a-box" } })))
    .toEqual(["a-mac", "a-box"]);
  // Unlinked projects with one id on two computers stay two projects.
  const loose = [{ ...root("x", 2, null), id: "x" }, { ...root("x", 1, null, "box"), id: "x" }];
  expect(homeProject({ repo, projects: loose, threads: [] })).toEqual([loose[1]]);
});

it("never takes an archived project, a worktree, a subfolder or another repo's project", () => {
  const out = [
    { ...root("gone", 0), archived: true }, { ...root("tree", 0), mode: "worktree" },
    { ...root("sub", 0), cwd: "/site/app" }, { ...root("other", 0), workspaceId: "elsewhere" },
  ];
  const threads = out.map(p => thread(p.id, 9));
  expect(homeProject({ repo, projects: out, threads, standing: { environmentId: "mac", projectId: "tree-mac" } })).toEqual([]);
  expect(ids(homeProject({ repo, projects: [...out, root("old", 5)], threads, standing: { environmentId: "mac", projectId: "gone-mac" } })))
    .toEqual(["old-mac"]);
});

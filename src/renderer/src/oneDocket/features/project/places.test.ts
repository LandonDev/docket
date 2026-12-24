import { describe, expect, it } from "vitest";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import { findPlaces, placesOf, rowKey, type PlaceInput } from "./places";

const ws = (environmentId: string, id: string, more: Partial<WorkspaceMeta> = {}) =>
  ({ id, environmentId, name: id, path: `/${environmentId}/${id}`, git: true, createdAt: 1, ...more }) as WorkspaceMeta;
const row = (environmentId: string, workspaceId: string, id: string, more: Partial<ProjectMeta> = {}) =>
  ({ id, environmentId, workspaceId, name: id, cwd: `/${environmentId}/${workspaceId}`, mode: "local", archived: false, createdAt: 1, ...more }) as ProjectMeta;

const workspaces = [
  ws("box", "lab", { kind: "work", sector: "lab", name: "Lab" }),
  ws("mac", "lab-copy", { kind: "work", sector: "lab", name: "Lab", home: "box" }),
  ws("box", "game", { linkId: "wl_game", name: "game" }), ws("mac", "game-mac", { linkId: "wl_game", name: "game" }),
  ws("box", "site", { linkId: "wl_site", name: "site" }), ws("box", "tool", { linkId: "wl_tool", name: "tool" }),
  ws("mac", "empty", { linkId: "wl_empty", name: "empty" }), ws("box", "stranger"),
];
const identity = workspaceIdentity({
  workspaces, primary: "mac", box: "box", ownOrder: ["mac"], workOn: new Set(["box", "mac"]), reachable: new Set(["box", "mac"]),
  links: ["game", "site", "tool"].map((id, madeAt) => ({ workHost: "box", workWorkspaceId: "lab", codeHost: "box", codeWorkspaceId: id, codeLinkId: `wl_${id}`, madeAt }))
    .concat([{ workHost: "box", workWorkspaceId: "lab", codeHost: "mac", codeWorkspaceId: "empty", codeLinkId: "wl_empty", madeAt: 9 }]) as never,
});
const tab = identity.tabs.find(each => each.key === "job:lab")!;
const projects = [
  row("box", "lab", "mirror", { name: "Assign", lifeosProjectId: "lp_assign" }),
  row("box", "lab", "over", { archived: true }),
  row("mac", "game-mac", "u41-mac", { name: "Update 41", linkId: "pl_41" }), row("box", "game", "u41", { name: "Update 41", linkId: "pl_41" }),
  row("box", "game", "u9", { name: "Update 9", linkId: "pl_9", mode: "worktree", cwd: "/box/trees/u9" }),
  row("mac", "game-mac", "mac-only", { name: "Shaders" }),
  row("box", "game", "old", { archived: true }),
  row("box", "site", "alpha", { name: "Alpha" }), row("box", "tool", "tool-main", { name: "Tool" }),
  row("box", "stranger", "not-ours"),
];
const lifeos = [{ id: "lp_assign", name: "Assign", targetDate: null }, { id: "lp_new", name: "Never started", targetDate: null }];
const input = (more: Partial<PlaceInput> = {}): PlaceInput => ({ tab, projects, lifeos, order: [], ...more });
const words = (places: ReturnType<typeof placesOf>) => places.map(p => p.name);

describe("the places a new thread can start in", () => {
  it("lists no project, then every project of the job once: LifeOS's and each linked repo, with no row under a repo", () => {
    const places = placesOf(input());
    expect(words(places)).toEqual(["No project", "Assign", "Never started", "game", "site", "tool", "empty"]);
    expect(places.map(p => p.group.kind)).toEqual(["job", "job", "job", "code", "code", "code", "code"]);
  });

  it("keeps the side column's order, and what it does not hold after it, as linked", () => {
    expect(words(placesOf(input({ order: ["code:wl_tool", "job:lab"] })))).toEqual(["No project", "tool", "Assign", "Never started", "game", "site", "empty"]);
  });

  it("sends a draft to the repo itself on the job's home computer, and a project with no thread yet to be made", () => {
    const places = placesOf(input());
    const to = (name: string) => places.find(p => p.name === name)!.to;
    expect(to("No project")).toEqual({ environmentId: "box", projectId: null, workspaceId: "lab", cwd: "/box/lab" });
    expect(to("game")).toEqual({ environmentId: "box", projectId: null, workspaceId: "game", cwd: "/box/game" });
    expect(to("empty")).toEqual({ environmentId: "mac", projectId: null, workspaceId: "empty", cwd: "/mac/empty" });
    expect(to("Never started")).toEqual({ lifeosProjectId: "lp_new" });
  });

  it("knows a draft in any row under a repo, on any computer, as the repo's", () => {
    const at = (environmentId: string, workspaceId: string | null, projectId: string | null) =>
      placesOf(input()).find(p => p.rows.includes(rowKey({ environmentId, workspaceId, projectId })))?.name;
    for (const [env, id] of [["mac", "u41-mac"], ["box", "u41"], ["box", "u9"], ["mac", "mac-only"], ["box", "old"]] as const) expect(at(env, null, id)).toBe("game");
    expect(at("mac", "game-mac", null)).toBe("game");
    expect(at("box", "site", null)).toBe("site");
    expect(at("mac", "lab-copy", null)).toBe("No project");
  });

  it("finds by the project's name, one that begins with the words first, and no project by the job's name too", () => {
    const places = placesOf(input());
    expect(findPlaces(places, "up")).toEqual([]);
    expect(findPlaces(places, "lab").map(p => p.name)).toEqual(["No project"]);
    expect(findPlaces(places, "s").map(p => p.name)).toEqual(["site", "Assign", "Never started"]);
  });
});

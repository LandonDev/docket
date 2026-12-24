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
const words = (places: ReturnType<typeof placesOf>) => places.map(p => (p.head ? p.name : `  ${p.name}`) + (p.only ? ` (${p.only})` : ""));

describe("the places a new thread can start in", () => {
  it("lists the job, its projects and every linked repo's, each once, threads or none", () => {
    expect(words(placesOf(input()))).toEqual([
      "Lab", "  Assign", "  Never started",
      "game", "  Shaders", "  Update 9", "  Update 41",
      "site (Alpha)", "tool", "empty",
    ]);
  });

  it("keeps the side column's order, and what it does not hold after it, as linked", () => {
    const heads = placesOf(input({ order: ["code:wl_tool", "job:lab"] })).filter(p => p.head).map(p => p.name);
    expect(heads).toEqual(["tool", "Lab", "game", "site", "empty"]);
  });

  it("puts a repo's projects in the column's order where he reads the job by project", () => {
    const rank = (p: ProjectMeta) => ({ u41: 0, u9: 1 })[p.id];
    expect(words(placesOf(input({ rank }))).slice(3, 7)).toEqual(["game", "  Update 41", "  Update 9", "  Shaders"]);
  });

  it("sends a draft to the copy on the job's home computer, and a project with no thread yet to be made", () => {
    const places = placesOf(input());
    const to = (name: string) => places.find(p => p.name === name)!.to;
    expect(to("Lab")).toEqual({ environmentId: "box", projectId: null, workspaceId: "lab", cwd: "/box/lab" });
    expect(to("Update 41")).toEqual({ environmentId: "box", projectId: "u41", workspaceId: "game", cwd: "/box/game" });
    expect(to("Update 9")).toMatchObject({ projectId: "u9", cwd: "/box/trees/u9" });
    expect(to("Shaders")).toMatchObject({ environmentId: "mac", projectId: "mac-only" });
    expect(to("site")).toMatchObject({ projectId: "alpha" });
    expect(to("empty")).toEqual({ environmentId: "mac", projectId: null, workspaceId: "empty", cwd: "/mac/empty" });
    expect(to("Never started")).toEqual({ lifeosProjectId: "lp_new" });
  });

  it("knows the place of a draft on any computer's copy", () => {
    const at = (environmentId: string, workspaceId: string | null, projectId: string | null) =>
      placesOf(input()).find(p => p.rows.includes(rowKey({ environmentId, workspaceId, projectId })))?.name;
    expect(at("mac", "game-mac", "u41-mac")).toBe("Update 41");
    expect(at("mac", "game-mac", null)).toBe("game");
    expect(at("box", "site", null)).toBe("site");
    expect(at("mac", "lab-copy", null)).toBe("Lab");
  });

  it("lists a LifeOS project once when its row lives in a repo of the job", () => {
    const filed = projects.map(p => (p.id === "u9" ? { ...p, lifeosProjectId: "lp_new" } : p));
    expect(words(placesOf(input({ projects: filed })))).not.toContain("  Never started");
  });

  it("finds by the place's name or its repo's, a name that begins with the words first", () => {
    const places = placesOf(input());
    expect(findPlaces(places, "up").map(p => p.name)).toEqual(["Update 9", "Update 41"]);
    expect(findPlaces(places, "game 41").map(p => p.name)).toEqual(["Update 41"]);
    expect(findPlaces(places, "alpha").map(p => p.name)).toEqual(["site"]);
    expect(findPlaces(places, "s").map(p => p.name).slice(0, 2)).toEqual(["Shaders", "site"]);
    expect(findPlaces(places, "zzz")).toEqual([]);
  });
});

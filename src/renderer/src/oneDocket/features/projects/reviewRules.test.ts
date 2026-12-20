import type { ProjectMember, ProjectProposal, WorkspaceProject } from "@shared/work/workspaceProjects";
import { describe, expect, it } from "vitest";
import {
  archiveEdit, cameFrom, earlierReason, homeEdit, listChanged, mayMoveOut, mergeEdit, moveOutEdit, nothingToApply,
  originLine, renameEdit, repoLine, reviewed, stateWord, threadsWords, heldMembers, memberId, undoWords,
} from "./reviewRules";

const member = (name: string, kind: ProjectMember["kind"] = "code", partial: Partial<ProjectMember> = {}): ProjectMember => ({
  kind, ref: `${kind}-${name}`, name, rowId: null, homeLinkId: null, branch: null, mode: null, threads: 1, lastUsed: null,
  archived: false, ...partial,
});
const project = (name: string, members: ProjectMember[], partial: Partial<WorkspaceProject> = {}): WorkspaceProject => ({
  id: name, name, lifeosProjectId: null, homeLinkId: null, branch: null, state: "active", steps: [], rules: "",
  updatedAt: 0, members, threads: 0, pending: [], ...partial,
});
const repos = [{ homeLinkId: "wl_maps", name: "Maps", workspaceId: "maps" }];

describe("cameFrom", () => {
  it("says only the kind when every member is named like the project", () => {
    expect(cameFrom(project("Maps", [member("Maps")]))).toBe("From code");
    expect(cameFrom(project("Maps", [member("maps ", "lifeos")]))).toBe("From LifeOS");
    expect(cameFrom(project("Maps", [member("Maps"), member("Maps", "lifeos")]))).toBe("From code and LifeOS");
  });

  it("names each member under another name, a LifeOS one with its kind", () => {
    const merged = project("Spring maps", [member("Maps 2"), member("Spring maps"), member("Spring atlas", "lifeos")]);
    expect(cameFrom(merged)).toBe("From Maps 2 and Spring atlas in LifeOS");
    expect(cameFrom(project("Atlas", [member("Maps 2"), member("Maps 3"), member("Print")]))).toBe("From Maps 2, Maps 3 and Print");
    expect(cameFrom(project("Atlas", [member("Notes", "lifeos"), member("Plans", "lifeos")]))).toBe("From Notes and Plans in LifeOS");
    expect(cameFrom(project("Atlas", [member("Maps 2"), member("Notes", "lifeos"), member("Plans", "lifeos")])))
      .toBe("From Maps 2 and Notes and Plans in LifeOS");
  });

  it("never repeats the project's name, the repo's name or a name twice", () => {
    const named = project("Trail maps", [member("Maps"), member("Trail maps", "lifeos")]);
    expect(cameFrom(named)).toBe("From Maps");
    expect(cameFrom(named, "Maps")).toBe("From code and LifeOS");
    expect(cameFrom(project("Atlas", [member("Maps 2"), member("maps 2")]))).toBe("From Maps 2");
  });

  it("says nothing for a project with no members", () => {
    expect(cameFrom(project("Empty", []))).toBeNull();
  });
});

describe("originLine", () => {
  it("is left out where the repo line already says code", () => {
    expect(originLine(project("Maps", [member("Maps")], { homeLinkId: "wl_maps" }), "Maps")).toBeNull();
    expect(originLine(project("Maps", [member("Maps")]), null)).toBe("From code");
    expect(originLine(project("Maps", [member("Maps", "lifeos")], { homeLinkId: "wl_maps" }), "Maps")).toBe("From LifeOS");
    expect(originLine(project("Maps", [member("Maps 2")], { homeLinkId: "wl_maps" }), "Maps")).toBe("From Maps 2");
  });
});

describe("the row's words", () => {
  it("writes the repo and branch as one comma sentence", () => {
    expect(repoLine(repos, { homeLinkId: "wl_maps", branch: "main" })).toBe("Maps, main");
    expect(repoLine(repos, { homeLinkId: "wl_maps", branch: null })).toBe("Maps");
    expect(repoLine(repos, { homeLinkId: null, branch: "main" })).toBe("No repo");
    expect(repoLine(repos, { homeLinkId: "wl_gone", branch: null })).toBe("No repo");
    expect(repoLine(repos, { homeLinkId: null, branch: null, kind: "lifeos" })).toBe("LifeOS");
  });

  it("counts threads in words", () => {
    expect([0, 1, 12].map(threadsWords)).toEqual(["0 threads", "1 thread", "12 threads"]);
  });

  it("names a state only when the project is not simply active", () => {
    expect(stateWord({ state: "active", pending: [] })).toBeNull();
    expect(stateWord({ state: "done", pending: [] })).toBe("Done");
    expect(stateWord({ state: "archived", pending: [] })).toBe("Archived");
    expect(stateWord({ state: "active", pending: ["lifeos"] })).toBe("Still being made");
  });

  it("says why a row is earlier, an idle one by its last day", () => {
    const now = Date.UTC(2026, 11, 19, 18);
    const row = (reason: "archived" | "idle" | "finished", lastUsed: number | null) => ({ ...member("Maps"), reason, lastUsed });
    expect(earlierReason(row("archived", now), now, "UTC")).toBe("Archived");
    expect(earlierReason(row("finished", null), now, "UTC")).toBe("Finished");
    expect(earlierReason(row("idle", Date.UTC(2026, 6, 4, 9)), now, "UTC")).toBe("Idle since Jul 4");
    expect(earlierReason(row("idle", null), now, "UTC")).toBe("Idle");
  });
});

describe("nothingToApply", () => {
  const proposal = (partial: Partial<ProjectProposal> = {}) => ({
    projects: [project("a", []), project("b", []), project("old", [], { state: "earlier" })], toCreate: [], lifeosUnavailable: false, ...partial,
  });

  it("holds only with no edit, nothing to make and every project saved", () => {
    expect(nothingToApply([], proposal(), ["a", "b"])).toBe(true);
    expect(nothingToApply([], proposal(), ["a"])).toBe(false);
    expect(nothingToApply([renameEdit("a", "A")], proposal(), ["a", "b"])).toBe(false);
    expect(nothingToApply([], proposal({ toCreate: [{ projectId: "a", name: "a" }] }), ["a", "b"])).toBe(false);
  });

  it("never holds on a preview LifeOS did not answer", () => {
    expect(nothingToApply([], proposal({ lifeosUnavailable: true }), ["a", "b"])).toBe(false);
  });

  it("lists every project but Earlier's own groups", () => {
    expect(reviewed(proposal()).map(p => p.id)).toEqual(["a", "b"]);
  });
});

describe("the edits", () => {
  it("builds each edit the host reads", () => {
    expect(renameEdit("p", " Atlas ")).toEqual({ op: "rename", projectId: "p", name: "Atlas" });
    expect(mergeEdit("p", "q")).toEqual({ op: "merge", projectId: "p", into: "q" });
    expect(archiveEdit({ id: "p", state: "active" })).toEqual({ op: "archive", projectId: "p", archived: true });
    expect(archiveEdit({ id: "p", state: "archived" })).toEqual({ op: "archive", projectId: "p", archived: false });
  });

  it("moves out the first ticked member with the rest, keys alone", () => {
    const [a, b] = [member("Maps 2"), member("Spring atlas", "lifeos")];
    expect(moveOutEdit("p", [a!], " Maps 2 ")).toEqual({ op: "moveOut", projectId: "p", member: { kind: "code", ref: "code-Maps 2" }, name: "Maps 2" });
    expect(moveOutEdit("p", [a!, b!], "Atlas")).toEqual({
      op: "moveOut", projectId: "p", member: { kind: "code", ref: "code-Maps 2" },
      with: [{ kind: "lifeos", ref: "lifeos-Spring atlas" }], name: "Atlas",
    });
  });

  it("restores a merged member's project whole: that member alone, no name", () => {
    const merged = member("Maps 2", "code", { undo: { id: "p2", name: "Spring maps 2" } });
    expect(moveOutEdit("p", [merged], "Ignored")).toEqual({ op: "moveOut", projectId: "p", member: { kind: "code", ref: "code-Maps 2" } });
  });

  it("drops nothing he ticked: with a merged member among others, a plain one leads and the rest go with it", () => {
    const merged = member("Maps 2", "code", { undo: { id: "p2", name: "Spring maps 2" } });
    const other = member("Spring atlas", "lifeos");
    for (const ticked of [[merged, other], [other, merged]]) {
      expect(moveOutEdit("p", ticked, "Atlas")).toEqual({
        op: "moveOut", projectId: "p", member: { kind: "lifeos", ref: "lifeos-Spring atlas" }, with: [{ kind: "code", ref: "code-Maps 2" }], name: "Atlas",
      });
    }
  });

  it("makes a restore a choice of its own", () => {
    const members = [member("Maps"), member("Maps 2", "code", { undo: { id: "p2", name: "Spring maps 2" } }), member("Spring atlas", "lifeos")];
    const ids = members.map(memberId);
    expect([...heldMembers(members, [])]).toEqual([]);
    // The merged one ticked holds every other box.
    expect([...heldMembers(members, [ids[1]!])]).toEqual([ids[0], ids[2]]);
    // A plain one ticked holds the merged one.
    expect([...heldMembers(members, [ids[2]!])]).toEqual([ids[1]]);
  });

  it("names Undo from the last edit", () => {
    expect([
      renameEdit("p", "A"), mergeEdit("p", "q"), moveOutEdit("p", [member("Maps")], "Maps"), homeEdit("p", null, ""),
      archiveEdit({ id: "p", state: "active" }), archiveEdit({ id: "p", state: "archived" }),
    ].map(undoWords)).toEqual(["Undo rename", "Undo merge", "Undo move out", "Undo home repo", "Undo archive", "Undo restore"]);
  });

  it("asks for at least one member and never all", () => {
    expect([mayMoveOut(0, 3), mayMoveOut(1, 3), mayMoveOut(2, 3), mayMoveOut(3, 3)]).toEqual([false, true, true, false]);
  });

  it("sends no branch for an empty field or for no repo", () => {
    expect(homeEdit("p", "wl_maps", " next ")).toEqual({ op: "setHome", projectId: "p", homeLinkId: "wl_maps", branch: "next" });
    expect(homeEdit("p", "wl_maps", " ")).toEqual({ op: "setHome", projectId: "p", homeLinkId: "wl_maps", branch: null });
    expect(homeEdit("p", null, "next")).toEqual({ op: "setHome", projectId: "p", homeLinkId: null, branch: null });
  });

  it("knows the host's word for a list that changed under an Apply", () => {
    expect(listChanged("The project list changed. Review it again before applying.")).toBe(true);
    expect(listChanged("Atlas is out of reach.")).toBe(false);
  });
});

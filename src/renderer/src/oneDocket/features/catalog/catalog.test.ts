import { describe, expect, it } from "vitest";
import type { WorkspaceLink } from "@shared/contract-work-links";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { projectCatalog } from "./catalog";
import { resolveTarget } from "./resolve";
import type { CatalogHost, CatalogInput, CatalogSnapshot, LifeosProject } from "./types";
import type { SharedCatalog } from "./shared";

const hosts: CatalogHost[] = [
  { host: "mac", environmentId: "local", name: "Mac", state: "online", asOf: 1, build: { platform: "darwin" } },
  { host: "box", environmentId: "box", name: "Box", state: "online", asOf: 2, build: { headless: true } },
];
function ws(id: string, environmentId = "local", extra: Partial<WorkspaceMeta> = {}): WorkspaceMeta {
  return { environmentId, id, name: "Same", createdAt: 1, path: "/repo", git: true, ...extra };
}
function project(id: string, workspaceId: string, environmentId = "local", extra: Partial<ProjectMeta> = {}): ProjectMeta {
  return { id, workspaceId, environmentId, name: "Same", createdAt: 1, cwd: "/repo", branch: null, archived: false, mode: "local", ...extra };
}
const job = ws("j", "box", { kind: "work", sector: "custom", linkId: "wl_code" });
const code = ws("r", "local", { linkId: "wl_code" });
const copy = ws("r", "box", { linkId: "wl_code", name: "Home", path: "/box" });
const p = project("p", "r", "local", { linkId: "pl_dev", mode: "worktree", cwd: "/tree", branch: "mac-dev" });
const q = project("p", "r", "box", { linkId: "pl_dev", branch: "main", cwd: "/box" });
const link: WorkspaceLink = {
  id: "l",
  workHost: "box",
  workWorkspaceId: "j",
  workName: "Job",
  workSector: null,
  codeHost: "mac",
  codeWorkspaceId: "r",
  codeName: "Code",
  codeLinkId: "wl_code",
  madeAt: 1,
};
const card: LifeosProject = { host: "box", workspaceId: "j", ownerId: "account", sector: "custom", id: "one", name: "Home" };
const base: CatalogInput = { hosts, workspaces: [code, copy], projects: [p, q], lifeosProjects: [], links: [] };
const view = (over: Partial<CatalogInput> = {}): CatalogSnapshot => projectCatalog({ ...base, ...over });

describe("native projection", () => {
  it("shows a stamped project once, retaining both exact checkouts and the settings home", () => {
    const before = structuredClone(base);
    const s = view();
    expect(s.revision).toBeNull();
    expect(s.workspaces).toHaveLength(1);
    expect(s.workspaces[0]).toMatchObject({ label: "Home", key: ["repo", "wl_code"], projectKeys: [["project", ["repo", "wl_code"], "pl_dev"]] });
    expect(s.workspaces[0].copies).toMatchObject([
      { host: "mac", path: "/repo" },
      { host: "box", path: "/box" },
    ]);
    expect(s.projects).toHaveLength(1);
    expect(s.projects[0].copies).toMatchObject([
      { host: "mac", environmentId: "local", mode: "worktree", branch: "mac-dev", cwd: "/tree", settingsHome: false },
      { host: "box", branch: "main", cwd: "/box", settingsHome: true },
    ]);
    expect(resolveTarget(s, s.projects[0].key).status).toBe("choose");
    const ref = { host: "mac", workspaceId: "r", projectId: "p" };
    expect(resolveTarget(s, ref)).toEqual({ ...ref, status: "ready", environmentId: "local" });
    expect(resolveTarget(s, { ...ref, workspaceId: "another" }).status).toBe("missing");
    expect(view({ projects: [q, p], workspaces: [copy, code] }).projects[0].key).toEqual(s.projects[0].key);
    expect(base).toEqual(before);
  });

  it("keeps host-local homonyms, paths, sectors and project names separate on legacy rows", () => {
    const s = view({
      workspaces: [ws("w", "local", { sector: "custom" }), ws("w", "box", { sector: "custom" }), job],
      projects: [project("p", "w"), project("p", "w", "box"), project("p2", "w")],
    });
    expect(s.workspaces).toHaveLength(3);
    expect(s.projects.map((r) => r.key)).toEqual([
      ["projectLocal", "mac", "p"],
      ["projectLocal", "box", "p"],
      ["projectLocal", "mac", "p2"],
    ]);
    expect(s.links).toEqual([]);
    expect(s.workspaces.find((w) => w.job)?.repoKeys).toEqual([]);
  });

  it("does not invent a workspace for global chats or assign a loose project to a matching path", () => {
    expect(view({ workspaces: [] }).workspaces).toEqual([]);
    expect(view({ workspaces: [] }).projects).toEqual([]);
    const s = view({ workspaces: [job], projects: [] });
    expect(s.workspaces).toMatchObject([{ key: ["job", "box", "j"], repoKeys: [], projectKeys: [] }]);
    expect(s.repos).toEqual([]);
    expect(view({ workspaces: [ws("only")], projects: [] }).workspaces[0].job).toBeNull();
  });

  it("keeps extra copies, corrupt stamps and projects under different repos separate", () => {
    const extra = ws("z", "local", { linkId: "wl_code", createdAt: 3 });
    const s = view({
      workspaces: [extra, copy, code, ws("other", "box", { linkId: "wl_other" }), ws("bad", "box", { linkId: "pl_dev" })],
      projects: [
        q,
        p,
        { ...p, id: "later", createdAt: 4 },
        { ...p, id: "other", workspaceId: "z" },
        { ...q, id: "bad", workspaceId: "other" },
        { ...q, id: "bad2", linkId: "pl_" },
      ],
    });
    expect(s.repos).toHaveLength(4);
    expect(s.projects).toHaveLength(5);
    expect(s.repos.flatMap((r) => r.copies).filter((c) => c.reason)).toHaveLength(2);
    const copies = s.projects.flatMap((r) => r.copies);
    expect(copies.filter((c) => c.reason?.includes("another repository"))).toHaveLength(3);
    expect(copies.filter((c) => c.reason)).toHaveLength(6);
    expect(s.projects.find((row) => row.copies.length === 2)?.copies.map((c) => c.projectId)).toEqual(["p", "p"]);
  });

  it("keeps a single direct repo with two identical jobs, without moving history into either job", () => {
    const s = view({
      workspaces: [job, { ...job, id: "other" }, code, copy],
      links: [link, link, { ...link, id: "second", workWorkspaceId: "other" }],
    });
    expect(s.workspaces).toHaveLength(2);
    expect(s.workspaces.map((w) => w.job?.workspaceId)).toEqual(["j", "other"]);
    for (const w of s.workspaces) {
      expect(w.repoKeys).toEqual([["repo", "wl_code"]]);
      expect(w.projectKeys).toEqual([]);
      expect(w.copies).toHaveLength(1);
    }
    expect(s.links).toHaveLength(2);
    expect(s.repos).toHaveLength(1);
    expect(s.projects).toHaveLength(1);
    expect(resolveTarget(s, { host: "mac", workspaceId: "r" }).status).toBe("ready");
    expect(resolveTarget(s, { host: "box", workspaceId: "j", projectId: "p" }).status).toBe("missing");
    expect(view({ workspaces: [job, copy], links: [link] }).workspaces).toHaveLength(1);
    expect(view({ workspaces: [job, code], links: [{ ...link, codeLinkId: "wl_changed" }] }).workspaces).toHaveLength(2);
  });

  it("identifies LifeOS by owner, sector and ID, retaining native mirrors and never inventing a checkout", () => {
    const mirror = project("mirror", "j", "box", { lifeosProjectId: "one", linkId: "pl_dev" });
    const jobs = [job, { ...job, id: "j2", environmentId: "local" }, { ...job, id: "j3", sector: "other" }];
    const s = view({
      workspaces: [...jobs, code, copy],
      projects: [p, q, mirror, project("same", "j", "box")],
      lifeosProjects: [
        card,
        { ...card, id: "two" },
        { ...card, host: "mac", workspaceId: "j2", ownerId: "another" },
        { ...card, workspaceId: "j3", sector: "other" },
        { ...card, sector: "unrelated" },
      ],
    });
    expect(s.projects).toHaveLength(6);
    const one = s.projects.find((r) => r.kind === "lifeos" && r.copies.length);
    expect(one).toMatchObject({
      key: ["lifeos", "account", "custom", "one"],
      label: "Home",
      copies: [{ host: "box", workspaceId: "j", projectId: "mirror" }],
    });
    expect(resolveTarget(s, ["lifeos", "account", "custom", "two"]).status).toBe("choose");
    expect(s.projects.filter((r) => r.kind === "code")).toHaveLength(1);
    expect(view({ workspaces: [job], projects: [mirror] }).projects[0]).toMatchObject({
      kind: "work",
      lifeosProjectId: "one",
      key: ["projectLocal", "box", "mirror"],
    });
  });

  it.each(["offline", "stale", "unsupported"] as const)("preserves a %s copy without substituting the other host", (state) => {
    const s = view({ hosts: [{ ...hosts[0], state }, hosts[1]] });
    expect(s.projects[0].copies).toHaveLength(2);
    expect(resolveTarget(s, { host: "mac", workspaceId: "r", projectId: "p" }).status).toBe(state === "unsupported" ? state : "offline");
    expect(resolveTarget(s, { host: "box", workspaceId: "r", projectId: "p" }).status).toBe("ready");
  });
  it("handles archived, refused and provisional records without inferring permission", () => {
    const s = view({ hosts: [{ ...hosts[0], denied: true }, hosts[1]], projects: [p, { ...q, archived: true }] });
    expect(resolveTarget(s, { host: "mac", workspaceId: "r" }).status).toBe("denied");
    expect(resolveTarget(s, { host: "box", workspaceId: "r", projectId: "p" }).status).toBe("missing");
    expect(view({ hosts: [{ ...hosts[0], provisional: true }, hosts[1]] }).repos).toHaveLength(2);
  });
});

describe("optional validated box view", () => {
  const shared: SharedCatalog = {
    version: 1,
    revision: 3,
    workspaces: [
      { key: ["workspace", "one"], label: "Shared" },
      { key: ["workspace", "empty"], label: "Empty" },
    ],
    projects: [{ key: ["catalogProject", "group"], workspaceKey: ["workspace", "one"], label: "Group", repoKeys: [["repo", "wl_code"]] }],
    aliases: [
      { source: ["repo", "wl_code"], key: ["workspace", "one"] },
      { source: ["project", ["repo", "wl_code"], "pl_dev"], key: ["catalogProject", "group"] },
    ],
  };
  it("applies names and source aliases without fabricating paths, grants or a target for an empty group", () => {
    const s = view({ shared });
    expect(s.revision).toBe(3);
    expect(s.workspaces.map((w) => w.label)).toEqual(["Shared", "Empty"]);
    expect(s.projects[0]).toMatchObject({ kind: "catalog", label: "Group" });
    expect(s.projects[0].copies).toHaveLength(2);
    expect(resolveTarget(s, ["workspace", "empty"]).status).toBe("choose");
    expect(resolveTarget(s, { host: "mac", workspaceId: "r", projectId: "p" }).status).toBe("ready");
    expect(s.links).toEqual([]);
  });
  it("preserves saved host addresses across grouping and refuses a missing host instead of redirecting", () => {
    const s = view({ shared });
    expect(resolveTarget(s, ["repoLocal", "mac", "r"])).toMatchObject({ status: "ready", host: "mac" });
    expect(resolveTarget(s, ["projectLocal", "mac", "p"])).toMatchObject({ status: "ready", host: "mac" });
    expect(resolveTarget(s, { host: "box", workspaceId: "r", projectId: null })).toMatchObject({ status: "ready", host: "box", workspaceId: "r" });
    const gone = view({
      shared: { ...shared, aliases: [...shared.aliases, { source: ["projectLocal", "mac", "p"], key: ["catalogProject", "group"] }] },
      workspaces: [copy],
      projects: [q],
    });
    expect(resolveTarget(gone, ["projectLocal", "mac", "p"]).status).toBe("missing");
    expect(resolveTarget(gone, ["catalogProject", "group"])).toMatchObject({ status: "ready", host: "box" });
  });
  it("retains a box alias even before the source computer has supplied its checkouts", () => {
    const s = view({ shared, workspaces: [], projects: [], hosts: [] });
    expect(s.revision).toBe(3);
    expect(s.aliases).toEqual(shared.aliases);
    expect(s.workspaces[0].repoKeys).toEqual([["repo", "wl_code"]]);
    expect(s.projects[0].copies).toEqual([]);
    expect(resolveTarget(s, ["catalogProject", "group"]).status).toBe("choose");
  });
  it("falls back to the native lists on malformed, conflicting or wrongly parented snapshots", () => {
    for (const bad of [
      { version: 2 },
      { revision: -1 },
      { workspaces: [] },
      { aliases: [...shared.aliases, { source: ["repo", "wl_code"], key: ["workspace", "empty"] }] },
      { projects: [{ ...shared.projects[0], workspaceKey: ["workspace", "empty"] }] },
    ]) {
      expect(view({ shared: { ...shared, ...bad } as SharedCatalog })).toEqual(view());
    }
  });
});

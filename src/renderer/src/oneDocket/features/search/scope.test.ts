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

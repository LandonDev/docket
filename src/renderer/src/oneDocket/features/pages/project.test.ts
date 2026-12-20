import { expect, it } from "vitest";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import { addedRoute, projectChoices } from "./project";
import { projectPages } from "./directory";

const work = new Set(["mac", "box"]);
const identity = workspaceIdentity({
  primary: "mac", box: "box", reachable: work, workOn: work, ownOrder: [],
  workspaces: [
    { id: "a", name: "Campus", environmentId: "mac", kind: "work", sector: "school", path: "/a" },
    { id: "b", name: "School", environmentId: "box", kind: "work", sector: "school", path: "/b" },
    { id: "c", name: "Site", environmentId: "box", path: "/site", linkId: "wl_site" },
    { id: "d", name: "API", environmentId: "box", path: "/api" },
    { id: "e", name: "Solo", environmentId: "box", path: "/solo" },
  ] as WorkspaceMeta[],
  links: ["c", "d"].map((id, i) => ({ workHost: "box", workWorkspaceId: "b", codeHost: "box", codeWorkspaceId: id, madeAt: i })) as never,
});
const key = "job:school";
const target = { host: "box", workspaceId: "c" };

it("shows the home once, even inside a linked repo, with Changes for each repo", () => {
  const { current, jobs } = projectChoices(identity, { version: 2, kind: "thread", workspaceKey: key, target,
    thread: { host: "box", sessionId: "s" } }, target, work, new Set(), () => false);
  expect(jobs).toEqual([current]);
  expect(current?.w.id).toBe("b");
  const pages = projectPages(current!.tab);
  expect(pages.filter(p => p.repo && p.favorite).map(p => p.favorite)).toEqual(["changes:code:wl_site", "changes:code:box:d"]);
  for (const id of ["mail", "tasks", "agenda", "files"]) {
    expect(pages.find(p => p.id === id)?.to).toMatchObject({ kind: "page", workspaceKey: key });
  }
  expect(new Set(pages.map(p => p.id)).size).toBe(pages.length);
  expect(pages.filter(p => p.repo === "code:box:d").map(p => p.label)).toContain("Files in API");
  // Review projects stands right after the job's Projects page, and a repo that is its own tab has none.
  const at = pages.findIndex(p => p.id === "projects");
  expect(pages[at + 1]).toMatchObject({ id: "reviewProjects", label: "Review projects", to: "reviewProjects" });
  const solo = identity.tabs.find(t => !t.job)!;
  expect(projectPages(solo, false).map(p => p.id)).toEqual(["changes", "files", "terminal", "plan", "resources", "loose"]);
  expect(projectPages(solo, true).some(p => p.to === "terminal")).toBe(false);
});
it("waits for the link before selecting a repo", () => {
  expect(addedRoute([], key, "code:wl_site")).toBeUndefined();
  expect(addedRoute(identity.tabs, key, "code:box:e")).toBeUndefined();
  expect(addedRoute(identity.tabs, key, "code:wl_site")).toEqual({ version: 2, kind: "workspace", workspaceKey: "code:wl_site" });
});

it("keeps the project directory when the old solo tab folds into a job", () => {
  const route = addedRoute(identity.tabs, key, "code:wl_site")!;
  const { current } = projectChoices(identity, route, target, work, new Set(), () => false);
  expect(current?.key).toBe(key);
  expect(current?.w.id).toBe("b");
});

it("lists a workspace's Reviews only while a Reviews page is mounted to open it", async () => {
  const { onReviewsDoor } = await import("../reviews/door");
  const solo = identity.tabs.find(t => !t.job)!;
  expect(projectPages(solo, false).some(p => p.id === "reviews")).toBe(false);
  const off = onReviewsDoor(() => {});
  expect(projectPages(solo, false).map(p => p.id)).toEqual(["changes", "files", "terminal", "plan", "resources", "reviews", "loose"]);
  off();
});

// @vitest-environment jsdom
import { expect, it } from "vitest";
import { validRoute } from "./routes";

it("requires v2 workspace keys and keeps a thread’s own address", () => {
  for (const route of [
    { kind: "page", workspaceKey: "job:ops", page: { view: "tasks", task: "one" } },
    { kind: "thread", thread: { host: "box", sessionId: "one" }, anchor: 0 },
    { kind: "workspace", workspaceKey: "code:wl_link" },
    { kind: "workspace", workspaceKey: "job:ops", repoKey: "code:wl_site" },
    { kind: "workspace", workspaceKey: "code:local:id", projectId: "p" },
    { kind: "workspace", workspaceKey: "job:local:id" },
    { kind: "overview" },
    { kind: "utility", utility: "inbox" },
    ...["chats", "workChats", "job:ops"].map(workspaceKey => ({ kind: "chats", workspaceKey })),
  ]) {
    expect(validRoute({ version: 2, ...route })).toBe(true);
    expect(validRoute({ version: 1, ...route })).toBe(false);
    expect(validRoute(route)).toBe(false);
  }
  for (const route of [
    ...["job:", "job::id", "code:", "code:box", "code:a:b:c", "chats", "workChats"].map(workspaceKey => ({ kind: "workspace", workspaceKey })),
    { kind: "page", workspaceKey: "code:wl_link", page: { view: "tasks" } },
    { kind: "workspace", workspaceKey: "code:wl_site", repoKey: "code:wl_site" },
    { kind: "workspace", workspaceKey: "job:ops", repoKey: "job:ops" },
    { kind: "workspace", target: { host: "box", workspaceId: "job" } },
    { kind: "thread", thread: { sessionId: "a" } },
    { kind: "utility", utility: "madeUp" },
  ]) expect(validRoute({ version: 2, ...route })).toBe(false);
});

it("replaces one visit and restores an earlier task without losing Forward", async () => {
  const { revisit } = await import("./history");
  const task = { kind: "view", view: { workspaceId: "w", view: "tasks", task: "one" } } as const;
  const tab = { kind: "tab", tabId: "t" } as const;
  const trail = { entries: [task, tab], cursor: 1, restoring: null };
  const newTab = { ...tab, tabId: "next" };
  expect(revisit(trail, newTab, "push")).toBeNull();
  expect(revisit(trail, newTab, "replace")?.entries).toEqual([task, newTab]);
  expect(revisit(trail, { kind: "view", view: { workspaceId: "w", view: "tasks" } }, "restore")).toEqual({ ...trail, cursor: 0 });
  expect(revisit({ ...trail, restoring: { index: 0, token: 1 } }, newTab, "replace")).toBeNull();
});

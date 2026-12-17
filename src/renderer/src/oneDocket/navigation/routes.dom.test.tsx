// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createPlaces, validRoute } from "./routes";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("requires v2 workspace keys and keeps a thread’s own address", () => {
  for (const route of [
    { kind: "page", workspaceKey: "job:ops", page: { view: "tasks", task: "one" } },
    { kind: "thread", thread: { host: "box", sessionId: "one" }, anchor: 0 },
    { kind: "workspace", workspaceKey: "code:wl_link" },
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
    { kind: "workspace", target: { host: "box", workspaceId: "job" } },
    { kind: "thread", thread: { sessionId: "a" } },
    { kind: "utility", utility: "madeUp" },
  ]) expect(validRoute({ version: 2, ...route })).toBe(false);
});

it("drops v1, persists IDs only, caps history and separates windows", () => {
  const old = "docket.oneDocket.places.v1";
  const key = "docket.oneDocket.places.v2";
  localStorage.setItem(old, JSON.stringify({ version: 1, windows: { a: [{ host: "box", workspaceId: "job" }] } }));
  const places = createPlaces("a");
  expect(localStorage.getItem(old)).toBeNull();
  expect(localStorage.getItem(key)).toBeNull();
  const workspaceKey = "job:ops";
  const data = {
    workspaceKey, page: { view: "tasks", task: "one", draft: "SECRET" },
    thread: { host: "box", sessionId: "s", body: "SECRET" }, host: "SECRET",
  } as const;
  places.remember(data);
  expect(localStorage.getItem(key)).not.toContain("SECRET");
  const second = createPlaces("b");
  expect(second.get(workspaceKey)).toEqual({ workspaceKey, page: { view: "tasks", task: "one" }, thread: { host: "box", sessionId: "s" } });
  second.remember({ workspaceKey, thread: { host: "mac", sessionId: "other" } });
  expect(createPlaces("a").get(workspaceKey)?.thread?.sessionId).toBe("s");
  second.forget(workspaceKey);
  expect(createPlaces("b").get(workspaceKey)).toBeUndefined();
  for (let i = 0; i < 65; i++) places.remember({ workspaceKey: `code:box:${i}` });
  expect(places.get(workspaceKey)).toBeUndefined();
  localStorage.setItem(key, "{");
  expect(createPlaces("a").get("code:box:64")).toBeUndefined();
});

it("moves saved places to a new stamp without replacing the existing linked place", () => {
  const places = createPlaces("a");
  const thread = { host: "box", sessionId: "s" };
  places.remember({ workspaceKey: "code:box:repo", thread });
  const moves = new Map([["code:box:repo", "code:wl_repo"]] as const);
  places.move(moves);
  expect(createPlaces("a").get("code:wl_repo")).toEqual({ workspaceKey: "code:wl_repo", thread });
  places.remember({ workspaceKey: "code:box:repo" });
  places.move(moves);
  expect(places.get("code:box:repo")).toBeUndefined();
  expect(places.get("code:wl_repo")?.thread).toEqual(thread);
});

it("keeps places in memory if storage is unavailable", () => {
  for (const method of ["getItem", "setItem", "removeItem"] as const)
    vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw Error(); });
  const places = createPlaces("a");
  places.remember({ workspaceKey: "workChats" });
  expect(places.get("workChats")).toBeDefined();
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

// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enabled, ENABLED_KEY, setEnabled } from "../switch";
import { createPlaces, validRoute } from "./routes";

const target = { workspaceId: "job", host: "box" };
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("requires literal opt-in, handles blocked storage and always allows escape", () => {
  for (const raw of ["1", '"true"', "TRUE", "false", "{"]) {
    localStorage.setItem(ENABLED_KEY, raw);
    expect(enabled()).toBe(false);
  }
  expect(setEnabled(true)).toBe(true);
  expect(enabled()).toBe(true);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error();
  });
  expect(setEnabled(false)).toBe(false);
  expect(enabled()).toBe(false);
  vi.restoreAllMocks();
  setEnabled(true);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw Error();
  });
  expect(enabled()).toBe(false);
});

it("distinguishes chat scopes and refuses incomplete or unversioned targets", () => {
  for (const route of [
    { kind: "page", target, page: { view: "tasks", task: "one" } },
    { kind: "thread", thread: { host: "box", sessionId: "one" }, anchor: 0 },
    { kind: "workspace", target },
    { kind: "overview" },
    { kind: "utility", utility: "inbox" },
    { kind: "chats", target: null, scope: "global" },
    { kind: "chats", target: null, scope: "work" },
    { kind: "chats", target: { ...target, projectId: null }, scope: "workspace" },
  ]) {
    expect(validRoute({ version: 1, ...route })).toBe(true);
    expect(validRoute(route)).toBe(false);
  }
  for (const route of [
    { kind: "page", target },
    { kind: "chats", target, scope: "work" },
    { kind: "chats", target, scope: "workspace" },
    { kind: "thread", thread: { sessionId: "a" } },
    { kind: "workspace", target: { ...target, host: "" } },
    { kind: "utility", utility: "madeUp" },
  ]) {
    expect(validRoute({ version: 1, ...route })).toBe(false);
  }
});

it("persists only IDs, keeps good fields, bounds history and separates hosts and windows", () => {
  const places = createPlaces("a");
  const data = {
    ...target,
    page: { view: "tasks", task: "one", draft: "SECRET" },
    threadId: "s",
    body: "SECRET",
    tabs: ["1", "2"],
    paneId: "p",
  };
  places.remember(data);
  expect(localStorage.getItem("docket.oneDocket.places.v1")).not.toContain("SECRET");
  const second = createPlaces("b");
  expect(second.get(target)).toMatchObject({ page: { view: "tasks", task: "one" }, threadId: "s", paneId: "p", tabs: ["1", "2"] });
  second.remember({ ...target, threadId: "other" });
  expect(createPlaces("a").get(target)?.threadId).toBe("s");
  expect(second.get({ ...target, host: "mac" })).toBeUndefined();
  second.remember({ ...target, tabs: [null, "1"], page: {}, threadId: "ok" } as never);
  expect(second.get(target)).toEqual({ ...target, tabs: ["1"], threadId: "ok" });
  second.forget(target);
  expect(createPlaces("b").get(target)).toBeUndefined();
  for (let i = 0; i < 65; i++) places.remember({ ...target, workspaceId: String(i) });
  expect(places.get(target)).toBeUndefined();
  localStorage.setItem("docket.oneDocket.places.v1", "{");
  expect(createPlaces("a").get(target)).toBeUndefined();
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

// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { readStars } from "./legacy";

const key = "docket.workspaceLayout.v1";
const favorites = { mail: { value: false, at: 10 }, files: { value: true, at: 11 } };
const workspaceLayout = { workspaces: { "job:a": { favorites, hidden: { value: true, at: 12 } } } };

afterEach(() => { localStorage.clear(); vi.resetModules(); });

it("drops follower copies and malformed caches", () => {
  for (const raw of ["{", "null", JSON.stringify({ workspaceLayout, follow: true })]) {
    localStorage.setItem(key, raw);
    expect(readStars()).toBeUndefined();
  }
});

it.each([true, false])("merges old stars once after the first answer with follow=%s", async follow => {
  localStorage.setItem(key, JSON.stringify({ workspaceLayout, follow: false }));
  const { takeStars } = await import("./legacy");
  const { workspaceLayout: store } = await import("../layout");
  expect(localStorage.getItem(key)).toBeNull();
  store.seed(takeStars()!);
  expect(takeStars()).toBeUndefined();
  const mail = { value: true, at: 15 };
  const current = { workspaces: { "job:a": { favorites: { mail } } } };
  const request = vi.fn(async () => ({ workspaceLayout: current, follow }));
  const stop = store.start({ connected: true, onOpen: () => () => {}, onPush: () => () => {}, request } as never);
  expect(store.getSnapshot().follow).toBe(true);
  expect(store.getSnapshot().favorites("job:a")).toEqual([]);
  expect(request).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  expect(store.getSnapshot().follow).toBe(follow);
  if (follow) {
    expect(request).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().favorites("job:a")).toEqual(["mail"]);
  } else {
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith("workspaceLayout.set",
      { workspaceLayout: { workspaces: { "job:a": { favorites: { ...favorites, mail } } } } });
  }
  stop();
});

it("sends seeded pages through the store while a temporary tab still holds the order", async () => {
  const { createWorkspaceLayoutStore } = await import("../layout");
  const store = createWorkspaceLayoutStore();
  store.setOrder(["job:a", "code:local:src"]);
  const stars = { workspaces: { "job:a": { favorites: { files: { at: Date.now(), value: true } } } } };
  store.seed(stars);
  const request = vi.fn(async () => ({ workspaceLayout: {}, follow: false }));
  const stop = store.start({ connected: true, onOpen: () => () => {}, onPush: () => () => {}, request } as never);
  await Promise.resolve();
  expect(request).toHaveBeenLastCalledWith("workspaceLayout.set", { workspaceLayout: stars });
  store.moveKeys(new Map([["code:local:src", "code:box:src"]]), () => "box");
  expect(request).toHaveBeenLastCalledWith("workspaceLayout.set", {
    workspaceLayout: expect.objectContaining({ order: { at: expect.any(Number), value: ["job:a", "code:box:src"] } }),
  });
  stop();
});
